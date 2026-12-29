import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { IDENTITY_POSE } from "../src/core/geometry/pose.js";
import { distance, fromAngle } from "../src/core/geometry/vec.js";
import { emptyLayout, type Layout, nextPieceId } from "../src/core/layout/model.js";
import { appendPiece, placePiece } from "../src/core/layout/operations.js";
import { openPorts, type PieceLookup } from "../src/core/layout/query.js";
import type { DerivedPiece } from "../src/core/library/derive.js";
import type { Library } from "../src/core/library/loader.js";
import { placeCarriage } from "../src/core/sim/carriage.js";
import { nearestTrack } from "../src/core/sim/pickup.js";
import { buildRoute, nearestOnRoute, poseAlongRoute, routeEnd } from "../src/core/sim/route.js";
import { sweepRoute, sweptOutlines } from "../src/core/sim/sweep.js";
import { type Vehicle, VehicleSchema } from "../src/core/sim/vehicle.js";
import { loadLibraryFromDisk } from "./helpers/load-library.js";

let library: Library;
let lookup: PieceLookup;
let stock: Map<string, Vehicle>;

beforeAll(() => {
  library = loadLibraryFromDisk();
  lookup = (id) => library.pieces.get(id);

  const dir = join(process.cwd(), "library", "vehicles");
  stock = new Map(
    readdirSync(dir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => VehicleSchema.parse(JSON.parse(readFileSync(join(dir, name), "utf8"))))
      .map((vehicle) => [vehicle.id, vehicle]),
  );
});

function definition(id: string): DerivedPiece {
  const found = library.pieces.get(id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
}

function vehicle(id: string): Vehicle {
  const found = stock.get(id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
}

function chain(layout: Layout, definitionId: string, count: number): void {
  const derived = definition(definitionId);
  placePiece(layout, lookup, nextPieceId(layout), derived, IDENTITY_POSE);

  for (let i = 1; i < count; i++) {
    const target = openPorts(layout, lookup).at(-1);
    if (!target) throw new Error("no free end");
    appendPiece(layout, lookup, nextPieceId(layout), derived, target);
  }
}

const routeFrom = (layout: Layout) => buildRoute(layout, lookup, { piece: "p1", port: "a" });

describe("following the track", () => {
  it("runs the length of a straight run", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 4);

    const route = routeFrom(layout);
    expect(route.steps).toHaveLength(4);
    expect(route.lengthMm).toBeCloseTo(4 * 188.3, 6);
    expect(route.closed).toBe(false);
  });

  it("knows a circle comes back on itself", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 12);

    const route = routeFrom(layout);
    expect(route.closed).toBe(true);
    expect(route.steps).toHaveLength(12);
  });

  it("takes the road a turnout is actually set to", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24611"), IDENTITY_POSE);
    appendPiece(layout, lookup, "p2", definition("maerklin-c/24188"), {
      ref: { piece: "p1", port: "b" },
      pose: { x: 188.3, y: 0, angle: 0 },
    });

    // Set to "straight", so the route runs through onto the straight beyond.
    const through = buildRoute(layout, lookup, { piece: "p1", port: "a" });
    expect(through.steps.map((step) => step.piece)).toEqual(["p1", "p2"]);

    // Thrown the other way, the same entry leads down the diverging road, which
    // has nothing on it - so the route is one piece long.
    layout.pieces.p1 = { ...layout.pieces.p1!, state: "diverging" };
    const diverging = buildRoute(layout, lookup, { piece: "p1", port: "a" });
    expect(diverging.steps.map((step) => step.piece)).toEqual(["p1"]);
  });

  it("runs behind the vehicle as well as in front of it", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 3);

    // Set down at the joint between the first and second pieces, facing along
    // the run: a train there can be pushed either way, so the route has to cover
    // the track on both sides of it.
    const route = buildRoute(layout, lookup, { piece: "p2", port: "a" });

    expect(route.steps.map((step) => step.piece)).toEqual(["p1", "p2", "p3"]);
    expect(route.startMm).toBeCloseTo(-188.3, 6);
    expect(routeEnd(route)).toBeCloseTo(2 * 188.3, 6);
    // Zero stays where the vehicle was put down, so its position does not jump
    // when the track behind it changes.
    expect(poseAlongRoute(route, 0)!.x).toBeCloseTo(188.3, 6);
  });

  it("opens the road behind the vehicle when a turnout back there is thrown", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24611"), IDENTITY_POSE);
    appendPiece(layout, lookup, "p2", definition("maerklin-c/24188"), {
      ref: { piece: "p1", port: "b" },
      pose: { x: 188.3, y: 0, angle: 0 },
    });

    // The vehicle stands on the straight beyond the turnout, which is set
    // against it. Nothing behind it is reachable, so the route is that piece.
    layout.pieces.p1 = { ...layout.pieces.p1!, state: "diverging" };
    const from = { piece: "p2", port: "a" } as const;
    expect(buildRoute(layout, lookup, from).steps.map((step) => step.piece)).toEqual(["p2"]);

    // Throw it, and the turnout behind is road again - which used to stay a wall,
    // because the route was only ever built in front of the vehicle.
    layout.pieces.p1 = { ...layout.pieces.p1!, state: "straight" };
    const opened = buildRoute(layout, lookup, from);

    expect(opened.steps.map((step) => step.piece)).toEqual(["p1", "p2"]);
    expect(opened.startMm).toBeLessThan(0);
  });
});

describe("putting a vehicle down anywhere on the plan", () => {
  it("finds the nearest track, connected to the vehicle or not", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 2);
    // A siding of its own, 400 mm away and joined to nothing.
    placePiece(layout, lookup, "p9", definition("maerklin-c/24188"), { x: 0, y: 400, angle: 0 });

    const found = nearestTrack(layout, lookup, { x: 90, y: 395 })!;

    expect(found.from.piece).toBe("p9");
    expect(found.atMm).toBeCloseTo(90, 0);
    expect(found.awayMm).toBeLessThan(10);

    // And the route from what it returns starts where it said it would.
    const route = buildRoute(layout, lookup, found.from);
    const pose = poseAlongRoute(route, found.atMm)!;
    expect(distance(pose, { x: 90, y: 400 })).toBeLessThan(1);
  });

  it("will not stand a vehicle on the closed road of a turnout", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24611"), IDENTITY_POSE);
    layout.pieces.p1 = { ...layout.pieces.p1!, state: "straight" };

    // Asked about a point beside the diverging road, the answer is still a place
    // on the road the turnout is set to: a train cannot be on the other one.
    const found = nearestTrack(layout, lookup, { x: 150, y: 40 })!;
    const route = buildRoute(layout, lookup, found.from);
    const pose = poseAlongRoute(route, found.atMm)!;

    expect(Math.abs(pose.y)).toBeLessThan(1);
  });
});

describe("standing a vehicle on the track", () => {
  it("keeps both pivots exactly a pivot spacing apart", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 12);
    const route = routeFrom(layout);
    const coach = vehicle("h0/uic-x-coach");

    // The whole model in one assertion: the body is a rigid chord, so the
    // straight-line distance between the pivots is fixed however the rail bends.
    for (const at of [0, 120, 400, 900, 1500]) {
      const carriage = placeCarriage(route, coach, at);
      expect(carriage).not.toBeNull();
      expect(distance(carriage!.rearPivot, carriage!.frontPivot)).toBeCloseTo(
        coach.pivotSpacingMm,
        6,
      );
    }
  });

  it("needs more rail than chord to span a curve", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 12);
    const coach = vehicle("h0/uic-x-coach");

    const carriage = placeCarriage(routeFrom(layout), coach, 300)!;
    const alongRail = carriage.frontMm - carriage.rearMm;

    // Measuring along the rail instead of across the chord would put the body
    // this much too long - about 6 mm on an R1 curve, which is the whole error.
    expect(alongRail).toBeGreaterThan(coach.pivotSpacingMm);
    expect(alongRail - coach.pivotSpacingMm).toBeGreaterThan(3);
  });

  it("sits square on straight track, with no throw at all", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24360", 4);

    const carriage = placeCarriage(routeFrom(layout), vehicle("h0/uic-x-coach"), 200)!;
    expect(carriage.endThrowMm).toBeLessThan(0.01);
    expect(carriage.centreThrowMm).toBeLessThan(0.01);
  });

  it("throws its ends out and its middle in on a curve", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 12);

    const carriage = placeCarriage(routeFrom(layout), vehicle("h0/uic-x-coach"), 400)!;

    // Both are real and neither is small: this is what fouls platforms and what
    // meets the train on the next track.
    expect(carriage.endThrowMm).toBeGreaterThan(3);
    expect(carriage.centreThrowMm).toBeGreaterThan(3);
  });

  it("throws less the closer its pivots are", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 12);
    const route = routeFrom(layout);

    const long = placeCarriage(route, vehicle("h0/uic-x-coach"), 400)!;
    const short = placeCarriage(route, vehicle("h0/g10-van"), 400)!;

    // Bogie centres decide everything, which is why makers shorten coaches
    // rather than narrow them.
    expect(short.centreThrowMm).toBeLessThan(long.centreThrowMm);
    expect(short.endThrowMm).toBeLessThan(long.endThrowMm);
  });

  it("gains from shortening, as the makers intend", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 12);
    const route = routeFrom(layout);

    const full = placeCarriage(route, vehicle("h0/uic-x-coach"), 400)!;
    const shortened = placeCarriage(route, vehicle("h0/shortened-coach"), 400)!;

    expect(shortened.centreThrowMm).toBeLessThan(full.centreThrowMm);
  });

  it("will not stand a vehicle on track that runs out beneath it", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 1);

    // 188 mm of track under a coach with 218 mm between its bogies.
    expect(placeCarriage(routeFrom(layout), vehicle("h0/uic-x-coach"), 0)).toBeNull();
  });

  it("stands across the seam of a loop like any other piece of track", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 12);
    const route = routeFrom(layout);
    const coach = vehicle("h0/uic-x-coach");

    // The seam is where the route happens to have been cut, not a place on the
    // railway. A coach spanning it is on plain curved track and must read as such.
    const seam = placeCarriage(route, coach, route.lengthMm - 40);
    expect(seam).not.toBeNull();
    expect(distance(seam!.rearPivot, seam!.frontPivot)).toBeCloseTo(coach.pivotSpacingMm, 6);

    const middle = placeCarriage(route, coach, 400)!;
    expect(seam!.endThrowMm).toBeCloseTo(middle.endThrowMm, 3);
    expect(seam!.centreThrowMm).toBeCloseTo(middle.centreThrowMm, 3);
  });

  it("reads no throw at the end of a straight stub", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24360", 2);
    const route = routeFrom(layout);
    const van = vehicle("h0/g10-van");

    // The body hangs past the railhead into thin air. That is overhang, not
    // throw: the track under it is dead straight and must not report a fault.
    const atEnd = placeCarriage(route, van, route.lengthMm - van.pivotSpacingMm)!;
    expect(atEnd.endThrowMm).toBeLessThan(0.01);
  });
});

describe("dragging a vehicle along the track", () => {
  it("finds the point on the rail nearest where you let go", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 12);
    const route = routeFrom(layout);

    for (const at of [0, 275, 900, 2000]) {
      const on = poseAlongRoute(route, at)!;
      // A pointer never lands on the rail, so ask from 20 mm off to the side,
      // where the nearest point is unambiguously the one it was taken from.
      const aside = fromAngle(on.angle + 90, 20);

      expect(nearestOnRoute(route, { x: on.x + aside.x, y: on.y + aside.y })).toBeCloseTo(at, 0);
    }
  });

  it("picks the near pass where the track doubles back on itself", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 12);
    const route = routeFrom(layout);

    // Halfway round the circle is 360 mm across from the start. Asked about a
    // point just outside the far side, a search that walked from 0 would settle
    // on the near side instead; the answer must be the half-way mark.
    const far = poseAlongRoute(route, route.lengthMm / 2)!;
    const nearest = nearestOnRoute(route, { x: far.x, y: far.y });

    expect(nearest).toBeCloseTo(route.lengthMm / 2, 0);
  });
});

describe("the space a vehicle sweeps", () => {
  it("reaches wider than the track it runs on", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 12);
    const route = routeFrom(layout);
    const coach = vehicle("h0/uic-x-coach");

    const outlines = sweptOutlines(route, coach, 50);
    expect(outlines.length).toBeGreaterThan(20);

    // Two points half a circle apart are opposite ends of a diameter, so their
    // midpoint is the centre - no need to know which way the curves bend.
    const start = poseAlongRoute(route, 0)!;
    const opposite = poseAlongRoute(route, route.lengthMm / 2)!;
    const centre = { x: (start.x + opposite.x) / 2, y: (start.y + opposite.y) / 2 };
    const radius = distance(centre, start);

    // Body corners swing outside the rail and the middle cuts inside, so the
    // swept band straddles that radius - which is the whole reason the envelope
    // is drawn rather than the centreline.
    const radii = outlines.flat().map((corner) => distance(centre, corner));
    expect(radius).toBeCloseTo(360, 6);
    expect(Math.max(...radii)).toBeGreaterThan(radius);
    expect(Math.min(...radii)).toBeLessThan(radius);
  });
});

describe("sweeping the whole route", () => {
  it("finds the worst place rather than wherever you happened to stop", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 12);

    const result = sweepRoute(layout, lookup, routeFrom(layout), vehicle("h0/uic-x-coach"));

    expect(result.points.length).toBeGreaterThan(20);
    expect(result.worstEndThrow).not.toBeNull();
    // Uniform curve, so every point is much alike and the worst is representative.
    expect(result.worstEndThrow!.endThrowMm).toBeGreaterThan(3);

    // Every millimetre of a loop is reachable, and one steady radius throws the
    // same amount at every point on it. A spread here means the sweep has found
    // an artefact of where the route was cut rather than anything on the layout.
    expect(result.unreachableMm).toBe(0);
    const throws = result.points.map((point) => point.endThrowMm);
    expect(Math.max(...throws) - Math.min(...throws)).toBeLessThan(0.01);
  });

  it("measures how close the body comes to the next track along", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 4);
    // A second track one C-track parallel spacing away.
    for (let i = 0; i < 4; i++) {
      placePiece(layout, lookup, `q${i}`, definition("maerklin-c/24188"), {
        x: i * 188.3,
        y: 77.5,
        angle: 0,
      });
    }

    const result = sweepRoute(layout, lookup, routeFrom(layout), vehicle("h0/uic-x-coach"));

    // On straight track a 32.5 mm body leaves 77.5/2 - 32.5/2 = 61.25 mm of air
    // from its corner to the other centreline.
    expect(result.worstClearance!.clearanceMm).toBeCloseTo(77.5 - 32.5 / 2, 0);
  });

  it("leaves the coupling faces together on straight track", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24360", 4);

    const result = sweepRoute(layout, lookup, routeFrom(layout), vehicle("h0/uic-x-coach"));
    expect(result.worstBufferOffset!.bufferOffsetMm).toBeLessThan(0.01);
  });

  it("pulls the coupling faces apart where the curves reverse", () => {
    const coach = vehicle("h0/uic-x-coach");

    // A steady curve: every coach leans the same way as the one before it.
    const steady = emptyLayout();
    chain(steady, "maerklin-c/24130", 12);
    const gentle = sweepRoute(steady, lookup, routeFrom(steady), coach);

    // The same twelve curves, but the back six bend the other way. Attaching by
    // the far port is what reverses a curve; flipping pieces already laid would
    // tear them off their neighbours instead.
    const kinked = emptyLayout();
    chain(kinked, "maerklin-c/24130", 6);
    for (let i = 0; i < 6; i++) {
      const target = openPorts(kinked, lookup).at(-1);
      if (!target) throw new Error("no free end");
      appendPiece(kinked, lookup, nextPieceId(kinked), definition("maerklin-c/24130"), target, "b");
    }
    const harsh = sweepRoute(kinked, lookup, routeFrom(kinked), coach);

    // On a steady curve both coaches lean the same way and their faces stay
    // nearly together. Where the curves reverse, one leans left and the other
    // right, and the faces separate - which is what pushes buffers past each
    // other and lifts a wheel.
    expect(harsh.worstBufferOffset!.bufferOffsetMm).toBeGreaterThan(
      gentle.worstBufferOffset!.bufferOffsetMm * 1.5,
    );
  });
});
