import { angleDelta } from "../geometry/angle.js";
import { DEFAULT_TOLERANCE, type Pose, type PoseTolerance } from "../geometry/pose.js";
import { distance, type Vec } from "../geometry/vec.js";
import { type Layout, type PortRef, portKey } from "./model.js";
import {
  allPorts,
  connectablePorts,
  openPorts,
  type PieceLookup,
  type PortAt,
  worldPorts,
} from "./query.js";

/**
 * Two ports mate when they occupy the same point facing opposite ways.
 *
 * Tolerance is not a convenience here: Märklin's published angles are rounded to
 * a tenth of a degree, so a geometrically correct loop can still miss closing by
 * a few hundredths of a millimetre. Demanding exactness would reject real layouts.
 */
export function portsMate(a: Pose, b: Pose, tolerance: PoseTolerance = DEFAULT_TOLERANCE): boolean {
  const positionGap = distance({ x: a.x, y: a.y }, { x: b.x, y: b.y });
  const headingGap = Math.abs(angleDelta(a.angle + 180, b.angle));

  return positionGap <= tolerance.position && headingGap <= tolerance.angle;
}

/** Closest open port that would mate with `pose`, ignoring ports on `excludePiece`. */
export function findMatingPort(
  layout: Layout,
  lookup: PieceLookup,
  pose: Pose,
  tolerance: PoseTolerance = DEFAULT_TOLERANCE,
  excludePiece?: string,
): PortAt | null {
  let best: PortAt | null = null;
  let bestGap = Number.POSITIVE_INFINITY;

  for (const candidate of openPorts(layout, lookup)) {
    if (candidate.ref.piece === excludePiece) continue;
    if (!portsMate(pose, candidate.pose, tolerance)) continue;

    const gap = distance({ x: pose.x, y: pose.y }, { x: candidate.pose.x, y: candidate.pose.y });
    if (gap < bestGap) {
      best = candidate;
      bestGap = gap;
    }
  }
  return best;
}

/**
 * How far a recorded connection misses being geometrically exact.
 *
 * Real layouts never close perfectly, so this is a measurement rather than a
 * pass/fail: it is what the editor shows as a loop's closure gap and what the
 * closer solver works to eliminate.
 */
export function linkGap(
  layout: Layout,
  lookup: PieceLookup,
  ref: PortRef,
): { position: number; angle: number } | null {
  const partner = layout.links[portKey(ref)];
  if (!partner) return null;

  const here = worldPorts(layout, lookup, ref.piece)[ref.port];
  const there = worldPorts(layout, lookup, partner.piece)[partner.port];
  if (!here || !there) return null;

  return {
    position: distance({ x: here.x, y: here.y }, { x: there.x, y: there.y }),
    angle: Math.abs(angleDelta(here.angle + 180, there.angle)),
  };
}

/**
 * A joint that a drag is close enough to make, and the rigid move that makes it.
 *
 * Apply `rotation` about `pivot`, then translate by `correction`. It is a rigid
 * transform of the whole moving group, so the pieces keep their shape and their
 * joints with each other - only their orientation on the board changes.
 *
 * Turning the piece to fit is fair game because a group being dragged has
 * already been torn free of everything it was joined to, and a loose piece is
 * free to sit at any angle. What would misrepresent the track is bending it, and
 * nothing here does that.
 *
 * Both tolerances are far looser than the connection tolerance: you should be
 * able to let go roughly near an open end and have it click home, rather than
 * lining it up to half a millimetre by hand.
 */
export interface DragSnap {
  readonly moving: PortRef;
  readonly target: PortAt;
  readonly pivot: Vec;
  readonly rotation: number;
  readonly correction: Vec;
  readonly distance: number;
}

export const DRAG_SNAP_TOLERANCE: PoseTolerance = { position: 40, angle: 30 };

/**
 * Best joint available if the given pieces were dropped at `offset`.
 *
 * Only translation is on offer here, so headings must already line up: a drag
 * moves pieces without turning them, and silently rotating something to make a
 * joint fit would be a lie about what the track does.
 */
export function findDragSnap(
  layout: Layout,
  lookup: PieceLookup,
  movingUids: readonly string[],
  offset: Vec,
  tolerance: PoseTolerance = DRAG_SNAP_TOLERANCE,
): DragSnap | null {
  const moving = new Set(movingUids);
  const source = movingUids.flatMap((uid) =>
    Object.entries(connectablePorts(layout, lookup, uid))
      .map(([port, pose]) => ({ ref: { piece: uid, port }, pose }))
      .filter((candidate) => isFreeAfterMove(layout, candidate.ref, moving)),
  );

  return findSnapAmong(layout, lookup, source, offset, moving, tolerance);
}

/**
 * The shared search. Split out so a piece being dragged in from the palette -
 * which is not in the layout yet and so has no uid - can use the same rules as
 * one already on the board.
 */
export function findSnapAmong(
  layout: Layout,
  lookup: PieceLookup,
  sourcePorts: readonly PortAt[],
  offset: Vec,
  moving: ReadonlySet<string>,
  tolerance: PoseTolerance = DRAG_SNAP_TOLERANCE,
): DragSnap | null {
  const targets = allPorts(layout, lookup).filter(
    (port) => !moving.has(port.ref.piece) && isFreeAfterMove(layout, port.ref, moving),
  );
  if (targets.length === 0) return null;

  let best: DragSnap | null = null;

  for (const source of sourcePorts) {
    const moved = { x: source.pose.x + offset.x, y: source.pose.y + offset.y };

    for (const target of targets) {
      // Joined ends face opposite ways, so this is how far off square we are.
      const rotation = angleDelta(source.pose.angle + 180, target.pose.angle);
      if (Math.abs(rotation) > tolerance.angle) continue;

      const gap = distance(moved, { x: target.pose.x, y: target.pose.y });
      if (gap > tolerance.position || (best !== null && gap >= best.distance)) continue;

      best = {
        moving: source.ref,
        target,
        // Turn about the end being joined, so it stays put while the rest of the
        // group swings round it, then close whatever distance is left.
        pivot: moved,
        rotation,
        correction: { x: target.pose.x - moved.x, y: target.pose.y - moved.y },
        distance: gap,
      };
    }
  }
  return best;
}

/**
 * Free once the move happens: either already open, or joined to something that
 * is about to be dragged away from it.
 */
function isFreeAfterMove(layout: Layout, ref: PortRef, moving: ReadonlySet<string>): boolean {
  const partner = layout.links[portKey(ref)];
  if (!partner) return true;

  return moving.has(ref.piece) !== moving.has(partner.piece);
}

/** Closest open port to a point, regardless of heading - used for click targeting. */
export function findPortNearPoint(
  layout: Layout,
  lookup: PieceLookup,
  point: { x: number; y: number },
  radius: number,
): PortAt | null {
  let best: PortAt | null = null;
  let bestGap = radius;

  for (const candidate of openPorts(layout, lookup)) {
    const gap = distance(point, { x: candidate.pose.x, y: candidate.pose.y });
    if (gap <= bestGap) {
      best = candidate;
      bestGap = gap;
    }
  }
  return best;
}
