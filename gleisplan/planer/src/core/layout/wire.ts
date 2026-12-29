import type { Pose } from "../geometry/pose.js";
import { distance, fromAngle, type Vec } from "../geometry/vec.js";
import {
  type CatenaryPart,
  type CatenaryPin,
  carriesSpan,
  catenaryOffsetMm,
  catenaryPins,
} from "../library/catenary.js";
import { accessoryPose } from "./accessory.js";
import type { Layout, PlacedAccessory, PlacedWire, WireEnd } from "./model.js";
import type { PieceLookup } from "./query.js";

/**
 * The overhead line: where a mast's wire hangs from, and what is strung between.
 *
 * None of it is stored as points. A mast's pins are worked out from where the
 * mast stands, and a wire is worked out from the two pins it is hooked to, so
 * sliding a mast along the track takes its brackets and its wire with it. The
 * alternative - remembering where the wire was - would leave a plan quietly
 * showing wire hanging in mid-air the first time anything moved.
 */

export type CatenaryLookup = (definitionId: string) => CatenaryPart | undefined;

/** A piece of catenary as it stands on the plan, with its pins in world mm. */
export interface StandingCatenary {
  readonly uid: string;
  readonly part: CatenaryPart;
  readonly pose: Pose;
  /** Which hand of the road it stands on - which is which way its brackets reach. */
  readonly side: "left" | "right";
  /** The point on the rail it belongs to, or `null` when it stands beside none. */
  readonly onTrack: Pose | null;
  /** Where wire may be hooked on, in world millimetres. */
  readonly pins: Vec[];
  /** True when the wire between its own pins carries wire in turn. */
  readonly span: boolean;
}

/**
 * A pin's place on the board.
 *
 * The frame is the mast's own: along the rail it serves, and across toward it.
 * Which way "across" points depends on the hand the mast stands on, because a
 * bracket reaches over the road rather than away from it.
 */
export function pinPoint(pose: Pose, side: "left" | "right", pin: CatenaryPin): Vec {
  const along = fromAngle(pose.angle, pin.alongMm);
  const across = fromAngle(pose.angle + (side === "right" ? -90 : 90), pin.acrossMm);

  return { x: pose.x + along.x + across.x, y: pose.y + along.y + across.y };
}

export function standingCatenary(
  layout: Layout,
  lookup: PieceLookup,
  catenary: CatenaryLookup,
  accessory: PlacedAccessory,
): StandingCatenary | null {
  const part = catenary(accessory.def);
  if (!part) return null;

  const at = accessoryPose(layout, lookup, { offsetMm: catenaryOffsetMm(part) }, accessory);
  if (!at) return null;

  return {
    uid: accessory.uid,
    part,
    pose: at.pose,
    side: accessory.side,
    onTrack: at.onTrack,
    pins: catenaryPins(part).map((pin) => pinPoint(at.pose, accessory.side, pin)),
    span: carriesSpan(part),
  };
}

/** Every piece of catenary on the plan, by uid - signals are not in it. */
export function catenaryIndex(
  layout: Layout,
  lookup: PieceLookup,
  catenary: CatenaryLookup,
): Map<string, StandingCatenary> {
  const index = new Map<string, StandingCatenary>();

  for (const accessory of Object.values(layout.accessories)) {
    const standing = standingCatenary(layout, lookup, catenary, accessory);
    if (standing) index.set(accessory.uid, standing);
  }
  return index;
}

/**
 * How far a wire may hang from a wire that hangs from a wire.
 *
 * Deep enough for anything real - a contact wire under a cross span under
 * nothing - and shallow enough that a file which somehow names a ring of wires
 * hanging on each other stops rather than spins.
 */
const MAX_WIRE_DEPTH = 6;

function lerp(a: Vec, b: Vec, t: number): Vec {
  const clamped = Math.min(Math.max(t, 0), 1);
  return { x: a.x + (b.x - a.x) * clamped, y: a.y + (b.y - a.y) * clamped };
}

/**
 * Where one end of a wire is hooked, or `null` when whatever held it has gone.
 *
 * Three cases, and they are the same case: at a pin, along the span between two
 * of a fitting's own pins, or along another length of wire. A cross span carries
 * the contact wire of every road it crosses whether it came out of one packet as
 * a Quertragwerk or was strung between two tower masts, and nothing hanging
 * underneath can tell the difference.
 */
export function endPoint(
  layout: Layout,
  masts: ReadonlyMap<string, StandingCatenary>,
  end: WireEnd,
  depth = 0,
): Vec | null {
  if (depth > MAX_WIRE_DEPTH) return null;

  if (end.wire !== null) {
    const carrier = layout.wires[end.wire];
    if (!carrier) return null;

    const from = endPoint(layout, masts, carrier.from, depth + 1);
    const to = endPoint(layout, masts, carrier.to, depth + 1);
    return from && to ? lerp(from, to, end.alongSpan ?? 0.5) : null;
  }

  const mast = end.accessory === null ? undefined : masts.get(end.accessory);
  const at = mast?.pins[end.pin];
  if (!at) return null;

  if (end.alongSpan === null) return at;

  const next = mast?.pins[end.pin + 1];
  return next ? lerp(at, next, end.alongSpan) : at;
}

export interface DrawnWire {
  readonly wire: PlacedWire;
  readonly from: Vec;
  readonly to: Vec;
  /** The gap it actually covers, which is what a piece has to reach. */
  readonly spanMm: number;
}

/** Every length of wire that still has both ends to hang from. */
export function drawnWires(
  layout: Layout,
  masts: ReadonlyMap<string, StandingCatenary>,
): DrawnWire[] {
  const drawn: DrawnWire[] = [];

  for (const wire of Object.values(layout.wires)) {
    const from = endPoint(layout, masts, wire.from);
    const to = endPoint(layout, masts, wire.to);
    if (!from || !to) continue;

    drawn.push({ wire, from, to, spanMm: distance(from, to) });
  }
  return drawn;
}

/** How far along a span a point lies, 0 to 1, clamped to its ends. */
export function alongSegment(a: Vec, b: Vec, target: Vec): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return 0;

  const t = ((target.x - a.x) * dx + (target.y - a.y) * dy) / lengthSquared;
  return Math.min(Math.max(t, 0), 1);
}

/**
 * A millimetre of slack, so a span that comes out at 360.0001 mm still counts as
 * one a 360 mm piece covers. Wire is cut with scissors, not to six decimals.
 */
export const WIRE_SLACK_MM = 1;

/**
 * The piece of wire to buy for a gap of `spanMm`, or `null` when none reaches.
 *
 * The shortest one that covers it, because wire is cut to fit: a 360 mm piece
 * spans anything up to 360 mm and the offcut goes back in the box. Masts are
 * therefore free to stand closer together than any catalogued length - which
 * they must be, since where a mast goes is decided by the track, not by what is
 * in the packet.
 *
 * Plain wire is preferred over wire cut for a curve, even where the curved piece
 * would waste less: a piece bent to R 515 mm is that radius and no other, so it
 * is a piece to reach for on purpose rather than one to be handed. Wire from the
 * same maker as the mast it hangs on breaks the remaining ties, since that is
 * the packet already on the workbench.
 */
export function chooseWire(
  parts: Iterable<CatenaryPart>,
  spanMm: number,
  vendor?: string,
): CatenaryPart | null {
  let best: CatenaryPart | null = null;

  const rank = (part: CatenaryPart): [number, number, number] => [
    part.forRadiusMm === null ? 0 : 1,
    part.lengthMm ?? Number.POSITIVE_INFINITY,
    vendor !== undefined && part.vendor === vendor ? 0 : 1,
  ];

  for (const part of parts) {
    if (part.kind !== "wire" || part.lengthMm === null) continue;
    if (part.lengthMm + WIRE_SLACK_MM < spanMm) continue;

    if (best === null || isBefore(rank(part), rank(best))) best = part;
  }
  return best;
}

function isBefore(a: readonly number[], b: readonly number[]): boolean {
  for (const [index, value] of a.entries()) {
    const other = b[index] ?? 0;
    if (value !== other) return value < other;
  }
  return false;
}

/** True when this piece of wire cannot cover the gap it has been strung across. */
export function wireFallsShort(part: CatenaryPart | undefined, spanMm: number): boolean {
  return part?.lengthMm != null && part.lengthMm + WIRE_SLACK_MM < spanMm;
}

export function addWire(layout: Layout, wire: PlacedWire): void {
  layout.wires[wire.uid] = wire;
}

export function sameEnd(a: WireEnd, b: WireEnd): boolean {
  return (
    a.accessory === b.accessory &&
    a.pin === b.pin &&
    a.wire === b.wire &&
    a.alongSpan === b.alongSpan
  );
}

/** A fixing at a fitting's pin - the ordinary way wire is hung. */
export function atPin(accessory: string, pin: number, alongSpan: number | null = null): WireEnd {
  return { accessory, pin, wire: null, alongSpan };
}

/** A fixing part way along another length of wire, as under a cross span. */
export function onWire(wire: string, alongSpan: number): WireEnd {
  return { accessory: null, pin: 0, wire, alongSpan };
}

/**
 * Everything that comes down when these fittings and these wires do.
 *
 * Wire outlives neither of the things holding it up. Leaving it behind would put
 * a length of contact wire on the plan, and in the parts list, strung between two
 * masts that are no longer there - and the same goes a level down, for whatever
 * was hung underneath a cross span that has just come away with its own masts.
 * Repeated until nothing more falls, since one pass would keep what hangs from a
 * span that is itself on its way down.
 */
function doomedWires(
  layout: Layout,
  accessories: readonly string[],
  wires: readonly string[],
): Set<string> {
  const fittings = new Set(accessories);
  const doomed = new Set(wires);

  const holds = (end: WireEnd): boolean =>
    (end.accessory !== null && fittings.has(end.accessory)) ||
    (end.wire !== null && doomed.has(end.wire));

  for (let pass = 0; pass <= MAX_WIRE_DEPTH; pass++) {
    const before = doomed.size;

    for (const wire of Object.values(layout.wires)) {
      if (holds(wire.from) || holds(wire.to)) doomed.add(wire.uid);
    }
    if (doomed.size === before) break;
  }
  return doomed;
}

/** Wire hanging on these fittings - what goes when they go. */
export function wiresOn(layout: Layout, accessories: readonly string[]): string[] {
  return [...doomedWires(layout, accessories, [])];
}

export function removeWiresOn(layout: Layout, accessories: readonly string[]): void {
  for (const uid of doomedWires(layout, accessories, [])) delete layout.wires[uid];
}

/** Take down one length of wire, and anything that was hanging from it. */
export function removeWireRun(layout: Layout, uid: string): void {
  for (const dead of doomedWires(layout, [], [uid])) delete layout.wires[dead];
}

/**
 * Wire whose ends name something that is not there.
 *
 * Asked on load: a file can be edited by hand, or written by a build that knew
 * about masts this one has never heard of. Wire hanging on a wire that is itself
 * hanging on nothing goes the same way, which is why this settles rather than
 * answers in one pass.
 */
export function danglingWires(layout: Layout): string[] {
  const dangling = new Set<string>();

  const broken = (end: WireEnd): boolean =>
    end.wire !== null
      ? layout.wires[end.wire] === undefined || dangling.has(end.wire)
      : end.accessory === null || layout.accessories[end.accessory] === undefined;

  for (let pass = 0; pass <= MAX_WIRE_DEPTH; pass++) {
    const before = dangling.size;

    for (const wire of Object.values(layout.wires)) {
      if (broken(wire.from) || broken(wire.to)) dangling.add(wire.uid);
    }
    if (dangling.size === before) break;
  }
  return [...dangling];
}
