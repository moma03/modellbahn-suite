import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { beforeAll, describe, expect, it } from "vitest";
import { IDENTITY_POSE } from "../src/core/geometry/pose.js";
import {
  LAYOUT_ENTRY,
  looksLikeZip,
  MIMETYPE,
  packArchive,
  unpackArchive,
} from "../src/core/io/container.js";
import { PLAIN_FORMAT_VERSION } from "../src/core/io/format.js";
import {
  packLayout,
  parseLayoutFile,
  serialiseLayout,
  toFile,
  unpackLayout,
} from "../src/core/io/serialise.js";
import { boardAreaMm2, rectangleBoard } from "../src/core/layout/board.js";
import { emptyLayout, type Layout, nextPieceId } from "../src/core/layout/model.js";
import { appendPiece, placePiece } from "../src/core/layout/operations.js";
import { openPorts, type PieceLookup } from "../src/core/layout/query.js";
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

/** An oval with a turnout, a board, a set grid and some stock: one of everything. */
function sampleLayout(): Layout {
  const layout = emptyLayout();
  const curve = definition("maerklin-c/24130");

  placePiece(layout, lookup, nextPieceId(layout), definition("maerklin-c/24611"), IDENTITY_POSE);
  for (let i = 0; i < 6; i++) {
    const target = openPorts(layout, lookup).at(-1);
    if (!target) throw new Error("no free end");
    appendPiece(layout, lookup, nextPieceId(layout), curve, target);
  }

  layout.board = rectangleBoard(2400, 1200);
  layout.grid = { spacingMm: 360, origin: { x: 12, y: 34 }, angle: 30 };
  layout.inventory = { "maerklin-c/24130": 24, "maerklin-c/24611": 2 };
  return layout;
}

describe("saving and opening", () => {
  it("comes back exactly as it went in", () => {
    const before = sampleLayout();
    const { layout: after } = parseLayoutFile(JSON.parse(serialiseLayout(before, lookup)));

    expect(after).toEqual(before);
  });

  it("writes each joint once, not once per end", () => {
    const layout = sampleLayout();
    const file = toFile(layout, lookup);

    // The editor indexes links from both ends; the file should not.
    expect(Object.keys(layout.links)).toHaveLength(file.connections.length * 2);
  });

  it("saves the same bytes twice running", () => {
    const layout = sampleLayout();
    const strip = (text: string) => text.replace(/"savedAt": "[^"]*"/, "");

    expect(strip(serialiseLayout(layout, lookup))).toBe(strip(serialiseLayout(layout, lookup)));
  });

  it("carries the definitions it uses, so the file stands alone", () => {
    const file = toFile(sampleLayout(), lookup);

    expect(Object.keys(file.definitions).sort()).toEqual(["maerklin-c/24130", "maerklin-c/24611"]);
    // Enough to redraw with: geometry, not just a name.
    expect(file.definitions["maerklin-c/24130"]?.paths[0]?.segments).toEqual([
      { arc: { radius: 360, sweep: 30 } },
    ]);
  });

  it("draws an opened file from its own definitions, not today's library", () => {
    const file = toFile(sampleLayout(), lookup);
    // Someone corrects the library: this file's curve was 360 mm and must stay so.
    const curve = file.definitions["maerklin-c/24130"];
    if (!curve) throw new Error("no curve in the file");
    file.definitions["maerklin-c/24130"] = {
      ...curve,
      paths: [{ ...curve.paths[0]!, segments: [{ arc: { radius: 999, sweep: 30 } }] }],
    };

    const { definitions } = parseLayoutFile(JSON.parse(JSON.stringify(file)));
    const embedded = definitions.get("maerklin-c/24130");

    expect(embedded?.piece.paths[0]?.segments).toEqual([{ arc: { radius: 999, sweep: 30 } }]);
    // Ports are re-derived from the embedded geometry, not copied from the library.
    expect(embedded?.ports.b?.x).toBeCloseTo(999 * Math.sin(Math.PI / 6), 6);
  });

  it("refuses a file from a newer build rather than guessing", () => {
    const file = toFile(sampleLayout(), lookup);

    expect(() => parseLayoutFile({ ...file, formatVersion: 99 })).toThrow(/newer version/);
  });

  it("refuses something that is not a layout at all", () => {
    expect(() => parseLayoutFile({ hello: "world" })).toThrow(/formatVersion/);
    expect(() => parseLayoutFile("nope")).toThrow(/expected a JSON object/);
  });

  it("reports a connection naming a piece that is not there", () => {
    const file = toFile(sampleLayout(), lookup);
    file.connections.push({
      a: { piece: "ghost", port: "a" },
      b: { piece: "p1", port: "b" },
    });

    const { warnings } = parseLayoutFile(JSON.parse(JSON.stringify(file)));
    expect(warnings).toHaveLength(1);
  });

  it("opens an empty layout", () => {
    const { layout } = parseLayoutFile(JSON.parse(serialiseLayout(emptyLayout(), lookup)));

    expect(layout).toEqual(emptyLayout());
  });
});

describe("older files", () => {
  it("brings a version 1 signal forward: one address becomes a list, the aspect goes", () => {
    const layout = sampleLayout();
    const current = toFile(layout, lookup) as Record<string, unknown>;
    const [piece] = Object.keys(layout.pieces);

    // A file as version 1 wrote it: an aspect the signal was left showing, and
    // room for exactly one decoder address.
    const version1 = {
      ...current,
      formatVersion: 1,
      accessories: [
        {
          uid: "s1",
          def: "db/hp-light",
          piece,
          atMm: 90,
          side: "right",
          facing: true,
          aspect: "hp0",
          address: 21,
        },
      ],
    };

    const { layout: opened, warnings } = parseLayoutFile(JSON.parse(JSON.stringify(version1)));

    expect(warnings).toEqual([]);
    expect(opened.accessories.s1?.addresses).toEqual([21]);
    expect(opened.accessories.s1).not.toHaveProperty("aspect");
  });

  it("brings a version 3 baseboard forward as the shape it was drawn as", () => {
    const layout = sampleLayout();
    const current = toFile(layout, lookup) as Record<string, unknown>;

    // Version 3 held one polygon; version 4 holds the shapes a board is built
    // from, of which a drawn polygon is one.
    const version3 = {
      ...current,
      formatVersion: 3,
      board: {
        shape: [
          { x: 0, y: 0 },
          { x: 2400, y: 0 },
          { x: 2400, y: 1200 },
          { x: 0, y: 1200 },
        ],
      },
    };

    const { layout: opened, warnings } = parseLayoutFile(JSON.parse(JSON.stringify(version3)));

    expect(warnings).toEqual([]);
    expect(opened.board?.parts).toHaveLength(1);
    expect(opened.board?.parts[0]?.kind).toBe("polygon");
    expect(boardAreaMm2(opened.board!)).toBeCloseTo(2_880_000, 3);
  });

  it("takes an unwired version 1 signal as wired to nothing", () => {
    const layout = sampleLayout();
    const current = toFile(layout, lookup) as Record<string, unknown>;
    const [piece] = Object.keys(layout.pieces);

    const version1 = {
      ...current,
      formatVersion: 1,
      accessories: [
        {
          uid: "s1",
          def: "db/hp-light",
          piece,
          atMm: 5,
          side: "left",
          facing: false,
          aspect: "hp0",
          address: null,
        },
      ],
    };

    const { layout: opened } = parseLayoutFile(JSON.parse(JSON.stringify(version1)));
    expect(opened.accessories.s1?.addresses).toEqual([]);
  });
});

describe("the .omrp container", () => {
  it("round-trips a layout through the zip", () => {
    const before = sampleLayout();
    const { layout } = unpackLayout(packLayout(before, lookup));

    expect(layout).toEqual(before);
  });

  it("is a zip any tool can open, with the layout at a predictable path", () => {
    const bytes = packLayout(sampleLayout(), lookup);
    const entries = unzipSync(bytes);

    expect(looksLikeZip(bytes)).toBe(true);
    expect(Object.keys(entries)).toContain(LAYOUT_ENTRY);
    expect(JSON.parse(strFromU8(entries[LAYOUT_ENTRY]!)).formatVersion).toBe(PLAIN_FORMAT_VERSION);
  });

  it("leads with an uncompressed mimetype, so the format is sniffable", () => {
    const bytes = packLayout(sampleLayout(), lookup);

    // Same trick as ODF and EPUB: the type is readable from the first bytes
    // without inflating anything.
    expect(strFromU8(bytes.slice(30, 30 + "mimetype".length))).toBe("mimetype");
    expect(strFromU8(unzipSync(bytes).mimetype!)).toBe(MIMETYPE);
  });

  it("still opens a bare layout.json saved before the container existed", () => {
    const json = serialiseLayout(sampleLayout(), lookup);
    const { layout } = unpackLayout(strToU8(json));

    expect(layout).toEqual(sampleLayout());
  });

  it("files assets under assets/, however they were named", () => {
    // What a later version might add: scenery artwork, a thumbnail, a photo.
    const archive = unpackArchive(
      packArchive(
        serialiseLayout(sampleLayout(), lookup),
        new Map([
          ["assets/station.svg", new Uint8Array([1, 2, 3])],
          ["shed.png", new Uint8Array([4, 5])],
        ]),
      ),
    );

    expect([...archive.assets.keys()].sort()).toEqual(["assets/shed.png", "assets/station.svg"]);
  });

  it("puts assets back where it found them", () => {
    const assets = new Map([["assets/station.svg", new Uint8Array([1, 2, 3])]]);
    const opened = unpackLayout(packLayout(sampleLayout(), lookup, assets));

    // Opened, then saved again by a build that has no idea what these are.
    const resaved = unpackLayout(packLayout(opened.layout, lookup, opened.assets));

    expect([...resaved.assets.keys()]).toEqual(["assets/station.svg"]);
    expect([...(resaved.assets.get("assets/station.svg") ?? [])]).toEqual([1, 2, 3]);
  });

  it("refuses a zip that is not a layout", () => {
    const notALayout = zipSync({ "readme.txt": strToU8("hello") });

    expect(() => unpackLayout(notALayout)).toThrow(/no layout\.json/);
  });
});
