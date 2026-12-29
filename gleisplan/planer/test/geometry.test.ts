import { describe, expect, it } from "vitest";
import { cosDeg, sinDeg } from "../src/core/geometry/angle.js";
import {
  minimumRadius,
  pathEnd,
  pathLength,
  poseAlongPath,
  reversePath,
  samplePath,
} from "../src/core/geometry/path.js";
import { composePose, IDENTITY_POSE, posePoint } from "../src/core/geometry/pose.js";
import {
  advanceSegment,
  arcCentre,
  type Segment,
  segmentLength,
} from "../src/core/geometry/segment.js";
import { distance } from "../src/core/geometry/vec.js";

const R1: Segment = { arc: { radius: 360, sweep: 30 } };

describe("angles", () => {
  it("is exact at multiples of 90 degrees", () => {
    expect(sinDeg(180)).toBe(0);
    expect(cosDeg(90)).toBe(0);
    expect(sinDeg(-90)).toBe(-1);
    expect(cosDeg(360)).toBe(1);
  });
});

describe("segments", () => {
  it("advances a straight along its heading", () => {
    const end = advanceSegment({ x: 10, y: 5, angle: 90 }, { line: 100 });
    expect(end.x).toBeCloseTo(10, 10);
    expect(end.y).toBeCloseTo(105, 10);
    expect(end.angle).toBe(90);
  });

  it("advances an arc to the closed-form endpoint", () => {
    const end = advanceSegment(IDENTITY_POSE, R1);
    // x = R sin(a), y = R (1 - cos(a)) for a right-hand turn from the origin.
    expect(end.x).toBeCloseTo(360 * Math.sin(Math.PI / 6), 9);
    expect(end.y).toBeCloseTo(360 * (1 - Math.cos(Math.PI / 6)), 9);
    expect(end.angle).toBe(30);
  });

  it("mirrors the arc when the sweep is negative", () => {
    const right = advanceSegment(IDENTITY_POSE, R1);
    const left = advanceSegment(IDENTITY_POSE, { arc: { radius: 360, sweep: -30 } });
    expect(left.x).toBeCloseTo(right.x, 12);
    expect(left.y).toBeCloseTo(-right.y, 12);
    expect(left.angle).toBe(-30);
  });

  it("measures arc length as r * angle", () => {
    expect(segmentLength(R1)).toBeCloseTo((360 * 30 * Math.PI) / 180, 12);
    expect(segmentLength({ line: 188.3 })).toBe(188.3);
  });
});

describe("paths", () => {
  const chain: Segment[] = [{ line: 100 }, R1, { line: 50 }];

  it("totals the length of its segments", () => {
    expect(pathLength(chain)).toBeCloseTo(150 + segmentLength(R1), 12);
  });

  it("returns to the start when reversed", () => {
    const end = pathEnd(IDENTITY_POSE, chain);
    const back = pathEnd({ ...end, angle: end.angle + 180 }, reversePath(chain));

    expect(distance(posePoint(back), posePoint(IDENTITY_POSE))).toBeLessThan(1e-9);
    expect(Math.abs(((back.angle - 180) % 360) - 0)).toBeLessThan(1e-9);
  });

  it("clamps arclength lookups to the ends", () => {
    const start = poseAlongPath(IDENTITY_POSE, chain, -10);
    const end = poseAlongPath(IDENTITY_POSE, chain, pathLength(chain) + 10);

    expect(start).toEqual(IDENTITY_POSE);
    expect(distance(posePoint(end), posePoint(pathEnd(IDENTITY_POSE, chain)))).toBeLessThan(1e-9);
  });

  it("reports the tightest radius", () => {
    expect(minimumRadius(chain)).toBe(360);
    expect(minimumRadius([{ line: 10 }])).toBeNull();
  });

  it("samples arcs within the requested sagitta", () => {
    const sagitta = 0.2;
    const poses = samplePath(IDENTITY_POSE, [R1], sagitta);
    const centre = arcCentre(IDENTITY_POSE, R1.arc);

    for (let i = 1; i < poses.length; i++) {
      const a = poses[i - 1]!;
      const b = poses[i]!;
      const midpoint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      expect(360 - distance(centre, midpoint)).toBeLessThanOrEqual(sagitta + 1e-9);
    }
  });
});

describe("rigid-body chaining", () => {
  it("closes a circle from twelve 30-degree curves", () => {
    // Connecting piece n+1 to piece n means composing the exit port's pose, which
    // is exactly what placement does - so this exercises the real transform path.
    const exit = advanceSegment(IDENTITY_POSE, R1);

    let world = IDENTITY_POSE;
    for (let i = 0; i < 12; i++) world = composePose(world, exit);

    expect(distance(posePoint(world), { x: 0, y: 0 })).toBeLessThan(1e-9);
    expect(world.angle).toBeCloseTo(360, 9);
  });
});
