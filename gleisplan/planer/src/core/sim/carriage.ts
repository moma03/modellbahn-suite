import { angleOf, distance, distanceToSegment, fromAngle, type Vec } from "../geometry/vec.js";
import { poseAlongRoute, type Route, railPoseAt, routeEnd } from "./route.js";
import { endOverhangMm, type Vehicle } from "./vehicle.js";

/**
 * Putting a vehicle on the track.
 *
 * Both pivots sit on the rail; the body is the rigid chord between them. That
 * one sentence is the whole model, and everything people worry about follows
 * from it without being calculated separately:
 *
 *   - the ends swing *outside* a curve, because they stick out beyond a chord
 *     that is already inside it;
 *   - the middle swings *inside*, because the chord cuts the corner;
 *   - both get worse as the pivots get further apart, which is why bogie
 *     centres matter far more than length.
 *
 * Finding the second pivot is a root find: it sits where the *straight-line*
 * distance from the first equals the pivot spacing. Measuring along the rail
 * instead - the tempting shortcut - would put the body slightly long on every
 * curve and hide the very overhang this exists to show.
 */

/** Where the body sits. Everything here follows from the two pivots. */
export interface Body {
  readonly rearPivot: Vec;
  readonly frontPivot: Vec;
  readonly centre: Vec;
  /** Direction the body points, which is the chord, not the track. */
  readonly angle: number;
  /** Body outline, clockwise from the rear left. */
  readonly outline: Vec[];
  /** Where the rear pivot sits along the route. */
  readonly rearMm: number;
  readonly frontMm: number;
}

export interface Carriage extends Body {
  /**
   * How far the ends of the body sit from the rail beneath them - the end
   * throw, which swings *outside* a curve and is what fouls a platform edge or
   * a tunnel mouth.
   */
  readonly endThrowMm: number;
  /**
   * How far the middle of the body sits from the rail - the centre throw, which
   * swings *inside* a curve and is what meets a train on the next track.
   */
  readonly centreThrowMm: number;
}

/** Bisection steps: 40 halvings takes millimetres to well under a micron. */
const BISECTION_STEPS = 40;

/**
 * Stand a vehicle with its rear pivot at `rearMm` along the route.
 *
 * Returns `null` when the vehicle would hang off the end - a train needs track
 * under both bogies.
 *
 * Kept separate from measuring the throw because drawing the swept envelope
 * wants hundreds of these and none of the measurements: a body that is only
 * going to be filled in does not need to know how far from the rail it strayed.
 */
export function placeBody(route: Route, vehicle: Vehicle, rearMm: number): Body | null {
  const rear = poseAlongRoute(route, rearMm);
  if (!rear) return null;

  const rearPivot = { x: rear.x, y: rear.y };
  const frontMm = solveFrontPivot(route, rearPivot, rearMm, vehicle.pivotSpacingMm);
  if (frontMm === null) return null;

  const front = poseAlongRoute(route, frontMm);
  if (!front) return null;

  const frontPivot = { x: front.x, y: front.y };
  const angle = angleOf({ x: frontPivot.x - rearPivot.x, y: frontPivot.y - rearPivot.y });
  const centre = { x: (rearPivot.x + frontPivot.x) / 2, y: (rearPivot.y + frontPivot.y) / 2 };

  return {
    rearPivot,
    frontPivot,
    centre,
    angle,
    outline: bodyOutline(centre, angle, vehicle),
    rearMm,
    frontMm,
  };
}

/** The same, with how far the body strays from the rail measured as well. */
export function placeCarriage(route: Route, vehicle: Vehicle, rearMm: number): Carriage | null {
  const body = placeBody(route, vehicle, rearMm);
  if (!body) return null;

  return {
    ...body,
    ...measureThrow(route, body.centre, body.angle, vehicle, body.rearMm, body.frontMm),
  };
}

/**
 * Where the leading pivot lands: the point on the rail whose straight-line
 * distance from the trailing pivot is the pivot spacing.
 *
 * The chord grows steadily as you move along the rail, so bisection finds it
 * without fuss. The bracket starts at the pivot spacing, since the rail between
 * two points is never shorter than the line between them, and reaches half as
 * far again, which covers curves tighter than any track worth running on.
 */
function solveFrontPivot(
  route: Route,
  rearPivot: Vec,
  rearMm: number,
  pivotSpacing: number,
): number | null {
  let low = rearMm + pivotSpacing;
  let high = rearMm + pivotSpacing * 1.5;
  // A loop has no far end to run out of, so the bracket is always good there.
  if (!route.closed && high > routeEnd(route)) {
    // Still fine if the vehicle just fits: check the very end before giving up.
    const end = poseAlongRoute(route, routeEnd(route));
    if (!end || distance(rearPivot, { x: end.x, y: end.y }) < pivotSpacing) return null;
    high = routeEnd(route);
  }

  for (let step = 0; step < BISECTION_STEPS; step++) {
    const middle = (low + high) / 2;
    const at = poseAlongRoute(route, middle);
    if (!at) return null;

    if (distance(rearPivot, { x: at.x, y: at.y }) < pivotSpacing) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/** The body as a rectangle on the chord between the pivots. */
function bodyOutline(centre: Vec, angle: number, vehicle: Vehicle): Vec[] {
  const along = fromAngle(angle, vehicle.bodyLengthMm / 2);
  const across = fromAngle(angle + 90, vehicle.bodyWidthMm / 2);

  return [
    { x: centre.x - along.x - across.x, y: centre.y - along.y - across.y },
    { x: centre.x + along.x - across.x, y: centre.y + along.y - across.y },
    { x: centre.x + along.x + across.x, y: centre.y + along.y + across.y },
    { x: centre.x - along.x + across.x, y: centre.y - along.y + across.y },
  ];
}

/**
 * How far the body strays from the rail beneath it.
 *
 * Measured by sampling rather than by formula, because a vehicle routinely
 * spans pieces of different curvature - a turnout into a curve, or the join
 * between two radii - and no closed form covers that. Sampling costs nothing
 * here and is right everywhere.
 */
function measureThrow(
  route: Route,
  centre: Vec,
  angle: number,
  vehicle: Vehicle,
  rearMm: number,
  frontMm: number,
): { endThrowMm: number; centreThrowMm: number } {
  const half = fromAngle(angle, vehicle.bodyLengthMm / 2);
  const ends = [
    { x: centre.x + half.x, y: centre.y + half.y },
    { x: centre.x - half.x, y: centre.y - half.y },
  ];

  // Look a body's-worth either side of the pivots: the ends reach past them,
  // and on a curve the nearest rail to a corner lies beyond the pivot.
  const margin = endOverhangMm(vehicle) + vehicle.bodyWidthMm;
  const searchFrom = rearMm - margin;
  const searchTo = frontMm + margin;

  return {
    endThrowMm: Math.max(...ends.map((end) => nearestRail(route, end, searchFrom, searchTo))),
    centreThrowMm: nearestRail(route, centre, searchFrom, searchTo),
  };
}

/**
 * Closest the rail comes to a point, over the stretch the vehicle occupies.
 *
 * Measured to the segments between samples, not to the samples themselves. A
 * body end sitting exactly on straight track must read zero, and against bare
 * sample points it would read half a sample spacing instead.
 *
 * The rail is taken as continuing past the ends of the route - see `railPoseAt`.
 * Stopping at the railhead would measure the body end back to the last rail
 * there was and call the overhang "throw", which is how a straight stub and the
 * seam of a perfectly ordinary circle both come to report a fault.
 */
function nearestRail(route: Route, point: Vec, fromMm: number, toMm: number): number {
  const samples = Math.max(16, Math.ceil((toMm - fromMm) / 4));
  let best = Number.POSITIVE_INFINITY;
  let previous: Vec | null = null;

  for (let i = 0; i <= samples; i++) {
    const at = railPoseAt(route, fromMm + ((toMm - fromMm) * i) / samples);
    if (!at) {
      previous = null;
      continue;
    }

    const current = { x: at.x, y: at.y };
    best = Math.min(
      best,
      previous ? distanceToSegment(point, previous, current) : distance(point, current),
    );
    previous = current;
  }
  return Number.isFinite(best) ? best : 0;
}
