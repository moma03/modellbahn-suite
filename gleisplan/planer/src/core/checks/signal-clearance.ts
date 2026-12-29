import { samplePathEvenly } from "../geometry/path.js";
import { composePose } from "../geometry/pose.js";
import { distance, type Vec } from "../geometry/vec.js";
import { accessoryPose } from "../layout/accessory.js";
import { type PlacedPiece, parsePortKey, toPose } from "../layout/model.js";
import { isPathActive, pieceGeometry } from "../layout/query.js";
import { type DerivedPiece, entryPose } from "../library/derive.js";
import type { CheckContext, Finding } from "./types.js";

/**
 * A signal planted where there is no room for it.
 *
 * The mistake this catches is the one everybody makes: dropping a signal
 * between two parallel tracks at the tighter of the standard spacings. It looks
 * fine on a plan, and then the mast stands where the neighbouring train wants
 * to be.
 *
 * The track the signal belongs to is excluded, along with whatever it is joined
 * to, because those are the same line of railway - a signal is *meant* to stand
 * beside them, and the offset in its own definition already says how far.
 * What is left is other track, which it has no business being near.
 *
 * A warning rather than an error: a tight gap is a decision to take with your
 * eyes open, not something a plan can rule out on your behalf.
 */
export function checkSignalClearance({ layout, lookup, signals }: CheckContext): Finding[] {
  const accessories = Object.values(layout.accessories);
  if (accessories.length === 0) return [];

  const neighbours = adjacency(layout);
  const findings: Finding[] = [];

  for (const accessory of accessories) {
    const signal = signals(accessory.def);
    if (!signal) continue;

    const standing = accessoryPose(layout, lookup, signal, accessory);
    if (!standing) continue;

    const mast = { x: standing.pose.x, y: standing.pose.y };
    // Its own piece and that piece's neighbours are what it is meant to stand
    // beside. A signal mounted to nothing has no such licence: every piece it is
    // too close to is one it fouls.
    const excluded = new Set(
      accessory.piece === null ? [] : [accessory.piece, ...(neighbours.get(accessory.piece) ?? [])],
    );
    let worst: { gap: number; limit: number; piece: string } | null = null;

    for (const other of Object.values(layout.pieces)) {
      if (excluded.has(other.uid)) continue;

      const derived = pieceGeometry(other, lookup);
      if (!derived) continue;

      const limit = derived.piece.roadbedWidth / 2 + signal.baseWidthMm / 2;
      const gap = nearestCentreline(mast, other, derived);
      if (gap >= limit || (worst !== null && gap >= worst.gap)) continue;

      worst = { gap, limit, piece: other.uid };
    }

    if (worst) {
      findings.push({
        rule: "signal-clearance",
        severity: "warning",
        message:
          `${accessory.uid} stands ${worst.gap.toFixed(0)} mm from another track; ` +
          `it needs about ${worst.limit.toFixed(0)} mm to clear it.`,
        pieces: accessory.piece === null ? [worst.piece] : [accessory.piece, worst.piece],
        at: mast,
      });
    }
  }
  return findings;
}

/** Closest the mast comes to a piece's live centreline. */
function nearestCentreline(mast: Vec, placed: PlacedPiece, derived: DerivedPiece): number {
  const pose = toPose(placed.placement);
  let closest = Number.POSITIVE_INFINITY;

  for (const path of derived.piece.paths) {
    if (!isPathActive(path, placed)) continue;

    const port = derived.ports[path.from];
    if (!port) continue;

    for (const point of samplePathEvenly(composePose(pose, entryPose(port)), path.segments, 12)) {
      closest = Math.min(closest, distance(mast, point));
    }
  }
  return closest;
}

/** Who is joined to whom, so a signal is not reported against its own line. */
function adjacency(layout: CheckContext["layout"]): Map<string, Set<string>> {
  const neighbours = new Map<string, Set<string>>();

  for (const [key, partner] of Object.entries(layout.links)) {
    const piece = parsePortKey(key).piece;
    const set = neighbours.get(piece);
    if (set) set.add(partner.piece);
    else neighbours.set(piece, new Set([partner.piece]));
  }
  return neighbours;
}
