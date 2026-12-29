import { DEG_TO_RAD, normalizeSignedDeg, RAD_TO_DEG } from "./angle.js";
import { type Pose, poseDirection } from "./pose.js";
import type { Segment } from "./segment.js";
import { add, distance, type Vec } from "./vec.js";

/**
 * The cubic curve a length of flexible track is bent into.
 *
 * A cubic Bézier is the right shape for exactly one reason: it is the simplest
 * curve that can be told where to start, where to end, and which way to point at
 * both. That is precisely what flex track is - a length of rail whose two ends
 * are wherever the track it joins happens to be, pointing however that track
 * points, with the metal finding its own way between.
 *
 * The curve is turned into ordinary arcs before anything else sees it, so the
 * renderer, the vehicle simulator and every check go on dealing in the two
 * primitives they always have. Nothing downstream knows what a Bézier is.
 */

export interface Bezier {
  readonly p0: Vec;
  readonly p1: Vec;
  readonly p2: Vec;
  readonly p3: Vec;
}

/**
 * How far the control handles are pulled out along the end tangents, as a
 * fraction of the straight-line distance between the ends.
 *
 * A third is the figure for a bend of almost nothing. It is the number everybody
 * knows, and using it for every bend is a trap: a cubic pulled a third of the
 * chord through a quarter turn is not a quarter circle, it is a curve that goes
 * slack in the middle and doubles its tightness at the ends. Round a 30 degree
 * turn meant to be R 360 it measures R 337; round 90 degrees, R 227. Use
 * `arcBow` for anything that is supposed to be a curve.
 */
export const DEFAULT_BOW = 1 / 3;

/**
 * The handle length, as a fraction of the chord, that puts a cubic on a circular
 * arc turning `turnDeg`.
 *
 * A cubic whose handles are 4/3 tan(turn/4) of the radius passes through the
 * arc's ends and its middle with the right tangent at each - the standard way of
 * drawing a circle in a format that has no circles. Divided by the chord, that
 * is this. It goes to a third as the turn goes to nothing, which is where the
 * familiar number comes from, and to two thirds for a half turn.
 */
export function arcBow(turnDeg: number): number {
  // Beyond a half turn a single cubic cannot be an arc at all; the caller falls
  // back to whatever shape it makes.
  const turn = Math.min(Math.abs(turnDeg), 179);
  if (turn < 1e-6) return DEFAULT_BOW;

  const half = (turn / 2) * DEG_TO_RAD;
  return ((4 / 3) * Math.tan(half / 2)) / (2 * Math.sin(half));
}

/** The curve leaving `from` along its heading and arriving at `to` along its own. */
export function bezierBetween(from: Pose, to: Pose, bowFrom: number, bowTo: number): Bezier {
  const p0 = { x: from.x, y: from.y };
  const p3 = { x: to.x, y: to.y };
  const chord = Math.max(distance(p0, p3), 1e-6);

  const out = poseDirection(from);
  const into = poseDirection(to);

  return {
    p0,
    p1: add(p0, { x: out.x * bowFrom * chord, y: out.y * bowFrom * chord }),
    p2: add(p3, { x: -into.x * bowTo * chord, y: -into.y * bowTo * chord }),
    p3,
  };
}

export function bezierPoint(curve: Bezier, t: number): Vec {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;

  return {
    x: a * curve.p0.x + b * curve.p1.x + c * curve.p2.x + d * curve.p3.x,
    y: a * curve.p0.y + b * curve.p1.y + c * curve.p2.y + d * curve.p3.y,
  };
}

/** First derivative - the direction and speed of travel at `t`. */
export function bezierVelocity(curve: Bezier, t: number): Vec {
  const u = 1 - t;
  const a = 3 * u * u;
  const b = 6 * u * t;
  const c = 3 * t * t;

  return {
    x:
      a * (curve.p1.x - curve.p0.x) + b * (curve.p2.x - curve.p1.x) + c * (curve.p3.x - curve.p2.x),
    y:
      a * (curve.p1.y - curve.p0.y) + b * (curve.p2.y - curve.p1.y) + c * (curve.p3.y - curve.p2.y),
  };
}

function bezierAcceleration(curve: Bezier, t: number): Vec {
  const u = 1 - t;

  return {
    x:
      6 * u * (curve.p2.x - 2 * curve.p1.x + curve.p0.x) +
      6 * t * (curve.p3.x - 2 * curve.p2.x + curve.p1.x),
    y:
      6 * u * (curve.p2.y - 2 * curve.p1.y + curve.p0.y) +
      6 * t * (curve.p3.y - 2 * curve.p2.y + curve.p1.y),
  };
}

/** Heading at `t`, in degrees. */
export function bezierAngle(curve: Bezier, t: number): number {
  const velocity = bezierVelocity(curve, t);
  return Math.atan2(velocity.y, velocity.x) * RAD_TO_DEG;
}

/** Signed curvature at `t`, in 1/mm. Positive turns right, as a positive sweep does. */
export function bezierCurvature(curve: Bezier, t: number): number {
  const v = bezierVelocity(curve, t);
  const a = bezierAcceleration(curve, t);
  const speed = Math.hypot(v.x, v.y);

  return speed < 1e-9 ? 0 : (v.x * a.y - v.y * a.x) / (speed * speed * speed);
}

/**
 * The tightest bend anywhere on the curve, as a radius in mm.
 *
 * `Infinity` for a straight one. This is the number that decides whether a plan
 * can be built: rail will only take so much bending, and a curve drawn tighter
 * than that is a drawing of something nobody can lay.
 */
export function bezierMinRadiusMm(curve: Bezier, steps = 64): number {
  let sharpest = 0;
  for (let i = 0; i <= steps; i++) {
    sharpest = Math.max(sharpest, Math.abs(bezierCurvature(curve, i / steps)));
  }
  return sharpest < 1e-9 ? Number.POSITIVE_INFINITY : 1 / sharpest;
}

/**
 * The curve as a chain of arcs.
 *
 * Each arc runs between two points sampled off the curve, leaving the first
 * along the direction the chain has actually reached. An arc drawn through two
 * points from a known tangent lands on the second exactly - the chord makes
 * equal angles with the tangents at both ends of an arc - so the chain passes
 * through every sample and finishes exactly where the curve does. Only the
 * heading it arrives at is approximate, and that error falls away with the
 * square of the step, which at a step of a few millimetres is nothing.
 */
export function bezierSegments(curve: Bezier, steps = flexSteps(curve)): Segment[] {
  const segments: Segment[] = [];

  let at = curve.p0;
  let heading = bezierAngle(curve, 0);

  for (let i = 1; i <= steps; i++) {
    const next = bezierPoint(curve, i / steps);
    const span = distance(at, next);
    if (span < 1e-9) continue;

    const chord = Math.atan2(next.y - at.y, next.x - at.x) * RAD_TO_DEG;
    const turn = normalizeSignedDeg(chord - heading) * 2;

    if (Math.abs(turn) < 1e-6) {
      segments.push({ line: span });
    } else {
      // Chord = 2 R sin(turn / 2), which is the radius that both passes through
      // the next point and leaves this one along the heading we are on.
      const radius = span / (2 * Math.sin((Math.abs(turn) / 2) * DEG_TO_RAD));
      segments.push({ arc: { radius, sweep: turn } });
    }

    at = next;
    heading += turn;
  }
  return segments.length > 0 ? segments : [{ line: distance(curve.p0, curve.p3) }];
}

/**
 * How finely to cut the curve up: about every five millimetres, which is finer
 * than a sleeper and far finer than anything the drawing or the checks can see.
 */
function flexSteps(curve: Bezier): number {
  const rough =
    distance(curve.p0, curve.p1) + distance(curve.p1, curve.p2) + distance(curve.p2, curve.p3);
  return Math.min(Math.max(Math.ceil(rough / 5), 16), 160);
}
