import type { Vec } from "../../geometry/vec.js";
import {
  arcPoints,
  decodeText,
  head,
  ImportError,
  type ImportResult,
  type Importer,
  Lines,
  num,
} from "./types.js";

/**
 * DXF drawings (the export WinTrack and many CAD programs offer), ASCII only.
 *
 * LINE, ARC, CIRCLE, LWPOLYLINE, POLYLINE and INSERT of blocks, flattened to
 * lines. A drawing knows no track articles, so all of it is underlay.
 */

interface Entity {
  readonly type: string;
  /** Group codes in file order; a polyline repeats them. */
  readonly pairs: [number, string][];
}

const MAX_PAIRS = 2_000_000;
const MAX_ENTITIES = 100_000;
const MAX_NESTING = 4;
/** $INSUNITS values that mean something here, in millimetres. */
const UNITS: Record<number, number> = { 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000 };

/** `[a, b, c, d, e, f]`: x' = a x + c y + e, y' = b x + d y + f. */
type Matrix = readonly [number, number, number, number, number, number];

const apply = (m: Matrix, p: Vec): Vec => ({
  x: m[0] * p.x + m[2] * p.y + m[4],
  y: m[1] * p.x + m[3] * p.y + m[5],
});

const compose = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

const value = (e: Entity, code: number): number | null =>
  num(e.pairs.find((pair) => pair[0] === code)?.[1]);

const word = (e: Entity, code: number): string =>
  e.pairs.find((pair) => pair[0] === code)?.[1] ?? "";

/** Entities of the file or of one block; POLYLINE keeps its vertices with it. */
function pairsOf(source: string): [number, string][] {
  const rows = source.split("\n");
  if (rows.length > MAX_PAIRS * 2) throw new ImportError("This DXF file is too large to import.");
  const pairs: [number, string][] = [];
  for (let i = 0; i + 1 < rows.length; i += 2) {
    const code = Number((rows[i] as string).trim());
    if (!Number.isInteger(code)) throw new ImportError("This DXF file is broken.");
    pairs.push([code, (rows[i + 1] as string).trim()]);
  }
  return pairs;
}

/** A bulge is the tangent of a quarter of the arc between two vertices. */
function bulgeArc(from: Vec, to: Vec, bulge: number): Vec[] {
  const chord = Math.hypot(to.x - from.x, to.y - from.y);
  if (Math.abs(bulge) < 1e-6 || chord === 0) return [from, to];
  const sweep = 4 * Math.atan(bulge);
  const away = chord / 2 / Math.tan(sweep / 2);
  const centre = {
    x: (from.x + to.x) / 2 - ((to.y - from.y) / chord) * away,
    y: (from.y + to.y) / 2 + ((to.x - from.x) / chord) * away,
  };
  const radius = Math.hypot(from.x - centre.x, from.y - centre.y);
  const start = (Math.atan2(from.y - centre.y, from.x - centre.x) * 180) / Math.PI;
  return arcPoints(centre, radius, start, (sweep * 180) / Math.PI);
}

export const dxf: Importer = {
  recognise: (name, bytes) =>
    /^\s*(999\r?\n[^\n]*\n\s*)*0\r?\n\s*SECTION/.test(head(bytes)) ||
    (/\.dxf$/i.test(name) && head(bytes, 32).startsWith("AutoCAD Binary DXF")),

  read(_name, bytes): ImportResult {
    if (head(bytes, 32).startsWith("AutoCAD Binary DXF")) {
      throw new ImportError("This is a binary DXF. Export it as an ASCII (text) DXF instead.");
    }
    const pairs = pairsOf(decodeText(bytes));
    const main: Entity[] = [];
    const blocks = new Map<string, { base: Vec; entities: Entity[] }>();
    let insunits = 0;
    let section = "";
    let block: { base: Vec; entities: Entity[] } | null = null;
    let complete = false;
    let entities = 0;

    for (let i = 0; i < pairs.length; i++) {
      const [code, text] = pairs[i] as [number, string];
      if (code !== 0) continue;

      const rest: [number, string][] = [];
      while (i + 1 < pairs.length && (pairs[i + 1] as [number, string])[0] !== 0) {
        rest.push(pairs[++i] as [number, string]);
      }
      const entity = { type: text, pairs: rest };
      // Header variables follow their SECTION without an entity of their own.
      const unitAt = rest.findIndex(([c, v]) => c === 9 && v === "$INSUNITS");
      if (unitAt !== -1) insunits = Number(rest[unitAt + 1]?.[1]) || 0;
      if (text === "EOF") complete = true;
      else if (text === "SECTION") section = word(entity, 2);
      else if (text === "ENDSEC") section = "";
      else if (text === "BLOCK") {
        block = { base: { x: value(entity, 10) ?? 0, y: value(entity, 20) ?? 0 }, entities: [] };
        blocks.set(word(entity, 2), block);
      } else if (text === "ENDBLK") block = null;
      else if (section === "ENTITIES" || block) {
        if (++entities > MAX_ENTITIES)
          throw new ImportError("This DXF file has too many entities.");
        (block?.entities ?? main).push(entity);
      }
    }
    if (!complete) throw new ImportError("This DXF file is cut off.");

    const lines = new Lines();
    const skipped = new Set<string>();
    let drawn = 0;
    let inserts = 0;

    const draw = (list: Entity[], matrix: Matrix, depth: number): void => {
      for (let i = 0; i < list.length; i++) {
        const e = list[i] as Entity;
        // Every visit counts, so blocks inserting blocks cannot multiply without end.
        if (++drawn > MAX_ENTITIES) throw new ImportError("This DXF file has too many entities.");
        // An entity seen from below (extrusion -z) is mirrored in x.
        const m = (value(e, 230) ?? 1) < 0 ? compose(matrix, [-1, 0, 0, 1, 0, 0]) : matrix;
        const at = (x: number, y: number) => apply(m, { x, y });
        const add = (points: Vec[]) => lines.add(points.map((p) => at(p.x, p.y)));
        const [x, y] = [value(e, 10), value(e, 20)];

        if (e.type === "LINE") {
          const [x2, y2] = [value(e, 11), value(e, 21)];
          if (x !== null && y !== null && x2 !== null && y2 !== null) {
            // A line states world coordinates, whatever its extrusion says.
            lines.add([apply(matrix, { x, y }), apply(matrix, { x: x2, y: y2 })]);
          }
        } else if (e.type === "ARC" || e.type === "CIRCLE") {
          const radius = value(e, 40);
          if (x === null || y === null || radius === null) continue;
          const from = e.type === "ARC" ? (value(e, 50) ?? 0) : 0;
          const to = e.type === "ARC" ? (value(e, 51) ?? 360) : 360;
          const sweep = (((to - from) % 360) + 360) % 360 || 360;
          add(arcPoints({ x, y }, Math.abs(radius), from, sweep));
        } else if (e.type === "LWPOLYLINE" || e.type === "POLYLINE") {
          const vertices: { x: number; y: number; bulge: number }[] = [];
          if (e.type === "LWPOLYLINE") {
            for (const [code, text] of e.pairs) {
              const n = num(text);
              if (n === null) continue;
              const last = vertices[vertices.length - 1];
              if (code === 10) vertices.push({ x: n, y: 0, bulge: 0 });
              else if (code === 20 && last) last.y = n;
              else if (code === 42 && last) last.bulge = n;
            }
          } else {
            while (list[i + 1]?.type === "VERTEX") {
              const v = list[++i] as Entity;
              vertices.push({
                x: value(v, 10) ?? 0,
                y: value(v, 20) ?? 0,
                bulge: value(v, 42) ?? 0,
              });
            }
          }
          if ((value(e, 70) ?? 0) % 2 === 1 && vertices[0]) vertices.push({ ...vertices[0] });
          const points: Vec[] = [];
          for (let n = 0; n + 1 < vertices.length; n++) {
            const a = vertices[n] as (typeof vertices)[number];
            const b = vertices[n + 1] as (typeof vertices)[number];
            const part = bulgeArc(a, b, a.bulge);
            points.push(...(n === 0 ? part : part.slice(1)));
            if (points.length > 100_000)
              throw new ImportError("This DXF file has too many points.");
          }
          add(points);
        } else if (e.type === "INSERT") {
          const target = blocks.get(word(e, 2));
          if (!target) continue;
          if (depth >= MAX_NESTING) {
            skipped.add("deeply nested blocks");
            continue;
          }
          inserts++;
          const turn = ((value(e, 50) ?? 0) * Math.PI) / 180;
          const [sx, sy] = [value(e, 41) ?? 1, value(e, 42) ?? 1];
          const cos = Math.cos(turn);
          const sin = Math.sin(turn);
          const placed = compose(m, [cos * sx, sin * sx, -sin * sy, cos * sy, x ?? 0, y ?? 0]);
          draw(
            target.entities,
            compose(placed, [1, 0, 0, 1, -target.base.x, -target.base.y]),
            depth + 1,
          );
        } else if (e.type !== "SEQEND" && e.type !== "VERTEX") {
          skipped.add(e.type.slice(0, 20));
        }
      }
    };
    // DXF has y pointing up.
    draw(main, [1, 0, 0, -1, 0, 0], 0);

    const unit = UNITS[insunits];
    const warnings = ["A DXF drawing names no track articles: it becomes a drawing to trace over."];
    if (skipped.size > 0) {
      warnings.push(`Not imported: ${[...skipped].slice(0, 8).join(", ")}.`);
    }
    return {
      format: "DXF",
      tracks: [],
      lines: lines.all,
      picture: null,
      layers: [],
      scaleName: null,
      units: unit ? "mm" : "ask",
      mmPerUnit: unit ?? 1,
      found: [
        { label: "lines and arcs", count: lines.all.length },
        { label: "block insertions", count: inserts },
      ],
      warnings,
    };
  },
};
