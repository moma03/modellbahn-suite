import { describe, expect, it } from "vitest";
import {
  type Board,
  boardAreaMm2,
  boardBounds,
  boardEdges,
  ellipsePart,
  isInsideBoard,
  rectangleBoard,
  rectanglePart,
} from "../src/core/layout/board.js";
import { formatArea, formatLength } from "../src/ui/format.js";

describe("baseboard", () => {
  const board = rectangleBoard(2400, 1200);

  it("spans the size it was given", () => {
    const bounds = boardBounds(board);
    expect(bounds).toEqual({ minX: 0, minY: 0, maxX: 2400, maxY: 1200 });
  });

  it("measures each edge", () => {
    // Four edges; which one the union ring happens to start at is not a fact
    // about the board.
    expect(
      boardEdges(board)
        .map((edge) => edge.lengthMm)
        .sort((a, b) => a - b),
    ).toEqual([1200, 1200, 2400, 2400]);
  });

  it("reports area in square metres", () => {
    expect(boardAreaMm2(board)).toBe(2_880_000);
    expect(formatArea(boardAreaMm2(board))).toBe("2.88 m²");
  });

  it("knows what sits on it", () => {
    expect(isInsideBoard(board, { x: 1200, y: 600 })).toBe(true);
    expect(isInsideBoard(board, { x: 2500, y: 600 })).toBe(false);
    expect(isInsideBoard(board, { x: 1200, y: -1 })).toBe(false);
  });

  it("handles an L-shaped board drawn by hand", () => {
    // A shelf around a corner: the inside of the L is outside the board.
    const shelf: Board = {
      parts: [
        {
          kind: "polygon",
          points: [
            { x: 0, y: 0 },
            { x: 2000, y: 0 },
            { x: 2000, y: 600 },
            { x: 800, y: 600 },
            { x: 800, y: 1600 },
            { x: 0, y: 1600 },
          ],
        },
      ],
    };

    expect(isInsideBoard(shelf, { x: 400, y: 1200 })).toBe(true);
    expect(isInsideBoard(shelf, { x: 1500, y: 1200 })).toBe(false);
    expect(boardEdges(shelf)).toHaveLength(6);
  });
});

describe("a baseboard built from several shapes", () => {
  it("makes one L out of two rectangles, with one edge where they meet", () => {
    const board: Board = {
      parts: [rectanglePart(2000, 600), rectanglePart(800, 1600)],
    };

    // The wood is one piece: the seam between the two boards is not an edge.
    expect(isInsideBoard(board, { x: 400, y: 1200 })).toBe(true);
    expect(isInsideBoard(board, { x: 1500, y: 1200 })).toBe(false);
    expect(boardEdges(board)).toHaveLength(6);
  });

  it("counts overlapping boards once", () => {
    const apart: Board = {
      parts: [rectanglePart(1000, 1000), rectanglePart(1000, 1000, { x: 2000, y: 0 })],
    };
    const overlapping: Board = {
      parts: [rectanglePart(1000, 1000), rectanglePart(1000, 1000, { x: 500, y: 0 })],
    };

    expect(boardAreaMm2(apart)).toBeCloseTo(2_000_000, 3);
    // Adding the parts up would say two square metres and send you shopping for
    // plywood you already have.
    expect(boardAreaMm2(overlapping)).toBeCloseTo(1_500_000, 3);
  });

  it("takes a round table as a circle rather than a many-sided guess", () => {
    const table: Board = { parts: [ellipsePart(600, 600, { x: 0, y: 0 })] };

    // Inside and out are answered by the ellipse itself, so the corners of the
    // drawn ring cannot make a point just inside read as outside.
    expect(isInsideBoard(table, { x: 599, y: 0 })).toBe(true);
    expect(isInsideBoard(table, { x: 601, y: 0 })).toBe(false);
    expect(isInsideBoard(table, { x: 430, y: 430 })).toBe(false);

    // Area is the ring's, so it lands just under the true circle.
    expect(boardAreaMm2(table)).toBeGreaterThan(Math.PI * 600 * 600 * 0.99);
    expect(boardAreaMm2(table)).toBeLessThanOrEqual(Math.PI * 600 * 600);
  });
});

describe("length formatting", () => {
  it("scales to the unit a modeller would say out loud", () => {
    expect(formatLength(2400)).toBe("2.40 m");
    expect(formatLength(685)).toBe("68.5 cm");
    expect(formatLength(8)).toBe("8 mm");
  });
});
