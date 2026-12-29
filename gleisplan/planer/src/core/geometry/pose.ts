import { angleDelta } from "./angle.js";
import { add, distance, fromAngle, rotate, sub, type Vec } from "./vec.js";

/** A position plus a heading. The rigid transform used for pieces and ports. */
export interface Pose {
  readonly x: number;
  readonly y: number;
  /** Heading in degrees, positive clockwise on screen. */
  readonly angle: number;
}

export const IDENTITY_POSE: Pose = { x: 0, y: 0, angle: 0 };

export function pose(x: number, y: number, angle: number): Pose {
  return { x, y, angle };
}

export function poseAt(point: Vec, angle: number): Pose {
  return { x: point.x, y: point.y, angle };
}

export function posePoint(p: Pose): Vec {
  return { x: p.x, y: p.y };
}

/** Unit vector along the pose's heading. */
export function poseDirection(p: Pose): Vec {
  return fromAngle(p.angle);
}

/** Map a point from `frame`'s local coordinates into the parent frame. */
export function transformPoint(frame: Pose, local: Vec): Vec {
  return add(posePoint(frame), rotate(local, frame.angle));
}

/** Map a pose from `frame`'s local coordinates into the parent frame. */
export function composePose(frame: Pose, local: Pose): Pose {
  const p = transformPoint(frame, { x: local.x, y: local.y });
  return { x: p.x, y: p.y, angle: frame.angle + local.angle };
}

/** The transform that undoes `frame`. */
export function invertPose(frame: Pose): Pose {
  const p = rotate(sub({ x: 0, y: 0 }, posePoint(frame)), -frame.angle);
  return { x: p.x, y: p.y, angle: -frame.angle };
}

/** Express `target` relative to `frame`. */
export function relativePose(frame: Pose, target: Pose): Pose {
  return composePose(invertPose(frame), target);
}

export interface PoseTolerance {
  /** Millimetres. */
  readonly position: number;
  /** Degrees. */
  readonly angle: number;
}

/** Default snapping tolerance; Märklin's own angles are rounded, so exact never happens. */
export const DEFAULT_TOLERANCE: PoseTolerance = { position: 0.5, angle: 0.5 };

export function poseGap(a: Pose, b: Pose): { position: number; angle: number } {
  return {
    position: distance(posePoint(a), posePoint(b)),
    angle: Math.abs(angleDelta(a.angle, b.angle)),
  };
}

export function poseEquals(a: Pose, b: Pose, tol: PoseTolerance = DEFAULT_TOLERANCE): boolean {
  const gap = poseGap(a, b);
  return gap.position <= tol.position && gap.angle <= tol.angle;
}
