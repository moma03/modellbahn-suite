import {
  emptyLayout,
  type Layout,
  type PlacedAccessory,
  type PlacedPiece,
  type PlacedWire,
  type PortRef,
  parsePortKey,
  portKey,
} from "../layout/model.js";
import type { PieceLookup } from "../layout/query.js";
import { UNDERLAY_ASSET_PREFIX } from "../layout/underlay.js";
import { danglingWires } from "../layout/wire.js";
import { type DerivedPiece, derivePorts } from "../library/derive.js";
import type { TrackPiece } from "../library/schema.js";
import type { Signal } from "../library/signal.js";

/** Resolves a signal id to its definition, so a saved file can embed it. */
export type SignalLookup = (definitionId: string) => Signal | undefined;

import { packArchive, readArchive } from "./container.js";
import { FORMAT_VERSION, type LayoutFile, LayoutFileSchema, PLAIN_FORMAT_VERSION } from "./format.js";
import { migrate } from "./migrate.js";

/** Turn the editor's layout into the file that gets written. */
export function toFile(layout: Layout, lookup: PieceLookup, signals?: SignalLookup): LayoutFile {
  const definitions: Record<string, TrackPiece> = {};
  for (const placed of Object.values(layout.pieces)) {
    if (definitions[placed.def]) continue;

    const derived = lookup(placed.def);
    if (derived) definitions[placed.def] = derived.piece;
  }

  const signalDefinitions: Record<string, Signal> = {};
  for (const accessory of Object.values(layout.accessories)) {
    if (signalDefinitions[accessory.def]) continue;

    const signal = signals?.(accessory.def);
    if (signal) signalDefinitions[accessory.def] = signal;
  }

  return {
    formatVersion: layout.underlays.length > 0 ? FORMAT_VERSION : PLAIN_FORMAT_VERSION,
    generator: "Open Model Railway Planner",
    savedAt: new Date().toISOString(),

    pieces: Object.values(layout.pieces).map((piece) => ({
      uid: piece.uid,
      def: piece.def,
      placement: piece.placement,
      state: piece.state,
      flex: piece.flex ? { ...piece.flex, to: { ...piece.flex.to } } : null,
      address: piece.address,
    })),
    connections: flattenLinks(layout),
    accessories: Object.values(layout.accessories).map((accessory) => ({
      ...accessory,
      addresses: [...accessory.addresses],
    })),
    wires: Object.values(layout.wires).map((wire) => ({ ...wire })),

    // Copied out of their readonly home, which is the only thing the file's own
    // shape insists on.
    board: layout.board
      ? {
          parts: layout.board.parts.map((part) =>
            part.kind === "polygon" ? { ...part, points: [...part.points] } : { ...part },
          ),
        }
      : null,
    grid: layout.grid,
    inventory: layout.inventory,
    ...(layout.underlays.length > 0 && {
      underlays: layout.underlays.map((underlay) => ({
        ...underlay,
        lines: underlay.lines.map((line) => [...line]),
      })),
    }),
    definitions,
    signalDefinitions,
  };
}

/**
 * Each joint once. The editor stores links from both ends so it can ask "is this
 * port free?" in constant time; a file has no such need and saying it twice
 * would just be something else that could disagree with itself.
 */
function flattenLinks(layout: Layout): { a: PortRef; b: PortRef }[] {
  const seen = new Set<string>();
  const connections: { a: PortRef; b: PortRef }[] = [];

  for (const [key, partner] of Object.entries(layout.links)) {
    if (seen.has(key)) continue;

    seen.add(key);
    seen.add(portKey(partner));
    connections.push({ a: parsePortKey(key), b: partner });
  }
  return connections;
}

export interface LoadResult {
  readonly layout: Layout;
  /** Definitions carried in the file, to resolve ahead of the shipped library. */
  readonly definitions: Map<string, DerivedPiece>;
  readonly signals: Map<string, Signal>;
  readonly warnings: string[];
}

export function parseLayoutFile(raw: unknown): LoadResult {
  const file = LayoutFileSchema.parse(migrate(raw));
  const warnings: string[] = [];

  const definitions = new Map<string, DerivedPiece>();
  for (const [id, piece] of Object.entries(file.definitions)) {
    definitions.set(id, { piece, ports: derivePorts(piece).ports });
  }
  const signals = new Map(Object.entries(file.signalDefinitions));

  const layout = emptyLayout();
  layout.board = file.board;
  layout.grid = file.grid;
  layout.inventory = file.inventory;
  layout.underlays = file.underlays ?? [];

  for (const piece of file.pieces) {
    if (!definitions.has(piece.def)) {
      warnings.push(`${piece.uid} uses "${piece.def}", which the file does not describe`);
    }
    layout.pieces[piece.uid] = piece satisfies PlacedPiece;
  }

  for (const { a, b } of file.connections) {
    if (!layout.pieces[a.piece] || !layout.pieces[b.piece]) {
      warnings.push(`a connection names a piece that is not in the file`);
      continue;
    }
    layout.links[portKey(a)] = b;
    layout.links[portKey(b)] = a;
  }

  for (const accessory of file.accessories) {
    // A signal naming track that is not in the file has lost what it was about.
    // It is kept rather than dropped, standing beside nothing - which the checks
    // report - because deleting somebody's signals on open is the ruder of the
    // two ways to be wrong.
    if (accessory.piece !== null && !layout.pieces[accessory.piece]) {
      warnings.push(
        `${accessory.uid} stands beside "${accessory.piece}", which is not in the file`,
      );
      layout.accessories[accessory.uid] = { ...accessory, piece: null } satisfies PlacedAccessory;
      continue;
    }
    layout.accessories[accessory.uid] = accessory satisfies PlacedAccessory;
  }

  for (const wire of file.wires) {
    layout.wires[wire.uid] = wire satisfies PlacedWire;
  }

  // Wire hangs on two fixings, which may be masts or another wire - so they are
  // all taken in first and judged afterwards. Anything left holding on to
  // something the file does not contain is dropped rather than drawn between
  // nowhere and nowhere, and said out loud, because somebody put it there.
  for (const uid of danglingWires(layout)) {
    warnings.push(`${uid} hangs on catenary that is not in the file`);
    delete layout.wires[uid];
  }

  return { layout, definitions, signals, warnings };
}

export function serialiseLayout(
  layout: Layout,
  lookup: PieceLookup,
  signals?: SignalLookup,
): string {
  return `${JSON.stringify(toFile(layout, lookup, signals), null, 2)}\n`;
}

/** The bytes that get written: a `.omrp` container around the layout JSON. */
export function packLayout(
  layout: Layout,
  lookup: PieceLookup,
  assets?: ReadonlyMap<string, Uint8Array>,
  signals?: SignalLookup,
): Uint8Array {
  // A deleted underlay leaves its picture behind in memory, not in the file.
  const used = new Set(layout.underlays.map((underlay) => underlay.asset));
  const kept = new Map(
    [...(assets ?? [])].filter(
      ([name]) => !name.startsWith(UNDERLAY_ASSET_PREFIX) || used.has(name),
    ),
  );
  return packArchive(serialiseLayout(layout, lookup, signals), kept);
}

export interface OpenedLayout extends LoadResult {
  /** Carried through untouched, so a later version's extras survive a re-save. */
  readonly assets: ReadonlyMap<string, Uint8Array>;
}

/** Open whatever was handed to us - a container, or a bare layout.json. */
export function unpackLayout(bytes: Uint8Array): OpenedLayout {
  const archive = readArchive(bytes);
  return { ...parseLayoutFile(archive.layout), assets: archive.assets };
}
