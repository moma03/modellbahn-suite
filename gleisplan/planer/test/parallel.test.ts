import { beforeAll, describe, expect, it } from "vitest";
import { IDENTITY_POSE } from "../src/core/geometry/pose.js";
import { distance } from "../src/core/geometry/vec.js";
import { flexLengthMm, flexRadiusMm } from "../src/core/layout/flex.js";
import { emptyLayout, type Layout } from "../src/core/layout/model.js";
import { appendPiece, placePiece } from "../src/core/layout/operations.js";
import { parallelRun } from "../src/core/layout/parallel.js";
import { openPorts, type PieceLookup } from "../src/core/layout/query.js";
import type { DerivedPiece } from "../src/core/library/derive.js";
import type { Library } from "../src/core/library/loader.js";
import { loadLibraryFromDisk } from "./helpers/load-library.js";

let library: Library;
let lookup: PieceLookup;

beforeAll(() => {
  library = loadLibraryFromDisk();
  lookup = (id) => library.pieces.get(id);
});

function definition(id: string): DerivedPiece {
  const found = library.pieces.get(id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
}

/** Piko's flex: 940 mm of rail that bends to 358 mm. */
const LIMITS = { maxLengthMm: 940, minRadiusMm: 358 };
const SPACING = 61.88;

/** A run laid from one end, as clicking the palette repeatedly lays it. */
function run(ids: readonly string[]): Layout {
  const layout = emptyLayout();
  placePiece(layout, lookup, "p1", definition(ids[0]!), IDENTITY_POSE);

  ids.slice(1).forEach((id, index) => {
    const end = openPorts(layout, lookup).find((port) => port.ref.port === "b");
    appendPiece(layout, lookup, `p${index + 2}`, definition(id), end!);
  });
  return layout;
}

describe("a second road beside the first", () => {
  it("offsets a straight to a straight of the same length", () => {
    const layout = run(["piko-a/55200"]);
    const { pieces } = parallelRun(layout, lookup, ["p1"], SPACING, "right", LIMITS);

    const [only] = pieces;
    expect(pieces).toHaveLength(1);
    // Straight beside straight, one spacing to the right, same length.
    expect(only?.placement.y).toBeCloseTo(SPACING, 6);
    expect(flexLengthMm(only!.flex)).toBeCloseTo(239.07, 6);
    expect(flexRadiusMm(only!.flex)).toBe(Number.POSITIVE_INFINITY);
  });

  it("offsets a curve to the radius one spacing out, exactly", () => {
    const layout = run(["piko-a/55211"]);

    // Piko's own radii step by the track spacing, so R1 offset outwards is R2 to
    // the millimetre. Nothing here knows that - it falls out of the geometry.
    const outward = parallelRun(layout, lookup, ["p1"], SPACING, "left", LIMITS);
    expect(flexRadiusMm(outward.pieces[0]!.flex)).toBeCloseTo(421.88, 6);

    // And the length is the arc length of that bigger radius.
    expect(flexLengthMm(outward.pieces[0]!.flex)).toBeCloseTo(421.88 * 30 * (Math.PI / 180), 6);
  });

  it("refuses the inside of a curve the rail will not take", () => {
    const layout = run(["piko-a/55211"]);

    // R1 less one spacing is 298 mm, tighter than the 358 mm Piko give for their
    // own flex track: it cannot be built, so it is not offered.
    const inward = parallelRun(layout, lookup, ["p1"], SPACING, "right", LIMITS);
    expect(inward.pieces).toEqual([]);
    expect(inward.refused).toEqual([{ uid: "p1", reason: "too-tight" }]);
  });

  it("keeps a whole run joined, piece for piece", () => {
    const layout = run(["piko-a/55200", "piko-a/55211", "piko-a/55211", "piko-a/55200"]);
    const { pieces, refused } = parallelRun(
      layout,
      lookup,
      ["p1", "p2", "p3", "p4"],
      SPACING,
      "left",
      LIMITS,
    );

    expect(refused).toEqual([]);
    expect(pieces).toHaveLength(4);

    // Each one starts where the last one ended, so the parallel road is one road.
    for (const [index, piece] of pieces.entries()) {
      if (index === 0) continue;

      const before = pieces[index - 1]!;
      const ended = {
        x:
          before.placement.x +
          before.flex.to.x * Math.cos((before.placement.angle * Math.PI) / 180) -
          before.flex.to.y * Math.sin((before.placement.angle * Math.PI) / 180),
        y:
          before.placement.y +
          before.flex.to.x * Math.sin((before.placement.angle * Math.PI) / 180) +
          before.flex.to.y * Math.cos((before.placement.angle * Math.PI) / 180),
      };
      expect(distance(ended, piece.placement)).toBeLessThan(0.001);
    }
  });

  it("says so when a piece is not a shape one length of flex can follow", () => {
    // A turnout's diverging road is a single arc and offsets fine; a crossing has
    // two roads and no single parallel, and 940 mm of flex only reaches so far.
    const layout = run(["piko-a/55240"]);
    const { refused } = parallelRun(layout, lookup, ["p1"], SPACING, "right", LIMITS);

    expect(refused).toEqual([]);

    const long = run(["maerklin-c/24188"]);
    const beyond = parallelRun(long, lookup, ["p1"], SPACING, "right", {
      maxLengthMm: 100,
      minRadiusMm: 358,
    });
    expect(beyond.refused).toEqual([{ uid: "p1", reason: "too-long" }]);
  });
});
