import { pathLength, poseAlongPath, samplePath } from "@/core/geometry/path";
import { composePose, IDENTITY_POSE, type Pose } from "@/core/geometry/pose";
import type { Vec } from "@/core/geometry/vec";
import type { Layout, PlacedPiece } from "@/core/layout/model";
import { toPose } from "@/core/layout/model";
import type { PieceLookup } from "@/core/layout/query";
import { pieceGeometry } from "@/core/layout/query";
import type { DerivedPiece } from "@/core/library/derive";
import { entryPose } from "@/core/library/derive";
import type { LabelRequest } from "@/render/labels";
import { segmentsToSvgPath } from "@/render/path-to-svg";

export interface PieceStroke {
  readonly key: string;
  readonly d: string;
  /** False for a turnout route that is not currently thrown. */
  readonly active: boolean;
}

/**
 * SVG path data for every route of a piece.
 *
 * Takes a pose and a state rather than a placed piece so the palette can draw a
 * definition in its own frame with exactly the same code the board uses - one
 * renderer, so a symbol in the library always looks like what you get.
 */
export function pieceStrokes(
  derived: DerivedPiece,
  pose: Pose = IDENTITY_POSE,
  state: string | null = derived.piece.defaultState,
): PieceStroke[] {
  const strokes: PieceStroke[] = [];

  for (const path of derived.piece.paths) {
    const port = derived.ports[path.from];
    if (!port) continue;

    strokes.push({
      key: `${path.from}-${path.to}-${path.state ?? "open"}`,
      d: segmentsToSvgPath(composePose(pose, entryPose(port)), path.segments),
      active: path.state === null || path.state === state,
    });
  }
  return strokes;
}

export function placedStrokes(placed: PlacedPiece, derived: DerivedPiece): PieceStroke[] {
  return pieceStrokes(derived, toPose(placed.placement), placed.state);
}

/** Every piece's label request, for the layout pass to position as a set. */
export function labelRequests(layout: Layout, lookup: PieceLookup): LabelRequest[] {
  const requests: LabelRequest[] = [];

  for (const placed of Object.values(layout.pieces)) {
    const derived = pieceGeometry(placed, lookup);
    const at = derived ? pieceMidpoint(placed, derived) : null;
    if (!derived || !at) continue;

    requests.push({
      uid: placed.uid,
      text: derived.piece.article,
      at,
      roadbedWidth: derived.piece.roadbedWidth,
    });
  }
  return requests;
}

/** Centreline points for the label pass to steer clear of. */
export function trackSamples(layout: Layout, lookup: PieceLookup): Vec[] {
  const points: Vec[] = [];

  for (const placed of Object.values(layout.pieces)) {
    const derived = pieceGeometry(placed, lookup);
    if (!derived) continue;

    const pose = toPose(placed.placement);
    for (const path of derived.piece.paths) {
      const port = derived.ports[path.from];
      if (!port) continue;
      // Coarse: a label box is far bigger than the gaps this leaves.
      points.push(...samplePath(composePose(pose, entryPose(port)), path.segments, 8));
    }
  }
  return points;
}

/**
 * A point on the piece to hang its article number off: the middle of whichever
 * route is currently set, so the label sits on the track rather than in space.
 */
export function pieceMidpoint(placed: PlacedPiece, derived: DerivedPiece): Pose | null {
  const pose = toPose(placed.placement);

  const route =
    derived.piece.paths.find((path) => path.state === placed.state) ?? derived.piece.paths[0];
  const port = route ? derived.ports[route.from] : undefined;
  if (!route || !port) return null;

  const start = composePose(pose, entryPose(port));
  return poseAlongPath(start, route.segments, pathLength(route.segments) / 2);
}
