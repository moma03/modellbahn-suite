import type { Pose } from "@/core/geometry/pose";
import { advanceSegment, isArc, type Segment } from "@/core/geometry/segment";

/**
 * Converts a segment chain into an SVG path.
 *
 * Arcs become real `A` commands rather than polylines, so the output stays exact
 * at any zoom and printed 1:1 templates are true curves.
 */
export function segmentsToSvgPath(start: Pose, segments: readonly Segment[]): string {
  const parts = [`M ${round(start.x)} ${round(start.y)}`];
  let current = start;

  for (const segment of segments) {
    const end = advanceSegment(current, segment);

    if (isArc(segment)) {
      const { radius, sweep } = segment.arc;
      const largeArc = Math.abs(sweep) > 180 ? 1 : 0;
      // SVG's sweep flag is 1 for the positive-angle direction, which in its
      // y-down coordinate system is clockwise - the same sense as our sweep.
      const sweepFlag = sweep > 0 ? 1 : 0;
      parts.push(
        `A ${round(radius)} ${round(radius)} 0 ${largeArc} ${sweepFlag} ${round(end.x)} ${round(end.y)}`,
      );
    } else {
      parts.push(`L ${round(end.x)} ${round(end.y)}`);
    }
    current = end;
  }

  return parts.join(" ");
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
