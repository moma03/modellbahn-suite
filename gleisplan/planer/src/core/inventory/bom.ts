import type { Layout } from "../layout/model.js";
import type { PieceLookup } from "../layout/query.js";

/**
 * What the plan needs, against what you already own.
 *
 * Keyed by piece id rather than article number: article numbers are only unique
 * within a manufacturer's range, and the moment a second system is in the
 * library a bare "24188" stops meaning one thing.
 *
 * Track and lineside are counted together, because the list answers one question
 * - what do I have to buy? - and a mast costs money the same way a curve does.
 */

export interface BomLine {
  readonly definitionId: string;
  readonly article: string;
  readonly name: string;
  /** How many the plan uses. */
  readonly needed: number;
  /** How many the inventory says you have. */
  readonly owned: number;
  /** Still to buy; zero when you already have enough. */
  readonly shortfall: number;
  /** Owned but unused by this plan. */
  readonly spare: number;
}

export interface Bom {
  readonly lines: BomLine[];
  readonly totalNeeded: number;
  readonly totalShortfall: number;
}

/** Names an article for something standing beside the track. */
export type LinesideLookup = (
  definitionId: string,
) => { article: string | null; name: string } | undefined;

export function buildBom(layout: Layout, lookup: PieceLookup, lineside?: LinesideLookup): Bom {
  const needed = new Map<string, number>();
  for (const placed of Object.values(layout.pieces)) {
    needed.set(placed.def, (needed.get(placed.def) ?? 0) + 1);
  }

  // Signals and catenary, where the caller can name them. Without a lookup the
  // list is track only, which is what the checks and the tests want of it.
  if (lineside) {
    for (const accessory of Object.values(layout.accessories)) {
      if (lineside(accessory.def)) {
        needed.set(accessory.def, (needed.get(accessory.def) ?? 0) + 1);
      }
    }

    // A length of wire is one piece out of the packet however short the gap it
    // was cut down to fit, so it counts the same way a mast does.
    for (const wire of Object.values(layout.wires)) {
      if (wire.def && lineside(wire.def)) {
        needed.set(wire.def, (needed.get(wire.def) ?? 0) + 1);
      }
    }
  }

  // Stock you own but have not used still belongs in the list - it is the answer
  // to "what else could I lay with what is already in the box?".
  const ids = new Set([...needed.keys(), ...Object.keys(layout.inventory)]);

  const lines: BomLine[] = [];
  for (const definitionId of ids) {
    const derived = lookup(definitionId);
    const beside = derived ? undefined : lineside?.(definitionId);
    const count = needed.get(definitionId) ?? 0;
    const owned = layout.inventory[definitionId] ?? 0;

    lines.push({
      definitionId,
      article: derived?.piece.article ?? beside?.article ?? definitionId,
      name: derived?.piece.name.en ?? beside?.name ?? definitionId,
      needed: count,
      owned,
      shortfall: Math.max(count - owned, 0),
      spare: Math.max(owned - count, 0),
    });
  }

  lines.sort((a, b) => a.article.localeCompare(b.article));

  return {
    lines,
    totalNeeded: lines.reduce((sum, line) => sum + line.needed, 0),
    totalShortfall: lines.reduce((sum, line) => sum + line.shortfall, 0),
  };
}

export function bomToCsv(bom: Bom): string {
  const rows = [
    ["article", "name", "needed", "owned", "shortfall"],
    ...bom.lines.map((line) => [
      line.article,
      line.name,
      String(line.needed),
      String(line.owned),
      String(line.shortfall),
    ]),
  ];

  return `${rows.map((row) => row.map(escapeCsv).join(",")).join("\n")}\n`;
}

function escapeCsv(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

export interface InventoryImport {
  readonly inventory: Record<string, number>;
  readonly warnings: string[];
}

/**
 * Turn `article,quantity` rows into stock keyed by piece id.
 *
 * People write down article numbers, not internal ids, so the numbers are
 * resolved against the library here. An unknown or ambiguous number is reported
 * rather than dropped: a silently missing line would show up later as a
 * shortfall for track that is sitting in a box.
 */
export function resolveInventory(
  rows: readonly { article: string; quantity: number }[],
  articleIndex: ReadonlyMap<string, string[]>,
): InventoryImport {
  const inventory: Record<string, number> = {};
  const warnings: string[] = [];

  for (const row of rows) {
    const article = row.article.trim();
    if (article === "") continue;

    const matches = articleIndex.get(article) ?? [];
    if (matches.length === 0) {
      warnings.push(`No piece with article ${article} - skipped.`);
      continue;
    }
    if (matches.length > 1) {
      warnings.push(`Article ${article} matches ${matches.join(", ")} - skipped.`);
      continue;
    }

    const id = matches[0];
    if (id === undefined) continue;
    inventory[id] = (inventory[id] ?? 0) + row.quantity;
  }

  return { inventory, warnings };
}

/** Article number to the piece ids that use it, for resolving imported stock. */
export function indexByArticle(
  definitions: Iterable<{ piece: { id: string; article: string } }>,
): Map<string, string[]> {
  const index = new Map<string, string[]>();

  for (const { piece } of definitions) {
    const list = index.get(piece.article);
    if (list) list.push(piece.id);
    else index.set(piece.article, [piece.id]);
  }
  return index;
}
