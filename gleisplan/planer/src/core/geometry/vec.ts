import { cosDeg, sinDeg } from "./angle.js";

/** A 2D point or vector in millimetres. */
export interface Vec {
  readonly x: number;
  readonly y: number;
}

export function vec(x: number, y: number): Vec {
  return { x, y };
}

export const ORIGIN: Vec = { x: 0, y: 0 };

export function add(a: Vec, b: Vec): Vec {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function sub(a: Vec, b: Vec): Vec {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function scale(v: Vec, k: number): Vec {
  return { x: v.x * k, y: v.y * k };
}

export function dot(a: Vec, b: Vec): number {
  return a.x * b.x + a.y * b.y;
}

export function length(v: Vec): number {
  return Math.hypot(v.x, v.y);
}

export function distance(a: Vec, b: Vec): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Unit vector pointing at `deg`, optionally scaled to `radius`. */
export function fromAngle(deg: number, radius = 1): Vec {
  return { x: cosDeg(deg) * radius, y: sinDeg(deg) * radius };
}

/** Direction of `v` in degrees, in [0, 360). */
export function angleOf(v: Vec): number {
  const deg = (Math.atan2(v.y, v.x) * 180) / Math.PI;
  return deg < 0 ? deg + 360 : deg;
}

/** Rotate `v` about the origin by `deg` (clockwise on screen). */
export function rotate(v: Vec, deg: number): Vec {
  const c = cosDeg(deg);
  const s = sinDeg(deg);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

/** Rotate `v` about `centre` by `deg`. */
export function rotateAround(v: Vec, centre: Vec, deg: number): Vec {
  return add(centre, rotate(sub(v, centre), deg));
}

/**
 * Closest `point` comes to the line segment `a`-`b`.
 *
 * Sampling a curve and measuring to the nearest sample is not the same thing as
 * measuring to the curve: on a straight, a point sitting exactly on the line
 * still reads half a sample spacing away. Measuring to the segments between the
 * samples removes that error, which matters when the answer is meant to be zero.
 */
export function distanceToSegment(point: Vec, a: Vec, b: Vec): number {
  const span = sub(b, a);
  const lengthSquared = dot(span, span);
  if (lengthSquared === 0) return distance(point, a);

  const along = Math.min(Math.max(dot(sub(point, a), span) / lengthSquared, 0), 1);
  return distance(point, add(a, scale(span, along)));
}
