import type { Pose } from "./pose.js";
import {
  advanceSegment,
  isArc,
  poseInSegment,
  reverseSegment,
  type Segment,
  segmentLength,
} from "./segment.js";

/**
 * A path is a chain of segments travelled from a start pose. Everything that
 * moves along track - the renderer, route finding, the vehicle simulator -
 * consumes paths, so this is the only traversal code in the project.
 */

export function pathLength(segments: readonly Segment[]): number {
  let total = 0;
  for (const segment of segments) total += segmentLength(segment);
  return total;
}

/** The same path travelled from the other end. */
export function reversePath(segments: readonly Segment[]): Segment[] {
  return segments.map(reverseSegment).reverse();
}

/** Pose at the end of the chain. */
export function pathEnd(start: Pose, segments: readonly Segment[]): Pose {
  let current = start;
  for (const segment of segments) current = advanceSegment(current, segment);
  return current;
}

/** Pose at `distance` mm along the chain, clamped to the ends. */
export function poseAlongPath(start: Pose, segments: readonly Segment[], distance: number): Pose {
  let current = start;
  let remaining = Math.max(distance, 0);

  for (const segment of segments) {
    const length = segmentLength(segment);
    if (remaining <= length) return poseInSegment(current, segment, remaining);
    remaining -= length;
    current = advanceSegment(current, segment);
  }
  return current;
}

/** Smallest arc radius in the chain, or `null` if it is entirely straight. */
export function minimumRadius(segments: readonly Segment[]): number | null {
  let smallest: number | null = null;
  for (const segment of segments) {
    if (!isArc(segment)) continue;
    if (smallest === null || segment.arc.radius < smallest) smallest = segment.arc.radius;
  }
  return smallest;
}

/**
 * Poses along the chain for drawing and collision tests. Straights yield only
 * their endpoints; arcs are subdivided so the chord never deviates from the true
 * arc by more than `sagittaMm`, which keeps big-radius curves cheap and tight
 * curves smooth without a magic step count.
 */
export function samplePath(start: Pose, segments: readonly Segment[], sagittaMm = 0.2): Pose[] {
  const poses: Pose[] = [start];
  let current = start;

  for (const segment of segments) {
    const steps = isArc(segment) ? arcSteps(segment.arc.radius, segment.arc.sweep, sagittaMm) : 1;
    const length = segmentLength(segment);
    for (let i = 1; i <= steps; i++) {
      poses.push(poseInSegment(current, segment, (length * i) / steps));
    }
    current = advanceSegment(current, segment);
  }
  return poses;
}

/**
 * Poses at a fixed spacing along the chain, straights included.
 *
 * `samplePath` subdivides only arcs, because for drawing a straight needs no
 * more than its two ends. Anything asking "what is near this track?" needs
 * points along it whatever its shape - two straights crossing at their midpoints
 * have no sample anywhere near the crossing otherwise.
 */
export function samplePathEvenly(
  start: Pose,
  segments: readonly Segment[],
  spacingMm: number,
): Pose[] {
  const total = pathLength(segments);
  const steps = Math.max(1, Math.ceil(total / Math.max(spacingMm, 0.1)));

  const poses: Pose[] = [];
  for (let i = 0; i <= steps; i++) {
    poses.push(poseAlongPath(start, segments, (total * i) / steps));
  }
  return poses;
}

function arcSteps(radius: number, sweep: number, sagittaMm: number): number {
  // Sagitta of a chord spanning angle a on radius r is r * (1 - cos(a/2)).
  // Solve for the largest a that stays within tolerance, then split evenly.
  const ratio = Math.min(Math.max(1 - sagittaMm / radius, -1), 1);
  const maxStepDeg = (2 * Math.acos(ratio) * 180) / Math.PI;
  return Math.max(1, Math.ceil(Math.abs(sweep) / maxStepDeg));
}
