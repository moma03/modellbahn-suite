import { pathLength, poseAlongPath } from "../geometry/path.js";
import { composePose, type Pose } from "../geometry/pose.js";
import { distance, fromAngle, type Vec } from "../geometry/vec.js";
import { type DerivedPiece, entryPose } from "../library/derive.js";
import type { TrackPath } from "../library/schema.js";
import { type Layout, type PlacedAccessory, type PlacedPiece, toPose } from "./model.js";
import { isPathActiveIn, type PieceLookup, pieceGeometry } from "./query.js";

/**
 * Where a signal actually stands.
 *
 * Worked out from the track rather than stored, for the same reason the vehicle
 * simulator does it: a signal is a statement about a piece of railway, so it has
 * to move when that railway moves. Storing a position would let the two drift
 * apart, and a plan showing a signal in the wrong place is worse than one
 * showing no signal at all.
 */

/**
 * Which road of a piece a signal is measured along: the one it is currently set
 * to, taken from its origin end.
 *
 * A signal belongs to the route trains actually take, so throwing a turnout
 * under one moves it onto the road it now protects.
 */
export function signallingPath(derived: DerivedPiece, state: string | null): TrackPath | undefined {
  return (
    derived.piece.paths.find(
      (path) => isPathActiveIn(path, state) && path.from === derived.piece.origin,
    ) ?? derived.piece.paths[0]
  );
}

/** How far along a piece a signal may be placed, in mm. */
export function signallingLength(derived: DerivedPiece, state: string | null): number {
  const path = signallingPath(derived, state);
  return path ? pathLength(path.segments) : 0;
}

/**
 * Anything that stands beside the track: a signal, a catenary mast, whatever
 * comes next.
 *
 * All the geometry needs of any of them is how far from the middle of the road
 * they stand. What the thing is - what it displays, what it carries - is the
 * library's business, not this one's.
 */
export interface LinesideItem {
  readonly offsetMm: number;
}

export interface AccessoryPose {
  /** Where the mast stands, and which way the signal is read from. */
  readonly pose: Pose;
  /**
   * The point on the rail it governs, for drawing the tie back to the track.
   * `null` for a signal standing beside no track, which has nothing to tie to.
   */
  readonly onTrack: Pose | null;
}

/**
 * The mast's world pose, offset to its side of the track.
 *
 * The angle is the direction a driver reading it is travelling, so `facing`
 * turns the whole thing round - and with it which hand "left" means, since left
 * is only ever left of somebody going somewhere.
 */
export function accessoryPose(
  layout: Layout,
  lookup: PieceLookup,
  item: LinesideItem,
  accessory: PlacedAccessory,
): AccessoryPose | null {
  // Beside no track: it stands where it was let go, and answers for itself.
  if (accessory.piece === null) {
    return accessory.at ? { pose: accessory.at, onTrack: null } : null;
  }

  const placed = layout.pieces[accessory.piece];
  const derived = placed ? pieceGeometry(placed, lookup) : undefined;
  if (!placed || !derived) return null;

  const path = signallingPath(derived, placed.state);
  const port = path ? derived.ports[path.from] : undefined;
  if (!path || !port) return null;

  const start = composePose(toPose(placed.placement), entryPose(port));
  const along = poseAlongPath(start, path.segments, clampAlong(accessory.atMm, path));

  const heading = accessory.facing ? along.angle : along.angle + 180;
  // +90 is to the right of the heading, y being down; so the left hand is -90.
  const across = fromAngle(heading + (accessory.side === "right" ? 90 : -90), item.offsetMm);

  return {
    pose: { x: along.x + across.x, y: along.y + across.y, angle: heading },
    onTrack: { x: along.x, y: along.y, angle: heading },
  };
}

function clampAlong(atMm: number, path: TrackPath): number {
  return Math.min(Math.max(atMm, 0), pathLength(path.segments));
}

/** Coarse pass when hunting along a piece for the point nearest a pointer, in mm. */
const SCAN_STEP_MM = 4;
const REFINE_STEPS = 12;

/**
 * How far a signal may be dropped from a road and still be taken as beside it.
 *
 * A signal stands about 34 mm from track centre in H0, and nobody drops one to
 * the millimetre; beyond this it is a signal somewhere else, not a bad aim.
 */
export const SNAP_REACH_MM = 90;

export interface AccessorySnap {
  readonly piece: string;
  readonly atMm: number;
  /** Which hand of the road it landed on, once `facing` is taken into account. */
  readonly side: "left" | "right";
  /** How far the point was from the rail, for choosing between two roads. */
  readonly awayMm: number;
}

/**
 * The point on one piece's signalled road nearest `target`, and which side of it
 * the target lies.
 *
 * What dragging a signal actually asks: the pointer is never on the rail, so the
 * question is which part of this piece it is beside. Scanned and then refined,
 * because a piece can be a curve doubling back on itself and a search that
 * started from the signal's present position would never leave its own bend.
 */
export function nearestOnPiece(
  placed: PlacedPiece,
  derived: DerivedPiece,
  target: Vec,
  facing = true,
): AccessorySnap | null {
  const path = signallingPath(derived, placed.state);
  const port = path ? derived.ports[path.from] : undefined;
  if (!path || !port) return null;

  const start = composePose(toPose(placed.placement), entryPose(port));
  const length = pathLength(path.segments);

  let best = 0;
  let closest = Number.POSITIVE_INFINITY;

  const scan = (fromMm: number, toMm: number, steps: number): void => {
    for (let i = 0; i <= steps; i++) {
      const at = Math.min(Math.max(fromMm + ((toMm - fromMm) * i) / steps, 0), length);
      const pose = poseAlongPath(start, path.segments, at);

      const away = distance(target, { x: pose.x, y: pose.y });
      if (away < closest) {
        closest = away;
        best = at;
      }
    }
  };

  const steps = Math.max(8, Math.ceil(length / SCAN_STEP_MM));
  scan(0, length, steps);

  const reach = length / steps;
  scan(best - reach, best + reach, REFINE_STEPS);

  // Which hand of the road the drop was on. "Right" is right of the way a driver
  // reading the signal travels, so a signal facing the other way has its hands
  // the other way round too.
  const rail = poseAlongPath(start, path.segments, best);
  const outward = fromAngle(rail.angle + 90, 1);
  const offside = (target.x - rail.x) * outward.x + (target.y - rail.y) * outward.y >= 0;

  return {
    piece: placed.uid,
    atMm: best,
    side: offside === facing ? "right" : "left",
    awayMm: closest,
  };
}

/**
 * The nearest road on the whole plan to drop a signal against, or `null` when
 * there is none within reach.
 */
export function snapAccessory(
  layout: Layout,
  lookup: PieceLookup,
  target: Vec,
  facing = true,
  reachMm = SNAP_REACH_MM,
): AccessorySnap | null {
  let best: AccessorySnap | null = null;

  for (const placed of Object.values(layout.pieces)) {
    const derived = pieceGeometry(placed, lookup);
    if (!derived) continue;

    const snap = nearestOnPiece(placed, derived, target, facing);
    if (snap && snap.awayMm < (best?.awayMm ?? reachMm)) best = snap;
  }
  return best;
}

/**
 * The accessory as it would stand if let go at `target`: against the nearest
 * road, or free where it was dropped when there is no road near enough.
 *
 * A free signal keeps the heading it had, so dragging one off the track and back
 * on again does not silently turn it round.
 */
export function accessoryAt(
  layout: Layout,
  lookup: PieceLookup,
  item: LinesideItem,
  accessory: PlacedAccessory,
  target: Vec,
  reachMm = SNAP_REACH_MM,
): PlacedAccessory {
  const snap = snapAccessory(layout, lookup, target, accessory.facing, reachMm);
  if (snap) {
    return { ...accessory, piece: snap.piece, atMm: snap.atMm, side: snap.side, at: null };
  }

  const standing = accessoryPose(layout, lookup, item, accessory);
  return {
    ...accessory,
    piece: null,
    at: { x: target.x, y: target.y, angle: standing?.pose.angle ?? 0 },
  };
}

export function addAccessory(layout: Layout, accessory: PlacedAccessory): void {
  layout.accessories[accessory.uid] = accessory;
}

export function removeAccessory(layout: Layout, uid: string): void {
  delete layout.accessories[uid];
}

/** Change one field of an accessory, leaving the rest alone. */
export function updateAccessory(
  layout: Layout,
  uid: string,
  change: Partial<Omit<PlacedAccessory, "uid">>,
): void {
  const accessory = layout.accessories[uid];
  if (accessory) layout.accessories[uid] = { ...accessory, ...change };
}

/** Signals standing beside these pieces - what goes when the track goes. */
export function accessoriesOn(layout: Layout, pieces: readonly string[]): string[] {
  const wanted = new Set(pieces);

  return Object.values(layout.accessories)
    .filter((accessory) => accessory.piece !== null && wanted.has(accessory.piece))
    .map((accessory) => accessory.uid);
}
