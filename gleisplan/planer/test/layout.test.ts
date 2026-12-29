import { beforeAll, describe, expect, it } from "vitest";
import { IDENTITY_POSE } from "../src/core/geometry/pose.js";
import { rotatePieces, translatePieces } from "../src/core/layout/group.js";
import { measureBetween } from "../src/core/layout/measure.js";
import { emptyLayout, type Layout, nextPieceId, portKey } from "../src/core/layout/model.js";
import {
  appendPiece,
  autoLink,
  flipPiece,
  linkPorts,
  movePieceTo,
  placePiece,
  removePiece,
  setPieceState,
  snapPieceToPort,
  unlinkPort,
} from "../src/core/layout/operations.js";
import { isPortOpen, openPorts, type PieceLookup, worldPorts } from "../src/core/layout/query.js";
import { findDragSnap, linkGap } from "../src/core/layout/snap.js";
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

/** Builds a chain by repeatedly appending to whichever port is still free. */
function buildChain(layout: Layout, definitionId: string, count: number): void {
  const derived = definition(definitionId);
  placePiece(layout, lookup, nextPieceId(layout), derived, IDENTITY_POSE);

  for (let i = 1; i < count; i++) {
    const free = openPorts(layout, lookup);
    const target = free.at(-1);
    if (!target) throw new Error("chain has no free end");
    appendPiece(layout, lookup, nextPieceId(layout), derived, target);
  }
}

describe("placement", () => {
  it("joins a piece to an open port facing the opposite way", () => {
    const layout = emptyLayout();
    const straight = definition("maerklin-c/24188");

    placePiece(layout, lookup, "p1", straight, IDENTITY_POSE);
    const free = openPorts(layout, lookup).find((port) => port.ref.port === "b");
    expect(free).toBeDefined();

    appendPiece(layout, lookup, "p2", straight, free!);

    // Two 188.3 mm straights end to end reach 376.6 mm, still pointing along +x.
    const end = worldPorts(layout, lookup, "p2").b;
    expect(end).toBeDefined();
    expect(end!.x).toBeCloseTo(376.6, 9);
    expect(end!.y).toBeCloseTo(0, 9);
    expect(end!.angle).toBe(0);
  });

  it("records the connection from both sides", () => {
    const layout = emptyLayout();
    const straight = definition("maerklin-c/24188");
    placePiece(layout, lookup, "p1", straight, IDENTITY_POSE);
    appendPiece(layout, lookup, "p2", straight, openPorts(layout, lookup).at(-1)!);

    expect(layout.links[portKey({ piece: "p1", port: "b" })]).toEqual({ piece: "p2", port: "a" });
    expect(layout.links[portKey({ piece: "p2", port: "a" })]).toEqual({ piece: "p1", port: "b" });
    expect(isPortOpen(layout, { piece: "p1", port: "b" })).toBe(false);
  });
});

describe("auto-linking", () => {
  it("closes a circle of twelve R1 curves without being told to", () => {
    const layout = emptyLayout();
    buildChain(layout, "maerklin-c/24130", 12);

    expect(Object.keys(layout.pieces)).toHaveLength(12);
    // Every port is taken: the last curve met the first one on its own.
    expect(openPorts(layout, lookup)).toEqual([]);
  });

  it("leaves the circle's closing joint effectively gapless", () => {
    const layout = emptyLayout();
    buildChain(layout, "maerklin-c/24130", 12);

    const gap = linkGap(layout, lookup, { piece: "p12", port: "b" });
    expect(gap).not.toBeNull();
    expect(gap!.position).toBeLessThan(1e-9);
    expect(gap!.angle).toBeLessThan(1e-9);
  });

  it("does not close a circle one curve short", () => {
    const layout = emptyLayout();
    buildChain(layout, "maerklin-c/24130", 11);

    expect(openPorts(layout, lookup)).toHaveLength(2);
  });
});

describe("removal", () => {
  it("frees the ports of whatever it was joined to", () => {
    const layout = emptyLayout();
    buildChain(layout, "maerklin-c/24188", 3);
    expect(openPorts(layout, lookup)).toHaveLength(2);

    removePiece(layout, "p2");

    expect(layout.pieces.p2).toBeUndefined();
    expect(openPorts(layout, lookup)).toHaveLength(4);
    expect(isPortOpen(layout, { piece: "p1", port: "b" })).toBe(true);
    expect(isPortOpen(layout, { piece: "p3", port: "a" })).toBe(true);
  });

  it("drops both directions of a link when a port is unlinked", () => {
    const layout = emptyLayout();
    buildChain(layout, "maerklin-c/24188", 2);

    unlinkPort(layout, { piece: "p1", port: "b" });

    expect(isPortOpen(layout, { piece: "p1", port: "b" })).toBe(true);
    expect(isPortOpen(layout, { piece: "p2", port: "a" })).toBe(true);
  });

  it("replaces an existing link when a port is relinked", () => {
    const layout = emptyLayout();
    buildChain(layout, "maerklin-c/24188", 3);

    linkPorts(layout, { piece: "p1", port: "b" }, { piece: "p3", port: "b" });

    expect(layout.links[portKey({ piece: "p2", port: "a" })]).toBeUndefined();
    expect(layout.links[portKey({ piece: "p1", port: "b" })]).toEqual({ piece: "p3", port: "b" });
  });
});

describe("flipping", () => {
  it("swaps a handed turnout for its counterpart", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24611"), IDENTITY_POSE);

    flipPiece(layout, lookup, "p1");

    // A left turnout entered from either end is still a left turnout, so turning
    // one round has to reach for the right-hand article.
    expect(layout.pieces.p1?.def).toBe("maerklin-c/24612");
    expect(worldPorts(layout, lookup, "p1").c?.y).toBeGreaterThan(0);
  });

  it("turns a curve the other way without changing the article", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24130"), IDENTITY_POSE);
    const before = worldPorts(layout, lookup, "p1");

    flipPiece(layout, lookup, "p1");
    const after = worldPorts(layout, lookup, "p1");

    // Same product: a curve travelled from its far end already curves the other
    // way, so this is a re-anchor rather than a reflection.
    expect(layout.pieces.p1?.def).toBe("maerklin-c/24130");
    expect(after.b?.x).toBeCloseTo(before.a!.x, 9);
    expect(after.b?.y).toBeCloseTo(before.a!.y, 9);
    expect(after.a?.y).toBeCloseTo(-before.b!.y, 9);
  });

  it("stays joined to its neighbour when turned round", () => {
    const layout = emptyLayout();
    buildChain(layout, "maerklin-c/24130", 2);
    expect(openPorts(layout, lookup)).toHaveLength(2);

    flipPiece(layout, lookup, "p2");

    // The joint it already had is the pivot, so flipping must not tear it off.
    expect(openPorts(layout, lookup)).toHaveLength(2);
    expect(isPortOpen(layout, { piece: "p1", port: "b" })).toBe(false);
  });

  it("returns to where it started after two flips", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24130"), IDENTITY_POSE);
    const before = layout.pieces.p1?.placement;

    flipPiece(layout, lookup, "p1");
    flipPiece(layout, lookup, "p1");

    expect(layout.pieces.p1?.placement.x).toBeCloseTo(before!.x, 9);
    expect(layout.pieces.p1?.placement.y).toBeCloseTo(before!.y, 9);
  });
});

describe("moving and snapping", () => {
  it("detaches a piece dragged away from its neighbour", () => {
    const layout = emptyLayout();
    buildChain(layout, "maerklin-c/24188", 2);

    movePieceTo(layout, lookup, "p2", { x: 1000, y: 1000 });

    expect(openPorts(layout, lookup)).toHaveLength(4);
    expect(isPortOpen(layout, { piece: "p1", port: "b" })).toBe(true);
  });

  it("rejoins a piece dragged back onto an open end", () => {
    const layout = emptyLayout();
    buildChain(layout, "maerklin-c/24188", 2);
    const placement = layout.pieces.p2!.placement;

    movePieceTo(layout, lookup, "p2", { x: 1000, y: 1000 });
    movePieceTo(layout, lookup, "p2", { x: placement.x, y: placement.y });

    expect(openPorts(layout, lookup)).toHaveLength(2);
  });

  it("sends a loose piece to a chosen open port", () => {
    const layout = emptyLayout();
    const straight = definition("maerklin-c/24188");
    placePiece(layout, lookup, "p1", straight, IDENTITY_POSE);
    placePiece(layout, lookup, "p2", straight, { x: 2000, y: 900, angle: 40 });
    expect(openPorts(layout, lookup)).toHaveLength(4);

    const target = openPorts(layout, lookup).find(
      (port) => port.ref.piece === "p1" && port.ref.port === "b",
    );
    snapPieceToPort(layout, lookup, "p2", target!);

    expect(openPorts(layout, lookup)).toHaveLength(2);
    expect(worldPorts(layout, lookup, "p2").b?.x).toBeCloseTo(376.6, 9);
  });

  it("joins two turnouts by the exits it was told to, not their entries", () => {
    const layout = emptyLayout();
    const left = definition("maerklin-c/24611");
    placePiece(layout, lookup, "p1", left, IDENTITY_POSE);
    placePiece(layout, lookup, "p2", left, { x: 1500, y: 900, angle: 20 });

    const divergingOfP1 = openPorts(layout, lookup).find(
      (port) => port.ref.piece === "p1" && port.ref.port === "c",
    );
    // Join p2's diverging exit to p1's diverging exit.
    snapPieceToPort(layout, lookup, "p2", divergingOfP1!, "c");

    expect(isPortOpen(layout, { piece: "p1", port: "c" })).toBe(false);
    expect(isPortOpen(layout, { piece: "p2", port: "c" })).toBe(false);
    // The entries stay free - joining by the exits must not consume them.
    expect(isPortOpen(layout, { piece: "p2", port: "a" })).toBe(true);
  });

  it("falls back to the entry when no attach port is named", () => {
    const layout = emptyLayout();
    const left = definition("maerklin-c/24611");
    placePiece(layout, lookup, "p1", left, IDENTITY_POSE);
    placePiece(layout, lookup, "p2", left, { x: 1500, y: 900, angle: 20 });

    const divergingOfP1 = openPorts(layout, lookup).find(
      (port) => port.ref.piece === "p1" && port.ref.port === "c",
    );
    snapPieceToPort(layout, lookup, "p2", divergingOfP1!);

    expect(isPortOpen(layout, { piece: "p2", port: "a" })).toBe(false);
    expect(isPortOpen(layout, { piece: "p2", port: "c" })).toBe(true);
  });

  it("ignores a request to snap a piece onto itself", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24188"), IDENTITY_POSE);
    const before = layout.pieces.p1?.placement;

    const own = openPorts(layout, lookup)[0]!;
    snapPieceToPort(layout, lookup, "p1", own);

    expect(layout.pieces.p1?.placement).toEqual(before);
  });
});

describe("drag snapping", () => {
  it("offers a joint from further away than a connection tolerates", () => {
    const layout = emptyLayout();
    const straight = definition("maerklin-c/24188");
    placePiece(layout, lookup, "p1", straight, IDENTITY_POSE);
    // Aligned, but 8 mm short of touching - far too far to link outright.
    placePiece(layout, lookup, "p2", straight, { x: 196.3, y: 0, angle: 0 });
    expect(openPorts(layout, lookup)).toHaveLength(4);

    const snap = findDragSnap(layout, lookup, ["p2"], { x: 0, y: 0 });

    expect(snap).not.toBeNull();
    expect(snap!.moving).toEqual({ piece: "p2", port: "a" });
    expect(snap!.target.ref).toEqual({ piece: "p1", port: "b" });
    // Applying the correction closes the gap exactly.
    expect(snap!.correction.x).toBeCloseTo(-8, 9);
  });

  it("offers to turn a piece that is close to lining up", () => {
    const layout = emptyLayout();
    const straight = definition("maerklin-c/24188");
    placePiece(layout, lookup, "p1", straight, IDENTITY_POSE);
    // Near the end but sitting 20 degrees off: within reach if it swings round.
    placePiece(layout, lookup, "p2", straight, { x: 196.3, y: 4, angle: 20 });

    const snap = findDragSnap(layout, lookup, ["p2"], { x: 0, y: 0 });

    expect(snap).not.toBeNull();
    expect(snap!.rotation).toBeCloseTo(-20, 6);
  });

  it("puts the joint exactly together once the offered move is applied", () => {
    const layout = emptyLayout();
    const straight = definition("maerklin-c/24188");
    placePiece(layout, lookup, "p1", straight, IDENTITY_POSE);
    placePiece(layout, lookup, "p2", straight, { x: 196.3, y: 4, angle: 20 });

    const snap = findDragSnap(layout, lookup, ["p2"], { x: 0, y: 0 })!;
    rotatePieces(layout, ["p2"], snap.pivot, snap.rotation);
    translatePieces(layout, ["p2"], snap.correction);
    autoLink(layout, lookup, "p2");

    // A real connection, not something that merely looks aligned.
    expect(isPortOpen(layout, { piece: "p1", port: "b" })).toBe(false);
    expect(worldPorts(layout, lookup, "p2").b?.x).toBeCloseTo(376.6, 6);
    expect(worldPorts(layout, lookup, "p2").b?.y).toBeCloseTo(0, 6);
  });

  it("refuses a joint that is beyond turning into place", () => {
    const layout = emptyLayout();
    const straight = definition("maerklin-c/24188");
    placePiece(layout, lookup, "p1", straight, IDENTITY_POSE);
    // 60 degrees out: past the point where snapping would be a guess.
    placePiece(layout, lookup, "p2", straight, { x: 196.3, y: 0, angle: 60 });

    expect(findDragSnap(layout, lookup, ["p2"], { x: 0, y: 0 })).toBeNull();
  });

  it("ignores ends inside the moving group", () => {
    const layout = emptyLayout();
    buildChain(layout, "maerklin-c/24188", 2);

    // Both pieces travel together, so their shared joint is not a candidate and
    // there is nothing left on the board to snap to.
    expect(findDragSnap(layout, lookup, ["p1", "p2"], { x: 5, y: 0 })).toBeNull();
  });

  it("picks the nearest of several candidates", () => {
    const layout = emptyLayout();
    const straight = definition("maerklin-c/24188");
    placePiece(layout, lookup, "p1", straight, IDENTITY_POSE);
    placePiece(layout, lookup, "p2", straight, { x: 600, y: 0, angle: 0 });
    placePiece(layout, lookup, "p3", straight, { x: 194.3, y: 0, angle: 0 });

    const snap = findDragSnap(layout, lookup, ["p3"], { x: 0, y: 0 });
    expect(snap!.target.ref).toEqual({ piece: "p1", port: "b" });
    expect(snap!.distance).toBeCloseTo(6, 9);
  });
});

describe("piece ids", () => {
  it("keeps numbering upward as pieces come and go", () => {
    const layout = emptyLayout();
    buildChain(layout, "maerklin-c/24188", 3);
    expect(nextPieceId(layout)).toBe("p4");

    removePiece(layout, "p3");
    expect(nextPieceId(layout)).toBe("p3");
  });
});

describe("measuring between two ends", () => {
  it("reads the parallel spacing off a crossover", () => {
    // A turnout thrown to its branch, then its matching curve back: the classic
    // way onto a parallel track. The two ends should end up facing the same way,
    // 77.5 mm apart - Märklin's spacing, and the number this exists to confirm.
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24611"), IDENTITY_POSE);
    setPieceState(layout, "p1", "diverging");

    const branch = openPorts(layout, lookup).find((port) => port.ref.port === "c");
    if (!branch) throw new Error("no branch");
    appendPiece(layout, lookup, "p2", definition("maerklin-c/24224"), branch);

    const straightEnd = worldPorts(layout, lookup, "p1").b;
    const branchEnd = worldPorts(layout, lookup, "p2").b;
    if (!straightEnd || !branchEnd) throw new Error("missing ends");

    const measured = measureBetween(straightEnd, branchEnd);
    expect(measured.parallel).toBe(true);
    expect(Math.abs(measured.acrossMm)).toBeCloseTo(77.5, 1);
  });

  it("tells a whisker out of parallel from parallel", () => {
    const dead = measureBetween({ x: 0, y: 0, angle: 0 }, { x: 200, y: 77.5, angle: 0 });
    expect(dead.parallel).toBe(true);
    expect(dead.acrossMm).toBeCloseTo(77.5, 9);
    expect(dead.alongMm).toBeCloseTo(200, 9);

    // Half a degree is invisible on a plan and ruinous over three metres.
    const askew = measureBetween({ x: 0, y: 0, angle: 0 }, { x: 200, y: 77.5, angle: 0.5 });
    expect(askew.parallel).toBe(false);
    expect(askew.angleDeg).toBeCloseTo(0.5, 9);
  });

  it("counts ends looking at each other as parallel too", () => {
    // Parallel is about the line, not the direction. Two ends across a gap are
    // as parallel as two leaving a junction side by side.
    const facing = measureBetween({ x: 0, y: 0, angle: 0 }, { x: 300, y: 64.3, angle: 180 });
    expect(facing.parallel).toBe(true);
    expect(facing.acrossMm).toBeCloseTo(64.3, 9);
  });

  it("measures sideways in the first end's own frame", () => {
    // Turn the whole question 90 degrees and the answer must not change.
    const turned = measureBetween({ x: 0, y: 0, angle: 90 }, { x: -77.5, y: 200, angle: 90 });
    expect(turned.parallel).toBe(true);
    expect(turned.acrossMm).toBeCloseTo(77.5, 9);
    expect(turned.alongMm).toBeCloseTo(200, 9);
  });
});
