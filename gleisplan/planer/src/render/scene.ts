import { type Bounds, boundsOf, padBounds } from "@/core/geometry/bounds";
import { offsetPath } from "@/core/geometry/offset";
import { samplePath } from "@/core/geometry/path";
import { composePose, type Pose } from "@/core/geometry/pose";
import type { Segment } from "@/core/geometry/segment";
import type { Vec } from "@/core/geometry/vec";
import { boardUnion } from "@/core/layout/board";
import { type Layout, toPose } from "@/core/layout/model";
import { isPathActive, type PieceLookup, pieceGeometry } from "@/core/layout/query";
import { entryPose } from "@/core/library/derive";
import { articleColour } from "./colours";

/**
 * The plan as drawable geometry, with no opinion about what draws it.
 *
 * Four exports need the same picture in four formats, and the editor's React
 * canvas can give none of them: it needs a DOM. So the picture is built once as
 * lines, arcs, rings and text in world millimetres, and each exporter is then
 * only a translation of that into its own syntax.
 *
 * Deliberately not a general scene graph. It holds exactly what a track plan is
 * made of, which is why every exporter can be short.
 */

export type SceneLayer = "board" | "roadbed" | "rail" | "label";

interface Common {
  readonly layer: SceneLayer;
  readonly colour: string;
}

/** A chain of line and arc segments, stroked. Arcs stay arcs. */
export interface SceneStroke extends Common {
  readonly kind: "stroke";
  readonly start: Pose;
  readonly segments: readonly Segment[];
  readonly widthMm: number;
  readonly dashed: boolean;
}

/** Closed rings, for the baseboard outline. */
export interface SceneRings extends Common {
  readonly kind: "rings";
  readonly rings: readonly (readonly Vec[])[];
  readonly widthMm: number;
  readonly fill: string | null;
}

export interface SceneLabel extends Common {
  readonly kind: "label";
  readonly at: Vec;
  readonly text: string;
  readonly sizeMm: number;
}

export type SceneItem = SceneStroke | SceneRings | SceneLabel;

export interface Scene {
  readonly items: readonly SceneItem[];
  /** World millimetres, already padded. */
  readonly bounds: Bounds;
}

export interface SceneOptions {
  /**
   * `screen` paints the ballast, as the editor does. `print` is line art: the
   * two edges of the roadbed and the centreline between them, which is what you
   * lay on a baseboard and what does not empty a toner cartridge.
   */
  readonly style?: "screen" | "print";
  /** Ballast painted per article, as the editor's colour mode does. */
  readonly byArticle?: boolean;
  readonly labels?: boolean;
  readonly marginMm?: number;
}

const SCREEN = {
  board: "#f1f5f9",
  boardEdge: "#94a3b8",
  roadbed: "#dbe2ea",
  roadbedEdge: "#94a3b8",
  rail: "#1e293b",
  inactive: "#94a3b8",
  label: "#64748b",
};

const PRINT = {
  board: null,
  boardEdge: "#000000",
  roadbedEdge: "#000000",
  rail: "#000000",
  inactive: "#808080",
  label: "#000000",
};

/** Edge thickness in mm; on screen it is the sliver between two stacked strokes. */
const EDGE_MM = 1.2;
/** Hairlines for print, in mm. Thin enough to lay track over and still see. */
const PRINT_LINE_MM = 0.3;
const LABEL_MM = 6;
const DEFAULT_MARGIN_MM = 20;

export function buildScene(layout: Layout, lookup: PieceLookup, options: SceneOptions = {}): Scene {
  const print = options.style === "print";
  const items: SceneItem[] = [];
  const extent: Vec[] = [];

  if (layout.board) {
    const rings = boardUnion(layout.board);
    for (const ring of rings) extent.push(...ring);

    if (rings.length > 0) {
      items.push({
        kind: "rings",
        layer: "board",
        rings,
        widthMm: print ? PRINT_LINE_MM * 2 : EDGE_MM,
        colour: print ? PRINT.boardEdge : SCREEN.boardEdge,
        fill: print ? null : SCREEN.board,
      });
    }
  }

  // Roadbed, then rails, then labels: the same order the editor paints in, so
  // track butts cleanly where pieces meet instead of one piece's ballast
  // printing over its neighbour's rails.
  const roadbed: SceneItem[] = [];
  const rails: SceneItem[] = [];
  const labels: SceneItem[] = [];

  for (const placed of Object.values(layout.pieces)) {
    const derived = pieceGeometry(placed, lookup);
    if (!derived) continue;

    const pose = toPose(placed.placement);
    const half = derived.piece.roadbedWidth / 2;

    for (const path of derived.piece.paths) {
      const port = derived.ports[path.from];
      if (!port) continue;

      const start = composePose(pose, entryPose(port));
      const active = isPathActive(path, placed);
      extent.push(...samplePath(start, path.segments, 4));

      if (print) {
        // Both edges of the ballast, drawn as the parallels they are.
        for (const side of [half, -half]) {
          const edge = offsetPath(start, path.segments, side);
          roadbed.push({
            kind: "stroke",
            layer: "roadbed",
            start: edge.start,
            segments: edge.segments,
            widthMm: PRINT_LINE_MM,
            colour: PRINT.roadbedEdge,
            dashed: !active,
          });
        }
      } else {
        roadbed.push(
          {
            kind: "stroke",
            layer: "roadbed",
            start,
            segments: path.segments,
            widthMm: derived.piece.roadbedWidth,
            colour: SCREEN.roadbedEdge,
            dashed: false,
          },
          {
            kind: "stroke",
            layer: "roadbed",
            start,
            segments: path.segments,
            widthMm: derived.piece.roadbedWidth - EDGE_MM * 2,
            colour: options.byArticle ? articleColour(placed.def) : SCREEN.roadbed,
            dashed: false,
          },
        );
      }

      rails.push({
        kind: "stroke",
        layer: "rail",
        start,
        segments: path.segments,
        widthMm: print ? PRINT_LINE_MM : 2.4,
        colour: active ? (print ? PRINT.rail : SCREEN.rail) : SCREEN.inactive,
        dashed: !active,
      });
    }
  }

  if (options.labels !== false) {
    for (const placed of Object.values(layout.pieces)) {
      const derived = pieceGeometry(placed, lookup);
      const at = derived ? midpointOf(layout, lookup, placed.uid) : null;
      if (!derived || !at) continue;

      labels.push({
        kind: "label",
        layer: "label",
        at,
        text: derived.piece.article,
        sizeMm: LABEL_MM,
        colour: print ? PRINT.label : SCREEN.label,
      });
    }
  }

  items.push(...roadbed, ...rails, ...labels);

  const found = boundsOf(extent);
  const bounds = padBounds(
    found ?? { minX: 0, minY: 0, maxX: 1, maxY: 1 },
    options.marginMm ?? DEFAULT_MARGIN_MM,
  );

  return { items, bounds };
}

/** Where a piece's article number hangs, on the road it is currently set to. */
function midpointOf(layout: Layout, lookup: PieceLookup, uid: string): Vec | null {
  const placed = layout.pieces[uid];
  const derived = placed ? pieceGeometry(placed, lookup) : undefined;
  if (!placed || !derived) return null;

  const route =
    derived.piece.paths.find((path) => isPathActive(path, placed)) ?? derived.piece.paths[0];
  const port = route ? derived.ports[route.from] : undefined;
  if (!route || !port) return null;

  const start = composePose(toPose(placed.placement), entryPose(port));
  const points = samplePath(start, route.segments, 2);
  return points[Math.floor(points.length / 2)] ?? null;
}
