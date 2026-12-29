import { beforeAll, describe, expect, it } from "vitest";
import { offsetPath } from "../src/core/geometry/offset.js";
import { IDENTITY_POSE } from "../src/core/geometry/pose.js";
import { advanceSegment } from "../src/core/geometry/segment.js";
import { distance } from "../src/core/geometry/vec.js";
import { rectangleBoard } from "../src/core/layout/board.js";
import { emptyLayout, type Layout, nextPieceId } from "../src/core/layout/model.js";
import { appendPiece, placePiece } from "../src/core/layout/operations.js";
import { openPorts, type PieceLookup } from "../src/core/layout/query.js";
import type { Library } from "../src/core/library/loader.js";
import { layoutToDxf } from "../src/render/export/dxf.js";
import { sceneToEmbed } from "../src/render/export/embed.js";
import { arcToBeziers, sceneToTiledPdf } from "../src/render/export/pdf.js";
import { sceneToSvg } from "../src/render/export/svg.js";
import { buildScene } from "../src/render/scene.js";
import { loadLibraryFromDisk } from "./helpers/load-library.js";

let library: Library;
let lookup: PieceLookup;

beforeAll(() => {
  library = loadLibraryFromDisk();
  lookup = (id) => library.pieces.get(id);
});

function definition(id: string) {
  const found = library.pieces.get(id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
}

function oval(): Layout {
  const layout = emptyLayout();
  const lay = (id: string, count: number) => {
    for (let i = 0; i < count; i++) {
      const target = openPorts(layout, lookup).at(-1);
      const uid = nextPieceId(layout);
      if (target) appendPiece(layout, lookup, uid, definition(id), target);
      else placePiece(layout, lookup, uid, definition(id), IDENTITY_POSE);
    }
  };
  lay("maerklin-c/24188", 3);
  lay("maerklin-c/24130", 6);
  lay("maerklin-c/24188", 3);
  lay("maerklin-c/24130", 6);
  return layout;
}

describe("offsetting a path", () => {
  it("keeps a parallel exactly the offset away, all along it", () => {
    // An arc's parallel is a concentric arc, so this is exact rather than close.
    // If it were approximated, a printed roadbed edge would wander.
    const segments = [{ arc: { radius: 360, sweep: 30 } }, { line: 100 }];
    const offset = offsetPath(IDENTITY_POSE, segments, 20);

    expect(distance(IDENTITY_POSE, offset.start)).toBeCloseTo(20, 9);

    const end = advanceSegment(advanceSegment(IDENTITY_POSE, segments[0]!), segments[1]!);
    const offsetEnd = advanceSegment(
      advanceSegment(offset.start, offset.segments[0]!),
      offset.segments[1]!,
    );
    expect(distance(end, offsetEnd)).toBeCloseTo(20, 9);
    // Parallel, so the direction is unchanged the whole way.
    expect(offsetEnd.angle).toBeCloseTo(end.angle, 9);
  });

  it("turns tighter on the inside of a bend and wider on the outside", () => {
    const arc = [{ arc: { radius: 360, sweep: 30 } }];
    const inside = offsetPath(IDENTITY_POSE, arc, 20).segments[0];
    const outside = offsetPath(IDENTITY_POSE, arc, -20).segments[0];

    expect(inside).toEqual({ arc: { radius: 340, sweep: 30 } });
    expect(outside).toEqual({ arc: { radius: 380, sweep: 30 } });
  });
});

describe("an arc as Béziers", () => {
  it("stays on the circle between its ends", () => {
    // The whole reason to use curves rather than a polyline: a router or a
    // printer following this must not cut or draw flats.
    const centre = { x: 0, y: 360 };
    let worst = 0;

    for (const sweep of [7.5, 30, 90, 180]) {
      let from = { x: 0, y: 0 };
      for (const curve of arcToBeziers(IDENTITY_POSE, { arc: { radius: 360, sweep } })) {
        for (let i = 0; i <= 100; i++) {
          const t = i / 100;
          const u = 1 - t;
          const point = {
            x:
              u ** 3 * from.x +
              3 * u * u * t * curve.c1.x +
              3 * u * t * t * curve.c2.x +
              t ** 3 * curve.to.x,
            y:
              u ** 3 * from.y +
              3 * u * u * t * curve.c1.y +
              3 * u * t * t * curve.c2.y +
              t ** 3 * curve.to.y,
          };
          worst = Math.max(worst, Math.abs(distance(centre, point) - 360));
        }
        from = curve.to;
      }
    }

    // 1.5 µm on an R1 curve: finer than a printer puts ink down, and finer than
    // a router's runout. The number is worth pinning because the reason to use
    // curves at all is that a polyline would cut flats you can feel.
    expect(worst).toBeLessThan(0.002);
  });

  it("splits anything past a forty-five degree bite", () => {
    expect(arcToBeziers(IDENTITY_POSE, { arc: { radius: 360, sweep: 30 } })).toHaveLength(1);
    expect(arcToBeziers(IDENTITY_POSE, { arc: { radius: 360, sweep: 90 } })).toHaveLength(2);
    expect(arcToBeziers(IDENTITY_POSE, { arc: { radius: 360, sweep: -180 } })).toHaveLength(4);
  });
});

describe("SVG export", () => {
  it("is self-contained and its own size in millimetres", () => {
    const layout = oval();
    const svg = sceneToSvg(buildScene(layout, lookup), { background: "#ffffff" });

    // A drawing that measures its true size is what makes the PNG and the embed
    // agree with the plan, and what lets a drawing program open it 1:1.
    expect(svg).toMatch(/width="[\d.]+mm" height="[\d.]+mm"/);
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    // Nothing to fetch: no stylesheet, no font file, no linked image.
    expect(svg).not.toMatch(/<(script|style|use|image)\b/);
    expect(svg).not.toContain("http://localhost");
    expect(svg).toContain("A ");
  });

  it("draws the board under the track", () => {
    const layout = oval();
    layout.board = rectangleBoard(2000, 1200, { x: -300, y: -300 });

    const svg = sceneToSvg(buildScene(layout, lookup));
    // Painted first, so the ballast sits on top of it rather than under.
    expect(svg.indexOf("#f1f5f9")).toBeLessThan(svg.indexOf("#dbe2ea"));
  });
});

describe("PDF template", () => {
  it("tiles a plan across A4 and says how many sheets", () => {
    const layout = oval();
    const scene = buildScene(layout, lookup, { style: "print" });
    const pdf = sceneToTiledPdf(scene, "Test oval");

    expect(pdf.sheets).toBe(pdf.columns * pdf.rows);
    expect(pdf.sheets).toBeGreaterThan(1);

    const text = new TextDecoder("latin1").decode(pdf.bytes);
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    expect((text.match(/\/Type \/Page\b/g) ?? []).length).toBe(pdf.sheets);
  });

  it("makes every page A4 to the point", () => {
    // 210 x 297 mm at 72 points to the inch. This number is the whole feature:
    // if the media box is wrong, "actual size" prints the wrong size.
    const scene = buildScene(oval(), lookup, { style: "print" });
    const text = new TextDecoder("latin1").decode(sceneToTiledPdf(scene, "x").bytes);

    expect(text).toContain("/MediaBox [0 0 595.276 841.89]");
    expect(text).not.toContain("/MediaBox [0 0 595.276 841.891]");
  });

  it("prints a scale check on every sheet", () => {
    const scene = buildScene(oval(), lookup, { style: "print" });
    const pdf = sceneToTiledPdf(scene, "x");
    const text = new TextDecoder("latin1").decode(pdf.bytes);

    // A template that came out at 96% looks perfectly fine until the last piece
    // does not reach, so each sheet carries something to measure.
    expect((text.match(/100 mm - print at 100%/g) ?? []).length).toBe(pdf.sheets);
  });

  it("refuses a plan that would take a ream", () => {
    const layout = emptyLayout();
    layout.board = rectangleBoard(60_000, 60_000);

    expect(() => sceneToTiledPdf(buildScene(layout, lookup), "huge")).toThrow(/sheets of A4/);
  });
});

describe("DXF export", () => {
  it("writes millimetres, layers and real arcs", () => {
    const layout = oval();
    layout.board = rectangleBoard(2000, 1200, { x: -300, y: -300 });
    const dxf = layoutToDxf(layout, lookup);

    expect(dxf).toContain("$INSUNITS\n70\n4");
    expect(dxf).toContain("LWPOLYLINE");
    for (const layer of ["BOARD", "ROADBED", "TRACK"]) expect(dxf).toContain(layer);

    // Curves stay curves. A router given chords cuts flats you can feel.
    expect(dxf).toContain("0\nARC\n");
    expect(dxf.trimEnd().endsWith("EOF")).toBe(true);
  });

  it("mirrors y, because DXF measures it the other way up", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24130"), IDENTITY_POSE);

    // An R1 curve turns right, so it ends below the start in our frame and above
    // it in a DXF. Getting this wrong mirrors the whole baseboard.
    const dxf = layoutToDxf(layout, lookup);
    const centre = /0\nARC\n8\nTRACK\n10\n([-\d.]+)\n20\n([-\d.]+)/.exec(dxf);
    expect(centre).not.toBeNull();
    expect(Number(centre![2])).toBeCloseTo(-360, 6);
  });
});

describe("embed snippet", () => {
  it("needs nothing hosted and keeps its shape", () => {
    const scene = buildScene(oval(), lookup);
    const html = sceneToEmbed(scene, { title: "Oval", caption: "2.4 m x 1.2 m" });

    expect(html).toContain("aspect-ratio:");
    expect(html).toContain("<figcaption");
    expect(html).not.toContain("<script");
    // No absolute size, so it fits the column it lands in.
    expect(html).toContain('width="100%"');
  });
});
