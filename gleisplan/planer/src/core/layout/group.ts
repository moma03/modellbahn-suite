import { type Bounds, boundsOf, padBounds } from "../geometry/bounds.js";
import { samplePath } from "../geometry/path.js";
import { composePose, type Pose } from "../geometry/pose.js";
import { rotateAround, type Vec } from "../geometry/vec.js";
import { entryPose } from "../library/derive.js";
import { accessoriesOn } from "./accessory.js";
import { mirrorFlex } from "./flex.js";
import {
  type Layout,
  nextPieceId,
  type PlacedPiece,
  type PortRef,
  parsePortKey,
  portKey,
  toPose,
} from "./model.js";
import { autoLink, reanchorPiece, unlinkPiece } from "./operations.js";
import type { PieceLookup } from "./query.js";
import { pieceGeometry } from "./query.js";
import { removeWiresOn } from "./wire.js";

/**
 * Operations over a set of pieces.
 *
 * All of them keep links *inside* the set and drop links crossing its boundary,
 * which is what you want: moving half a layout should tear it away from the half
 * that stayed put, not drag that along or silently leave a joint claiming two
 * pieces are touching when they are metres apart.
 */

export function pieceBounds(layout: Layout, lookup: PieceLookup, uid: string): Bounds | null {
  const placed = layout.pieces[uid];
  const derived = placed ? pieceGeometry(placed, lookup) : undefined;
  if (!placed || !derived) return null;

  const pose = toPose(placed.placement);
  const points: Vec[] = [];
  for (const path of derived.piece.paths) {
    const port = derived.ports[path.from];
    if (!port) continue;
    points.push(...samplePath(composePose(pose, entryPose(port)), path.segments, 1));
  }

  const bounds = boundsOf(points);
  return bounds ? padBounds(bounds, derived.piece.roadbedWidth / 2) : null;
}

export function boundsIntersect(a: Bounds, b: Bounds): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

/** Every piece whose footprint touches the box. */
export function piecesWithin(layout: Layout, lookup: PieceLookup, box: Bounds): string[] {
  return Object.keys(layout.pieces).filter((uid) => {
    const bounds = pieceBounds(layout, lookup, uid);
    return bounds !== null && boundsIntersect(bounds, box);
  });
}

/** Combined footprint of a set, used to find the pivot for rotate and mirror. */
export function groupBounds(
  layout: Layout,
  lookup: PieceLookup,
  uids: readonly string[],
): Bounds | null {
  const boxes = uids
    .map((uid) => pieceBounds(layout, lookup, uid))
    .filter((box): box is Bounds => box !== null);
  if (boxes.length === 0) return null;

  return {
    minX: Math.min(...boxes.map((box) => box.minX)),
    minY: Math.min(...boxes.map((box) => box.minY)),
    maxX: Math.max(...boxes.map((box) => box.maxX)),
    maxY: Math.max(...boxes.map((box) => box.maxY)),
  };
}

/** Detach a set from everything outside it, keeping its internal joints. */
function isolate(layout: Layout, uids: readonly string[]): void {
  const inside = new Set(uids);

  for (const [key, partner] of Object.entries(layout.links)) {
    const here = parsePortKey(key);
    if (inside.has(here.piece) === inside.has(partner.piece)) continue;

    delete layout.links[portKey(partner)];
    delete layout.links[key];
  }
}

export function translatePieces(layout: Layout, uids: readonly string[], delta: Vec): void {
  isolate(layout, uids);

  for (const uid of uids) {
    const placed = layout.pieces[uid];
    if (!placed) continue;

    layout.pieces[uid] = {
      ...placed,
      placement: {
        ...placed.placement,
        x: placed.placement.x + delta.x,
        y: placed.placement.y + delta.y,
      },
    };
  }
}

export function rotatePieces(
  layout: Layout,
  uids: readonly string[],
  centre: Vec,
  degrees: number,
): void {
  isolate(layout, uids);

  for (const uid of uids) {
    const placed = layout.pieces[uid];
    if (!placed) continue;

    const moved = rotateAround({ x: placed.placement.x, y: placed.placement.y }, centre, degrees);
    layout.pieces[uid] = {
      ...placed,
      placement: {
        ...placed.placement,
        x: moved.x,
        y: moved.y,
        angle: placed.placement.angle + degrees,
      },
    };
  }
}

/** Reflect a pose in the vertical line `x = axisX`. */
export function reflectPose(pose: Pose, axisX: number): Pose {
  return { x: 2 * axisX - pose.x, y: pose.y, angle: 180 - pose.angle };
}

/**
 * Mirror a set about a vertical line. Handed pieces become their counterpart
 * article; symmetric ones re-anchor onto their far port, which reproduces the
 * reflection without needing a reflected placement the model cannot express.
 */
export function mirrorPieces(
  layout: Layout,
  lookup: PieceLookup,
  uids: readonly string[],
  axisX: number,
): void {
  isolate(layout, uids);

  // A bent piece of flex is handed like anything else: reflected, its curve has
  // to bend the other way, or the piece would keep its old shape while the run
  // around it turned into its own mirror image.
  for (const uid of uids) {
    const placed = layout.pieces[uid];
    if (placed?.flex) layout.pieces[uid] = { ...placed, flex: mirrorFlex(placed.flex) };
  }

  for (const uid of uids) {
    reanchorPiece(layout, lookup, uid, (anchor) => reflectPose(anchor, axisX));
  }
  for (const uid of uids) {
    autoLink(layout, lookup, uid);
  }

  // A signal on the left of a track is on its right once the track is reflected,
  // so mirroring has to change hands too or the signals end up between the rails.
  for (const uid of accessoriesOn(layout, uids)) {
    const accessory = layout.accessories[uid];
    if (!accessory) continue;

    layout.accessories[uid] = { ...accessory, side: accessory.side === "left" ? "right" : "left" };
  }
}

/** A detached snapshot of a set of pieces, so the clipboard survives deletion. */
export interface PieceClipboard {
  readonly pieces: PlacedPiece[];
  readonly links: [PortRef, PortRef][];
}

export function copyPieces(layout: Layout, uids: readonly string[]): PieceClipboard {
  const inside = new Set(uids);
  const pieces = uids
    .map((uid) => layout.pieces[uid])
    .filter((piece): piece is PlacedPiece => piece !== undefined);

  const links: [PortRef, PortRef][] = [];
  const seen = new Set<string>();

  for (const [key, partner] of Object.entries(layout.links)) {
    const here = parsePortKey(key);
    if (!inside.has(here.piece) || !inside.has(partner.piece)) continue;
    if (seen.has(portKey(partner))) continue;

    seen.add(key);
    links.push([here, partner]);
  }

  return { pieces, links };
}

/**
 * Drop a snapshot into the layout, offset by `delta`.
 *
 * Joints inside the snapshot are recreated between the copies. The copies do not
 * link to anything already on the board, so pasting on top of the original
 * leaves two separate objects rather than one silently fused pile.
 */
export function pastePieces(layout: Layout, clipboard: PieceClipboard, delta: Vec): string[] {
  const mapping = new Map<string, string>();

  for (const piece of clipboard.pieces) {
    const uid = nextPieceId(layout);
    mapping.set(piece.uid, uid);

    layout.pieces[uid] = {
      ...piece,
      uid,
      placement: {
        ...piece.placement,
        x: piece.placement.x + delta.x,
        y: piece.placement.y + delta.y,
      },
    };
  }

  for (const [from, to] of clipboard.links) {
    const a = mapping.get(from.piece);
    const b = mapping.get(to.piece);
    if (!a || !b) continue;

    const refA: PortRef = { piece: a, port: from.port };
    const refB: PortRef = { piece: b, port: to.port };
    layout.links[portKey(refA)] = refB;
    layout.links[portKey(refB)] = refA;
  }

  return [...mapping.values()];
}

export function duplicatePieces(layout: Layout, uids: readonly string[], delta: Vec): string[] {
  return pastePieces(layout, copyPieces(layout, uids), delta);
}

export function removePieces(layout: Layout, lookup: PieceLookup, uids: readonly string[]): void {
  const beside = accessoriesOn(layout, uids);
  // The wire first: it hangs on the masts, which stand beside the track.
  removeWiresOn(layout, beside);

  for (const uid of beside) {
    delete layout.accessories[uid];
  }
  for (const uid of uids) {
    const placed = layout.pieces[uid];
    const derived = placed ? pieceGeometry(placed, lookup) : undefined;
    if (placed && derived) unlinkPiece(layout, derived, uid);
    delete layout.pieces[uid];
  }
}
