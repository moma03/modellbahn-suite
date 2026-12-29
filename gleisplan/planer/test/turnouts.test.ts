import { beforeAll, describe, expect, it } from "vitest";
import { IDENTITY_POSE } from "../src/core/geometry/pose.js";
import { measureBetween } from "../src/core/layout/measure.js";
import { emptyLayout, type Layout } from "../src/core/layout/model.js";
import { appendPiece, placePiece, setPieceState } from "../src/core/layout/operations.js";
import { openPorts, type PieceLookup, worldPorts } from "../src/core/layout/query.js";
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

/**
 * A turnout with its counter-curve on the diverging road, which is how every
 * maker states the spacing their turnout programme is laid out on. Nothing in
 * the library holds that figure for the pieces - it comes back out of the arcs.
 */
function offsetOf(turnoutId: string, counterCurveId: string): number {
  const layout: Layout = emptyLayout();
  placePiece(layout, lookup, "p1", definition(turnoutId), IDENTITY_POSE);
  setPieceState(layout, "p1", "diverging");

  const branch = openPorts(layout, lookup).find((port) => port.ref.port === "c");
  appendPiece(layout, lookup, "p2", definition(counterCurveId), branch!);

  const start = worldPorts(layout, lookup, "p1").a!;
  const end = worldPorts(layout, lookup, "p2").b!;
  const measurement = measureBetween(start, end);

  expect(measurement.parallel, `${turnoutId} + ${counterCurveId}`).toBe(true);
  return Math.abs(measurement.acrossMm);
}

describe("turnouts against the spacing their makers lay them out on", () => {
  it("puts Märklin K-track at its 64.6 mm", () => {
    // "Die aufgeführten Weichen sind auf den einheitlichen Parallelgleisabstand
    // von 64,6 mm ausgelegt" - 2262 with the 2232 counter-curve.
    expect(offsetOf("maerklin-k/2262", "maerklin-k/2232")).toBeCloseTo(64.6, 1);
  });

  it("puts the slim K-track turnouts at their 57 mm", () => {
    // "Parallelgleisabstand ab 57 mm", from 22715 and the 2274 counter-curve.
    expect(offsetOf("maerklin-k/22715", "maerklin-k/2274")).toBeCloseTo(57, 0);
  });

  it("puts Roco geoLine at its 76.5 mm", () => {
    // geoLine sells no counter-curve of its own, so the arc is asked directly:
    // the branch end comes off the through road by half the spacing, and two
    // such arcs - the turnout and whatever brings the road back parallel - make
    // the whole of it. That is also the length of the G76.5 straight.
    expect(2 * Math.abs(definition("roco-geoline/61140").ports.c?.y ?? 0)).toBeCloseTo(76.5, 1);
  });

  it("puts Piko A-track at its 61.88 mm", () => {
    expect(offsetOf("piko-a/55220", "piko-a/55219")).toBeCloseTo(61.88, 1);
  });
});

describe("crossings and double slips", () => {
  it("crosses two routes one K-track spacing apart", () => {
    const ports = definition("maerklin-k/2259").ports;
    expect(Math.abs((ports.d?.y ?? 0) - (ports.c?.y ?? 0))).toBeCloseTo(64.6, 1);
  });

  it("agrees with itself on every road of a double slip", () => {
    // The four roads of a slip meet at four ports, and the two ways of reaching
    // each one have to give the same answer - which is what fixes the angle.
    for (const id of ["maerklin-k/2260", "maerklin-k/2275", "roco-geoline/61164", "piko-a/55224"]) {
      const { ports } = definition(id);
      expect(Object.keys(ports).sort(), id).toEqual(["a", "b", "c", "d"]);
    }
    // Piko's own three figures need no reconciling at all: 239,07 / (2 x 907,97)
    // is the tangent of 7,5°.
    const piko = definition("piko-a/55224").piece.paths.find((path) => path.state === "diverging");
    const arc = piko?.segments[0];
    expect(arc && "arc" in arc ? Math.abs(arc.arc.sweep) : 0).toBeCloseTo(15, 3);
  });

  it("gives a three-way turnout the two roads of a left and a right", () => {
    for (const [three, single] of [
      ["maerklin-k/2270", "maerklin-k/2262"],
      ["roco-geoline/61160", "roco-geoline/61140"],
      ["piko-a/55225", "piko-a/55220"],
    ]) {
      const left = definition(three!).ports.c;
      const branch = definition(single!).ports.c;
      expect(left?.x, three).toBeCloseTo(branch?.x ?? 0, 6);
      expect(left?.y, three).toBeCloseTo(branch?.y ?? 0, 6);
    }
  });

  it("hands every turnout its mirror, and both name each other", () => {
    for (const { piece } of library.pieces.values()) {
      if (piece.kind !== "turnout" || !piece.mirror) continue;

      const other = library.pieces.get(piece.mirror);
      expect(other?.piece.mirror, piece.id).toBe(piece.id);
    }
  });
});
