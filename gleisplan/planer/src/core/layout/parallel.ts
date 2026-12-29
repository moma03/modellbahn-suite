import { arcBow } from "../geometry/bezier.js";
import { pathEnd } from "../geometry/path.js";
import { composePose, type Pose, relativePose } from "../geometry/pose.js";
import { fromAngle } from "../geometry/vec.js";
import { entryPose } from "../library/derive.js";
import { signallingPath } from "./accessory.js";
import { type FlexLimits, type FlexShape, flexFault } from "./flex.js";
import { type Layout, type Placement, toPlacement, toPose } from "./model.js";
import { type PieceLookup, pieceGeometry } from "./query.js";

/**
 * A second road beside an existing one, at a set distance from it.
 *
 * The everyday thing this answers is a loop with a passing track beside it, or a
 * yard of parallel roads: the shape of the second road is completely decided by
 * the first one and the spacing, and working it out by hand means matching a
 * curve you cannot measure to a radius nobody sells.
 *
 * Flexible track is what makes it possible at all. Offset a straight and you get
 * a straight; offset a curve of radius R by d and you get a curve of radius
 * R ± d, which is almost never a radius in anybody's catalogue - Piko's R1 at
 * one track spacing out is 421,88 mm, and that one happens to be R2, but a curve
 * two spacings out or a turnout's diverging road is nothing you can buy. A
 * length of flex bends to exactly the arc that is needed, so the parallel road
 * is built from flex whatever the first road was made of.
 */

export type ParallelRefusal =
  /** The offset curve is tighter than the rail will bend. */
  | "too-tight"
  /** The offset road is longer than one length of flex. */
  | "too-long"
  /** Not a straight or an even curve, so its parallel is not one either. */
  | "not-even";

export interface ParallelPiece {
  /** The piece this one was taken from, for reporting. */
  readonly from: string;
  readonly placement: Placement;
  readonly flex: FlexShape;
}

export interface ParallelRun {
  readonly pieces: ParallelPiece[];
  readonly refused: { uid: string; reason: ParallelRefusal }[];
}

/**
 * The run that would sit `spacingMm` to one side of these pieces.
 *
 * Piece by piece, because that is how the road it copies is built and how the
 * flex to build it is bought - and because the joints then land opposite the
 * joints of the road beside it, which is what makes the pair read as two tracks
 * rather than as one track and a snake.
 *
 * Nothing is laid here: the caller gets the shapes and decides.
 */
export function parallelRun(
  layout: Layout,
  lookup: PieceLookup,
  uids: readonly string[],
  spacingMm: number,
  side: "left" | "right",
  limits: FlexLimits,
): ParallelRun {
  const pieces: ParallelPiece[] = [];
  const refused: { uid: string; reason: ParallelRefusal }[] = [];

  for (const uid of uids) {
    const placed = layout.pieces[uid];
    const derived = placed ? pieceGeometry(placed, lookup) : undefined;
    if (!placed || !derived) continue;

    // The road it is set to - the same question a signal beside it asks.
    const path = signallingPath(derived, placed.state);
    const port = path ? derived.ports[path.from] : undefined;
    if (!path || !port) continue;

    // One straight or one arc offsets to exactly one straight or one arc. A road
    // made of more than that has a parallel too, but not one a single length of
    // flex holds exactly, and quietly laying a near-miss beside it would be
    // worse than saying so.
    if (path.segments.length !== 1) {
      refused.push({ uid, reason: "not-even" });
      continue;
    }

    const start = composePose(toPose(placed.placement), entryPose(port));
    const across = side === "right" ? 90 : -90;

    const beside = (pose: Pose): Pose => {
      const away = fromAngle(pose.angle + across, spacingMm);
      return { x: pose.x + away.x, y: pose.y + away.y, angle: pose.angle };
    };

    const from = beside(start);
    const to = relativePose(from, beside(pathEnd(start, path.segments)));
    const flex: FlexShape = { to, bowFrom: arcBow(to.angle), bowTo: arcBow(to.angle) };

    const fault = flexFault(flex, limits);
    if (fault) {
      refused.push({ uid, reason: fault });
      continue;
    }

    pieces.push({ from: uid, placement: toPlacement(from, placed.placement.z), flex });
  }

  return { pieces, refused };
}

/** What to tell somebody about the pieces that could not be offset. */
export function describeRefusals(refused: ParallelRun["refused"]): string {
  const count = (reason: ParallelRefusal) =>
    refused.filter((entry) => entry.reason === reason).length;

  const parts = [
    [count("too-tight"), "curve too tightly on the inside for flex to take"],
    [count("too-long"), "would need more than one length of flex"],
    [count("not-even"), "are not a straight or an even curve"],
  ] as const;

  return parts
    .filter(([number]) => number > 0)
    .map(([number, why]) => `${number} ${number === 1 ? "piece" : "pieces"} ${why}`)
    .join(", ");
}
