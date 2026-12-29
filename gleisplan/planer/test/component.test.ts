import { beforeAll, describe, expect, it } from "vitest";
import { IDENTITY_POSE } from "../src/core/geometry/pose.js";
import { emptyLayout, type Layout, nextPieceId } from "../src/core/layout/model.js";
import { appendPiece, placePiece, removePiece } from "../src/core/layout/operations.js";
import {
  connectedComponent,
  openPorts,
  type PieceLookup,
  pieceAxis,
} from "../src/core/layout/query.js";
import { findDragSnap } from "../src/core/layout/snap.js";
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

function buildChain(layout: Layout, definitionId: string, count: number): string[] {
  const derived = definition(definitionId);
  const first = nextPieceId(layout);
  placePiece(layout, lookup, first, derived, IDENTITY_POSE);
  const uids = [first];

  for (let i = 1; i < count; i++) {
    const target = openPorts(layout, lookup).at(-1);
    if (!target) throw new Error("no free end");
    const uid = nextPieceId(layout);
    appendPiece(layout, lookup, uid, derived, target);
    uids.push(uid);
  }
  return uids;
}

describe("connected component", () => {
  it("gathers a whole run from any piece in it", () => {
    const layout = emptyLayout();
    buildChain(layout, "maerklin-c/24188", 4);

    expect(connectedComponent(layout, "p2")).toEqual(["p1", "p2", "p3", "p4"]);
    expect(connectedComponent(layout, "p4")).toEqual(["p1", "p2", "p3", "p4"]);
  });

  it("keeps separate runs apart", () => {
    const layout = emptyLayout();
    buildChain(layout, "maerklin-c/24188", 3);
    placePiece(layout, lookup, "p9", definition("maerklin-c/24188"), {
      x: 5000,
      y: 5000,
      angle: 0,
    });

    expect(connectedComponent(layout, "p1")).toEqual(["p1", "p2", "p3"]);
    expect(connectedComponent(layout, "p9")).toEqual(["p9"]);
  });

  it("splits when the run is cut in the middle", () => {
    const layout = emptyLayout();
    buildChain(layout, "maerklin-c/24188", 5);

    removePiece(layout, "p3");

    expect(connectedComponent(layout, "p1")).toEqual(["p1", "p2"]);
    expect(connectedComponent(layout, "p5")).toEqual(["p4", "p5"]);
  });

  it("follows a loop all the way round", () => {
    const layout = emptyLayout();
    buildChain(layout, "maerklin-c/24130", 12);

    expect(connectedComponent(layout, "p7")).toHaveLength(12);
  });

  it("is empty for a piece that is not there", () => {
    expect(connectedComponent(emptyLayout(), "nope")).toEqual([]);
  });
});

describe("dragging a whole run", () => {
  it("offers a joint to track outside the run, not inside it", () => {
    const layout = emptyLayout();
    const run = buildChain(layout, "maerklin-c/24188", 3);
    // A loose piece a little past the run's far end.
    placePiece(layout, lookup, "p9", definition("maerklin-c/24188"), {
      x: 3 * 188.3 + 12,
      y: 3,
      angle: 0,
    });

    const snap = findDragSnap(layout, lookup, run, { x: 0, y: 0 });

    expect(snap).not.toBeNull();
    expect(snap!.moving).toEqual({ piece: "p3", port: "b" });
    expect(snap!.target.ref).toEqual({ piece: "p9", port: "a" });
  });

  it("offers nothing when the run is all there is", () => {
    const layout = emptyLayout();
    const run = buildChain(layout, "maerklin-c/24188", 3);

    // Every joint is internal to the moving set, so there is nothing to join to.
    expect(findDragSnap(layout, lookup, run, { x: 20, y: 0 })).toBeNull();
  });
});

describe("piece axis", () => {
  it("runs along a straight", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24188"), { x: 0, y: 0, angle: 40 });

    expect(pieceAxis(layout, lookup, "p1")).toBeCloseTo(40, 9);
  });

  it("takes the chord of a curve, which bisects its two tangents", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24130"), IDENTITY_POSE);

    // A 30° curve entered at 0° leaves at 30°, so its axis is the mean, 15°.
    expect(pieceAxis(layout, lookup, "p1")).toBeCloseTo(15, 6);
  });

  it("follows a turnout's main road, not its branch", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24611"), IDENTITY_POSE);

    // Set to "straight", so the axis is the through route.
    expect(pieceAxis(layout, lookup, "p1")).toBeCloseTo(0, 9);
  });
});
