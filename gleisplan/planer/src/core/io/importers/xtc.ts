import { unzipSync } from "fflate";
import { angleDelta, normalizeDeg } from "../../geometry/angle.js";
import type { Vec } from "../../geometry/vec.js";
import {
  arcPoints,
  decodeText,
  head,
  type ImportedEnd,
  type ImportedTrack,
  ImportError,
  type ImportResult,
  type Importer,
  Lines,
  MAX_TEXT_BYTES,
  MAX_TRACKS,
  num,
} from "./types.js";

/**
 * XTrackCAD layout files (`.xtc`, or the zipped `.xtce`).
 *
 * Written from the published description of the format
 * (sourceforge.net/p/xtrkcad-fork/wiki/LayoutFile, /LayoutElements) and from
 * reading files; no XTrackCAD code is used. The file counts in inches, with y
 * pointing up and headings clockwise from north.
 */

const INCH = 25.4;
/** XTrackCAD heading (clockwise from north) to ours (clockwise from east). */
const heading = (angle: number) => normalizeDeg(angle - 90);

interface Record_ {
  readonly head: string[];
  readonly title: string;
  readonly body: string[][];
}

const TRACKS = new Set(["STRAIGHT", "CURVE", "JOINT", "TURNOUT", "BEZIER", "CORNU", "TURNTABLE"]);
const BLOCKS = new Set([...TRACKS, "DRAW", "STRUCTURE", "CAR", "SIGNAL", "BLOCK"]);

/** `"Peco<tab>Straight Track<tab>ST1"` → maker, name, article. */
function titleParts(title: string): [string | null, string, string | null] {
  const parts = title.split("\t").map((part) => part.trim().slice(0, 100));
  if (parts.length < 3) return [null, parts.join(" "), null];
  return [parts[0] || null, parts[1] ?? "", parts[2] || null];
}

function text(bytes: Uint8Array): string {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return decodeText(bytes);
  let count = 0;
  const entries = unzipSync(bytes, {
    filter: (file) =>
      /\.xtc$/i.test(file.name) && file.originalSize <= MAX_TEXT_BYTES && ++count === 1,
  });
  const inner = Object.values(entries)[0];
  if (!inner) throw new ImportError("This archive holds no XTrackCAD plan.");
  return decodeText(inner);
}

export const xtc: Importer = {
  recognise: (name, bytes) =>
    head(bytes).startsWith("#XTrackCAD") || (/\.xtce$/i.test(name) && head(bytes, 2) === "PK"),

  read(_name, bytes): ImportResult {
    const rows = text(bytes).split("\n");
    const layers: string[] = [];
    const warnings = new Set<string>();
    const counts = new Map<string, number>();
    const lines = new Lines();
    const trackLines = new Lines();
    const tracks: ImportedTrack[] = [];
    let scaleName: string | null = null;
    let depth = 0;
    let complete = false;
    const records: [string, Record_][] = [];

    for (let i = 0; i < rows.length; i++) {
      const row = (rows[i] as string).replace(/\r$/, "");
      const quote = row.indexOf('"');
      const words = (quote === -1 ? row : row.slice(0, quote)).trim().split(/\s+/);
      const type = words[0] ?? "";

      if (type === "END$TRACKS") {
        complete = true;
        break;
      }
      if (type === "SCALE") scaleName = (words[1] ?? "").slice(0, 10) || null;
      if (type === "ROOMSIZE") depth = num(words[3]) ?? 0;
      if (
        type === "LAYERS" &&
        quote !== -1 &&
        /^\d+$/.test(words[1] ?? "") &&
        layers.length < 200
      ) {
        layers.push(row.slice(quote + 1, row.indexOf('"', quote + 1)).slice(0, 60));
      }
      if (!BLOCKS.has(type)) continue;

      const title = quote === -1 ? "" : row.slice(quote + 1, row.lastIndexOf('"'));
      const body: string[][] = [];
      const last = type === "BLOCK" ? "END$BLOCK" : type === "SIGNAL" ? "END$SIGNAL" : "END$SEGS";
      // A car is one line and nothing more.
      if (type !== "CAR") {
        let closed = false;
        while (++i < rows.length) {
          const line = (rows[i] as string).trim();
          if (line === last) {
            closed = true;
            break;
          }
          body.push(line.split(/\s+/));
        }
        if (!closed) throw new ImportError("This XTrackCAD file is cut off.");
      }
      records.push([type, { head: words, title, body }]);
    }
    if (!complete) throw new ImportError("This XTrackCAD file is cut off.");

    /** File inches (y up) to board millimetres (y down). */
    const at = (x: number, y: number): Vec => ({ x: x * INCH, y: (depth - y) * INCH });

    const endsOf = (body: string[][]): ImportedEnd[] => {
      const ends: ImportedEnd[] = [];
      for (const words of body) {
        const match = /^([ET])\d?$/.exec(words[0] ?? "");
        if (!match) continue;
        const skip = match[1] === "T" ? 2 : 1;
        const [x, y, angle] = [num(words[skip]), num(words[skip + 1]), num(words[skip + 2])];
        if (x === null || y === null || angle === null) {
          warnings.add("Some entries with unreadable numbers were left out.");
          continue;
        }
        ends.push({ ...at(x, y), angle: heading(angle) });
        if (ends.length > 16) break;
      }
      return ends;
    };

    /** Lines and arcs of a compound object or drawing, in its own frame. */
    const segments = (body: string[][], origin: Vec, turn: number, into: Lines): number[][] => {
      const before = into.all.length;
      const radians = (turn * Math.PI) / 180;
      const cos = Math.cos(radians);
      const sin = Math.sin(radians);
      // Local coordinates are turned clockwise, y still pointing up.
      const place = (x: number, y: number) =>
        at(origin.x + x * cos + y * sin, origin.y - x * sin + y * cos);

      for (let i = 0; i < body.length; i++) {
        const words = body[i] as string[];
        const code = (words[0] ?? "").replace(/\d+$/, "");
        const values = words.slice(1).map(num);
        if (code === "S" || code === "L" || code === "M" || code === "B" || code === "Q") {
          const [, , x1, y1, x2, y2] = values;
          if (x1 != null && y1 != null && x2 != null && y2 != null) {
            into.add([place(x1, y1), place(x2, y2)]);
          }
        } else if (code === "C" || code === "A" || code === "G") {
          const [, , radius, cx, cy, from, sweep] = values;
          if (radius != null && cx != null && cy != null) {
            const r = Math.abs(radius);
            const start = code === "G" ? 0 : (from ?? 0);
            const length = code === "G" ? 360 : (sweep ?? 360);
            const steps = Math.max(2, Math.ceil(Math.min(Math.abs(length), 360) / 5));
            into.add(
              Array.from({ length: steps + 1 }, (_, n) => {
                const a = ((start + (length * n) / steps) * Math.PI) / 180;
                return place(cx + r * Math.sin(a), cy + r * Math.cos(a));
              }),
            );
          }
        } else if (code === "Y" || code === "F") {
          const points: Vec[] = [];
          const wanted = Math.min(values[2] ?? 0, body.length);
          for (let n = 0; n < wanted && i + 1 < body.length; n++) {
            const [x, y] = (body[++i] as string[]).map(num);
            if (x != null && y != null) points.push(place(x, y));
          }
          if (points[0]) into.add([...points, points[0]]);
        }
      }
      return into.all.slice(before);
    };

    for (const [type, record] of records) {
      const words = record.head;
      const layer = num(words[2]) ?? 0;

      if (type === "DRAW" || type === "STRUCTURE") {
        const [x, y, angle] =
          type === "DRAW"
            ? [num(words[6]), num(words[7]), num(words[9])]
            : [num(words[8]), num(words[9]), num(words[11])];
        segments(record.body, { x: x ?? 0, y: y ?? 0 }, angle ?? 0, lines);
        const label = type === "DRAW" ? "drawings" : "structures";
        counts.set(label, (counts.get(label) ?? 0) + 1);
        continue;
      }
      if (!TRACKS.has(type)) continue;
      if (tracks.length >= MAX_TRACKS) {
        throw new ImportError("This plan has more than 5000 track pieces.");
      }

      const ends = endsOf(record.body);
      let drawn: number[][] = [];
      let [maker, name, article]: [string | null, string, string | null] = [null, "", null];
      let radiusMm: number | null = null;
      let angleDeg: number | null = null;
      let lengthMm: number | null = null;
      let kind: ImportedTrack["kind"] = "other";
      const [a, b] = ends;

      if (type === "TURNOUT") {
        [maker, name, article] = titleParts(record.title);
        const [x, y, angle] = [num(words[8]), num(words[9]), num(words[11])];
        if (x !== null && y !== null && angle !== null) {
          drawn = segments(record.body, { x, y }, angle, trackLines);
        }
      } else if (type === "TURNTABLE") {
        name = "Turntable";
        const [x, y, radius] = [num(words[8]), num(words[9]), num(words[11])];
        if (x !== null && y !== null && radius !== null) {
          const before = trackLines.all.length;
          trackLines.add(arcPoints(at(x, y), Math.abs(radius) * INCH, 0, 360));
          drawn = trackLines.all.slice(before);
        }
      }

      if (type === "STRAIGHT" && a && b) {
        name = "Straight track";
        kind = "straight";
        lengthMm = Math.hypot(b.x - a.x, b.y - a.y);
      } else if (type === "CURVE" && a && b) {
        name = "Curved track";
        kind = "curve";
        const [cx, cy, radius] = [num(words[8]), num(words[9]), num(words[11])];
        if (cx !== null && cy !== null && radius !== null) {
          const centre = at(cx, cy);
          radiusMm = Math.abs(radius) * INCH;
          const angleTo = (p: Vec) => (Math.atan2(p.y - centre.y, p.x - centre.x) * 180) / Math.PI;
          // Leaving end a into the piece: does it turn clockwise on screen?
          const clockwise = angleDelta(angleTo(a), a.angle + 180) > 0;
          let sweep = normalizeDeg(angleTo(b) - angleTo(a));
          if (!clockwise) sweep -= 360;
          angleDeg = Math.abs(sweep);
          lengthMm = (angleDeg * Math.PI * radiusMm) / 180;
          const before = trackLines.all.length;
          trackLines.add(arcPoints(centre, radiusMm, angleTo(a), sweep));
          drawn = trackLines.all.slice(before);
        }
      } else if (type === "JOINT" || type === "BEZIER" || type === "CORNU") {
        name = type === "JOINT" ? "Easement" : "Free-form curve";
        warnings.add("Easements and free-form curves are drawn only approximately.");
      }

      // Whatever brought no geometry of its own is drawn from its ends.
      if (drawn.length === 0 && a && b) {
        const before = trackLines.all.length;
        const reach = Math.hypot(b.x - a.x, b.y - a.y) / 3;
        const control = (end: ImportedEnd) => ({
          x: end.x - reach * Math.cos((end.angle * Math.PI) / 180),
          y: end.y - reach * Math.sin((end.angle * Math.PI) / 180),
        });
        const [c, d] = [control(a), control(b)];
        const straight = type === "STRAIGHT";
        trackLines.add(
          straight
            ? [a, b]
            : Array.from({ length: 17 }, (_, n) => {
                const t = n / 16;
                const u = 1 - t;
                const mix = (p: number, q: number, r: number, s: number) =>
                  u * u * u * p + 3 * u * u * t * q + 3 * u * t * t * r + t * t * t * s;
                return { x: mix(a.x, c.x, d.x, b.x), y: mix(a.y, c.y, d.y, b.y) };
              }),
        );
        drawn = trackLines.all.slice(before);
      }

      if (type === "TURNOUT") {
        if (ends.length > 2) kind = "turnout";
        else if (a && b) {
          const turned = Math.abs(angleDelta(a.angle + 180, b.angle));
          const chord = Math.hypot(b.x - a.x, b.y - a.y);
          if (turned < 0.5) {
            kind = "straight";
            lengthMm = chord;
          } else {
            kind = "curve";
            angleDeg = turned;
            radiusMm = chord / (2 * Math.sin((turned * Math.PI) / 360));
          }
        }
      }

      tracks.push({
        ends,
        lines: drawn,
        maker,
        article,
        name,
        kind,
        lengthMm,
        radiusMm,
        angleDeg,
        layer,
      });
    }

    if (tracks.length === 0 && lines.all.length === 0) {
      warnings.add("No track or drawing was found in this file.");
    }
    return {
      format: "XTrackCAD",
      tracks,
      lines: lines.all,
      picture: null,
      layers,
      scaleName,
      units: "mm",
      mmPerUnit: 1,
      found: [
        { label: "track pieces", count: tracks.length },
        ...[...counts].map(([label, count]) => ({ label, count })),
      ],
      warnings: [...warnings],
    };
  },
};
