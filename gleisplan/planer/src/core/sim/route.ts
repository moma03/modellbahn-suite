import { pathLength, poseAlongPath, reversePath } from "../geometry/path.js";
import { composePose, type Pose } from "../geometry/pose.js";
import type { Segment } from "../geometry/segment.js";
import { distance, fromAngle, type Vec } from "../geometry/vec.js";
import { type Layout, type PortRef, portKey, toPose } from "../layout/model.js";
import { isPathActive, type PieceLookup, pieceGeometry } from "../layout/query.js";
import { entryPose } from "../library/derive.js";

/**
 * A run of track a train could actually take.
 *
 * Built by following the joints from where the vehicle was set down, taking
 * whichever road each piece is currently set to - so throwing a turnout genuinely
 * changes where the train goes, rather than the simulation quietly picking a
 * favourite.
 *
 * It runs both ways from that spot. A train can be pushed backwards, and the
 * track behind it is track: building only forwards meant a turnout behind the
 * vehicle, set the other way, stayed a wall even after it was thrown, because
 * there was no route on that side of the vehicle to extend. Distances are
 * therefore measured from where the vehicle was put down - zero there, negative
 * behind it - which also means the numbers do not jump when track is added at
 * either end.
 */

export interface RouteStep {
  readonly piece: string;
  readonly entryPort: string;
  readonly exitPort: string;
  /** Segments in the direction of travel, already reversed where needed. */
  readonly segments: Segment[];
  /** World pose entering this piece. */
  readonly start: Pose;
  readonly lengthMm: number;
  /** Distance along the whole route at which this piece begins. */
  readonly fromMm: number;
}

export interface Route {
  readonly steps: RouteStep[];
  /** Where the route begins, relative to the setting-down point: zero or less. */
  readonly startMm: number;
  readonly lengthMm: number;
  /** True when the route came back to where it started. */
  readonly closed: boolean;
}

export const EMPTY_ROUTE: Route = { steps: [], startMm: 0, lengthMm: 0, closed: false };

/** Far end of the route, in the same measure as `startMm`. */
export function routeEnd(route: Route): number {
  return route.startMm + route.lengthMm;
}

/**
 * The whole run of track through `from`, forwards and back.
 *
 * Turnouts are taken as they are set. Entering a turnout by a road it is not
 * thrown to is a dead end, which is exactly right: that is what would happen.
 */
export function buildRoute(layout: Layout, lookup: PieceLookup, from: PortRef): Route {
  const forward = walk(layout, lookup, from);
  // A circuit already comes back to itself, so there is no "behind" to add - and
  // trying would walk the same loop a second time.
  if (forward.closed) return forward;

  const behind = layout.links[portKey(from)];
  if (!behind) return forward;

  const back = walk(layout, lookup, behind);
  const backwards: RouteStep[] = [];
  let distance = 0;

  // The backward walk leaves the setting-down point; the route arrives at it, so
  // its steps are taken in reverse order and each one turned round.
  for (const step of [...back.steps].reverse()) {
    const flipped = flip(layout, lookup, step);
    if (!flipped) break;

    distance -= flipped.lengthMm;
    backwards.push({ ...flipped, fromMm: distance });
  }
  backwards.reverse();

  return {
    steps: [...backwards, ...forward.steps],
    startMm: distance,
    lengthMm: forward.lengthMm - distance,
    closed: false,
  };
}

/** The same piece entered from its other end. */
function flip(layout: Layout, lookup: PieceLookup, step: RouteStep): RouteStep | null {
  const placed = layout.pieces[step.piece];
  const derived = placed ? pieceGeometry(placed, lookup) : undefined;
  const port = derived?.ports[step.exitPort];
  if (!placed || !port) return null;

  return {
    piece: step.piece,
    entryPort: step.exitPort,
    exitPort: step.entryPort,
    segments: reversePath(step.segments),
    start: composePose(toPose(placed.placement), entryPose(port)),
    lengthMm: step.lengthMm,
    fromMm: 0,
  };
}

/** Follow the track one way from a port until it runs out or loops. */
function walk(layout: Layout, lookup: PieceLookup, from: PortRef): Route {
  const steps: RouteStep[] = [];
  const visited = new Set<string>();
  let cursor: PortRef | null = from;
  let distance = 0;
  let closed = false;

  while (cursor) {
    // Copied to a const each turn: narrowing a `let` does not survive into the
    // closures below, and every route step needs the entry port inside one.
    const entry: PortRef = cursor;

    const marker = portKey(entry);
    if (visited.has(marker)) {
      // Back where we started, so the track forms a continuous circuit.
      closed = marker === portKey(from);
      break;
    }
    visited.add(marker);

    const placed = layout.pieces[entry.piece];
    const derived = placed ? pieceGeometry(placed, lookup) : undefined;
    if (!placed || !derived) break;

    const route = derived.piece.paths.find(
      (path) => isPathActive(path, placed) && (path.from === entry.port || path.to === entry.port),
    );
    // No live road out of this end: a turnout set the other way stops a train dead.
    if (!route) break;

    const reversed = route.to === entry.port;
    const exitPort = reversed ? route.from : route.to;
    const port = derived.ports[entry.port];
    if (!port) break;

    const segments = reversed ? reversePath(route.segments) : [...route.segments];
    const length = pathLength(segments);

    steps.push({
      piece: entry.piece,
      entryPort: entry.port,
      exitPort,
      segments,
      start: composePose(toPose(placed.placement), entryPose(port)),
      lengthMm: length,
      fromMm: distance,
    });
    distance += length;

    cursor = layout.links[portKey({ piece: entry.piece, port: exitPort })] ?? null;
  }

  return { steps, startMm: 0, lengthMm: distance, closed };
}

/**
 * Distance folded back into a closed circuit. A circuit starts where the vehicle
 * was set down and comes back to it, so it has no negative side to fold into.
 *
 * A loop has no end to fall off: passing the seam is just carrying on, and a
 * train straddling it is on ordinary track. Without this a vehicle would be
 * refused a place across the join of every circle ever drawn.
 */
export function wrapDistance(route: Route, distanceMm: number): number {
  const folded = distanceMm % route.lengthMm;
  return folded < 0 ? folded + route.lengthMm : folded;
}

/** Pose at a distance along the route, or `null` past either end. Loops wrap. */
export function poseAlongRoute(route: Route, distanceMm: number): Pose | null {
  if (route.lengthMm <= 0) return null;

  const at = route.closed ? wrapDistance(route, distanceMm) : distanceMm;
  if (at < route.startMm || at > routeEnd(route)) return null;

  for (const step of route.steps) {
    if (at > step.fromMm + step.lengthMm) continue;
    return poseAlongPath(step.start, step.segments, at - step.fromMm);
  }

  const last = route.steps.at(-1);
  return last ? poseAlongPath(last.start, last.segments, last.lengthMm) : null;
}

/**
 * Where the rail is at `distanceMm`, for measuring against rather than standing on.
 *
 * A body reaches past its pivots, so a measurement needs something to measure to
 * even where the route has run out. A loop wraps, because the rail really does
 * continue. An open route carries on along its own tangent: a coach at a buffer
 * stop overhangs into thin air, and calling that overhang "throw" would report a
 * fault on track that is dead straight.
 */
export function railPoseAt(route: Route, distanceMm: number): Pose | null {
  if (route.lengthMm <= 0) return null;
  if (route.closed) return poseAlongRoute(route, distanceMm);

  if (distanceMm < route.startMm) {
    return extend(poseAlongRoute(route, route.startMm), distanceMm - route.startMm);
  }
  if (distanceMm > routeEnd(route)) {
    return extend(poseAlongRoute(route, routeEnd(route)), distanceMm - routeEnd(route));
  }
  return poseAlongRoute(route, distanceMm);
}

/** Carry a pose on along its own heading, straight. */
function extend(from: Pose | null, byMm: number): Pose | null {
  if (!from) return null;

  const step = fromAngle(from.angle, byMm);
  return { x: from.x + step.x, y: from.y + step.y, angle: from.angle };
}

/** Coarse pass spacing when hunting for the nearest point on a route, in mm. */
const SCAN_STEP_MM = 12;
/** Samples per refining pass, and how many passes. Each divides the reach by 8. */
const REFINE_STEPS = 16;
const REFINE_PASSES = 3;

/**
 * Distance along the route whose rail lies closest to `point`.
 *
 * This is what dragging a vehicle really asks: a pointer never stays on the
 * rail, so the question is which bit of track is under the finger. Scanned
 * coarsely over the whole route and then refined, rather than searched from the
 * vehicle's current position - a route that doubles back on itself has a local
 * minimum at every pass, and a search that starts from a guess settles into
 * whichever one it happened to begin nearest.
 */
export function nearestOnRoute(route: Route, point: Vec): number {
  if (route.lengthMm <= 0) return 0;

  let best = route.startMm;
  let closest = Number.POSITIVE_INFINITY;

  const scan = (fromMm: number, toMm: number, steps: number): void => {
    for (let i = 0; i <= steps; i++) {
      const at = fromMm + ((toMm - fromMm) * i) / steps;
      const pose = poseAlongRoute(route, at);
      if (!pose) continue;

      const away = distance(point, { x: pose.x, y: pose.y });
      if (away < closest) {
        closest = away;
        best = at;
      }
    }
  };

  const steps = Math.max(32, Math.ceil(route.lengthMm / SCAN_STEP_MM));
  scan(route.startMm, routeEnd(route), steps);

  // Narrow in on it. The coarse pass settles which crossing of the track is the
  // near one; these bring the answer down to a fraction of a millimetre, which
  // is what makes a dragged vehicle feel welded to the rail rather than snapping
  // between sample points.
  let reach = route.lengthMm / steps;
  for (let pass = 0; pass < REFINE_PASSES; pass++) {
    scan(best - reach, best + reach, REFINE_STEPS);
    reach /= REFINE_STEPS / 2;
  }

  return route.closed
    ? wrapDistance(route, best)
    : Math.min(Math.max(best, route.startMm), routeEnd(route));
}

/** The piece the train is on at this distance, for highlighting where it is. */
export function pieceAlongRoute(route: Route, distanceMm: number): string | null {
  if (route.lengthMm <= 0) return null;

  const at = route.closed ? wrapDistance(route, distanceMm) : distanceMm;
  for (const step of route.steps) {
    if (at <= step.fromMm + step.lengthMm) return step.piece;
  }
  return route.steps.at(-1)?.piece ?? null;
}
