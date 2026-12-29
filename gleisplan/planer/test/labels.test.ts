import { describe, expect, it } from "vitest";
import type { LabelRequest } from "../src/render/labels.js";
import { placeLabels } from "../src/render/labels.js";

const FONT = 11;

function request(uid: string, x: number, y: number, angle = 0): LabelRequest {
  return { uid, text: "24188", at: { x, y, angle }, roadbedWidth: 40 };
}

/** Boxes the labels occupy, using the same glyph estimate the layout uses. */
function boxOf(label: { x: number; y: number; text: string }) {
  const width = label.text.length * FONT * 0.62;
  return {
    minX: label.x - width / 2,
    maxX: label.x + width / 2,
    minY: label.y - FONT / 2,
    maxY: label.y + FONT / 2,
  };
}

function anyOverlap(labels: { x: number; y: number; text: string }[]): boolean {
  for (let i = 0; i < labels.length; i++) {
    for (let j = i + 1; j < labels.length; j++) {
      const a = boxOf(labels[i]!);
      const b = boxOf(labels[j]!);
      if (a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY) return true;
    }
  }
  return false;
}

describe("label placement", () => {
  it("places a lone label clear of its own track", () => {
    const [label] = placeLabels([request("p1", 0, 0)], { fontSizeMm: FONT, obstacles: [] });

    expect(label).toBeDefined();
    // Beside the piece, not on it.
    expect(Math.abs(label!.y)).toBeGreaterThan(20);
  });

  it("keeps parallel tracks' labels off each other", () => {
    // Two tracks 77.5 mm apart - the C-track parallel spacing, and the case
    // where a fixed offset puts one label straight onto the other's.
    const labels = placeLabels(
      [request("p1", 0, 0), request("p2", 0, 77.5), request("p3", 0, 155)],
      { fontSizeMm: FONT, obstacles: [] },
    );

    expect(labels).toHaveLength(3);
    expect(anyOverlap(labels)).toBe(false);
  });

  it("steers a label away from track running past it", () => {
    // Track directly below the piece: the label should go above instead.
    const obstacles = Array.from({ length: 40 }, (_, i) => ({ x: -100 + i * 5, y: 40 }));
    const [label] = placeLabels([request("p1", 0, 0)], { fontSizeMm: FONT, obstacles });

    expect(label).toBeDefined();
    expect(label!.y).toBeLessThan(0);
  });

  it("skips a label rather than stacking it on another", () => {
    // Five pieces heaped on one spot: there is nowhere for them all to go.
    const heap = Array.from({ length: 5 }, (_, i) => request(`p${i}`, 0, 0));
    const labels = placeLabels(heap, { fontSizeMm: FONT, obstacles: [] });

    expect(labels.length).toBeLessThan(heap.length);
    expect(anyOverlap(labels)).toBe(false);
  });

  it("ignores pieces outside the requested box", () => {
    const labels = placeLabels([request("p1", 0, 0), request("p2", 9000, 9000)], {
      fontSizeMm: FONT,
      obstacles: [],
      within: { minX: -500, minY: -500, maxX: 500, maxY: 500 },
    });

    expect(labels.map((label) => label.uid)).toEqual(["p1"]);
  });
});
