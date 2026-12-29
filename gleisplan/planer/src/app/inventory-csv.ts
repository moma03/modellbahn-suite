import Papa from "papaparse";

/**
 * Reads a stock list.
 *
 * People keep these in all sorts of shapes, so this is deliberately forgiving:
 * with or without a header row, comma or semicolon separated (German
 * spreadsheets default to semicolons), quantity first or second. What it will
 * not do is guess at a row it cannot read - those are reported so nothing is
 * silently missing from the parts list later.
 */

export interface InventoryRow {
  readonly article: string;
  readonly quantity: number;
}

export interface CsvParse {
  readonly rows: InventoryRow[];
  readonly warnings: string[];
}

export function parseInventoryCsv(text: string): CsvParse {
  const parsed = Papa.parse<string[]>(text.trim(), { skipEmptyLines: true });
  const rows: InventoryRow[] = [];
  const warnings: string[] = [];

  for (const [index, raw] of parsed.data.entries()) {
    const cells = raw.map((cell) => String(cell ?? "").trim()).filter((cell) => cell !== "");
    if (cells.length === 0) continue;

    const row = readRow(cells);
    if (row) {
      rows.push(row);
      continue;
    }

    // A first line that will not parse is almost certainly a header.
    if (index === 0) continue;
    warnings.push(`Line ${index + 1} ("${cells.join(", ")}") is not an article and a quantity.`);
  }

  return { rows, warnings };
}

/** Whichever cell is a number is the quantity; the other is the article. */
function readRow(cells: string[]): InventoryRow | null {
  const [first, second] = cells;
  if (first === undefined) return null;

  // A single column is a list of articles, one each.
  if (second === undefined) return isArticle(first) ? { article: first, quantity: 1 } : null;

  const firstCount = toCount(first);
  const secondCount = toCount(second);

  if (secondCount !== null && isArticle(first)) return { article: first, quantity: secondCount };
  if (firstCount !== null && isArticle(second)) return { article: second, quantity: firstCount };
  return null;
}

function toCount(value: string): number | null {
  const count = Number(value.replace(",", "."));
  return Number.isFinite(count) && count >= 0 ? Math.floor(count) : null;
}

function isArticle(value: string): boolean {
  return /^[0-9]{4,6}$/.test(value);
}
