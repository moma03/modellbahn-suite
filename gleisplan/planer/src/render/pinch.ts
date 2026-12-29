import type { Vec } from "@/core/geometry/vec";
import { type Camera, panBy, zoomAt } from "./camera";

/**
 * Two fingers moving over the board: the spread zooms, the midpoint pans.
 *
 * Worked from the camera as it was when the second finger went down rather than
 * from the previous frame, so the result does not drift as rounding piles up, and
 * whatever was under the starting midpoint ends up under the current one.
 */
export function pinchCamera(
  start: Camera,
  from: readonly [Vec, Vec],
  now: readonly [Vec, Vec],
): Camera {
  const startGap = Math.hypot(from[0].x - from[1].x, from[0].y - from[1].y);
  const gap = Math.hypot(now[0].x - now[1].x, now[0].y - now[1].y);
  const factor = startGap > 0 && gap > 0 ? gap / startGap : 1;

  const startMid = midpoint(from);
  const mid = midpoint(now);

  return panBy(zoomAt(start, startMid, factor), { x: mid.x - startMid.x, y: mid.y - startMid.y });
}

/** How far a finger may wander and still have made a tap, in pixels. */
export const TAP_SLOP_PX = 8;

/** A touch counts as a tap if it stayed put and no second finger joined it. */
export function isTap(from: Vec, to: Vec, secondFinger: boolean): boolean {
  return !secondFinger && Math.hypot(to.x - from.x, to.y - from.y) < TAP_SLOP_PX;
}

function midpoint([a, b]: readonly [Vec, Vec]): Vec {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
