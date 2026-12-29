import type { Bounds } from "@/core/geometry/bounds";
import { boundsOf } from "@/core/geometry/bounds";
import { rotate, type Vec } from "@/core/geometry/vec";

export type { Bounds };

/**
 * Maps millimetres on the layout to pixels on screen.
 *
 * `x`/`y` are the world point at the viewport's top-left, and `rotation` turns
 * the whole board so a yard built at an angle can be worked on square to the
 * screen. The full mapping is `screen = scale * R(rotation) * (world - origin)`.
 *
 * Keeping the world in real millimetres all the way to the renderer is what
 * makes 1:1 printing a matter of fixing `scale`.
 */
export interface Camera {
  readonly x: number;
  readonly y: number;
  /** Pixels per millimetre. */
  readonly scale: number;
  /** Degrees; positive turns the board clockwise on screen. */
  readonly rotation: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * Edges of the viewport that something is floating over, in pixels.
 *
 * The board runs under the whole window, panels and all, so "the middle of the
 * screen" and "the middle of what you can see" are different points whenever a
 * panel is open. Framing, zooming and turning all want the second one: fitting a
 * plan to the centre of the window would post half of it behind the library.
 */
export interface Insets {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

export const NO_INSETS: Insets = { left: 0, right: 0, top: 0, bottom: 0 };

/** Middle of the clear part of the viewport. */
export function visibleCentre(size: Size, insets: Insets = NO_INSETS): Vec {
  return {
    x: (insets.left + (size.width - insets.right)) / 2,
    y: (insets.top + (size.height - insets.bottom)) / 2,
  };
}

/** Roughly a 20 m hall down to twice life size. */
export const MIN_SCALE = 0.03;
export const MAX_SCALE = 6;

export const DEFAULT_CAMERA: Camera = { x: -200, y: -200, scale: 0.5, rotation: 0 };

export function clampScale(scale: number): number {
  return Math.min(Math.max(scale, MIN_SCALE), MAX_SCALE);
}

export function toScreen(camera: Camera, world: Vec): Vec {
  const relative = rotate({ x: world.x - camera.x, y: world.y - camera.y }, camera.rotation);
  return { x: relative.x * camera.scale, y: relative.y * camera.scale };
}

export function toWorld(camera: Camera, screen: Vec): Vec {
  const unrotated = rotate(
    { x: screen.x / camera.scale, y: screen.y / camera.scale },
    -camera.rotation,
  );
  return { x: unrotated.x + camera.x, y: unrotated.y + camera.y };
}

/** Drag the world with the pointer: the content follows the cursor. */
export function panBy(camera: Camera, screenDelta: Vec): Camera {
  const world = rotate(
    { x: screenDelta.x / camera.scale, y: screenDelta.y / camera.scale },
    -camera.rotation,
  );
  return { ...camera, x: camera.x - world.x, y: camera.y - world.y };
}

/** Zoom while pinning whatever is under `screenPoint` in place. */
export function zoomAt(camera: Camera, screenPoint: Vec, factor: number): Camera {
  const anchor = toWorld(camera, screenPoint);
  const zoomed = { ...camera, scale: clampScale(camera.scale * factor) };

  return recentreOn(zoomed, anchor, screenPoint);
}

/** Turn the board while keeping whatever is under `screenPoint` in place. */
export function rotateAt(camera: Camera, screenPoint: Vec, degrees: number): Camera {
  const anchor = toWorld(camera, screenPoint);
  const turned = { ...camera, rotation: camera.rotation + degrees };

  return recentreOn(turned, anchor, screenPoint);
}

/** Shift the origin so `world` lands exactly on `screenPoint`. */
function recentreOn(camera: Camera, world: Vec, screenPoint: Vec): Camera {
  const offset = rotate(
    { x: screenPoint.x / camera.scale, y: screenPoint.y / camera.scale },
    -camera.rotation,
  );
  return { ...camera, x: world.x - offset.x, y: world.y - offset.y };
}

/**
 * Axis-aligned world box covering the viewport. Under rotation the visible
 * region is a tilted rectangle, so this is its bounding box - a little generous,
 * which is exactly what callers drawing a grid over it want.
 */
export function visibleBounds(camera: Camera, size: Size): Bounds {
  const corners = [
    toWorld(camera, { x: 0, y: 0 }),
    toWorld(camera, { x: size.width, y: 0 }),
    toWorld(camera, { x: size.width, y: size.height }),
    toWorld(camera, { x: 0, y: size.height }),
  ];
  return boundsOf(corners) ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
}

/** World point at the middle of what the user can actually see. */
export function centreOf(camera: Camera, size: Size, insets?: Insets): Vec {
  return toWorld(camera, visibleCentre(size, insets));
}

/** Camera that frames `bounds` in the clear part of the viewport, with a margin in pixels. */
export function fitBounds(
  bounds: Bounds,
  size: Size,
  options: { margin?: number; insets?: Insets } = {},
): Camera {
  const margin = options.margin ?? 48;
  const insets = options.insets ?? NO_INSETS;

  const width = Math.max(bounds.maxX - bounds.minX, 1);
  const height = Math.max(bounds.maxY - bounds.minY, 1);

  // Room left over once the floating chrome has had its share. Floored well
  // above zero: a window narrower than its own panels should still fit
  // something, rather than divide its way to an unusable scale.
  const clearWidth = Math.max(size.width - insets.left - insets.right - margin * 2, 120);
  const clearHeight = Math.max(size.height - insets.top - insets.bottom - margin * 2, 120);

  const scale = clampScale(Math.min(clearWidth / width, clearHeight / height));

  // Fitting squares the view up: framing something while it is tilted would
  // leave the user unsure whether the layout or the camera is at an angle.
  const centre = { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 };
  return recentreOn({ x: 0, y: 0, scale, rotation: 0 }, centre, visibleCentre(size, insets));
}

/** SVG transform for the world group: translate, then rotate, then scale. */
export function svgTransform(camera: Camera): string {
  return `scale(${camera.scale}) rotate(${camera.rotation}) translate(${-camera.x} ${-camera.y})`;
}
