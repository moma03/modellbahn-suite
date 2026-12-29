import { beforeAll, describe, expect, it } from "vitest";
import { normalizeSignedDeg, sinDeg } from "../src/core/geometry/angle.js";
import { pathEnd } from "../src/core/geometry/path.js";
import { composePose, IDENTITY_POSE, posePoint } from "../src/core/geometry/pose.js";
import { advanceSegment } from "../src/core/geometry/segment.js";
import { distance } from "../src/core/geometry/vec.js";
import { entryPose } from "../src/core/library/derive.js";
import { formatDiagnostics, type Library } from "../src/core/library/loader.js";
import { loadLibraryFromDisk } from "./helpers/load-library.js";

let library: Library;

beforeAll(() => {
  library = loadLibraryFromDisk();
});

function piece(id: string) {
  const found = library.pieces.get(id);
  if (!found) throw new Error(`missing library piece ${id}`);
  return found;
}

describe("library integrity", () => {
  it("loads without errors", () => {
    const errors = library.diagnostics.filter((d) => d.severity === "error");
    expect(errors, `\n${formatDiagnostics(library.diagnostics)}`).toEqual([]);
  });

  it("records provenance for every piece", () => {
    for (const { piece: definition } of library.pieces.values()) {
      expect(definition.source.length, definition.id).toBeGreaterThan(0);
    }
  });

  it("resolves every piece to a known system", () => {
    for (const { piece: definition } of library.pieces.values()) {
      expect(library.systems.has(definition.system), definition.id).toBe(true);
    }
  });
});

describe("Märklin C-track geometry", () => {
  it("places the straight's exit port at its stated length", () => {
    const port = piece("maerklin-c/24188").ports.b;
    expect(port).toBeDefined();
    expect(port!.x).toBeCloseTo(188.3, 9);
    expect(port!.y).toBeCloseTo(0, 12);
  });

  it("closes a circle from twelve R1 curves", () => {
    const exit = piece("maerklin-c/24130").ports.b;
    expect(exit).toBeDefined();

    let world = IDENTITY_POSE;
    for (let i = 0; i < 12; i++) world = composePose(world, exit!);

    // Märklin sells R1 in packs of six for exactly this reason.
    expect(distance(posePoint(world), { x: 0, y: 0 })).toBeLessThan(1e-9);
  });

  it("reaches the 77.5 mm parallel spacing with a turnout crossover", () => {
    // A crossover is a turnout and its mirror image, so the parallel offset is
    // twice one turnout's lateral throw. Märklin publishes 77.5 mm, which is also
    // R2 - R1. Getting this right is what proves the diverging route is a pure arc.
    const diverging = piece("maerklin-c/24611").ports.c;
    expect(diverging).toBeDefined();

    expect(Math.abs(diverging!.y) * 2).toBeCloseTo(77.5, 1);
  });

  it.each([
    ["maerklin-c/24640", "188.3 mm at 24.3°"],
    ["maerklin-c/24649", "103.3 mm at 48.6°"],
  ])("puts %s's four ends one parallel spacing apart (%s)", (id) => {
    // A crossing exists so two parallel routes can cross. Its length is therefore
    // not a free choice: L * sin(angle) has to come out at the spacing those
    // routes are laid on. Both standard crossings do, from quite different
    // lengths and angles, which is what makes the construction believable.
    const { b, c } = piece(id).ports;
    expect(b).toBeDefined();
    expect(c).toBeDefined();

    expect(Math.abs(2 * c!.y)).toBeCloseTo(77.5, 1);
  });

  it.each([
    ["maerklin-c/24624", "maerklin-c/24640"],
    ["maerklin-c/24720", "maerklin-c/24740"],
  ])("makes %s interchangeable with %s", (slip, crossing) => {
    // A crossing is its double slip with the moving parts left out, so the two
    // must occupy a plan identically. If they drift apart, swapping one for the
    // other silently moves everything downstream of it.
    const a = piece(slip).ports;
    const b = piece(crossing).ports;

    expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort());
    for (const [name, port] of Object.entries(a)) {
      expect(distance(port, b[name]!), name).toBeLessThan(0.01);
      expect(normalizeSignedDeg(port.angle - b[name]!.angle), name).toBeCloseTo(0, 6);
    }
  });

  it("reaches the 64.3 mm parallel spacing with a slim turnout crossover", () => {
    // The same argument, and the reason to believe the slim turnout's branch is
    // R9 = 1114.6 mm / 12.1°. No catalogue page states that radius for 24711,
    // but two slim turnouts facing each other across a 70.8 mm straight land on
    // Märklin's other published spacing - and the 70.8 mm piece has a removable
    // ballast shoulder, which is exactly what a crossover this tight needs.
    //
    // The residual is the same rounding as everywhere else in this range: 64.300
    // mm falls at 12.0929°, and the catalogue prints 12.1, just as the standard
    // turnout's 77.500 mm falls at 24.2965° and is printed 24.3. Two independent
    // pieces of geometry showing the same signature is what makes this an
    // inference worth shipping rather than a guess.
    const branch = piece("maerklin-c/24711").ports.c;
    expect(branch).toBeDefined();

    const spacing = Math.abs(branch!.y) * 2 + 70.8 * sinDeg(12.1);
    expect(Math.abs(spacing - 64.3)).toBeLessThan(0.1);
  });

  it.each([
    ["maerklin-c/24130", "R1"],
    ["maerklin-c/24230", "R2"],
    ["maerklin-c/24330", "R3"],
    ["maerklin-c/24430", "R4"],
    ["maerklin-c/24530", "R5"],
  ])("closes a circle from twelve %s curves (%s)", (id) => {
    // Märklin: "Die gebogenen Gleise sind als Bogen von 30° ausgeführt.
    // 12 Gleise ergeben einen Kreis."
    const exit = piece(id).ports.b;
    expect(exit).toBeDefined();

    let world = IDENTITY_POSE;
    for (let i = 0; i < 12; i++) world = composePose(world, exit!);

    expect(distance(posePoint(world), { x: 0, y: 0 })).toBeLessThan(1e-9);
  });

  it.each([
    ["maerklin-c/24107", 4],
    ["maerklin-c/24115", 2],
  ])("stacks %s into a full 30 degree R1 curve", (id, count) => {
    const part = piece(id).ports.b;
    const whole = piece("maerklin-c/24130").ports.b;

    let stacked = IDENTITY_POSE;
    for (let i = 0; i < count; i++) stacked = composePose(stacked, part!);

    expect(distance(posePoint(stacked), posePoint(whole!))).toBeLessThan(1e-9);
  });

  it("stacks the two turnout-compensation curves into a 30 degree R2 curve", () => {
    // 24.3 + 5.7 = 30. Märklin describes both as divisions of the R2 circle.
    const compensation = piece("maerklin-c/24224").ports.b;
    const short = piece("maerklin-c/24206").ports.b;
    const whole = piece("maerklin-c/24230").ports.b;

    const stacked = composePose(compensation!, short!);
    expect(distance(posePoint(stacked), posePoint(whole!))).toBeLessThan(1e-9);
  });

  it("builds Märklin's published crossover onto the 360 mm grid", () => {
    // From Märklin's own geometry page: a turnout followed by the 24.3°
    // compensation curve steps across to the next track and lands exactly on the
    // 360 mm Streckenraster. Getting both numbers out at once is strong evidence
    // the diverging route really is a pure R2 arc with no lead-in.
    const turnout = piece("maerklin-c/24611");
    const diverging = turnout.piece.paths.find((path) => path.to === "c");
    expect(diverging).toBeDefined();

    const end = pathEnd(entryPose(turnout.ports.a!), [
      ...diverging!.segments,
      { arc: { radius: 437.5, sweep: 24.3 } },
    ]);

    // Allow a tenth of a millimetre: the catalogue's 24.3° is itself rounded.
    // The angle that yields both published figures exactly is 24.2946°, which
    // gives 360.000 mm and 77.500 mm; at 24.3° the run comes out 0.075 mm long.
    // We keep the published value and let the tolerance-based connection model
    // absorb the difference - which is precisely why poses are stored and gaps
    // measured rather than assuming any layout closes exactly.
    expect(Math.abs(Math.abs(end.y) - 77.5)).toBeLessThan(0.1); // parallel spacing
    expect(Math.abs(end.x - 360)).toBeLessThan(0.1); // one unit of the route grid
    expect(normalizeSignedDeg(end.angle)).toBeCloseTo(0, 9); // running parallel again
  });

  it("matches straight lengths to the geometry Märklin builds them from", () => {
    const lengthOf = (article: string) => {
      const segments = piece(`maerklin-c/${article}`).piece.paths[0]?.segments ?? [];
      return segments.reduce((total, segment) => total + ("line" in segment ? segment.line : 0), 0);
    };

    // "77,5 mm (Ergänzung 94,2 mm auf 171,7 mm)"
    expect(lengthOf("24077") + lengthOf("24094")).toBeCloseTo(lengthOf("24172"), 9);
    // Turnout length plus counter-curve length is one 360 mm grid unit.
    expect(lengthOf("24188") + lengthOf("24172")).toBeCloseTo(lengthOf("24360"), 9);
  });

  it("keeps the system's radii and spacings consistent", () => {
    const system = library.systems.get("maerklin-c");
    expect(system).toBeDefined();
    const { radii, parallelSpacings } = system!;

    expect(radii.R2! - radii.R1!).toBeCloseTo(77.5, 9);
    expect(radii.R3! - radii.R2!).toBeCloseTo(77.5, 9);
    expect(radii.R4! - radii.R3!).toBeCloseTo(64.3, 9);
    expect(radii.R5! - radii.R4!).toBeCloseTo(64.3, 9);
    expect(parallelSpacings).toEqual([64.3, 77.5]);
  });

  it("pairs the handed turnouts as mirror images", () => {
    const left = piece("maerklin-c/24611");
    const right = piece("maerklin-c/24612");

    expect(left.piece.mirror).toBe(right.piece.id);
    expect(right.piece.mirror).toBe(left.piece.id);
    expect(left.ports.c!.y).toBeCloseTo(-right.ports.c!.y, 9);
    expect(left.ports.c!.x).toBeCloseTo(right.ports.c!.x, 9);
  });

  it("gives the three-way the same two exits as a left and a right turnout", () => {
    const threeWay = piece("maerklin-c/24630");
    const left = piece("maerklin-c/24611");
    const right = piece("maerklin-c/24612");

    expect(threeWay.ports.c).toEqual(left.ports.c);
    expect(threeWay.ports.d).toEqual(right.ports.c);
  });

  it("completes an R2 curve when the turnout is followed by a 5.7 degree curve", () => {
    // 24.3 + 5.7 = 30, so turnout + 24206 must land exactly where a 24230 does.
    // This is the constraint that pins the diverging geometry to the C-track grid.
    const turnout = piece("maerklin-c/24611");
    const divergingPath = turnout.piece.paths.find((path) => path.to === "c");
    expect(divergingPath).toBeDefined();

    const start = entryPose(turnout.ports.a!);
    const viaTurnout = pathEnd(start, [
      ...divergingPath!.segments,
      { arc: { radius: 437.5, sweep: -5.7 } },
    ]);
    const fullCurve = advanceSegment(start, { arc: { radius: 437.5, sweep: -30 } });

    expect(distance(posePoint(viaTurnout), posePoint(fullCurve))).toBeLessThan(1e-9);
    expect(viaTurnout.angle).toBeCloseTo(fullCurve.angle, 9);
  });
});
