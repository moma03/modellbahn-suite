import { pathLength, poseAlongPath } from "../geometry/path.js";
import { composePose, type Pose } from "../geometry/pose.js";
import { distance, type Vec } from "../geometry/vec.js";
import { type Layout, type PlacedPiece, type PortRef, toPose } from "../layout/model.js";
import { isPathActive, type PieceLookup, pieceGeometry } from "../layout/query.js";
import { entryPose } from "../library/derive.js";
import type { TrackPath } from "../library/schema.js";

/**
 * Where on the layout a vehicle would land if you let go here.
 *
 * The simulator follows one run of track at a time, which is right for driving
 * and wrong for putting a vehicle down: a plan in progress is several unjoined
 * runs, and the whole point of dragging a coach is to try it on the one you are
 * worried about. So this asks the layout rather than the route - every piece,
 * whatever it is connected to.
 */

export interface Pickup {
  /** Port to follow the track from, which is where distances are measured from. */
  readonly from: PortRef;
  /** Distance along that road, so the vehicle lands under the pointer. */
  readonly atMm: number;
  /** How far the pointer was from the rail, for deciding whether to move at all. */
  readonly awayMm: number;
}

/** Coarse pass along each piece, in mm; a piece is at most a few hundred long. */
const SCAN_STEP_MM = 10;
/** Samples per refining pass, and how many passes. Each divides the reach by 6. */
const REFINE_STEPS = 12;
const REFINE_PASSES = 2;

export function nearestTrack(layout: Layout, lookup: PieceLookup, point: Vec): Pickup | null {
  let best: { placed: PlacedPiece; path: TrackPath; start: Pose; length: number } | null = null;
  let bestAt = 0;
  let closest = Number.POSITIVE_INFINITY;

  for (const placed of Object.values(layout.pieces)) {
    const derived = pieceGeometry(placed, lookup);
    if (!derived) continue;

    // The road it is set to. A train cannot be stood on the closed side of a
    // turnout, so neither can the pointer put one there.
    const path = derived.piece.paths.find((candidate) => isPathActive(candidate, placed));
    const port = path ? derived.ports[path.from] : undefined;
    if (!path || !port) continue;

    const start = composePose(toPose(placed.placement), entryPose(port));
    const length = pathLength(path.segments);

    const found = scan(start, path, length, point, 0, length, stepsFor(length));
    if (found.awayMm < closest) {
      closest = found.awayMm;
      bestAt = found.atMm;
      best = { placed, path, start, length };
    }
  }
  if (!best) return null;

  // Only the winning piece is worth refining, and it has to be: a vehicle put
  // down a millimetre out sits visibly off its own rail.
  let reach = best.length / stepsFor(best.length);
  for (let pass = 0; pass < REFINE_PASSES; pass++) {
    const found = scan(
      best.start,
      best.path,
      best.length,
      point,
      bestAt - reach,
      bestAt + reach,
      REFINE_STEPS,
    );
    bestAt = found.atMm;
    closest = found.awayMm;
    reach /= REFINE_STEPS / 2;
  }

  return {
    from: { piece: best.placed.uid, port: best.path.from },
    atMm: bestAt,
    awayMm: closest,
  };
}

function stepsFor(lengthMm: number): number {
  return Math.max(4, Math.ceil(lengthMm / SCAN_STEP_MM));
}

/** Closest sample to `point` between two distances along one road. */
function scan(
  start: Pose,
  path: TrackPath,
  lengthMm: number,
  point: Vec,
  fromMm: number,
  toMm: number,
  steps: number,
): { atMm: number; awayMm: number } {
  let atMm = 0;
  let awayMm = Number.POSITIVE_INFINITY;

  for (let i = 0; i <= steps; i++) {
    const along = Math.min(Math.max(fromMm + ((toMm - fromMm) * i) / steps, 0), lengthMm);
    const pose = poseAlongPath(start, path.segments, along);

    const away = distance(point, { x: pose.x, y: pose.y });
    if (away < awayMm) {
      awayMm = away;
      atMm = along;
    }
  }
  return { atMm, awayMm };
}
