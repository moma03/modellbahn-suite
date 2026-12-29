/**
 * Angle helpers. All angles in this project are **degrees**.
 *
 * Coordinate convention (used everywhere in `core`):
 *   - x grows to the right, y grows **downward** (screen/SVG orientation)
 *   - angles are measured from +x and are **positive clockwise** on screen
 *
 * Because both the y axis and the angle direction are flipped relative to the
 * textbook convention, the standard rotation matrix still applies unchanged.
 * A left-hand curve therefore has a negative sweep, a right-hand curve positive.
 */

export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;

/** Normalize to [0, 360). */
export function normalizeDeg(deg: number): number {
  const n = deg % 360;
  return n < 0 ? n + 360 : n;
}

/** Normalize to (-180, 180]. */
export function normalizeSignedDeg(deg: number): number {
  const n = normalizeDeg(deg);
  return n > 180 ? n - 360 : n;
}

/** Smallest signed rotation that takes `from` to `to`, in (-180, 180]. */
export function angleDelta(from: number, to: number): number {
  return normalizeSignedDeg(to - from);
}

/**
 * sin/cos that return exact values at multiples of 90 degrees.
 *
 * `Math.sin(Math.PI)` is 1.22e-16, not 0. Track geometry chains dozens of these,
 * and the dirt shows up as ports that miss by 1e-13 mm and rotations that are
 * visibly off-axis in exported SVG. Snapping the four exact angles keeps derived
 * port poses clean, which matters because we compare them against catalog values.
 */
export function sinDeg(deg: number): number {
  const n = normalizeDeg(deg);
  return onAxis(n)?.sin ?? Math.sin(n * DEG_TO_RAD);
}

export function cosDeg(deg: number): number {
  const n = normalizeDeg(deg);
  return onAxis(n)?.cos ?? Math.cos(n * DEG_TO_RAD);
}

function onAxis(normalized: number): { sin: number; cos: number } | null {
  switch (normalized) {
    case 0:
      return { sin: 0, cos: 1 };
    case 90:
      return { sin: 1, cos: 0 };
    case 180:
      return { sin: 0, cos: -1 };
    case 270:
      return { sin: -1, cos: 0 };
    default:
      return null;
  }
}
