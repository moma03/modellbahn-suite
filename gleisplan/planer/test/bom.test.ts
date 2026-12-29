import { beforeAll, describe, expect, it } from "vitest";
import { parseInventoryCsv } from "../src/app/inventory-csv.js";
import { IDENTITY_POSE } from "../src/core/geometry/pose.js";
import { bomToCsv, buildBom, indexByArticle, resolveInventory } from "../src/core/inventory/bom.js";
import { rectangleBoard } from "../src/core/layout/board.js";
import { emptyLayout, type Layout, nextPieceId } from "../src/core/layout/model.js";
import { appendPiece, placePiece } from "../src/core/layout/operations.js";
import { openPorts, type PieceLookup } from "../src/core/layout/query.js";
import { layoutStats } from "../src/core/layout/stats.js";
import type { DerivedPiece } from "../src/core/library/derive.js";
import type { Library } from "../src/core/library/loader.js";
import { loadLibraryFromDisk } from "./helpers/load-library.js";

let library: Library;
let lookup: PieceLookup;

beforeAll(() => {
  library = loadLibraryFromDisk();
  lookup = (id) => library.pieces.get(id);
});

function definition(id: string): DerivedPiece {
  const found = library.pieces.get(id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
}

function chain(layout: Layout, definitionId: string, count: number): void {
  const derived = definition(definitionId);
  placePiece(layout, lookup, nextPieceId(layout), derived, IDENTITY_POSE);

  for (let i = 1; i < count; i++) {
    const target = openPorts(layout, lookup).at(-1);
    if (!target) throw new Error("no free end");
    appendPiece(layout, lookup, nextPieceId(layout), derived, target);
  }
}

describe("parts list", () => {
  it("counts what the plan uses", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 5);

    const bom = buildBom(layout, lookup);
    expect(bom.lines).toHaveLength(1);
    expect(bom.lines[0]?.needed).toBe(5);
    expect(bom.totalNeeded).toBe(5);
  });

  it("works out what is still to buy", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 12);
    layout.inventory = { "maerklin-c/24130": 8 };

    const [line] = buildBom(layout, lookup).lines;
    expect(line?.owned).toBe(8);
    expect(line?.shortfall).toBe(4);
    expect(line?.spare).toBe(0);
  });

  it("counts nothing to buy when there is enough", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 4);
    layout.inventory = { "maerklin-c/24130": 10 };

    const [line] = buildBom(layout, lookup).lines;
    expect(line?.shortfall).toBe(0);
    expect(line?.spare).toBe(6);
  });

  it("lists owned track the plan does not use", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 2);
    layout.inventory = { "maerklin-c/24188": 6 };

    // "What else could I lay with what is in the box?" needs the unused stock.
    const straight = buildBom(layout, lookup).lines.find((line) => line.article === "24188");
    expect(straight?.needed).toBe(0);
    expect(straight?.spare).toBe(6);
  });

  it("exports as CSV with the numbers that matter", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 3);
    layout.inventory = { "maerklin-c/24130": 1 };

    const lines = bomToCsv(buildBom(layout, lookup)).trim().split("\n");
    expect(lines[0]).toBe("article,name,needed,owned,shortfall");
    expect(lines[1]).toMatch(/^24130,"Curved track, R1 = 360 mm, 30°",3,1,2$/);
  });
});

describe("importing a stock list", () => {
  const index = () => indexByArticle(library.pieces.values());

  it("resolves article numbers to library pieces", () => {
    const { inventory, warnings } = resolveInventory(
      [
        { article: "24130", quantity: 24 },
        { article: "24188", quantity: 8 },
      ],
      index(),
    );

    expect(inventory).toEqual({ "maerklin-c/24130": 24, "maerklin-c/24188": 8 });
    expect(warnings).toEqual([]);
  });

  it("reports an article it does not know rather than dropping it", () => {
    const { inventory, warnings } = resolveInventory([{ article: "99999", quantity: 3 }], index());

    expect(inventory).toEqual({});
    expect(warnings[0]).toMatch(/99999/);
  });

  it("adds up repeated lines for the same article", () => {
    const { inventory } = resolveInventory(
      [
        { article: "24130", quantity: 6 },
        { article: "24130", quantity: 6 },
      ],
      index(),
    );

    expect(inventory["maerklin-c/24130"]).toBe(12);
  });
});

describe("reading a stock CSV", () => {
  it("takes a plain article and quantity list", () => {
    expect(parseInventoryCsv("24130,24\n24188,8").rows).toEqual([
      { article: "24130", quantity: 24 },
      { article: "24188", quantity: 8 },
    ]);
  });

  it("skips a header row", () => {
    const { rows, warnings } = parseInventoryCsv("article,quantity\n24130,24");

    expect(rows).toEqual([{ article: "24130", quantity: 24 }]);
    expect(warnings).toEqual([]);
  });

  it("copes with semicolons, as German spreadsheets write them", () => {
    expect(parseInventoryCsv("24130;24\n24188;8").rows).toEqual([
      { article: "24130", quantity: 24 },
      { article: "24188", quantity: 8 },
    ]);
  });

  it("does not mind which column the quantity is in", () => {
    expect(parseInventoryCsv("12,24130").rows).toEqual([{ article: "24130", quantity: 12 }]);
  });

  it("treats a bare article list as one each", () => {
    expect(parseInventoryCsv("24130\n24188").rows).toEqual([
      { article: "24130", quantity: 1 },
      { article: "24188", quantity: 1 },
    ]);
  });

  it("reports a line it cannot read", () => {
    const { rows, warnings } = parseInventoryCsv("24130,24\nsome rubbish,here");

    expect(rows).toHaveLength(1);
    expect(warnings).toHaveLength(1);
  });
});

describe("statistics", () => {
  it("measures the plan", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 4);
    layout.board = rectangleBoard(2400, 1200);

    const stats = layoutStats(layout, lookup);
    expect(stats.pieces).toBe(4);
    expect(stats.turnouts).toBe(0);
    expect(stats.trackLengthMm).toBeCloseTo(4 * 188.3, 6);
    expect(stats.openEnds).toBe(2);
    expect(stats.boardAreaMm2).toBe(2_880_000);
  });

  it("measures the route a turnout is set to, not both of them", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24611"), IDENTITY_POSE);

    // Set to "straight", so it counts as its 188.3 mm through road.
    const stats = layoutStats(layout, lookup);
    expect(stats.turnouts).toBe(1);
    expect(stats.trackLengthMm).toBeCloseTo(188.3, 6);
  });
});
