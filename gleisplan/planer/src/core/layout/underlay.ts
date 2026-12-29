import type { Bounds } from "../geometry/bounds.js";
import { rotate, type Vec } from "../geometry/vec.js";

/**
 * A drawing or picture lying under the plan, to trace over.
 *
 * It is scenery and nothing else: never part of the track, the parts list or the
 * checks. Its own coordinates (lines, or picture pixels) are placed on the board
 * by `scale` millimetres per unit, turned by `angle` and moved to `x`/`y`.
 */
export interface Underlay {
  readonly uid: string;
  readonly name: string;
  readonly kind: "lines" | "image";
  x: number;
  y: number;
  angle: number;
  scale: number;
  /** 0 to 1. */
  opacity: number;
  visible: boolean;
  /** A locked underlay cannot be dragged. */
  locked: boolean;
  /** Polylines as flat `x, y, x, y, …`; empty for a picture. */
  readonly lines: readonly (readonly number[])[];
  /** Name of the picture in the container's `assets/`, or `null` for lines. */
  readonly asset: string | null;
  /** Extent in its own units. */
  readonly width: number;
  readonly height: number;
}

export const UNDERLAY_ASSET_PREFIX = "assets/underlay-";

export function nextUnderlayId(underlays: readonly Underlay[]): string {
  let highest = 0;
  for (const { uid } of underlays) highest = Math.max(highest, Number(uid.slice(1)) || 0);
  return `u${highest + 1}`;
}

export function underlayPoint(underlay: Underlay, local: Vec): Vec {
  const turned = rotate(
    { x: local.x * underlay.scale, y: local.y * underlay.scale },
    underlay.angle,
  );
  return { x: turned.x + underlay.x, y: turned.y + underlay.y };
}

/** The box on the board an underlay covers. */
export function underlayBounds(underlay: Underlay): Bounds {
  let { width, height } = underlay;
  let left = 0;
  let top = 0;
  if (underlay.kind === "lines") {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const line of underlay.lines) {
      for (let i = 0; i + 1 < line.length; i += 2) {
        minX = Math.min(minX, line[i] as number);
        maxX = Math.max(maxX, line[i] as number);
        minY = Math.min(minY, line[i + 1] as number);
        maxY = Math.max(maxY, line[i + 1] as number);
      }
    }
    if (minX <= maxX) {
      left = minX;
      top = minY;
      width = maxX - minX;
      height = maxY - minY;
    }
  }
  const corners = [
    { x: left, y: top },
    { x: left + width, y: top },
    { x: left + width, y: top + height },
    { x: left, y: top + height },
  ].map((corner) => underlayPoint(underlay, corner));
  return {
    minX: Math.min(...corners.map((c) => c.x)),
    minY: Math.min(...corners.map((c) => c.y)),
    maxX: Math.max(...corners.map((c) => c.x)),
    maxY: Math.max(...corners.map((c) => c.y)),
  };
}

/**
 * "These two points are really `realMm` apart": rescale about the first one, so
 * it stays where it was clicked. `null` when the answer makes no sense.
 */
export function rescaleUnderlay(
  underlay: Underlay,
  first: Vec,
  second: Vec,
  realMm: number,
): { x: number; y: number; scale: number } | null {
  const measured = Math.hypot(second.x - first.x, second.y - first.y);
  const factor = realMm / measured;
  const scale = underlay.scale * factor;
  if (!Number.isFinite(factor) || !(realMm > 0) || !(scale > 1e-6) || scale > 1e6) return null;
  return {
    scale,
    x: first.x + (underlay.x - first.x) * factor,
    y: first.y + (underlay.y - first.y) * factor,
  };
}
