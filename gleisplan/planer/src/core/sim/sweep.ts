import { samplePathEvenly } from "../geometry/path.js";
import { composePose } from "../geometry/pose.js";
import { distance, fromAngle, type Vec } from "../geometry/vec.js";
import { type Layout, toPose } from "../layout/model.js";
import { isPathActive, type PieceLookup, pieceGeometry } from "../layout/query.js";
import { entryPose } from "../library/derive.js";
import { type Carriage, placeBody, placeCarriage } from "./carriage.js";
import { type Route, routeEnd } from "./route.js";
import { couplingSpacingMm, type Vehicle } from "./vehicle.js";

/**
 * Pushing a vehicle over the whole route and watching what it does.
 *
 * Pushing one by hand shows you a problem if you happen to stop in the right
 * place. Sweeping finds every one of them, which is the difference between a
 * toy and something you would trust a plan to.
 */

export interface SweepPoint {
  readonly atMm: number;
  readonly endThrowMm: number;
  readonly centreThrowMm: number;
  /** Closest the body comes to any other track's centreline. */
  readonly clearanceMm: number;
  /** How far the two coupling faces miss each other sideways. */
  readonly bufferOffsetMm: number;
}

export interface SweepResult {
  readonly points: SweepPoint[];
  readonly worstEndThrow: SweepPoint | null;
  readonly worstClearance: SweepPoint | null;
  readonly worstBufferOffset: SweepPoint | null;
  /** Track the vehicle could not reach, because the route ran out under it. */
  readonly unreachableMm: number;
}

export interface SweepOptions {
  /** How often to look, in millimetres of travel. */
  readonly stepMm?: number;
}

const DEFAULT_STEP_MM = 15;

export function sweepRoute(
  layout: Layout,
  lookup: PieceLookup,
  route: Route,
  vehicle: Vehicle,
  options: SweepOptions = {},
): SweepResult {
  const step = options.stepMm ?? DEFAULT_STEP_MM;
  const onRoute = new Set(route.steps.map((leg) => leg.piece));
  const others = otherTrackSamples(layout, lookup, onRoute);

  const points: SweepPoint[] = [];
  let unreachable = 0;

  // From end to end of the run, which reaches behind where the vehicle was set
  // down as well as ahead of it.
  for (let at = route.startMm; at <= routeEnd(route); at += step) {
    const carriage = placeCarriage(route, vehicle, at);
    if (!carriage) {
      unreachable += step;
      continue;
    }

    points.push({
      atMm: at,
      endThrowMm: carriage.endThrowMm,
      centreThrowMm: carriage.centreThrowMm,
      clearanceMm: clearanceTo(carriage, others),
      bufferOffsetMm: bufferOffset(route, vehicle, carriage),
    });
  }

  return {
    points,
    worstEndThrow: worst(points, (point) => point.endThrowMm),
    worstClearance: worst(points, (point) => -point.clearanceMm),
    worstBufferOffset: worst(points, (point) => point.bufferOffsetMm),
    unreachableMm: unreachable,
  };
}

/**
 * Every body position along the route, as outlines.
 *
 * Filled as one shape these are the swept envelope: the space the vehicle needs
 * kept clear, which is a different thing from the track it runs on and is the
 * whole reason a coach fouls a platform it never touches.
 *
 * Sampled far more finely than the measuring sweep and yet cheaper, because a
 * body only being drawn needs no measurements taken. Fineness matters here: the
 * corners of the body stick out further than its sides, so positions spaced too
 * widely leave the band scalloped - an artefact of the drawing that would read
 * as something about the track.
 */
export function sweptOutlines(route: Route, vehicle: Vehicle, stepMm: number): Vec[][] {
  const outlines: Vec[][] = [];

  for (let at = route.startMm; at <= routeEnd(route); at += stepMm) {
    const body = placeBody(route, vehicle, at);
    if (body) outlines.push(body.outline);
  }
  return outlines;
}

/**
 * How far apart the two coupling faces of a coupled pair end up.
 *
 * Both vehicles stand with their pivots on the rail, so each buffer beam sits
 * wherever its own body has swung to. On straight track the two faces meet; on
 * a steady curve both swing the same way and stay nearly together; on a reverse
 * curve one swings left while the other swings right and they separate. That
 * separation is what pushes buffers past each other and lifts a wheel.
 *
 * It is deliberately not the angle between the two bodies. That angle is largest
 * mid-curve and actually *shrinks* at an inflection, where the pair sit
 * symmetrically about the tangent - so it says nothing about the very case
 * everyone means when they say a reverse curve locks buffers.
 */
function bufferOffset(route: Route, vehicle: Vehicle, leading: Carriage): number {
  const behind = placeCarriage(
    route,
    vehicle,
    leading.rearMm - couplingSpacingMm(vehicle, vehicle) - vehicle.pivotSpacingMm,
  );
  if (!behind) return 0;

  const half = vehicle.lengthOverBuffersMm / 2;
  const leadingFace = {
    x: leading.centre.x - fromAngle(leading.angle, half).x,
    y: leading.centre.y - fromAngle(leading.angle, half).y,
  };
  const trailingFace = {
    x: behind.centre.x + fromAngle(behind.angle, half).x,
    y: behind.centre.y + fromAngle(behind.angle, half).y,
  };

  return distance(leadingFace, trailingFace);
}

/** Closest the body outline comes to track it is not standing on. */
function clearanceTo(carriage: Carriage, others: readonly Vec[]): number {
  if (others.length === 0) return Number.POSITIVE_INFINITY;

  let closest = Number.POSITIVE_INFINITY;
  for (const corner of carriage.outline) {
    for (const point of others) {
      closest = Math.min(closest, distance(corner, point));
    }
  }
  return closest;
}

/** Centrelines of every piece the vehicle is not running on. */
function otherTrackSamples(
  layout: Layout,
  lookup: PieceLookup,
  onRoute: ReadonlySet<string>,
): Vec[] {
  const points: Vec[] = [];

  for (const placed of Object.values(layout.pieces)) {
    if (onRoute.has(placed.uid)) continue;

    const derived = pieceGeometry(placed, lookup);
    if (!derived) continue;

    const pose = toPose(placed.placement);
    for (const path of derived.piece.paths) {
      if (!isPathActive(path, placed)) continue;

      const port = derived.ports[path.from];
      if (!port) continue;
      points.push(...samplePathEvenly(composePose(pose, entryPose(port)), path.segments, 10));
    }
  }
  return points;
}

function worst(
  points: readonly SweepPoint[],
  score: (point: SweepPoint) => number,
): SweepPoint | null {
  let best: SweepPoint | null = null;
  for (const point of points) {
    if (best === null || score(point) > score(best)) best = point;
  }
  return best;
}
