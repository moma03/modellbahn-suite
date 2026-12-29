import { type Pose, poseAt, posePoint } from "./pose.js";
import { isArc, type Segment } from "./segment.js";
import { add, fromAngle } from "./vec.js";

/**
 * A path running parallel to another, a fixed distance to one side.
 *
 * Exact rather than approximated, because both our primitives offset exactly: a
 * line's parallel is a line, and an arc's is a concentric arc turning through
 * the same angle on a different radius. There is no need to flatten anything,
 * so a 1:1 printed template stays a true curve.
 *
 * Positive is to the right of travel - the same hand as everything else here,
 * with y down and angles clockwise.
 */

export interface OffsetPath {
  readonly start: Pose;
  readonly segments: Segment[];
}

export function offsetPath(
  start: Pose,
  segments: readonly Segment[],
  offsetMm: number,
): OffsetPath {
  return {
    start: poseAt(add(posePoint(start), fromAngle(start.angle + 90, offsetMm)), start.angle),
    segments: segments.map((segment) => offsetSegment(segment, offsetMm)),
  };
}

function offsetSegment(segment: Segment, offsetMm: number): Segment {
  if (!isArc(segment)) return segment;

  const { radius, sweep } = segment.arc;
  // The centre of a right-hand turn lies to the right, so stepping right moves
  // towards it and the parallel arc is tighter; a left-hand turn is the reverse.
  const radiusMm = radius - offsetMm * Math.sign(sweep);

  // Inside the centre of curvature there is no parallel curve, only the point
  // itself doubled back on. Nothing in a track library comes near it - the
  // tightest radius is many times the widest roadbed - but a degenerate arc
  // would draw as a wild loop rather than as nothing, so it is refused here.
  if (radiusMm <= 0) return { line: 0 };

  return { arc: { radius: radiusMm, sweep } };
}
