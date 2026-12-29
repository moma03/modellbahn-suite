import { boundsHeight, boundsWidth } from "@/core/geometry/bounds";
import { type Pose, posePoint } from "@/core/geometry/pose";
import { advanceSegment, arcCentre, isArc, type Segment } from "@/core/geometry/segment";
import type { Vec } from "@/core/geometry/vec";
import type { Scene, SceneItem } from "../scene";
import { buildPdf, MM_TO_PT, type PdfPage, pdfColour, pdfString, round } from "./pdf-writer";

/**
 * The plan at full size, tiled across A4 sheets you print, trim and tape.
 *
 * The whole value of this is that it is exactly 1:1, so everything here serves
 * that: the page is A4 to the point, the drawing is placed by a single scale
 * matrix with no fitting, and every sheet carries a printed 100 mm bar to check
 * the printer against. A template that is 96% of size looks perfectly fine
 * until the last piece of track does not reach.
 */

const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;
/** Kept clear of the paper edge, since no desktop printer reaches it. */
const MARGIN_MM = 10;
/** Sheets share this much, so there is something to line up and glue. */
const OVERLAP_MM = 12;
/** Largest turn approximated by one cubic; see `arcToBeziers`. */
const MAX_ARC_PIECE_DEG = 45;
/** Refuse to generate more than this; past it the answer is a bigger printer. */
const MAX_SHEETS = 400;

export interface PdfTemplate {
  readonly bytes: Uint8Array;
  readonly sheets: number;
  readonly columns: number;
  readonly rows: number;
}

export function sceneToTiledPdf(scene: Scene, title: string): PdfTemplate {
  const usableW = A4_WIDTH_MM - MARGIN_MM * 2;
  const usableH = A4_HEIGHT_MM - MARGIN_MM * 2;
  const stepX = usableW - OVERLAP_MM;
  const stepY = usableH - OVERLAP_MM;

  const columns = Math.max(1, Math.ceil((boundsWidth(scene.bounds) - OVERLAP_MM) / stepX));
  const rows = Math.max(1, Math.ceil((boundsHeight(scene.bounds) - OVERLAP_MM) / stepY));
  if (columns * rows > MAX_SHEETS) {
    throw new Error(
      `That plan needs ${columns * rows} sheets of A4. Trim it, or print it smaller.`,
    );
  }

  const pages: PdfPage[] = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      pages.push({
        widthPt: A4_WIDTH_MM * MM_TO_PT,
        heightPt: A4_HEIGHT_MM * MM_TO_PT,
        content: sheet(scene, title, {
          column,
          row,
          columns,
          rows,
          originX: scene.bounds.minX + column * stepX,
          originY: scene.bounds.minY + row * stepY,
          usableW,
          usableH,
        }),
      });
    }
  }

  return { bytes: buildPdf(pages, { title }), sheets: pages.length, columns, rows };
}

interface Tile {
  readonly column: number;
  readonly row: number;
  readonly columns: number;
  readonly rows: number;
  readonly originX: number;
  readonly originY: number;
  readonly usableW: number;
  readonly usableH: number;
}

function sheet(scene: Scene, title: string, tile: Tile): string {
  const left = MARGIN_MM * MM_TO_PT;
  const top = (A4_HEIGHT_MM - MARGIN_MM) * MM_TO_PT;
  const scale = MM_TO_PT;

  // World is y-down, a PDF page is y-up, so the placement matrix flips it. Every
  // number below can then stay in world millimetres, line widths included.
  const matrix =
    `${round(scale)} 0 0 ${round(-scale)} ` +
    `${round(left - scale * tile.originX)} ${round(top + scale * tile.originY)} cm`;

  return [
    "q",
    clipRect(left, top - tile.usableH * MM_TO_PT, tile.usableW * MM_TO_PT, tile.usableH * MM_TO_PT),
    "q",
    matrix,
    ...scene.items.map(draw),
    "Q",
    "Q",
    furniture(title, tile),
  ]
    .filter(Boolean)
    .join("\n");
}

function clipRect(x: number, y: number, width: number, height: number): string {
  return `${round(x)} ${round(y)} ${round(width)} ${round(height)} re W n`;
}

function draw(item: SceneItem): string {
  if (item.kind === "label") {
    // Helvetica's digits are all 0.556 em wide, which is what makes both the
    // centring and the knockout below exact rather than a guess.
    const width = item.text.length * item.sizeMm * 0.556;
    const left = item.at.x - width / 2;
    const pad = item.sizeMm * 0.2;

    return [
      // White under the text first: a centreline running through an article
      // number is exactly as useful as no article number.
      `q 1 1 1 rg ${round(left - pad)} ${round(item.at.y - item.sizeMm * 0.45)} ` +
        `${round(width + pad * 2)} ${round(item.sizeMm * 0.9)} re f Q`,
      "BT",
      `/F1 ${round(item.sizeMm)} Tf`,
      `${pdfColour(item.colour)} rg`,
      // The page matrix is flipped, so the text matrix flips back or the numbers
      // come out mirrored - and one read backwards is worse than none.
      `1 0 0 -1 ${round(left)} ${round(item.at.y + item.sizeMm * 0.35)} Tm`,
      `${pdfString(item.text)} Tj`,
      "ET",
    ].join("\n");
  }

  if (item.kind === "rings") {
    const path = item.rings.map(ringPath).join("\n");
    const paint = item.fill ? `${pdfColour(item.fill)} rg B` : "S";
    return `q ${pdfColour(item.colour)} RG ${round(item.widthMm)} w\n${path}\n${paint} Q`;
  }

  const dash = item.dashed
    ? `[${round(item.widthMm * 4)} ${round(item.widthMm * 3)}] 0 d `
    : "[] 0 d ";
  return `q ${pdfColour(item.colour)} RG ${round(item.widthMm)} w ${dash}\n${strokePath(item.start, item.segments)}\nS Q`;
}

function ringPath(ring: readonly Vec[]): string {
  const [first, ...rest] = ring;
  if (!first) return "";

  return [
    `${round(first.x)} ${round(first.y)} m`,
    ...rest.map((point) => `${round(point.x)} ${round(point.y)} l`),
    "h",
  ].join("\n");
}

/** A segment chain as PDF path operators. Arcs become Béziers; nothing is flattened. */
function strokePath(start: Pose, segments: readonly Segment[]): string {
  const ops = [`${round(start.x)} ${round(start.y)} m`];
  let current = start;

  for (const segment of segments) {
    if (isArc(segment)) {
      for (const curve of arcToBeziers(current, segment)) {
        ops.push(
          `${round(curve.c1.x)} ${round(curve.c1.y)} ${round(curve.c2.x)} ${round(curve.c2.y)} ` +
            `${round(curve.to.x)} ${round(curve.to.y)} c`,
        );
      }
      current = advanceSegment(current, segment);
    } else {
      current = advanceSegment(current, segment);
      ops.push(`${round(current.x)} ${round(current.y)} l`);
    }
  }
  return ops.join("\n");
}

interface Bezier {
  readonly c1: Vec;
  readonly c2: Vec;
  readonly to: Vec;
}

/**
 * A circular arc as cubic Béziers, split so no piece turns more than a
 * forty-five degree bite.
 *
 * The four-thirds-tangent construction is exact at both ends and at the middle
 * and bulges very slightly between. At ninety degrees that bulge measures
 * 0.055 mm on an R1 curve - small, but a tenth of the width of a rail, and this
 * is a template you lay track on. Halving the bite costs one more curve per
 * quarter turn and takes the worst error to 1.5 microns, which is past anything
 * a printer or a router could act on.
 */
export function arcToBeziers(start: Pose, segment: Segment): Bezier[] {
  if (!isArc(segment)) return [];

  const { radius, sweep } = segment.arc;
  const centre = arcCentre(start, segment.arc);
  const from = posePoint(start);
  const startAngle = Math.atan2(from.y - centre.y, from.x - centre.x);

  const pieces = Math.max(1, Math.ceil(Math.abs(sweep) / MAX_ARC_PIECE_DEG));
  const step = (sweep * Math.PI) / 180 / pieces;
  const handle = (4 / 3) * Math.tan(step / 4) * radius;

  const curves: Bezier[] = [];
  for (let piece = 0; piece < pieces; piece++) {
    const a = startAngle + step * piece;
    const b = a + step;
    const at = (angle: number) => ({
      x: centre.x + radius * Math.cos(angle),
      y: centre.y + radius * Math.sin(angle),
    });
    const tangent = (angle: number) => ({ x: -Math.sin(angle), y: Math.cos(angle) });

    const p0 = at(a);
    const p1 = at(b);
    curves.push({
      c1: { x: p0.x + handle * tangent(a).x, y: p0.y + handle * tangent(a).y },
      c2: { x: p1.x - handle * tangent(b).x, y: p1.y - handle * tangent(b).y },
      to: p1,
    });
  }
  return curves;
}

/** Crop marks, the sheet's place in the grid, and the scale check. */
function furniture(title: string, tile: Tile): string {
  const left = MARGIN_MM * MM_TO_PT;
  const right = (A4_WIDTH_MM - MARGIN_MM) * MM_TO_PT;
  const top = (A4_HEIGHT_MM - MARGIN_MM) * MM_TO_PT;
  const bottom = MARGIN_MM * MM_TO_PT;
  const name = `${String.fromCharCode(65 + tile.column)}${tile.row + 1}`;
  const number = tile.row * tile.columns + tile.column + 1;

  const marks: string[] = [];
  const arm = 5 * MM_TO_PT;
  for (const [x, y, dx, dy] of [
    [left, top, 1, -1],
    [right, top, -1, -1],
    [left, bottom, 1, 1],
    [right, bottom, -1, 1],
  ] as const) {
    marks.push(`${round(x)} ${round(y)} m ${round(x + dx * arm)} ${round(y)} l`);
    marks.push(`${round(x)} ${round(y)} m ${round(x)} ${round(y + dy * arm)} l`);
  }

  // A printed hundred millimetres. If it does not measure a hundred, nothing
  // else on the sheet is the size it says it is.
  const barY = bottom - 4 * MM_TO_PT;
  const barLeft = left;
  const barRight = left + 100 * MM_TO_PT;
  const bar = [
    `${round(barLeft)} ${round(barY)} m ${round(barRight)} ${round(barY)} l`,
    `${round(barLeft)} ${round(barY - 1.5 * MM_TO_PT)} m ${round(barLeft)} ${round(barY + 1.5 * MM_TO_PT)} l`,
    `${round(barRight)} ${round(barY - 1.5 * MM_TO_PT)} m ${round(barRight)} ${round(barY + 1.5 * MM_TO_PT)} l`,
  ].join("\n");

  const neighbours = [
    tile.column + 1 < tile.columns
      ? `right: ${String.fromCharCode(66 + tile.column)}${tile.row + 1}`
      : "",
    tile.row + 1 < tile.rows
      ? `below: ${String.fromCharCode(65 + tile.column)}${tile.row + 2}`
      : "",
  ]
    .filter(Boolean)
    .join("   ");

  return [
    "q 0.5 0.5 0.5 RG 0.4 w",
    marks.join("\n"),
    bar,
    "S Q",
    text(
      left,
      top + 3 * MM_TO_PT,
      8,
      `${title}   -   sheet ${number} of ${tile.columns * tile.rows}   -   ${name}`,
    ),
    text(
      barRight + 3 * MM_TO_PT,
      barY - 1 * MM_TO_PT,
      7,
      "100 mm - print at 100%, no page scaling",
    ),
    neighbours ? text(right - 55 * MM_TO_PT, top + 3 * MM_TO_PT, 7, neighbours) : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function text(x: number, y: number, size: number, value: string): string {
  return `BT /F1 ${size} Tf 0.35 0.35 0.35 rg ${round(x)} ${round(y)} Td ${pdfString(value)} Tj ET`;
}
