import type { Bounds } from "@/core/geometry/bounds";
import type { Pose } from "@/core/geometry/pose";
import { fromAngle, type Vec } from "@/core/geometry/vec";

/**
 * Where to put the article numbers.
 *
 * Hanging every label off one fixed side of its piece looks fine until two
 * tracks run parallel - then one piece's label lands on its neighbour's track,
 * or straight on top of its neighbour's label. Mirroring a run makes it worse,
 * because every label swaps to the side the other track is on.
 *
 * So each label gets a handful of candidate spots and takes the first that is
 * clear of both the labels already placed and the track itself. It is a greedy
 * pass rather than a global optimisation: cheap, stable as you pan, and it
 * resolves the parallel-track case, which is the one that actually bites.
 */

export interface LabelRequest {
  readonly uid: string;
  readonly text: string;
  /** Midpoint of the piece's current route, with its heading. */
  readonly at: Pose;
  readonly roadbedWidth: number;
}

export interface PlacedLabel {
  readonly uid: string;
  readonly text: string;
  readonly x: number;
  readonly y: number;
}

/** Rough glyph aspect for the monospaced label face. */
const CHAR_WIDTH_RATIO = 0.62;
/** How far along the piece a label may slide when both sides are taken. */
const ALONG_FRACTIONS = [0, 0.28, -0.28];

export interface LabelOptions {
  /** Millimetres per pixel, so gaps stay constant on screen. */
  readonly fontSizeMm: number;
  /** Track centrelines to keep clear of, sampled as points. */
  readonly obstacles: readonly Vec[];
  /**
   * How wide the track around each sample is, in millimetres. Obstacles are
   * bare centreline points, but the thing to avoid is the roadbed they carry -
   * without this a label reads as "clear" while sitting squarely on the sleepers.
   */
  readonly obstacleRadiusMm?: number;
  /** Only place labels for pieces inside this box. */
  readonly within?: Bounds;
}

const DEFAULT_OBSTACLE_RADIUS_MM = 20;

export function placeLabels(
  requests: readonly LabelRequest[],
  options: LabelOptions,
): PlacedLabel[] {
  const { fontSizeMm, obstacles } = options;
  const reach = options.obstacleRadiusMm ?? DEFAULT_OBSTACLE_RADIUS_MM;
  const grid = new PointGrid(obstacles, Math.max(fontSizeMm * 4, reach));

  const placed: PlacedLabel[] = [];
  const taken: Bounds[] = [];

  for (const request of requests) {
    if (options.within && !contains(options.within, request.at)) continue;

    const width = request.text.length * fontSizeMm * CHAR_WIDTH_RATIO;
    const height = fontSizeMm;
    const clearance = request.roadbedWidth / 2 + fontSizeMm * 0.9;

    let best: { box: Bounds; centre: Vec; cost: number } | null = null;

    for (const candidate of candidates(request, clearance, width, height)) {
      if (taken.some((box) => overlaps(box, candidate.box))) continue;

      // Prefer spots with no track under them; among those, the earlier ones,
      // which keeps labels on a consistent side wherever there is room.
      const cost = grid.countWithin(inflate(candidate.box, reach));
      if (best === null || cost < best.cost) best = { ...candidate, cost };
      if (cost === 0) break;
    }

    if (!best) continue;
    taken.push(best.box);
    placed.push({ uid: request.uid, text: request.text, x: best.centre.x, y: best.centre.y });
  }

  return placed;
}

function* candidates(
  request: LabelRequest,
  clearance: number,
  width: number,
  height: number,
): Generator<{ box: Bounds; centre: Vec }> {
  for (const along of ALONG_FRACTIONS) {
    for (const side of [90, -90]) {
      const slide = fromAngle(request.at.angle, along * clearance * 4);
      const push = fromAngle(request.at.angle + side, clearance);
      const centre = {
        x: request.at.x + slide.x + push.x,
        y: request.at.y + slide.y + push.y,
      };

      yield {
        centre,
        box: {
          minX: centre.x - width / 2,
          maxX: centre.x + width / 2,
          minY: centre.y - height / 2,
          maxY: centre.y + height / 2,
        },
      };
    }
  }
}

function inflate(bounds: Bounds, by: number): Bounds {
  return {
    minX: bounds.minX - by,
    maxX: bounds.maxX + by,
    minY: bounds.minY - by,
    maxY: bounds.maxY + by,
  };
}

function overlaps(a: Bounds, b: Bounds): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

function contains(bounds: Bounds, point: Vec): boolean {
  return (
    point.x >= bounds.minX &&
    point.x <= bounds.maxX &&
    point.y >= bounds.minY &&
    point.y <= bounds.maxY
  );
}

/**
 * Uniform bucket grid over the track samples.
 *
 * Every label tests against every nearby centreline point, so a linear scan
 * would be quadratic in the size of the layout. Buckets keep each test to the
 * handful of points that could possibly be inside the box.
 */
class PointGrid {
  private readonly buckets = new Map<string, Vec[]>();

  constructor(
    points: readonly Vec[],
    private readonly cell: number,
  ) {
    for (const point of points) {
      const key = this.key(point.x, point.y);
      const bucket = this.buckets.get(key);
      if (bucket) bucket.push(point);
      else this.buckets.set(key, [point]);
    }
  }

  countWithin(box: Bounds): number {
    let count = 0;

    for (let x = Math.floor(box.minX / this.cell); x <= Math.floor(box.maxX / this.cell); x++) {
      for (let y = Math.floor(box.minY / this.cell); y <= Math.floor(box.maxY / this.cell); y++) {
        for (const point of this.buckets.get(`${x}:${y}`) ?? []) {
          if (
            point.x >= box.minX &&
            point.x <= box.maxX &&
            point.y >= box.minY &&
            point.y <= box.maxY
          ) {
            count++;
          }
        }
      }
    }
    return count;
  }

  private key(x: number, y: number): string {
    return `${Math.floor(x / this.cell)}:${Math.floor(y / this.cell)}`;
  }
}
