import { normalizeSignedDeg } from "../geometry/angle.js";
import type { Pose } from "../geometry/pose.js";
import { fromAngle } from "../geometry/vec.js";

/**
 * How two ends of track stand relative to one another.
 *
 * The question this answers is the one you ask after building a ladder of
 * turnouts: are the roads coming out of it actually parallel, and are they the
 * spacing apart they are supposed to be? Both are easy to get wrong by a degree
 * and a millimetre, and neither is visible by eye on a plan.
 *
 * Everything is measured in the first end's frame, taking the direction it
 * faces as forward. That makes `acrossMm` the sideways offset a train leaving
 * that end would see - and when the two run parallel, that offset is exactly
 * the track spacing.
 */

/** Within this many degrees of parallel counts as parallel. */
const PARALLEL_TOLERANCE_DEG = 0.25;

export interface Measurement {
  /** Straight line between the two ends. */
  readonly distanceMm: number;
  /** Sideways offset in the first end's frame; positive to its right. */
  readonly acrossMm: number;
  /** Offset along the first end's own direction. */
  readonly alongMm: number;
  /**
   * Turn from the first end's direction to the second's, in (-180, 180].
   *
   * Ends face outward, so two roads leaving a junction side by side read 0°,
   * and two ends looking at each other across a gap read 180°.
   */
  readonly angleDeg: number;
  /** True when the two lie on parallel lines, whichever way each one faces. */
  readonly parallel: boolean;
}

export function measureBetween(from: Pose, to: Pose): Measurement {
  const forward = fromAngle(from.angle);
  const dx = to.x - from.x;
  const dy = to.y - from.y;

  const angleDeg = normalizeSignedDeg(to.angle - from.angle);

  return {
    distanceMm: Math.hypot(dx, dy),
    // Right of forward is forward turned by +90, which in a y-down frame is
    // (-sin, cos) - so the dot product below reads positive to the right.
    alongMm: dx * forward.x + dy * forward.y,
    acrossMm: -dx * forward.y + dy * forward.x,
    angleDeg,
    // Parallel is about the line, not the direction: two ends facing each other
    // across a gap are as parallel as two leaving a junction side by side.
    parallel: Math.min(Math.abs(angleDeg), 180 - Math.abs(angleDeg)) <= PARALLEL_TOLERANCE_DEG,
  };
}
