import { beforeAll, describe, expect, it } from "vitest";
import { IDENTITY_POSE } from "../src/core/geometry/pose.js";
import {
  copyPieces,
  duplicatePieces,
  groupBounds,
  mirrorPieces,
  pastePieces,
  piecesWithin,
  removePieces,
  rotatePieces,
  translatePieces,
} from "../src/core/layout/group.js";
import { emptyLayout, type Layout, nextPieceId } from "../src/core/layout/model.js";
import { appendPiece, placePiece } from "../src/core/layout/operations.js";
import { isPortOpen, openPorts, type PieceLookup, worldPorts } from "../src/core/layout/query.js";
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
  const uids = [nextPieceId(layout)];
  placePiece(layout, lookup, uids[0]!, derived, IDENTITY_POSE);

  for (let i = 1; i < count; i++) {
    const target = openPorts(layout, lookup).at(-1);
    if (!target) throw new Error("no free end");
    const uid = nextPieceId(layout);
    appendPiece(layout, lookup, uid, derived, target);
    uids.push(uid);
  }
  return uids;
}

describe("moving a group", () => {
  it("keeps joints inside the set and drops those crossing out of it", () => {
    const layout = emptyLayout();
    buildChain(layout, "maerklin-c/24188", 4);

    translatePieces(layout, ["p3", "p4"], { x: 0, y: 900 });

    // p3-p4 travel together; the p2-p3 joint had to give way.
    expect(isPortOpen(layout, { piece: "p3", port: "b" })).toBe(false);
    expect(isPortOpen(layout, { piece: "p2", port: "b" })).toBe(true);
    expect(isPortOpen(layout, { piece: "p3", port: "a" })).toBe(true);
  });

  it("rotates about the group's own centre", () => {
    const layout = emptyLayout();
    buildChain(layout, "maerklin-c/24188", 2);
    const before = groupBounds(layout, lookup, ["p1", "p2"]);

    rotatePieces(layout, ["p1", "p2"], { x: 0, y: 0 }, 90);
    const after = groupBounds(layout, lookup, ["p1", "p2"]);

    // A quarter turn about the origin swaps the extents.
    expect(after!.maxY - after!.minY).toBeCloseTo(before!.maxX - before!.minX, 6);
    expect(isPortOpen(layout, { piece: "p1", port: "b" })).toBe(false);
  });
});

describe("mirroring a group", () => {
  it("swaps a handed turnout for its counterpart", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24611"), IDENTITY_POSE);

    mirrorPieces(layout, lookup, ["p1"], 0);

    expect(layout.pieces.p1?.def).toBe("maerklin-c/24612");
  });

  it("reflects a curve without changing the article", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24130"), IDENTITY_POSE);
    const before = worldPorts(layout, lookup, "p1");

    mirrorPieces(layout, lookup, ["p1"], 0);
    const after = worldPorts(layout, lookup, "p1");

    // An arc is achiral: its mirror image is the same arc travelled the other
    // way, so reflecting it needs no new article. Port labels may swap, so
    // compare the set of endpoint positions rather than port names.
    expect(layout.pieces.p1?.def).toBe("maerklin-c/24130");

    const reflected = Object.values(before)
      .map((port) => ({ x: -port.x, y: port.y }))
      .sort((a, b) => a.x - b.x);
    const actual = Object.values(after)
      .map((port) => ({ x: port.x, y: port.y }))
      .sort((a, b) => a.x - b.x);

    expect(actual[0]!.x).toBeCloseTo(reflected[0]!.x, 6);
    expect(actual[0]!.y).toBeCloseTo(reflected[0]!.y, 6);
    expect(actual[1]!.x).toBeCloseTo(reflected[1]!.x, 6);
    expect(actual[1]!.y).toBeCloseTo(reflected[1]!.y, 6);
  });

  it("keeps a mirrored run connected to itself", () => {
    const layout = emptyLayout();
    const uids = buildChain(layout, "maerklin-c/24130", 4);
    expect(openPorts(layout, lookup)).toHaveLength(2);

    mirrorPieces(layout, lookup, uids, 0);

    expect(openPorts(layout, lookup)).toHaveLength(2);
  });
});

describe("copy and paste", () => {
  it("recreates joints between the copies but not to the originals", () => {
    const layout = emptyLayout();
    buildChain(layout, "maerklin-c/24188", 3);

    const copies = duplicatePieces(layout, ["p1", "p2", "p3"], { x: 0, y: 500 });

    expect(copies).toHaveLength(3);
    expect(Object.keys(layout.pieces)).toHaveLength(6);
    // Two runs of three, each with two free ends.
    expect(openPorts(layout, lookup)).toHaveLength(4);
  });

  it("survives the originals being deleted", () => {
    const layout = emptyLayout();
    buildChain(layout, "maerklin-c/24188", 2);

    const clipboard = copyPieces(layout, ["p1", "p2"]);
    removePieces(layout, lookup, ["p1", "p2"]);
    expect(Object.keys(layout.pieces)).toHaveLength(0);

    const pasted = pastePieces(layout, clipboard, { x: 0, y: 0 });

    expect(pasted).toHaveLength(2);
    expect(openPorts(layout, lookup)).toHaveLength(2);
  });

  it("does not fuse a paste dropped straight onto its source", () => {
    const layout = emptyLayout();
    buildChain(layout, "maerklin-c/24188", 1);

    pastePieces(layout, copyPieces(layout, ["p1"]), { x: 0, y: 0 });

    // Same place, but still two independent pieces with all ends free.
    expect(Object.keys(layout.pieces)).toHaveLength(2);
    expect(openPorts(layout, lookup)).toHaveLength(4);
  });
});

describe("marquee selection", () => {
  it("picks the pieces whose footprint the box touches", () => {
    const layout = emptyLayout();
    buildChain(layout, "maerklin-c/24188", 3);

    const first = piecesWithin(layout, lookup, { minX: -10, minY: -30, maxX: 100, maxY: 30 });
    const all = piecesWithin(layout, lookup, { minX: -50, minY: -50, maxX: 600, maxY: 50 });

    expect(first).toEqual(["p1"]);
    expect(all.sort()).toEqual(["p1", "p2", "p3"]);
  });
});
