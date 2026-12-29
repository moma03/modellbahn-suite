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
import { parseXml, type XmlElement } from "./xml.js";

/**
 * JMRI Layout Editor panels (XML), which is also what AnyRail exports.
 *
 * A schematic in screen pixels with no article numbers, so it becomes a drawing
 * to trace over, with the scale set by the user. Written from reading files; no
 * JMRI code is used. Background pictures the panel names are not loaded.
 */

/** Connection types as the files number them: which corner of which object. */
const CORNER: Record<string, string> = {
  1: "P",
  2: "A",
  3: "B",
  4: "C",
  5: "D",
  6: "A",
  7: "B",
  8: "C",
  9: "D",
  21: "A",
  22: "B",
  23: "C",
  24: "D",
};

/** Panel width the drawing is first laid out at, until the user sets the scale. */
const FIRST_WIDTH_MM = 3000;

function walk(element: XmlElement, visit: (element: XmlElement) => void): void {
  visit(element);
  for (const child of element.children) walk(child, visit);
}

export const jmri: Importer = {
  recognise: (_name, bytes) => /<(layout-config|LayoutEditor)[\s>]/.test(head(bytes)),

  read(_name, bytes): ImportResult {
    const corners = new Map<string, Record<string, Vec>>();
    const segments: XmlElement[] = [];
    const lines = new Lines();
    let turnouts = 0;
    let editors = 0;
    let background = false;
    let approximated = false;

    walk(parseXml(decodeText(bytes)), (element) => {
      const a = element.attributes;
      const point = (x: string, y: string): Vec | null => {
        const [px, py] = [num(a[x]), num(a[y])];
        return px === null || py === null ? null : { x: px, y: py };
      };
      if (element.name === "LayoutEditor") editors++;
      else if (element.name === "backgroundimage") background = true;
      else if (element.name === "tracksegment") segments.push(element);
      else if (element.name === "positionablepoint") {
        const p = point("x", "y");
        if (p && a.ident) corners.set(a.ident, { P: p });
      } else if (element.name === "layoutturnout") {
        const centre = point("xcen", "ycen");
        const b = point("xb", "yb");
        const c = point("xc", "yc");
        if (!a.ident || !centre || !b || !c) return;
        turnouts++;
        const mirror = (p: Vec) => ({ x: 2 * centre.x - p.x, y: 2 * centre.y - p.y });
        const type = Number(a.type);
        if (type >= 4 && type <= 6) {
          // Crossovers: C lies opposite A and D opposite B.
          const [A, D] = [mirror(c), mirror(b)];
          corners.set(a.ident, { A, B: b, C: c, D });
          lines.add([A, b]);
          lines.add([D, c]);
          if (type !== 6) lines.add([A, c]);
          if (type !== 5) lines.add([b, D]);
        } else {
          const A = mirror(b);
          corners.set(a.ident, { A, B: b, C: c, D: mirror(c) });
          lines.add([A, centre, b]);
          lines.add([centre, c]);
        }
      } else if (/^(levelxing|layoutSlip)$/.test(element.name)) {
        const centre = point("xcen", "ycen");
        const A = point("xa", "ya");
        const B = point("xb", "yb");
        if (!a.ident || !centre || !A || !B) return;
        turnouts++;
        const mirror = (p: Vec) => ({ x: 2 * centre.x - p.x, y: 2 * centre.y - p.y });
        const [C, D] = [mirror(A), mirror(B)];
        corners.set(a.ident, { A, B, C, D });
        lines.add([A, C]);
        lines.add([B, D]);
      } else if (element.name === "layoutturntable") {
        const centre = point("xcen", "ycen");
        const radius = num(a.radius);
        if (centre && radius !== null) lines.add(arcPoints(centre, Math.abs(radius), 0, 360));
      }
    });
    if (editors === 0) throw new ImportError("This JMRI file holds no Layout Editor panel.");

    // A hidden segment is one the panel itself does not show: often a jump
    // across the whole schematic, which would only confuse a tracing.
    const shown = segments.filter(({ attributes }) => attributes.hidden !== "yes");
    const hidden = segments.length - shown.length;
    let drawn = 0;
    for (const { attributes: a } of shown) {
      const from = corners.get(a.connect1name ?? "")?.[CORNER[a.type1 ?? ""] ?? ""];
      const to = corners.get(a.connect2name ?? "")?.[CORNER[a.type2 ?? ""] ?? ""];
      if (!from || !to) continue;
      drawn++;
      const sweep = num(a.angle);
      if (a.arc === "yes" && sweep !== null && Math.abs(sweep) > 1 && Math.abs(sweep) < 359) {
        approximated = true;
        const turn = a.flip === "yes" ? -Math.abs(sweep) : Math.abs(sweep);
        const half = (turn * Math.PI) / 360;
        const chord = Math.hypot(to.x - from.x, to.y - from.y);
        const radius = chord / (2 * Math.sin(Math.abs(half)));
        // The centre sits on the chord's perpendicular, on the side the arc turns to.
        const away = chord / 2 / Math.tan(half) || 0;
        const centre = {
          x: (from.x + to.x) / 2 - ((to.y - from.y) / chord) * away,
          y: (from.y + to.y) / 2 + ((to.x - from.x) / chord) * away,
        };
        if (chord > 0 && Number.isFinite(radius)) {
          const start = (Math.atan2(from.y - centre.y, from.x - centre.x) * 180) / Math.PI;
          lines.add(arcPoints(centre, radius, start, turn));
          continue;
        }
      }
      if (a.bezier === "yes" || a.circle === "yes") approximated = true;
      lines.add([from, to]);
    }

    let [minX, maxX] = [Infinity, -Infinity];
    for (const line of lines.all) {
      for (let i = 0; i < line.length; i += 2) {
        minX = Math.min(minX, line[i] as number);
        maxX = Math.max(maxX, line[i] as number);
      }
    }
    const warnings = [
      "A JMRI panel is drawn in screen pixels and names no articles: it becomes a drawing to trace over. Set its scale afterwards.",
    ];
    if (approximated) warnings.push("Curved segments are drawn only approximately.");
    if (background) warnings.push("The panel's background picture is not loaded.");
    if (editors > 1)
      warnings.push("The file holds several panels; they are drawn over each other.");
    if (hidden > 0) warnings.push(`${hidden} track segment(s) the panel hides are left out.`);
    if (drawn < shown.length) {
      warnings.push(`${shown.length - drawn} track segment(s) with unreadable ends were left out.`);
    }

    return {
      format: "JMRI Layout Editor",
      tracks: [],
      lines: lines.all,
      picture: null,
      layers: [],
      scaleName: null,
      units: "picture",
      mmPerUnit: maxX > minX ? FIRST_WIDTH_MM / (maxX - minX) : 1,
      found: [
        { label: "track segments", count: drawn },
        { label: "turnouts and crossings", count: turnouts },
      ],
      warnings,
    };
  },
};
