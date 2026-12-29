import { beforeAll, describe, expect, it } from "vitest";
import { normalizeSignedDeg } from "../src/core/geometry/angle.js";
import { composePose, type Pose, poseGap } from "../src/core/geometry/pose.js";
import type { Library } from "../src/core/library/loader.js";
import { findConnector } from "../src/core/solve/connector.js";
import { buildSteps, type ConnectorStep } from "../src/core/solve/steps.js";
import { loadLibraryFromDisk } from "./helpers/load-library.js";

let library: Library;
let steps: ConnectorStep[];

beforeAll(() => {
  library = loadLibraryFromDisk();
  steps = buildSteps(library.pieces.values());
});

/** Only straights, to keep some tests to answers that can be worked out by hand. */
function straightsOnly(): ConnectorStep[] {
  return steps.filter((step) => library.pieces.get(step.definitionId)?.piece.kind === "straight");
}

/** Where a run of steps actually ends up, starting from the origin. */
function endOf(plan: readonly ConnectorStep[]): Pose {
  let pose: Pose = { x: 0, y: 0, angle: 0 };
  for (const step of plan) pose = composePose(pose, step.transform);
  return pose;
}

/**
 * The one property that matters: laying the plan really does close the gap.
 * Everything else is a detail of how it was found.
 */
function expectCloses(plan: readonly ConnectorStep[], from: Pose, to: Pose): void {
  const reached = composePose(from, endOf(plan));
  const gap = poseGap(reached, { ...to, angle: to.angle + 180 });

  expect(gap.position).toBeLessThan(0.5);
  expect(gap.angle).toBeLessThan(0.5);
}

describe("closing a gap", () => {
  it("bridges a straight run with one piece", () => {
    // Two ends facing each other, exactly one 188.3 mm straight apart.
    const from: Pose = { x: 0, y: 0, angle: 0 };
    const to: Pose = { x: 188.3, y: 0, angle: 180 };

    const plan = findConnector(from, to, steps);

    expect(plan).not.toBeNull();
    expect(plan!.steps).toHaveLength(1);
    expect(plan!.steps[0]?.definitionId).toBe("maerklin-c/24188");
    expectCloses(plan!.steps, from, to);
  });

  it("makes up an awkward length from several straights", () => {
    // 64.3 + 77.5 + 94.2 = 236 mm, which no single straight provides.
    const from: Pose = { x: 0, y: 0, angle: 0 };
    const to: Pose = { x: 236, y: 0, angle: 180 };

    const plan = findConnector(from, to, straightsOnly(), { maxPieces: 4 });

    expect(plan).not.toBeNull();
    expectCloses(plan!.steps, from, to);
  });

  it("goes round a corner, which needs more than a straight can do", () => {
    // A quarter circle of R1: three 30° curves, ending at right angles.
    const from: Pose = { x: 0, y: 0, angle: 0 };
    const quarter = composePose(
      { x: 0, y: 0, angle: 0 },
      { x: 360 * Math.sin(Math.PI / 2), y: 360 * (1 - Math.cos(Math.PI / 2)), angle: 90 },
    );
    const to: Pose = { ...quarter, angle: quarter.angle + 180 };

    const plan = findConnector(from, to, steps, { maxPieces: 4 });

    expect(plan).not.toBeNull();
    expectCloses(plan!.steps, from, to);
  });

  it("finds a run four pieces deep", () => {
    // Beyond anything a two-piece solver could reach.
    const from: Pose = { x: 0, y: 0, angle: 0 };
    const to: Pose = { x: 188.3 * 2 + 94.2 + 64.3, y: 0, angle: 180 };

    const plan = findConnector(from, to, straightsOnly(), { maxPieces: 5 });

    expect(plan).not.toBeNull();
    expect(plan!.steps.length).toBeGreaterThanOrEqual(3);
    expectCloses(plan!.steps, from, to);
  });

  it("uses as few pieces as it can", () => {
    // 376.6 mm is two 188.3 straights, but also four 94.2s. Two should win.
    const from: Pose = { x: 0, y: 0, angle: 0 };
    const to: Pose = { x: 376.6, y: 0, angle: 180 };

    const plan = findConnector(from, to, straightsOnly(), { maxPieces: 6 });

    expect(plan!.steps).toHaveLength(2);
  });

  it("breaks a tie towards track already owned", () => {
    // 265.85 mm can be made two ways, both two pieces and both inside tolerance:
    // 77.5 + 188.3 = 265.8, or 94.2 + 171.7 = 265.9. Piece count cannot separate
    // them, so what is in the box should.
    const from: Pose = { x: 0, y: 0, angle: 0 };
    const to: Pose = { x: 265.85, y: 0, angle: 180 };

    const plan = findConnector(from, to, straightsOnly(), {
      maxPieces: 2,
      inventory: { "maerklin-c/24077": 5, "maerklin-c/24188": 5 },
    });

    expect(plan).not.toBeNull();
    expect(plan!.toBuy).toBe(0);
    expect(plan!.steps.map((step) => step.definitionId).sort()).toEqual([
      "maerklin-c/24077",
      "maerklin-c/24188",
    ]);
    expectCloses(plan!.steps, from, to);
  });

  it("still takes the shorter run over the one already in the box", () => {
    // One 188.3 straight, or two 94.2s. Fewer pieces means fewer joints, so the
    // single piece wins even though the pair would cost nothing.
    const from: Pose = { x: 0, y: 0, angle: 0 };
    const to: Pose = { x: 188.35, y: 0, angle: 180 };

    const plan = findConnector(from, to, straightsOnly(), {
      maxPieces: 3,
      inventory: { "maerklin-c/24094": 10 },
    });

    expect(plan!.steps).toHaveLength(1);
    expect(plan!.steps[0]?.definitionId).toBe("maerklin-c/24188");
  });

  it("says so when nothing fits", () => {
    // A gap of a third of a millimetre: no combination of real track closes it.
    const from: Pose = { x: 0, y: 0, angle: 0 };
    const to: Pose = { x: 0.33, y: 0, angle: 180 };

    expect(findConnector(from, to, steps, { maxPieces: 3 })).toBeNull();
  });

  it("gives up rather than grinding on an impossible gap", () => {
    const from: Pose = { x: 0, y: 0, angle: 0 };
    const to: Pose = { x: 99_999, y: 12_345, angle: 37 };

    const started = Date.now();
    expect(findConnector(from, to, steps, { maxPieces: 6 })).toBeNull();
    // Reachability pruning should make this near-instant, not a slow crawl.
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("closes a gap that needs a curve and a straight together", () => {
    const from: Pose = { x: 0, y: 0, angle: 0 };
    // One R1 30° curve, then a 188.3 straight along the new heading.
    const afterCurve = { x: 180, y: 360 * (1 - Math.cos(Math.PI / 6)), angle: 30 };
    const end = composePose(afterCurve, { x: 188.3, y: 0, angle: 0 });
    const to: Pose = { ...end, angle: end.angle + 180 };

    const plan = findConnector(from, to, steps, { maxPieces: 3 });

    expect(plan).not.toBeNull();
    expectCloses(plan!.steps, from, to);
  });
});

describe("the moves available", () => {
  it("offers both directions through every route", () => {
    const curve = steps.filter((step) => step.definitionId === "maerklin-c/24130");

    // A curve entered from its far end bends the other way, so it is a
    // genuinely different move rather than the same one twice.
    expect(curve).toHaveLength(2);
    expect(normalizeSignedDeg(curve[0]!.transform.angle)).toBeCloseTo(
      -normalizeSignedDeg(curve[1]!.transform.angle),
      9,
    );
  });

  it("carries the state a turnout route needs", () => {
    const diverging = steps.find(
      (step) => step.definitionId === "maerklin-c/24611" && step.state === "diverging",
    );

    expect(diverging).toBeDefined();
    expect(diverging?.state).toBe("diverging");
  });

  it("reduces a straight to the transform it really is", () => {
    const straight = steps.find((step) => step.definitionId === "maerklin-c/24188");

    expect(straight?.transform.x).toBeCloseTo(188.3, 9);
    expect(straight?.transform.y).toBeCloseTo(0, 9);
    expect(straight?.transform.angle).toBe(0);
  });
});
