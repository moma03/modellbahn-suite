import { describe, expect, it } from "vitest";
import { distance } from "../src/core/geometry/vec.js";
import {
  type Camera,
  DEFAULT_CAMERA,
  fitBounds,
  panBy,
  rotateAt,
  toScreen,
  toWorld,
  visibleBounds,
  zoomAt,
} from "../src/render/camera.js";

const VIEWPORT = { width: 1000, height: 800 };
const TILTED: Camera = { x: 100, y: 50, scale: 0.75, rotation: 30 };

describe("camera", () => {
  it.each([DEFAULT_CAMERA, TILTED])("round-trips a point through screen space", (camera) => {
    const world = { x: 640, y: -220 };
    const back = toWorld(camera, toScreen(camera, world));

    expect(distance(back, world)).toBeLessThan(1e-9);
  });

  it("keeps the point under the cursor still while zooming", () => {
    const cursor = { x: 380, y: 260 };
    const before = toWorld(TILTED, cursor);
    const after = toWorld(zoomAt(TILTED, cursor, 2.4), cursor);

    expect(distance(after, before)).toBeLessThan(1e-9);
  });

  it("keeps the point under the cursor still while turning the view", () => {
    const cursor = { x: 380, y: 260 };
    const before = toWorld(TILTED, cursor);
    const turned = rotateAt(TILTED, cursor, -47);

    expect(turned.rotation).toBeCloseTo(-17, 9);
    expect(distance(toWorld(turned, cursor), before)).toBeLessThan(1e-9);
  });

  it("pans along the screen even when the view is turned", () => {
    // Dragging right must move the content right on screen, whatever angle the
    // board is at - otherwise panning feels like it fights the user.
    const anchor = { x: 200, y: 200 };
    const before = toScreen(TILTED, toWorld(TILTED, anchor));
    const panned = panBy(TILTED, { x: 120, y: -40 });
    const after = toScreen(panned, toWorld(TILTED, anchor));

    expect(after.x - before.x).toBeCloseTo(120, 9);
    expect(after.y - before.y).toBeCloseTo(-40, 9);
  });

  it("covers the whole tilted viewport in its visible bounds", () => {
    const bounds = visibleBounds(TILTED, VIEWPORT);

    for (const corner of [
      { x: 0, y: 0 },
      { x: VIEWPORT.width, y: 0 },
      { x: VIEWPORT.width, y: VIEWPORT.height },
      { x: 0, y: VIEWPORT.height },
    ]) {
      const world = toWorld(TILTED, corner);
      expect(world.x).toBeGreaterThanOrEqual(bounds.minX - 1e-9);
      expect(world.x).toBeLessThanOrEqual(bounds.maxX + 1e-9);
      expect(world.y).toBeGreaterThanOrEqual(bounds.minY - 1e-9);
      expect(world.y).toBeLessThanOrEqual(bounds.maxY + 1e-9);
    }
  });

  it("squares the view up when fitting", () => {
    const camera = fitBounds({ minX: 0, minY: 0, maxX: 2400, maxY: 1200 }, VIEWPORT);

    // Framing something while still tilted would leave you unsure whether the
    // layout or the camera is at an angle.
    expect(camera.rotation).toBe(0);
    expect(distance(toWorld(camera, { x: 500, y: 400 }), { x: 1200, y: 600 })).toBeLessThan(1e-9);
  });
});
