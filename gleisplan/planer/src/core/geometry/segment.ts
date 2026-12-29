import { DEG_TO_RAD } from "./angle.js";
import { type Pose, poseAt, posePoint } from "./pose.js";
import { add, fromAngle, rotateAround, type Vec } from "./vec.js";

/** A straight run of `line` millimetres. */
export interface LineSegment {
  readonly line: number;
}

/**
 * An arc of constant `radius` turning by `sweep` degrees.
 * Positive sweep curves right (clockwise on screen), negative curves left.
 */
export interface ArcSegment {
  readonly arc: {
    readonly radius: number;
    readonly sweep: number;
  };
}

/** The two primitives every track path is built from. */
export type Segment = LineSegment | ArcSegment;

export function isArc(segment: Segment): segment is ArcSegment {
  return "arc" in segment;
}

export function segmentLength(segment: Segment): number {
  return isArc(segment)
    ? segment.arc.radius * Math.abs(segment.arc.sweep) * DEG_TO_RAD
    : segment.line;
}

/** The same shape travelled in the opposite direction. */
export function reverseSegment(segment: Segment): Segment {
  return isArc(segment)
    ? { arc: { radius: segment.arc.radius, sweep: -segment.arc.sweep } }
    : segment;
}

/** Centre of curvature, which sits perpendicular to the heading on the inside of the turn. */
export function arcCentre(start: Pose, arc: ArcSegment["arc"]): Vec {
  const side = arc.sweep >= 0 ? 90 : -90;
  return add(posePoint(start), fromAngle(start.angle + side, arc.radius));
}

/** Pose after travelling `distance` mm into the segment (clamped to its length). */
export function poseInSegment(start: Pose, segment: Segment, distance: number): Pose {
  const total = segmentLength(segment);
  const d = Math.min(Math.max(distance, 0), total);

  if (!isArc(segment)) {
    return poseAt(add(posePoint(start), fromAngle(start.angle, d)), start.angle);
  }

  const fraction = total === 0 ? 0 : d / total;
  const sweep = segment.arc.sweep * fraction;
  const centre = arcCentre(start, segment.arc);
  return poseAt(rotateAround(posePoint(start), centre, sweep), start.angle + sweep);
}

/** Pose at the far end of the segment. */
export function advanceSegment(start: Pose, segment: Segment): Pose {
  return poseInSegment(start, segment, segmentLength(segment));
}
