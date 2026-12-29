import { DEFAULT_TOLERANCE, type Pose, type PoseTolerance } from "../geometry/pose.js";
import type { Vec } from "../geometry/vec.js";
import type { DerivedPiece } from "../library/derive.js";
import { defaultFlexShape } from "./flex.js";
import {
  type Layout,
  type PlacedPiece,
  type Placement,
  type PortRef,
  parsePortKey,
  portKey,
  samePort,
  toPlacement,
} from "./model.js";
import { placementForConnection, placementForPortAt, worldPortPose } from "./placement.js";
import {
  connectablePorts,
  isPortOpen,
  type PieceLookup,
  type PortAt,
  pieceGeometry,
} from "./query.js";
import { findMatingPort } from "./snap.js";

/**
 * Every change to a layout goes through one of these.
 *
 * They mutate in place so that the store can run them inside immer's
 * `produceWithPatches` and get undo for free, but they are plain functions over
 * a plain object - the tests call them directly with no store involved.
 */

export function addPiece(layout: Layout, piece: PlacedPiece): void {
  layout.pieces[piece.uid] = piece;
}

export function removePiece(layout: Layout, uid: string): void {
  for (const [key, partner] of Object.entries(layout.links)) {
    if (parsePortKey(key).piece !== uid) continue;
    delete layout.links[portKey(partner)];
    delete layout.links[key];
  }
  // Signals belong to the track they govern. Leaving one behind would strand a
  // signal with nothing to say, drawn at a position derived from a piece that
  // no longer exists.
  for (const accessory of Object.values(layout.accessories)) {
    if (accessory.piece === uid) delete layout.accessories[accessory.uid];
  }
  delete layout.pieces[uid];
}

export function movePiece(layout: Layout, uid: string, placement: Placement): void {
  const piece = layout.pieces[uid];
  if (piece) layout.pieces[uid] = { ...piece, placement };
}

export function setPieceState(layout: Layout, uid: string, state: string | null): void {
  const piece = layout.pieces[uid];
  if (piece) layout.pieces[uid] = { ...piece, state };
}

export function linkPorts(layout: Layout, a: PortRef, b: PortRef): void {
  if (samePort(a, b)) return;

  unlinkPort(layout, a);
  unlinkPort(layout, b);
  layout.links[portKey(a)] = b;
  layout.links[portKey(b)] = a;
}

export function unlinkPort(layout: Layout, ref: PortRef): void {
  const partner = layout.links[portKey(ref)];
  if (!partner) return;

  delete layout.links[portKey(partner)];
  delete layout.links[portKey(ref)];
}

/**
 * Link any free port of `uid` that mates with a free port on another piece.
 *
 * This is what closes a loop: the twelfth curve of a circle joins the first
 * without the user doing anything, because its far port lands on one already
 * there. It also means a piece placed by hand near an open end just connects.
 */
export function autoLink(
  layout: Layout,
  lookup: PieceLookup,
  uid: string,
  tolerance: PoseTolerance = DEFAULT_TOLERANCE,
): PortRef[] {
  const linked: PortRef[] = [];

  for (const [name, pose] of Object.entries(connectablePorts(layout, lookup, uid))) {
    const ref: PortRef = { piece: uid, port: name };
    if (!isPortOpen(layout, ref)) continue;

    const mate = findMatingPort(layout, lookup, pose, tolerance, uid);
    if (!mate) continue;

    linkPorts(layout, ref, mate.ref);
    linked.push(mate.ref);
  }
  return linked;
}

/** Drop a piece at a free pose, then link anything it happens to meet. */
export function placePiece(
  layout: Layout,
  lookup: PieceLookup,
  uid: string,
  derived: DerivedPiece,
  pose: Pose,
  z = 0,
  tolerance: PoseTolerance = DEFAULT_TOLERANCE,
): PlacedPiece {
  const piece: PlacedPiece = {
    uid,
    def: derived.piece.id,
    placement: toPlacement(pose, z),
    state: derived.piece.defaultState,
    // Flex arrives straight and full length, as it comes out of the packet.
    flex: defaultFlexShape(derived.piece),
    address: null,
  };

  addPiece(layout, piece);
  autoLink(layout, lookup, uid, tolerance);
  return piece;
}

/**
 * The port a piece should pivot around when it is re-anchored.
 *
 * A connected piece pivots on the joint it already has, so flipping it cannot
 * tear it off its neighbour.
 *
 * An isolated piece has no such landmark, and picking a fixed port name does not
 * work: after one flip that name sits somewhere else, so a second flip would
 * walk the piece across the board instead of undoing the first. Pivoting on
 * whichever end is currently leftmost is arbitrary but stable, which is what
 * makes flipping twice put the piece back exactly where it started.
 */
function anchorPortName(
  layout: Layout,
  derived: DerivedPiece,
  uid: string,
  placement: Placement,
): string {
  const names = Object.keys(derived.ports).sort();

  for (const name of names) {
    if (!isPortOpen(layout, { piece: uid, port: name })) return name;
  }

  let best = derived.piece.origin;
  let bestPose: Pose | null = null;
  for (const name of names) {
    const port = derived.ports[name];
    if (!port) continue;

    const pose = worldPortPose(placement, port);
    if (
      !bestPose ||
      pose.x < bestPose.x - 1e-9 ||
      (pose.x < bestPose.x + 1e-9 && pose.y < bestPose.y)
    ) {
      best = name;
      bestPose = pose;
    }
  }
  return best;
}

/** Detach a piece from everything it is joined to. */
export function unlinkPiece(layout: Layout, derived: DerivedPiece, uid: string): void {
  for (const name of Object.keys(derived.ports)) {
    unlinkPort(layout, { piece: uid, port: name });
  }
}

/** Keep the current state if the new definition still offers it. */
function carryState(current: string | null, next: DerivedPiece): string | null {
  if (current !== null && next.piece.states?.includes(current)) return current;
  return next.piece.defaultState;
}

/**
 * Turn a piece around, pivoting on the joint it already has.
 *
 * Handed pieces swap to their counterpart article: a left turnout entered from
 * either end is still a left turnout, so a right one is a different product.
 * Everything else re-anchors onto another of its own ports, because a curve
 * travelled from the far end already curves the other way - no reflection needed.
 */
export function flipPiece(
  layout: Layout,
  lookup: PieceLookup,
  uid: string,
  tolerance: PoseTolerance = DEFAULT_TOLERANCE,
): void {
  reanchorPiece(layout, lookup, uid, (anchorPose) => anchorPose, tolerance);
}

/**
 * Rebuild a piece turned around, with its pivot moved by `moveAnchor`.
 *
 * Shared by flipping (anchor stays put) and mirroring a group (anchor is
 * reflected), because both need the same handed-versus-symmetric decision.
 *
 * A reflection is not a rigid motion, so a chiral piece cannot be mirrored by
 * repositioning it - hence the counterpart article. A plain arc, though, *is*
 * achiral: its mirror image is the same arc travelled the other way, so
 * re-anchoring onto the far port reproduces the reflected shape exactly.
 */
export function reanchorPiece(
  layout: Layout,
  lookup: PieceLookup,
  uid: string,
  moveAnchor: (anchorPose: Pose) => Pose,
  tolerance: PoseTolerance = DEFAULT_TOLERANCE,
): void {
  const placed = layout.pieces[uid];
  const derived = placed ? pieceGeometry(placed, lookup) : undefined;
  if (!placed || !derived) return;

  const anchorName = anchorPortName(layout, derived, uid, placed.placement);
  const anchor = derived.ports[anchorName];
  if (!anchor) return;

  const counterpart = derived.piece.mirror ? lookup(derived.piece.mirror) : undefined;
  const nextDerived = counterpart ?? derived;
  const nextPortName = counterpart ? anchorName : otherPortName(derived, anchorName);
  const nextPort = nextDerived.ports[nextPortName];
  if (!nextPort) return;

  const target = moveAnchor(worldPortPose(placed.placement, anchor));

  unlinkPiece(layout, derived, uid);
  layout.pieces[uid] = {
    ...placed,
    def: nextDerived.piece.id,
    placement: placementForPortAt(nextPort, target, placed.placement.z),
    state: carryState(placed.state, nextDerived),
  };
  autoLink(layout, lookup, uid, tolerance);
}

/** The next port round, so repeated flips cycle through a piece's ends. */
function otherPortName(derived: DerivedPiece, current: string): string {
  const names = Object.keys(derived.ports).sort();
  const index = names.indexOf(current);
  return names[(index + 1) % names.length] ?? current;
}

/** Move a piece bodily, keeping its rotation, then rejoin whatever it lands on. */
export function movePieceTo(
  layout: Layout,
  lookup: PieceLookup,
  uid: string,
  position: Vec,
  tolerance: PoseTolerance = DEFAULT_TOLERANCE,
): void {
  const placed = layout.pieces[uid];
  const derived = placed ? pieceGeometry(placed, lookup) : undefined;
  if (!placed || !derived) return;

  unlinkPiece(layout, derived, uid);
  layout.pieces[uid] = {
    ...placed,
    placement: { ...placed.placement, x: position.x, y: position.y },
  };
  autoLink(layout, lookup, uid, tolerance);
}

/**
 * Pick a piece up and drop it onto an open port.
 *
 * `attachPortName` says which of the moved piece's own ends does the joining.
 * It matters for anything with more than two ends: joining two turnouts by their
 * diverging exits is a different layout from joining one turnout's entry to the
 * other's exit, and only the caller knows which was meant.
 */
export function snapPieceToPort(
  layout: Layout,
  lookup: PieceLookup,
  uid: string,
  target: PortAt,
  attachPortName?: string,
  tolerance: PoseTolerance = DEFAULT_TOLERANCE,
): void {
  const placed = layout.pieces[uid];
  const derived = placed ? pieceGeometry(placed, lookup) : undefined;
  if (!placed || !derived || target.ref.piece === uid) return;

  const attachPort = derived.ports[attachPortName ?? derived.piece.origin];
  if (!attachPort) return;

  unlinkPiece(layout, derived, uid);
  const z = layout.pieces[target.ref.piece]?.placement.z ?? placed.placement.z;
  layout.pieces[uid] = {
    ...placed,
    placement: placementForConnection(attachPort, target.pose, z),
  };
  autoLink(layout, lookup, uid, tolerance);
}

/** Attach a piece to an existing open port, joining `attachPort` to it. */
export function appendPiece(
  layout: Layout,
  lookup: PieceLookup,
  uid: string,
  derived: DerivedPiece,
  target: PortAt,
  attachPort: string = derived.piece.origin,
  tolerance: PoseTolerance = DEFAULT_TOLERANCE,
): PlacedPiece {
  const localPort = derived.ports[attachPort];
  if (!localPort) {
    throw new Error(`piece ${derived.piece.id} has no port "${attachPort}"`);
  }

  // Inherit the height of what we are attaching to; ramps come in a later milestone.
  const z = layout.pieces[target.ref.piece]?.placement.z ?? 0;
  const piece: PlacedPiece = {
    uid,
    def: derived.piece.id,
    placement: placementForConnection(localPort, target.pose, z),
    state: derived.piece.defaultState,
    flex: defaultFlexShape(derived.piece),
    address: null,
  };

  addPiece(layout, piece);
  autoLink(layout, lookup, uid, tolerance);
  return piece;
}
