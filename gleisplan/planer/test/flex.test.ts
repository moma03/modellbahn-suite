import { beforeAll, describe, expect, it } from "vitest";
import { runChecks } from "../src/core/checks/index.js";
import { arcBow, bezierBetween, bezierSegments } from "../src/core/geometry/bezier.js";
import { pathEnd, pathLength } from "../src/core/geometry/path.js";
import { IDENTITY_POSE } from "../src/core/geometry/pose.js";
import { distance } from "../src/core/geometry/vec.js";
import { parseLayoutFile, toFile } from "../src/core/io/serialise.js";
import {
  defaultFlexShape,
  type FlexShape,
  flexFault,
  flexLengthMm,
  flexLimits,
  flexRadiusMm,
  flexSegments,
  mirrorFlex,
} from "../src/core/layout/flex.js";
import { mirrorPieces } from "../src/core/layout/group.js";
import { emptyLayout, type Layout } from "../src/core/layout/model.js";
import { appendPiece, placePiece } from "../src/core/layout/operations.js";
import {
  openPorts,
  type PieceLookup,
  pieceGeometry,
  worldPorts,
} from "../src/core/layout/query.js";
import type { DerivedPiece } from "../src/core/library/derive.js";
import type { Library } from "../src/core/library/loader.js";
import { loadLibraryFromDisk } from "./helpers/load-library.js";

let library: Library;
let lookup: PieceLookup;

beforeAll(() => {
  library = loadLibraryFromDisk();
  lookup = (id) => library.pieces.get(id);
});

const FLEX = "maerklin-k/2205";

function definition(id: string): DerivedPiece {
  const found = library.pieces.get(id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
}

/**
 * A quarter turn of radius R with its handles set by hand rather than to the
 * circle - the shape a flex takes when both its ends are forced by joints.
 */
function quarter(radius: number): FlexShape {
  return { to: { x: radius, y: radius, angle: 90 }, bowFrom: 0.39, bowTo: 0.39 };
}

/** Exactly what dragging the far end round a curve of `radius` produces. */
function bentRound(radius: number, turnDeg: number): FlexShape {
  const turn = turnDeg * (Math.PI / 180);
  return {
    to: {
      x: radius * Math.sin(turn),
      y: radius * (1 - Math.cos(turn)),
      angle: turnDeg,
    },
    bowFrom: arcBow(turnDeg),
    bowTo: arcBow(turnDeg),
  };
}

describe("the curve a length of flex is bent into", () => {
  it("comes out of the packet straight, and all of it", () => {
    const shape = defaultFlexShape(definition(FLEX).piece)!;

    expect(shape.to).toEqual({ x: 900, y: 0, angle: 0 });
    // One straight, not two hundred straights.
    expect(flexLengthMm(shape)).toBeCloseTo(900, 6);
    expect(flexRadiusMm(shape)).toBe(Number.POSITIVE_INFINITY);
  });

  it("ends exactly where the curve ends, whatever it is bent into", () => {
    for (const shape of [quarter(500), { ...quarter(400), bowTo: 0.8 }, quarter(1200)]) {
      const end = pathEnd(IDENTITY_POSE, bezierSegments(flexCurveOf(shape)));

      // The arcs are cut so that every one lands on the curve it came from, so
      // the rail drawn and the port derived from the shape are the same place.
      expect(distance(end, shape.to)).toBeLessThan(0.01);
      expect(Math.abs(end.angle - shape.to.angle)).toBeLessThan(0.2);
    }
  });

  it("measures the bend it is actually holding", () => {
    // A cubic pulled to 0.39 of the chord sits within a few percent of the
    // circle through the same two ends, which is what bending rail gives you.
    expect(flexRadiusMm(quarter(500))).toBeGreaterThan(470);
    expect(flexRadiusMm(quarter(500))).toBeLessThan(530);

    // Tighter ends are tighter curves, which is the whole point of the number.
    expect(flexRadiusMm(quarter(360))).toBeLessThan(flexRadiusMm(quarter(700)));
  });

  it("bends round a named radius and reads back as exactly that radius", () => {
    // The bug this is here for: a cubic pulled to a fixed third of the chord is
    // not a circle, and a curve meant to be R 360 measured 337 at a 30 degree
    // turn and 152 at 143 - so a flex could never be bent round R1 at all.
    for (const turn of [15, 30, 60, 90, 120, 143]) {
      const shape = bentRound(360, turn);

      expect(flexRadiusMm(shape), `${turn} degrees`).toBeCloseTo(360, 6);
      expect(flexLengthMm(shape), `${turn} degrees`).toBeCloseTo(360 * turn * (Math.PI / 180), 6);
      expect(flexFault(shape, { maxLengthMm: 900, minRadiusMm: 360 })).toBeNull();
    }
  });

  it("lays an even bend as the one arc it really is", () => {
    // Not a hundred little arcs standing in for a curve: the arc itself, so it
    // mates with the catalogue curves either side of it to the millimetre.
    const [only, ...rest] = flexSegments(bentRound(360, 30));

    expect(rest).toEqual([]);
    expect(only && "arc" in only ? only.arc.radius : 0).toBeCloseTo(360, 6);
    expect(only && "arc" in only ? only.arc.sweep : 0).toBeCloseTo(30, 6);
  });

  it("uses more rail the harder it is bent", () => {
    expect(flexLengthMm(quarter(500))).toBeGreaterThan(distance({ x: 0, y: 0 }, quarter(500).to));
  });
});

function flexCurveOf(shape: FlexShape) {
  return bezierBetween(IDENTITY_POSE, shape.to, shape.bowFrom, shape.bowTo);
}

describe("what a length of flex will not do", () => {
  const limits = { maxLengthMm: 900, minRadiusMm: 360 };

  it("cannot be stretched past the length in the packet", () => {
    expect(
      flexFault({ to: { x: 899, y: 0, angle: 0 }, bowFrom: 1 / 3, bowTo: 1 / 3 }, limits),
    ).toBe(null);
    expect(
      flexFault({ to: { x: 950, y: 0, angle: 0 }, bowFrom: 1 / 3, bowTo: 1 / 3 }, limits),
    ).toBe("too-long");
  });

  it("cannot be bent tighter than rail bends", () => {
    expect(flexFault(quarter(500), limits)).toBe(null);
    expect(flexFault(quarter(200), limits)).toBe("too-tight");
  });

  it("says so on a plan that arrives bent too far anyway", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition(FLEX), IDENTITY_POSE);
    layout.pieces.p1 = { ...layout.pieces.p1!, flex: quarter(200) };

    const findings = runChecks(layout, lookup).findings.filter(
      (finding) => finding.rule === "flex-track",
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]?.severity).toBe("error");
    expect(findings[0]?.message).toContain("tighter");
  });
});

describe("flex on the plan", () => {
  function bent(shape: FlexShape): Layout {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition(FLEX), IDENTITY_POSE);
    layout.pieces.p1 = { ...layout.pieces.p1!, flex: shape };
    return layout;
  }

  it("is laid straight, with the packet's limits on it", () => {
    const layout = emptyLayout();
    const placed = placePiece(layout, lookup, "p1", definition(FLEX), IDENTITY_POSE);

    expect(placed.flex?.to.x).toBe(900);
    expect(flexLimits(definition(FLEX).piece)).toEqual({ maxLengthMm: 900, minRadiusMm: 360 });
  });

  it("takes its far end wherever it has been bent to", () => {
    const layout = bent(quarter(500));
    const ports = worldPorts(layout, lookup, "p1");

    expect(ports.b?.x).toBeCloseTo(500, 6);
    expect(ports.b?.y).toBeCloseTo(500, 6);
    expect(ports.b?.angle).toBeCloseTo(90, 6);

    // The library still holds the straight length it came as: bending is a fact
    // about this piece on this plan, not about the article.
    expect(lookup(FLEX)?.ports.b?.x).toBe(900);
  });

  it("draws the curve, not the straight it came as", () => {
    const layout = bent(quarter(500));
    const geometry = pieceGeometry(layout.pieces.p1!, lookup)!;
    const path = geometry.piece.paths[0]!;

    expect(path.segments.length).toBeGreaterThan(10);
    expect(pathLength(path.segments)).toBeCloseTo(flexLengthMm(quarter(500)), 6);
  });

  it("carries its shape through a save and back", () => {
    const layout = bent(quarter(500));
    const reopened = parseLayoutFile(JSON.parse(JSON.stringify(toFile(layout, lookup))));

    expect(reopened.layout.pieces.p1?.flex?.to.angle).toBeCloseTo(90, 6);
    // The embedded definition is the article, not this instance's bend.
    expect(reopened.definitions.get(FLEX)?.piece.paths[0]?.segments).toEqual([{ line: 900 }]);
  });

  it("opens a plan written before there was any flex track", () => {
    const older = parseLayoutFile({
      formatVersion: 5,
      pieces: [
        {
          uid: "p1",
          def: FLEX,
          placement: { x: 0, y: 0, z: 0, angle: 0 },
          state: null,
          address: null,
        },
      ],
      accessories: [],
    });

    expect(older.layout.pieces.p1?.flex).toBeNull();
  });

  it("bends the other way when the run it belongs to is mirrored", () => {
    const layout = bent(quarter(500));
    mirrorPieces(layout, lookup, ["p1"], 0);

    expect(layout.pieces.p1?.flex).toEqual(mirrorFlex(quarter(500)));
    expect(layout.pieces.p1?.flex?.to.angle).toBeCloseTo(-90, 6);
  });
});

describe("flex joined to flex", () => {
  it("hands the next piece the end and the direction the last one bent to", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition(FLEX), IDENTITY_POSE);
    layout.pieces.p1 = { ...layout.pieces.p1!, flex: quarter(500) };

    // Append to the bent end, exactly as clicking that end in the editor does.
    const far = openPorts(layout, lookup).find((port) => port.ref.port === "b");
    appendPiece(layout, lookup, "p2", definition(FLEX), far!);

    const first = worldPorts(layout, lookup, "p1");
    const second = worldPorts(layout, lookup, "p2");

    // The joint is one place, and the two ends face opposite ways there.
    expect(distance(first.b!, second.a!)).toBeLessThan(0.01);
    expect((((first.b!.angle - second.a!.angle) % 360) + 360) % 360).toBeCloseTo(180, 6);

    // And the second one is straight until it is bent in its turn - so a run of
    // flex is a run of pieces, each carrying its own shape.
    expect(layout.pieces.p2?.flex?.to).toEqual({ x: 900, y: 0, angle: 0 });
    expect(second.b?.x).toBeCloseTo(500, 6);
    expect(second.b?.y).toBeCloseTo(1400, 6);
  });

  it("keeps every bend in the run its own", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition(FLEX), IDENTITY_POSE);
    layout.pieces.p1 = { ...layout.pieces.p1!, flex: quarter(500) };

    const far = openPorts(layout, lookup).find((port) => port.ref.port === "b");
    appendPiece(layout, lookup, "p2", definition(FLEX), far!);
    layout.pieces.p2 = { ...layout.pieces.p2!, flex: quarter(600) };

    const first = worldPorts(layout, lookup, "p1");
    const second = worldPorts(layout, lookup, "p2");

    // Bending the second does not move the joint it hangs off.
    expect(distance(first.b!, second.a!)).toBeLessThan(0.01);
    // A quarter turn following a quarter turn comes back on itself: the second
    // leaves the first heading south and finishes heading west.
    expect(((second.b?.angle ?? 0) + 360) % 360).toBeCloseTo(180, 6);
  });
});
