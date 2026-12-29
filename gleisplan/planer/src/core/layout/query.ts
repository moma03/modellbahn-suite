import { normalizeSignedDeg } from "../geometry/angle.js";
import { type Bounds, boundsOf, padBounds } from "../geometry/bounds.js";
import { samplePath } from "../geometry/path.js";
import { composePose, type Pose } from "../geometry/pose.js";
import { angleOf, sub, type Vec } from "../geometry/vec.js";
import { type DerivedPiece, entryPose } from "../library/derive.js";
import type { TrackPath } from "../library/schema.js";
import { bendPiece, type FlexShape } from "./flex.js";
import {
  type Layout,
  type PlacedPiece,
  type PortRef,
  parsePortKey,
  portKey,
  toPose,
} from "./model.js";
import { worldPortPose } from "./placement.js";

/**
 * Read-only questions about a layout.
 *
 * Takes a lookup rather than the whole library so that saved layouts, which
 * embed their own snapshot of the definitions they use, can be inspected with
 * exactly the same code.
 */
export type PieceLookup = (definitionId: string) => DerivedPiece | undefined;

export interface PortAt {
  readonly ref: PortRef;
  readonly pose: Pose;
}

/**
 * The geometry of a piece *as laid*, which is the definition for everything
 * except flex.
 *
 * A length of flex is bent when it is laid, so its shape lives with the plan
 * rather than in the library, and asking the library what shape it is would get
 * the straight length it came as. Everywhere a placed piece is in hand, this is
 * the question being asked - never the bare definition.
 *
 * Bent pieces are remembered against the shape object itself, which changes
 * only when somebody bends it: cutting a curve into arcs is cheap but it is not
 * free, and the drawing asks for it on every frame.
 */
const bent = new WeakMap<FlexShape, DerivedPiece>();

export function pieceGeometry(placed: PlacedPiece, lookup: PieceLookup): DerivedPiece | undefined {
  const base = lookup(placed.def);
  if (!base || !placed.flex) return base;

  const remembered = bent.get(placed.flex);
  if (remembered) return remembered;

  const made = bendPiece(base, placed.flex);
  bent.set(placed.flex, made);
  return made;
}

export function definitionOf(
  layout: Layout,
  lookup: PieceLookup,
  uid: string,
): DerivedPiece | undefined {
  const placed = layout.pieces[uid];
  return placed ? pieceGeometry(placed, lookup) : undefined;
}

/** World poses of every port on one placed piece. */
export function worldPorts(layout: Layout, lookup: PieceLookup, uid: string): Record<string, Pose> {
  const placed = layout.pieces[uid];
  const derived = placed ? pieceGeometry(placed, lookup) : undefined;
  if (!placed || !derived) return {};

  const result: Record<string, Pose> = {};
  for (const [name, port] of Object.entries(derived.ports)) {
    result[name] = worldPortPose(placed.placement, port);
  }
  return result;
}

export function allPorts(layout: Layout, lookup: PieceLookup): PortAt[] {
  const ports: PortAt[] = [];
  for (const uid of Object.keys(layout.pieces)) {
    for (const [name, pose] of Object.entries(worldPorts(layout, lookup, uid))) {
      ports.push({ ref: { piece: uid, port: name }, pose });
    }
  }
  return ports;
}

export function isPortOpen(layout: Layout, ref: PortRef): boolean {
  return layout.links[portKey(ref)] === undefined;
}

/**
 * Whether a joint can be made at this port at all.
 *
 * A buffer stop has a far end like any other piece - the geometry has to say
 * where the track stops - but it is a blocked end, not somewhere to attach.
 * The rule keys off the kind rather than a list of dead ports, because "an end
 * piece connects at one end only" is what the kind already means.
 */
export function isPortConnectable(derived: DerivedPiece, port: string): boolean {
  return derived.piece.kind !== "end" || port === derived.piece.origin;
}

/** World poses of the ports on one piece that a joint could be made at. */
export function connectablePorts(
  layout: Layout,
  lookup: PieceLookup,
  uid: string,
): Record<string, Pose> {
  const derived = definitionOf(layout, lookup, uid);
  if (!derived) return {};

  return Object.fromEntries(
    Object.entries(worldPorts(layout, lookup, uid)).filter(([name]) =>
      isPortConnectable(derived, name),
    ),
  );
}

export function openPorts(layout: Layout, lookup: PieceLookup): PortAt[] {
  return allPorts(layout, lookup).filter((port) => {
    const derived = definitionOf(layout, lookup, port.ref.piece);
    return (
      derived !== undefined &&
      isPortConnectable(derived, port.ref.port) &&
      isPortOpen(layout, port.ref)
    );
  });
}

/** A path conducts when it is always-open, or when its state is the one selected. */
export function isPathActive(path: TrackPath, piece: PlacedPiece): boolean {
  return isPathActiveIn(path, piece.state);
}

/** The same question asked of a bare state, for callers that have no placed piece. */
export function isPathActiveIn(path: TrackPath, state: string | null): boolean {
  return path.state === null || path.state === state;
}

/** The state a piece should start in. */
export function initialState(derived: DerivedPiece): string | null {
  return derived.piece.defaultState;
}

/**
 * Every piece joined to `uid`, directly or through others.
 *
 * This is the unit people actually think in: a branch, a yard, a loop. Selecting
 * one lets the group operations treat a whole run as a single object, which they
 * already handle - joints inside the set are kept and only its boundary moves.
 */
export function connectedComponent(layout: Layout, uid: string): string[] {
  if (!layout.pieces[uid]) return [];

  const neighbours = new Map<string, string[]>();
  for (const [key, partner] of Object.entries(layout.links)) {
    const piece = parsePortKey(key).piece;
    const list = neighbours.get(piece);
    if (list) list.push(partner.piece);
    else neighbours.set(piece, [partner.piece]);
  }

  const seen = new Set([uid]);
  const queue = [uid];
  while (queue.length > 0) {
    const current = queue.pop();
    if (current === undefined) break;

    for (const next of neighbours.get(current) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return [...seen].sort();
}

/**
 * The direction a piece runs in, for squaring the view up to it.
 *
 * Taken as the straight line between the ends of its current route, which gives
 * the obvious answer for a straight, the mean of the two tangents for a curve
 * (a circular arc's chord bisects them exactly), and the main road for a turnout
 * since that is the route it is set to.
 */
export function pieceAxis(layout: Layout, lookup: PieceLookup, uid: string): number | null {
  const placed = layout.pieces[uid];
  const derived = placed ? lookup(placed.def) : undefined;
  if (!placed || !derived) return null;

  const route =
    derived.piece.paths.find((path) => isPathActive(path, placed)) ?? derived.piece.paths[0];
  const from = route ? derived.ports[route.from] : undefined;
  const to = route ? derived.ports[route.to] : undefined;
  if (!from || !to) return null;

  const start = worldPortPose(placed.placement, from);
  const end = worldPortPose(placed.placement, to);
  return angleOf(sub({ x: end.x, y: end.y }, { x: start.x, y: start.y }));
}

/**
 * How much a piece turns a traveller who leaves by `ref`.
 *
 * Positive is a right-hand turn. Measured in the piece's own frame, so it does
 * not care how the piece is placed on the board - only which way it bends.
 */
export function turnLeavingBy(layout: Layout, lookup: PieceLookup, ref: PortRef): number | null {
  const placed = layout.pieces[ref.piece];
  const derived = placed ? lookup(placed.def) : undefined;
  if (!placed || !derived) return null;

  const route = derived.piece.paths.find(
    (path) => isPathActive(path, placed) && (path.from === ref.port || path.to === ref.port),
  );
  if (!route) return null;

  const entryName = route.from === ref.port ? route.to : route.from;
  return turnBetween(derived, entryName, ref.port);
}

/** How much a piece turns a traveller who enters by `port`. */
export function turnEnteringBy(derived: DerivedPiece, port: string): number | null {
  const route = derived.piece.paths.find(
    (path) =>
      (path.state === null || path.state === derived.piece.defaultState) &&
      (path.from === port || path.to === port),
  );
  if (!route) return null;

  const exitName = route.from === port ? route.to : route.from;
  return turnBetween(derived, port, exitName);
}

function turnBetween(derived: DerivedPiece, entry: string, exit: string): number | null {
  const from = derived.ports[entry];
  const to = derived.ports[exit];
  if (!from || !to) return null;

  // Port angles face outward, so entering reverses the one you come in by.
  return normalizeSignedDeg(to.angle - (from.angle + 180));
}

/**
 * Which end of a new piece to attach so it carries on bending the same way.
 *
 * Without this, every curve is laid from its `a` end and so always bends the
 * same way relative to travel - which is right for building a circle, but wrong
 * the moment a piece has been flipped, when the next curve would kink back the
 * other way instead of following on.
 *
 * Only symmetric two-ended pieces can be chosen this way. A turnout's handedness
 * lives in a separate article, so no choice of end changes it.
 */
export function attachPortMatchingTurn(derived: DerivedPiece, previousTurn: number | null): string {
  const origin = derived.piece.origin;
  const names = Object.keys(derived.ports);
  if (previousTurn === null || Math.abs(previousTurn) < 0.01) return origin;
  if (derived.piece.mirror !== null || names.length !== 2) return origin;

  for (const name of names) {
    const turn = turnEnteringBy(derived, name);
    if (turn !== null && Math.sign(turn) === Math.sign(previousTurn)) return name;
  }
  return origin;
}

/** Extent of all track, padded by the roadbed, for framing the view. */
/**
 * Joints where two track systems meet with nothing made to join them.
 *
 * C-track and K-track do not mate: the rail profile and the roadbed are
 * different, and Märklin sell one article (24922) whose only job is that joint.
 * A plan that butts one system against the other is therefore drawing track that
 * cannot be built - unless one of the two pieces is the transition itself, which
 * says so in the library.
 *
 * Each joint is reported once, from the side the walk reached first.
 */
export interface SystemJoint {
  readonly here: PortRef;
  readonly there: PortRef;
}

export function crossSystemJoints(layout: Layout, lookup: PieceLookup): SystemJoint[] {
  const joints: SystemJoint[] = [];
  const seen = new Set<string>();

  for (const [key, partner] of Object.entries(layout.links)) {
    if (seen.has(key)) continue;
    seen.add(key);
    seen.add(portKey(partner));

    const here = parsePortKey(key);
    const a = definitionOf(layout, lookup, here.piece);
    const b = definitionOf(layout, lookup, partner.piece);
    if (!a || !b || a.piece.system === b.piece.system) continue;

    // Either side may be the transition piece; it only counts if it names the
    // system on the other side of this joint.
    if (a.piece.transitionTo === b.piece.system || b.piece.transitionTo === a.piece.system) {
      continue;
    }
    joints.push({ here, there: partner });
  }
  return joints;
}

export function layoutBounds(layout: Layout, lookup: PieceLookup): Bounds | null {
  const points: Vec[] = [];
  let widestRoadbed = 0;

  for (const placed of Object.values(layout.pieces)) {
    const derived = lookup(placed.def);
    if (!derived) continue;
    widestRoadbed = Math.max(widestRoadbed, derived.piece.roadbedWidth);

    const pose = toPose(placed.placement);
    for (const path of derived.piece.paths) {
      const port = derived.ports[path.from];
      if (!port) continue;
      points.push(...samplePath(composePose(pose, entryPose(port)), path.segments, 1));
    }
  }

  const bounds = boundsOf(points);
  return bounds ? padBounds(bounds, widestRoadbed / 2) : null;
}
