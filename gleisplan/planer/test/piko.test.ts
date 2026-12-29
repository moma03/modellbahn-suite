import { beforeAll, describe, expect, it } from "vitest";
import { runChecks } from "../src/core/checks/index.js";
import { arcBow } from "../src/core/geometry/bezier.js";
import { pathLength } from "../src/core/geometry/path.js";
import { IDENTITY_POSE } from "../src/core/geometry/pose.js";
import { type FlexShape, flexFault, flexLimits } from "../src/core/layout/flex.js";
import { emptyLayout } from "../src/core/layout/model.js";
import { appendPiece, placePiece } from "../src/core/layout/operations.js";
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

const pieces = () => [...library.pieces.values()].filter(({ piece }) => piece.system === "piko-a");
const tagged = (tag: string) => pieces().filter(({ piece }) => piece.tags.includes(tag));

/** A length of flex bent evenly round `radius`, as dragging its end produces. */
function bentRound(radius: number, turnDeg: number): FlexShape {
  const turn = turnDeg * (Math.PI / 180);
  return {
    to: { x: radius * Math.sin(turn), y: radius * (1 - Math.cos(turn)), angle: turnDeg },
    bowFrom: arcBow(turnDeg),
    bowTo: arcBow(turnDeg),
  };
}

describe("the Piko A-track library", () => {
  it("carries all three ranges as one system", () => {
    // Wooden sleepers, concrete sleepers and clip-on roadbed are the same track
    // with different sleepers under it: same profile, same geometry, and they
    // join one another, so a plan may mix them without a transition piece.
    expect(tagged("wood").length).toBeGreaterThanOrEqual(20);
    expect(tagged("concrete").length).toBe(3);
    expect(tagged("bedded").length).toBe(16);

    expect(library.systems.get("piko-a")?.currentSystem).toBe("dc-2-rail");
    expect(library.systems.get("piko-a")?.parallelSpacings).toEqual([61.88]);
  });

  it("mixes wooden, concrete and bedded track without complaint", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("piko-a/55200"), IDENTITY_POSE);

    const end = openPorts(layout, lookup).find((port) => port.ref.port === "b");
    appendPiece(layout, lookup, "p2", definition("piko-a/55400"), end!);

    const joints = runChecks(layout, lookup).findings.filter(
      (finding) => finding.rule === "system-joint",
    );
    expect(joints).toEqual([]);
  });

  it("adds up to the 470 mm module Piko builds the system on", () => {
    const length = (id: string) => pathLength(definition(id).piece.paths[0]!.segments);

    expect(length("piko-a/55200") + length("piko-a/55201")).toBeCloseTo(470, 6);
    expect(2 * length("piko-a/55202")).toBeCloseTo(length("piko-a/55200"), 6);
    expect(2 * length("piko-a/55203")).toBeCloseTo(length("piko-a/55201"), 6);
    // The short straight is the parallel spacing, which is what it is for.
    expect(length("piko-a/55205")).toBeCloseTo(61.88, 6);
    expect(length("piko-a/55209")).toBeCloseTo(2 * 470, 6);
  });
});

describe("Piko A-track geometry against Piko's own figures", () => {
  it("puts a turnout and an R9 counter-curve exactly one track spacing across", () => {
    // Piko: the offset a WL and an R9 produce is "exakt 61,88 mm". Nothing here
    // says so - it falls out of the 15 degree arcs, which is the point.
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("piko-a/55220"), IDENTITY_POSE);
    layout.pieces.p1 = { ...layout.pieces.p1!, state: "diverging" };

    const diverging = openPorts(layout, lookup).find((port) => port.ref.port === "c");
    appendPiece(layout, lookup, "p2", definition("piko-a/55219"), diverging!);

    const end = worldPorts(layout, lookup, "p2").b!;
    expect(Math.abs(end.y)).toBeCloseTo(61.88, 1);
    expect(((end.angle % 360) + 360) % 360).toBeCloseTo(0, 6);
  });

  it("crosses two routes one track spacing apart on the 15 degree crossing", () => {
    const ports = definition("piko-a/55240").ports;

    // Two straights meeting at their midpoints: 239,07 * sin(15°) = 61,88 mm.
    expect(Math.abs((ports.d?.y ?? 0) - (ports.c?.y ?? 0))).toBeCloseTo(61.88, 2);
  });

  it("closes a circle out of twelve R1 curves", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("piko-a/55211"), IDENTITY_POSE);

    for (let i = 2; i <= 12; i++) {
      const end = openPorts(layout, lookup).find((port) => port.ref.port === "b");
      appendPiece(layout, lookup, `p${i}`, definition("piko-a/55211"), end!);
    }
    // Twelve pieces per circle, as the catalogue says, so the last end comes
    // back to the first.
    expect(openPorts(layout, lookup)).toHaveLength(0);
  });

  it("takes Piko's own bending limit for the flex track", () => {
    const limits = flexLimits(definition("piko-a/55209").piece)!;
    expect(limits).toEqual({ maxLengthMm: 940, minRadiusMm: 358 });

    // "Unter einem Radius von 358 mm kann es bei größeren Loks und Wagen zu
    // Entgleisungen führen" - so 358 is allowed and tighter is not, and the
    // flex will go tighter than R1 (360), which is the whole point of it.
    expect(flexFault(bentRound(358, 60), limits)).toBeNull();
    expect(flexFault(bentRound(300, 60), limits)).toBe("too-tight");
  });
});
