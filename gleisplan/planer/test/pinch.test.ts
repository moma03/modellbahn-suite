import { describe, expect, it } from "vitest";
import { type Camera, toScreen, toWorld } from "../src/render/camera.js";
import { isTap, pinchCamera } from "../src/render/pinch.js";

const START: Camera = { x: 100, y: 50, scale: 0.5, rotation: 0 };

describe("pinchCamera", () => {
  it("keeps the point under the fingers' midpoint under the midpoint", () => {
    const from = [
      { x: 100, y: 200 },
      { x: 300, y: 200 },
    ] as const;
    const now = [
      { x: 150, y: 260 },
      { x: 450, y: 260 },
    ] as const;

    const anchor = toWorld(START, { x: 200, y: 200 });
    const moved = pinchCamera(START, from, now);

    const after = toScreen(moved, anchor);
    expect(after.x).toBeCloseTo(300);
    expect(after.y).toBeCloseTo(260);
  });

  it("zooms by the ratio of the finger spread", () => {
    const from = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ] as const;
    const now = [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
    ] as const;

    expect(pinchCamera(START, from, now).scale).toBeCloseTo(1);
  });

  it("is a plain pan when the fingers keep their distance", () => {
    const from = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ] as const;
    const now = [
      { x: 40, y: 20 },
      { x: 140, y: 20 },
    ] as const;

    const moved = pinchCamera(START, from, now);
    expect(moved.scale).toBeCloseTo(START.scale);
    // The content follows the fingers: 40 px right is 80 mm back at half scale.
    expect(moved.x).toBeCloseTo(START.x - 80);
    expect(moved.y).toBeCloseTo(START.y - 40);
  });

  it("stays put for coincident fingers", () => {
    const point = { x: 10, y: 10 };
    expect(pinchCamera(START, [point, point], [point, point])).toEqual(START);
  });
});

describe("isTap", () => {
  it("accepts a finger that stayed put and rejects drifts and pinches", () => {
    const a = { x: 10, y: 10 };
    expect(isTap(a, { x: 13, y: 12 }, false)).toBe(true);
    expect(isTap(a, { x: 20, y: 10 }, false)).toBe(false);
    expect(isTap(a, a, true)).toBe(false);
  });
});
