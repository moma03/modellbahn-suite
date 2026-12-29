import type { Pose } from "../geometry/pose.js";
import type { Vec } from "../geometry/vec.js";
import type { Board } from "./board.js";
import type { FlexShape } from "./flex.js";
import type { Underlay } from "./underlay.js";

/**
 * The layout document.
 *
 * Poses are stored absolutely rather than derived by chaining transforms from a
 * root. Chaining drifts, and it cannot represent a piece dropped on the board
 * that is not connected to anything yet. Storing poses also makes the thing we
 * most want to measure - how far a loop misses closing by - a number rather than
 * a failure, which is what the closure solver in M4 needs.
 */

/** Where a piece sits. `z` is carried from the start so gradients are not a breaking change later. */
export interface Placement {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly angle: number;
}

export interface PlacedPiece {
  readonly uid: string;
  /** Library piece id, e.g. `maerklin-c/24130`. */
  readonly def: string;
  readonly placement: Placement;
  /** Current turnout state, or `null` for plain track. */
  readonly state: string | null;
  /**
   * The shape a length of flexible track has been bent into. `null` on
   * everything whose shape is a fact about the article rather than about where
   * it was laid - which is every other piece.
   */
  readonly flex: FlexShape | null;
  /** Decoder address, on a turnout that has one. `null` for hand-thrown and plain track. */
  readonly address: number | null;
}

/**
 * Something standing beside the track: a signal today, a lineside anything later.
 *
 * Anchored to a piece and a distance along it rather than to a point on the
 * board, so moving the track takes its signals with it. That is not a
 * convenience - a signal that stayed behind when you slid a station along would
 * be a plan quietly telling you something untrue.
 */
export interface PlacedAccessory {
  readonly uid: string;
  /** Signal library id, e.g. `db/hp-light`. */
  readonly def: string;
  /**
   * The piece it stands beside, or `null` when it stands beside nothing.
   *
   * Dropped clear of the track a signal keeps the position it was let go at,
   * rather than snapping to somewhere nobody asked for or vanishing. It is then
   * a signal on the plan that governs no railway, which the checks report: an
   * honest half-finished state beats a tidy wrong one.
   */
  readonly piece: string | null;
  /** Distance from that piece's origin port along its active road, in mm. */
  readonly atMm: number;
  /** Where it stands when it belongs to no piece. `null` while it is mounted. */
  readonly at: Pose | null;
  /** Which hand it stands on, looking the way it faces. */
  readonly side: "left" | "right";
  /**
   * True when it applies to trains running away from the piece's origin port.
   *
   * A signal governs one direction. Which one decides both where it is read from
   * and which side of the track it belongs on, so it cannot be left implied.
   */
  readonly facing: boolean;
  /**
   * Decoder addresses, in the order they are wired. Empty while it is not wired.
   *
   * A list rather than one number: a signal showing more than two aspects needs
   * more than one decoder output, so a four-aspect home signal answers to two
   * addresses and a plan that could only record one would be quietly wrong on
   * exactly the signals that take the most wiring.
   */
  readonly addresses: readonly number[];
}

/**
 * A place on a piece of catenary that wire can be hooked to.
 *
 * Named rather than stored as a point, for the same reason a signal names the
 * piece it stands beside: masts move, and wire strung to a remembered spot in
 * the air would stay behind when the mast it hangs on slid down the yard.
 */
export interface WireEnd {
  /** The fitting it hangs on, or `null` when it hangs on another length of wire. */
  readonly accessory: string | null;
  /** Which of that fitting's pins, in the order the library gives them. */
  readonly pin: number;
  /**
   * The length of wire it hangs from, when it hangs on no fitting.
   *
   * A cross span is a wire that carries wire - that is the whole point of one -
   * and it makes no difference to the thing hanging underneath whether the span
   * came in one packet as a Quertragwerk or was strung between two tower masts.
   */
  readonly wire: string | null;
  /**
   * How far along that span, 0 to 1, or `null` at the pin itself.
   *
   * A span carries the roads underneath it wherever those roads happen to run,
   * so what hangs from one is placed along it rather than at its ends.
   */
  readonly alongSpan: number | null;
}

/**
 * A length of contact wire, from one fixing to another.
 *
 * The article is recorded rather than worked out on the fly, because wire is cut
 * to fit: a 360 mm piece spans anything up to 360 mm and the offcut goes back in
 * the box. What has to be bought is therefore the piece that was chosen, not the
 * distance it happens to cover.
 */
export interface PlacedWire {
  readonly uid: string;
  /** Catenary library id of the piece it is cut from; `null` when none reaches. */
  readonly def: string | null;
  readonly from: WireEnd;
  readonly to: WireEnd;
}

export interface PortRef {
  readonly piece: string;
  readonly port: string;
}

/** `${pieceUid}:${portName}` - the key both sides of a link are stored under. */
export type PortKey = string;

export interface Layout {
  pieces: Record<string, PlacedPiece>;
  /**
   * Connections, stored symmetrically: `links[key(a)] === b` implies
   * `links[key(b)] === a`. Kept as an index rather than a list because the editor
   * asks "is this port free?" constantly. It is flattened to a list on save.
   */
  links: Record<PortKey, PortRef>;
  /** Signals and other lineside fittings, keyed by uid. */
  accessories: Record<string, PlacedAccessory>;
  /** The overhead line strung between those fittings, keyed by uid. */
  wires: Record<string, PlacedWire>;
  /** The baseboard, or `null` while the plan is still free-floating. */
  board: Board | null;
  grid: GridSettings;
  /**
   * Track already owned, keyed by piece id. Part of the plan rather than a user
   * setting: "what I can build this from" is a constraint on the design, and it
   * belongs in the file next to the design it constrains.
   */
  inventory: Record<string, number>;
  /** Drawings and pictures to trace over; never track, parts or checks. */
  underlays: Underlay[];
}

/**
 * The drawing grid.
 *
 * Track systems are built around their own distances - Märklin C-track lays out
 * on a 360 mm route grid - so a grid at that spacing, anchored on a real joint
 * and turned to match it, is a design aid rather than decoration. Saved with the
 * layout because "this plan is set out on 360 mm from that junction" is part of
 * the design, not a view preference.
 */
export interface GridSettings {
  /** Spacing in mm, or `null` to pick a sensible one for the current zoom. */
  spacingMm: number | null;
  origin: Vec;
  /** Degrees, so the grid can follow a yard that runs at an angle. */
  angle: number;
}

export const DEFAULT_GRID: GridSettings = { spacingMm: null, origin: { x: 0, y: 0 }, angle: 0 };

export function emptyLayout(): Layout {
  return {
    pieces: {},
    links: {},
    accessories: {},
    wires: {},
    board: null,
    grid: { ...DEFAULT_GRID },
    inventory: {},
    underlays: [],
  };
}

export function portKey(ref: PortRef): PortKey {
  return `${ref.piece}:${ref.port}`;
}

export function parsePortKey(key: PortKey): PortRef {
  const separator = key.indexOf(":");
  return { piece: key.slice(0, separator), port: key.slice(separator + 1) };
}

export function samePort(a: PortRef, b: PortRef): boolean {
  return a.piece === b.piece && a.port === b.port;
}

export function toPose(placement: Placement): Pose {
  return { x: placement.x, y: placement.y, angle: placement.angle };
}

export function toPlacement(pose: Pose, z = 0): Placement {
  return { x: pose.x, y: pose.y, z, angle: pose.angle };
}

/**
 * Next free `p<n>` id. Short and stable ids keep saved layouts readable and
 * diffable, which matters more here than the collision-resistance of a UUID.
 */
export function nextPieceId(layout: Layout): string {
  return nextId(Object.keys(layout.pieces), "p");
}

/** Same, for signals and the like: `s1`, `s2`, ... */
export function nextAccessoryId(layout: Layout): string {
  return nextId(Object.keys(layout.accessories), "s");
}

/** And for lengths of contact wire: `w1`, `w2`, ... */
export function nextWireId(layout: Layout): string {
  return nextId(Object.keys(layout.wires), "w");
}

function nextId(existing: readonly string[], prefix: string): string {
  const pattern = new RegExp(`^${prefix}(\\d+)$`);
  let highest = 0;

  for (const uid of existing) {
    const match = pattern.exec(uid);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return `${prefix}${highest + 1}`;
}
