import { toPlacement, nextPieceId, type Layout } from "../../layout/model.js";
import { addPiece, linkPorts } from "../../layout/operations.js";
import { openPorts, type PieceLookup, type PortAt } from "../../layout/query.js";
import { portsMate } from "../../layout/snap.js";
import { nextUnderlayId, type Underlay, UNDERLAY_ASSET_PREFIX } from "../../layout/underlay.js";
import { MATCH_TOLERANCE, type MatchResult } from "./match.js";
import { type ImportResult, MAX_POINTS, round } from "./types.js";

export interface AppliedImport {
  readonly underlay: Underlay | null;
  /** The picture's bytes under the name the underlay refers to. */
  readonly asset: readonly [string, Uint8Array] | null;
}

/**
 * The background drawing an import leaves behind: the file's own lines, the
 * track that matched no piece, or its picture.
 */
export function importUnderlay(
  result: ImportResult,
  matches: MatchResult,
  name: string,
  mmPerUnit: number,
  existing: readonly Underlay[],
  stamp: string,
): AppliedImport {
  const lines = [...result.lines, ...matches.unmatched.flatMap(({ track }) => track.lines)];
  const uid = nextUnderlayId(existing);
  const base = {
    uid,
    name: name.slice(0, 100),
    x: 0,
    y: 0,
    angle: 0,
    scale: mmPerUnit,
    opacity: 0.6,
    visible: true,
    locked: true,
  };
  const { picture } = result;
  if (picture) {
    const asset = `${UNDERLAY_ASSET_PREFIX}${stamp}-${uid}.${picture.type}`;
    return {
      underlay: {
        ...base,
        kind: "image",
        lines: [],
        asset,
        width: picture.width,
        height: picture.height,
      },
      asset: [asset, picture.bytes],
    };
  }
  if (lines.length === 0) return { underlay: null, asset: null };
  let points = 0;
  for (const line of lines) points += line.length / 2;
  if (points > MAX_POINTS) throw new Error("The background drawing would be too large.");
  return {
    underlay: {
      ...base,
      kind: "lines",
      lines: lines.map((line) => line.map(round)),
      asset: null,
      width: 0,
      height: 0,
    },
    asset: null,
  };
}

/** Lay the matched pieces and the underlay into the plan, joining ends that meet. */
export function applyImport(
  layout: Layout,
  lookup: PieceLookup,
  matches: MatchResult,
  underlay: Underlay | null,
): void {
  let next = Number(nextPieceId(layout).slice(1));
  const added: string[] = [];
  for (const { piece, pose } of matches.matched) {
    const uid = `p${next++}`;
    addPiece(layout, {
      uid,
      def: piece.piece.id,
      placement: toPlacement(pose),
      state: piece.piece.defaultState,
      flex: null,
      address: null,
    });
    added.push(uid);
  }
  joinEnds(layout, lookup, new Set(added));
  if (underlay) layout.underlays.push(underlay);
}

/**
 * Join the added pieces where their ends meet. Ports are sorted into small
 * squares first: comparing every end with every other one would stall a tablet
 * for a minute on a large plan.
 */
function joinEnds(layout: Layout, lookup: PieceLookup, added: ReadonlySet<string>): void {
  const tolerance = {
    position: 2 * MATCH_TOLERANCE.positionMm,
    angle: 2 * MATCH_TOLERANCE.angleDeg,
  };
  const cell = (value: number) => Math.floor(value / tolerance.position);
  const squares = new Map<string, PortAt[]>();
  const ports = openPorts(layout, lookup);
  for (const port of ports) {
    const key = `${cell(port.pose.x)} ${cell(port.pose.y)}`;
    squares.set(key, [...(squares.get(key) ?? []), port]);
  }

  const taken = new Set<PortAt>();
  for (const port of ports) {
    if (!added.has(port.ref.piece) || taken.has(port)) continue;
    const [x, y] = [cell(port.pose.x), cell(port.pose.y)];
    const mate = [-1, 0, 1]
      .flatMap((dx) => [-1, 0, 1].flatMap((dy) => squares.get(`${x + dx} ${y + dy}`) ?? []))
      .find(
        (other) =>
          !taken.has(other) &&
          other.ref.piece !== port.ref.piece &&
          portsMate(port.pose, other.pose, tolerance),
      );
    if (!mate) continue;
    taken.add(port).add(mate);
    linkPorts(layout, port.ref, mate.ref);
  }
}
