import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { library, lookupPiece } from "../src/app/library-source.js";
import { useEditor } from "../src/app/store.js";
import { readImport } from "../src/core/io/importers/index.js";
import { applyImport, importUnderlay } from "../src/core/io/importers/apply.js";
import { matchTracks } from "../src/core/io/importers/match.js";
import { LAYOUT_ENTRY } from "../src/core/io/container.js";
import { packLayout, unpackLayout } from "../src/core/io/serialise.js";
import { emptyLayout } from "../src/core/layout/model.js";
import { rescaleUnderlay, type Underlay, underlayBounds } from "../src/core/layout/underlay.js";

// All fixtures are written here by hand; nothing comes from another program.

const inch = (mm: number) => (mm / 25.4).toFixed(6);
/** Board millimetres (y down) as XTrackCAD inches in a 100 inch deep room. */
const at = (x: number, y: number) => `${inch(x + 254)} ${(100 - (y + 254) / 25.4).toFixed(6)}`;
const sin = (deg: number) => Math.sin((deg * Math.PI) / 180);
const cos = (deg: number) => Math.cos((deg * Math.PI) / 180);

const turnoutEnd = at(424.6 * sin(22.5), -424.6 * (1 - cos(22.5)));
const XTC = `#XTrackCAD Version: 5.2.0
VERSION 12 5.2.0
SCALE HO
ROOMSIZE 120.000000 x 100.000000
LAYERS 0 1 0 1 255 0 0 0 0 "Main"
LAYERS CURRENT 0
TURNOUT 1 0 0 0 0 HO 2 ${at(0, 0)} 0 0.000000 "Märklin\tTurnout left\t2262"
\tE4 ${at(0, 0)} 270.000000 0 0 0 0
\tT4 2 ${at(168.9, 0)} 90.000000 0 0 0 0
\tE4 ${turnoutEnd} 67.500000 0 0 0 0
\tP "Normal" 1
\tS 0 0.000000 0.000000 0.000000 ${inch(168.9)} 0.000000
\tC 0 0.000000 ${inch(424.6)} 0.000000 ${inch(424.6)} 157.500000 22.500000
\tEND$SEGS
STRAIGHT 2 0 0 0 0 HO 2 0 0
\tT4 1 ${at(168.9, 0)} 270.000000 0 0 0 0
\tE4 ${at(348.9, 0)} 90.000000 0 0 0 0
\tEND$SEGS
CURVE 3 0 0 0 0 HO 2 ${at(600, 360)} 0 ${inch(360)} 0 0 0
\tE4 ${at(600, 0)} 270.000000 0 0 0 0
\tE4 ${at(780, 360 * (1 - cos(30)))} 120.000000 0 0 0 0
\tEND$SEGS
STRAIGHT 4 0 0 0 0 HO 2 0 0
\tE4 ${at(0, 500)} 270.000000 0 0 0 0
\tE4 ${at(123, 500)} 90.000000 0 0 0 0
\tEND$SEGS
DRAW 5 0 0 0 0 0.000000 0.000000 0 0.000000
\tL 0 0.000000 1.000000 1.000000 5.000000 1.000000
\tY4 0 0.000000 3 0
\t\t1.0 1.0 0
\t\t2.0 1.0 0
\t\t2.0 2.0 0
\tEND$SEGS
END$TRACKS
`;

const JMRI = `<?xml version="1.0"?>
<layout-config>
  <LayoutEditor name="x" panelwidth="500">
    <positionablepoint ident="A1" type="1" x="0" y="0" />
    <positionablepoint ident="A2" type="1" x="300" y="0" />
    <positionablepoint ident="A3" type="1" x="300" y="80" />
    <layoutturnout ident="TO1" type="2" xcen="100" ycen="0" xb="120" yb="0" xc="120" yc="20" />
    <tracksegment ident="T1" connect1name="A1" type1="1" connect2name="TO1" type2="2" arc="no" />
    <tracksegment ident="T2" connect1name="TO1" type1="3" connect2name="A2" type2="1" arc="no" />
    <tracksegment ident="T3" connect1name="TO1" type1="4" connect2name="A3" type2="1" arc="yes" angle="30" flip="no" />
    <tracksegment ident="T4" connect1name="A1" type1="1" connect2name="A3" type2="1" hidden="yes" />
    <!-- <tracksegment connect1name="A1" type1="1" connect2name="A2" type2="1" /> -->
    <backgroundimage url="file:///etc/passwd" />
  </LayoutEditor>
</layout-config>`;

const pairs = (...values: (string | number)[]) => values.join("\n");
const DXF = `${pairs(
  0,
  "SECTION",
  2,
  "HEADER",
  9,
  "$INSUNITS",
  70,
  5,
  0,
  "ENDSEC",
  0,
  "SECTION",
  2,
  "BLOCKS",
  0,
  "BLOCK",
  2,
  "B",
  10,
  0,
  20,
  0,
  0,
  "LINE",
  10,
  0,
  20,
  0,
  11,
  10,
  21,
  0,
  0,
  "ENDBLK",
  0,
  "ENDSEC",
  0,
  "SECTION",
  2,
  "ENTITIES",
  0,
  "LINE",
  10,
  0,
  20,
  0,
  11,
  100,
  21,
  50,
  0,
  "ARC",
  10,
  0,
  20,
  0,
  40,
  10,
  50,
  0,
  51,
  90,
  0,
  "LWPOLYLINE",
  90,
  2,
  70,
  0,
  10,
  0,
  20,
  0,
  42,
  1,
  10,
  20,
  20,
  0,
  0,
  "POLYLINE",
  70,
  1,
  0,
  "VERTEX",
  10,
  0,
  20,
  0,
  0,
  "VERTEX",
  10,
  5,
  20,
  5,
  0,
  "SEQEND",
  0,
  "INSERT",
  2,
  "B",
  10,
  1000,
  20,
  0,
  50,
  90,
  0,
  "MTEXT",
  1,
  "hello",
  0,
  "ENDSEC",
  0,
  "EOF",
)}\n`;

function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(32);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

const read = (name: string, text: string) => readImport(name, strToU8(text));
const system = library.systems.get("maerklin-k") ?? null;

describe("XTrackCAD", () => {
  const result = read("a.xtc", XTC);
  const matches = matchTracks(result, system, library.pieces.values());

  it("reads track, drawings and layers in millimetres", () => {
    expect(result.tracks.map((t) => t.kind)).toEqual(["turnout", "straight", "curve", "straight"]);
    expect(result.tracks[2]?.radiusMm).toBeCloseTo(360, 1);
    expect(result.tracks[2]?.angleDeg).toBeCloseTo(30, 1);
    expect(result.layers).toEqual(["Main"]);
    expect(result.lines).toHaveLength(2);
    expect(result.units).toBe("mm");
  });

  it("matches by article, then by shape, and says why the rest is unknown", () => {
    expect(matches.matched.map((m) => [m.piece.piece.article, m.by])).toEqual([
      ["2262", "article"],
      ["2200", "shape"],
      ["2221", "shape"],
    ]);
    expect(matches.unmatched).toHaveLength(1);
    expect(matches.unmatched[0]?.reason).toContain("no piece of this shape");
    expect(
      matchTracks(result, system, library.pieces.values(), { byShape: false }).matched,
    ).toHaveLength(1);
  });

  it("never matches across modelling scales", () => {
    const other = read("a.xtc", XTC.replace("SCALE HO", "SCALE N"));
    expect(matchTracks(other, system, library.pieces.values()).matched).toHaveLength(0);
  });

  it("lays joined pieces and the rest as a drawing, saved as format 7", () => {
    const layout = emptyLayout();
    const { underlay } = importUnderlay(result, matches, "a.xtc", 1, [], "t");
    applyImport(layout, lookupPiece, matches, underlay);
    expect(Object.keys(layout.pieces)).toHaveLength(3);
    expect(Object.keys(layout.links)).toHaveLength(2);
    expect(layout.underlays[0]?.lines).toHaveLength(3);

    const bytes = packLayout(layout, lookupPiece);
    expect(JSON.parse(new TextDecoder().decode(unzipSync(bytes)[LAYOUT_ENTRY])).formatVersion).toBe(
      7,
    );
    expect(unpackLayout(bytes).layout.underlays).toEqual(layout.underlays);
  });

  it("is one undo step in the editor", () => {
    useEditor.getState().newLayout();
    const { underlay } = importUnderlay(result, matches, "a.xtc", 1, [], "t");
    useEditor.getState().applyImport(matches, underlay, null);
    expect(Object.keys(useEditor.getState().layout.pieces)).toHaveLength(3);
    useEditor.getState().undo();
    expect(useEditor.getState().layout).toMatchObject({ pieces: {}, underlays: [] });
  });

  it("lays thousands of pieces without stalling", () => {
    const rows = Array.from({ length: 3000 }, (_, i) => {
      const x = (i % 50) * 180;
      const y = Math.floor(i / 50) * 100;
      return `STRAIGHT ${i} 0 0 0 0 H0 2 0 0\n\tE4 ${at(x, y)} 270 0\n\tE4 ${at(x + 180, y)} 90 0\n\tEND$SEGS`;
    });
    const started = performance.now();
    const many = read("a.xtc", `#XTrackCAD\n${rows.join("\n")}\nEND$TRACKS\n`);
    const fitted = matchTracks(many, system, library.pieces.values());
    const layout = emptyLayout();
    applyImport(layout, lookupPiece, fitted, null);
    expect(Object.keys(layout.links)).toHaveLength(2 * 60 * 49);
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it("reads the zipped form", () => {
    const bytes = zipSync({ "plan.xtc": strToU8(XTC) });
    expect(readImport("a.xtce", bytes).tracks).toHaveLength(4);
  });

  it("refuses a cut-off file and survives numbers that are none", () => {
    expect(() => read("a.xtc", XTC.slice(0, 600))).toThrow(/cut off/);
    const bad = read(
      "a.xtc",
      XTC.replaceAll("270.000000", "NaN").replace("1.000000 5", "Infinity 5"),
    );
    expect(bad.tracks).toHaveLength(4);
    expect(
      [...bad.lines, ...bad.tracks.flatMap((t) => t.lines)].flat().every(Number.isFinite),
    ).toBe(true);
  });
});

describe("JMRI Layout Editor", () => {
  it("becomes a drawing whose scale is still to be set", () => {
    const result = read("panel.xml", JMRI);
    expect(result.tracks).toHaveLength(0);
    expect(result.units).toBe("picture");
    expect(result.found.map((f) => f.count)).toEqual([3, 1]);
    // Two lines for the turnout itself, three segments.
    expect(result.lines).toHaveLength(5);
    expect(result.warnings.join(" ")).toContain("background picture is not loaded");
    expect(result.warnings.join(" ")).toContain("1 track segment(s) the panel hides");
  });

  it("refuses a DTD, a broken file and absurd nesting", () => {
    const dtd = `<?xml version="1.0"?><!DOCTYPE layout-config [<!ENTITY a "aaaa">]>${JMRI.slice(21)}`;
    expect(() => read("p.xml", dtd)).toThrow(/DTD/);
    expect(() => read("p.xml", JMRI.slice(0, 200))).toThrow(/broken/);
    expect(() => read("p.xml", `<layout-config>${"<a>".repeat(100)}`)).toThrow(/nested/);
  });
});

describe("DXF", () => {
  it("flattens lines, arcs, polylines and blocks, in the stated unit", () => {
    const result = read("a.dxf", DXF);
    expect(result.units).toBe("mm");
    expect(result.mmPerUnit).toBe(10);
    expect(result.lines).toHaveLength(5);
    // y is turned over, and the inserted block stands upright at x = 1000.
    expect(result.lines[0]).toEqual([0, 0, 100, -50]);
    expect(result.lines[4]).toEqual([1000, 0, 1000, -10]);
    expect(result.warnings.join(" ")).toContain("MTEXT");
  });

  it("asks for the unit when none is stated", () => {
    expect(read("a.dxf", DXF.replace("$INSUNITS\n70\n5", "$INSUNITS\n70\n0")).units).toBe("ask");
  });

  it("refuses binary, cut-off and self-inserting files", () => {
    expect(() => read("a.dxf", "AutoCAD Binary DXF\r\n\x1a\x00")).toThrow(/ASCII/);
    expect(() => read("a.dxf", DXF.slice(0, 120))).toThrow(/cut off|broken/);
    const loop = `${pairs(
      0,
      "SECTION",
      2,
      "BLOCKS",
      0,
      "BLOCK",
      2,
      "L",
      ...Array.from({ length: 50 }, () => pairs(0, "INSERT", 2, "L")),
      0,
      "ENDBLK",
      0,
      "ENDSEC",
      0,
      "SECTION",
      2,
      "ENTITIES",
      0,
      "INSERT",
      2,
      "L",
      0,
      "ENDSEC",
      0,
      "EOF",
    )}\n`;
    expect(() => read("a.dxf", loop)).toThrow(/too many/);
  });

  it("stops at a limit instead of freezing on a huge file", () => {
    const lines = "0\nLINE\n10\n0\n20\n0\n11\n1\n21\n1\n".repeat(150_000);
    const huge = `0\nSECTION\n2\nENTITIES\n${lines}0\nENDSEC\n0\nEOF\n`;
    const started = performance.now();
    expect(() => read("a.dxf", huge)).toThrow(/too many/);
    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe("pictures", () => {
  it("reads the size of a PNG and an SVG", () => {
    expect(readImport("p.png", png(800, 600)).picture).toMatchObject({ width: 800, height: 600 });
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><script>x()</script></svg>';
    expect(read("p.svg", svg).picture).toMatchObject({ type: "svg", width: 40, height: 20 });
  });

  it("refuses a pixel bomb, a broken picture and an SVG with a DTD", () => {
    expect(() => readImport("p.png", png(100_000, 100_000))).toThrow(/pixels/);
    expect(() => readImport("p.png", png(1, 1).slice(0, 10))).toThrow(/broken/);
    expect(() => read("p.svg", '<!DOCTYPE svg><svg xmlns="x" width="1" height="1"/>')).toThrow();
  });

  it("is stored in the file only while an underlay shows it", () => {
    const result = readImport("p.png", png(800, 600));
    const layout = emptyLayout();
    const applied = importUnderlay(result, { matched: [], unmatched: [] }, "p.png", 2, [], "t");
    applyImport(layout, lookupPiece, { matched: [], unmatched: [] }, applied.underlay);
    const assets = new Map([applied.asset as [string, Uint8Array]]);
    const opened = unpackLayout(packLayout(layout, lookupPiece, assets));
    expect(opened.assets.size).toBe(1);
    expect(underlayBounds(opened.layout.underlays[0] as Underlay).maxX).toBe(1600);

    layout.underlays = [];
    const without = unpackLayout(packLayout(layout, lookupPiece, assets));
    expect(without.assets.size).toBe(0);
  });
});

describe("other programs' own files", () => {
  it("says which export to use instead", () => {
    expect(() => read("a.tra", "x")).toThrow(/DXF/);
    expect(() => read("a.any", "x")).toThrow(/JMRI/);
    expect(() => read("a.scarm", "x")).toThrow(/picture/);
    expect(() => read("a.bin", "x")).toThrow(/not recognised/);
  });
});

describe("underlay scale", () => {
  it("keeps the first tapped point where it is", () => {
    const underlay = { x: 100, y: 0, scale: 2 } as Underlay;
    expect(rescaleUnderlay(underlay, { x: 200, y: 0 }, { x: 300, y: 0 }, 50)).toEqual({
      x: 150,
      y: 0,
      scale: 1,
    });
    expect(rescaleUnderlay(underlay, { x: 0, y: 0 }, { x: 0, y: 0 }, 50)).toBeNull();
    expect(rescaleUnderlay(underlay, { x: 0, y: 0 }, { x: 1, y: 0 }, Number.NaN)).toBeNull();
  });
});
