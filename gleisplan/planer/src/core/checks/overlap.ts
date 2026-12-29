import RBush from "rbush";
import { samplePathEvenly } from "../geometry/path.js";
import { composePose } from "../geometry/pose.js";
import type { Vec } from "../geometry/vec.js";
import { parsePortKey, toPose } from "../layout/model.js";
import { pieceGeometry } from "../layout/query.js";
import { entryPose } from "../library/derive.js";
import type { CheckContext, Finding } from "./types.js";

/**
 * Track crossing track that it is not joined to.
 *
 * Two pieces at the same height whose centrelines come closer than their
 * roadbeds are physically fighting for the same space. Neighbours are excluded -
 * joined pieces touch by design - and so is anything at a different height,
 * since that is a bridge rather than a collision.
 *
 * A piece whose ballast shoulder comes off claims only its rails. That is not a
 * detail: a slim turnout leaves its two roads 24.8 mm apart at the frog, well
 * inside a 40 mm roadbed, so without this every track laid where such a turnout
 * is *designed* to accept one would be reported as a collision - and the pieces
 * that make the arrangement possible would be the ones flagged for it.
 *
 * An R-tree does the broad phase. Comparing every piece with every other is
 * quadratic, which is fine for the twenty pieces of a test oval and hopeless for
 * the several hundred of a real layout.
 */

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  uid: string;
  points: Vec[];
  /** Width this piece actually claims: its roadbed, or its rails once trimmed. */
  roadbed: number;
  z: number;
}

/** Two roadbeds are fighting when their centrelines are closer than this share of their width. */
const CLEARANCE = 0.8;
/** Fallback track width for a trimmed piece when the system does not state a gauge. */
const FALLBACK_GAUGE_MM = 16.5;
/** Heights further apart than this are one over the other, not in each other's way. */
const LEVEL_SEPARATION_MM = 20;

export function checkOverlaps({ layout, lookup, system }: CheckContext): Finding[] {
  const boxes: Box[] = [];
  const trimmed = system?.gaugeMm ?? FALLBACK_GAUGE_MM;

  for (const placed of Object.values(layout.pieces)) {
    const derived = pieceGeometry(placed, lookup);
    if (!derived) continue;

    const pose = toPose(placed.placement);
    const points: Vec[] = [];
    for (const path of derived.piece.paths) {
      const port = derived.ports[path.from];
      if (!port) continue;
      // Evenly, not by curvature: a crossing usually happens mid-piece.
      points.push(...samplePathEvenly(composePose(pose, entryPose(port)), path.segments, 12));
    }
    if (points.length === 0) continue;

    // A piece whose shoulder comes off claims only its rails. The gauge is a
    // floor rather than the true trimmed width - the sleeper moulding is wider -
    // but it is a published number, and erring permissive is right here: these
    // pieces exist precisely to be laid where a full roadbed would not fit.
    const width = derived.piece.ballast === "removable" ? trimmed : derived.piece.roadbedWidth;
    const half = width / 2;
    boxes.push({
      minX: Math.min(...points.map((p) => p.x)) - half,
      minY: Math.min(...points.map((p) => p.y)) - half,
      maxX: Math.max(...points.map((p) => p.x)) + half,
      maxY: Math.max(...points.map((p) => p.y)) + half,
      uid: placed.uid,
      points,
      roadbed: width,
      z: placed.placement.z,
    });
  }

  const tree = new RBush<Box>();
  tree.load(boxes);

  const neighbours = adjacency(layout);
  const findings: Finding[] = [];
  const reported = new Set<string>();

  for (const box of boxes) {
    for (const other of tree.search(box)) {
      if (other.uid === box.uid) continue;
      if (neighbours.get(box.uid)?.has(other.uid)) continue;
      if (Math.abs(box.z - other.z) >= LEVEL_SEPARATION_MM) continue;

      const pair = [box.uid, other.uid].sort().join("|");
      if (reported.has(pair)) continue;

      const clash = closestApproach(box, other);
      if (clash === null) continue;

      reported.add(pair);
      findings.push({
        rule: "overlap",
        severity: "error",
        message: `Two pieces occupy the same space, ${clash.gap.toFixed(0)} mm apart centre to centre.`,
        pieces: [box.uid, other.uid],
        at: clash.at,
      });
    }
  }
  return findings;
}

/** Closest the two centrelines come, if that is closer than the roadbeds allow. */
function closestApproach(a: Box, b: Box): { gap: number; at: Vec } | null {
  const limit = ((a.roadbed + b.roadbed) / 2) * CLEARANCE;
  let best: { gap: number; at: Vec } | null = null;

  for (const point of a.points) {
    for (const other of b.points) {
      const gap = Math.hypot(point.x - other.x, point.y - other.y);
      if (gap >= limit || (best !== null && gap >= best.gap)) continue;

      best = { gap, at: { x: (point.x + other.x) / 2, y: (point.y + other.y) / 2 } };
    }
  }
  return best;
}

/** Who is joined to whom, so touching neighbours are not reported as clashes. */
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
