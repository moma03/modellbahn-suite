import { offsetPath } from "@/core/geometry/offset";
import { composePose } from "@/core/geometry/pose";
import { advanceSegment, arcCentre, isArc, type Segment } from "@/core/geometry/segment";
import type { Vec } from "@/core/geometry/vec";
import { boardUnion } from "@/core/layout/board";
import { type Layout, toPose } from "@/core/layout/model";
import { isPathActive, type PieceLookup, pieceGeometry } from "@/core/layout/query";
import { entryPose } from "@/core/library/derive";

/**
 * The plan as DXF, for whatever cuts the baseboard.
 *
 * R12 ASCII: the oldest and plainest dialect, and the one every CAM program
 * still reads without argument. Written by hand because the format is a list of
 * group codes and the subset here is four entity types - a library would be
 * more code to configure than this is to write.
 *
 * Arcs stay arcs. A router given a polyline of chords cuts flats you can feel
 * with a thumbnail, and the whole point of sending a machine the file rather
 * than a printout is that it can follow the real curve.
 *
 * DXF measures y upwards, so everything is mirrored on the way out - which also
 * reverses the sense of every arc, since a right-hand turn seen from below is a
 * left-hand one.
 */

/** Layers, so the board can be cut and everything else switched off. */
const LAYERS = [
  { name: "BOARD", colour: 7, note: "baseboard outline - the cut" },
  { name: "ROADBED", colour: 3, note: "ballast edges - for marking out" },
  { name: "TRACK", colour: 5, note: "track centrelines" },
] as const;

export function layoutToDxf(layout: Layout, lookup: PieceLookup): string {
  const body: string[] = [];

  if (layout.board) {
    for (const ring of boardUnion(layout.board)) body.push(polyline(ring, "BOARD"));
  }

  for (const placed of Object.values(layout.pieces)) {
    const derived = pieceGeometry(placed, lookup);
    if (!derived) continue;

    const pose = toPose(placed.placement);
    const half = derived.piece.roadbedWidth / 2;

    for (const path of derived.piece.paths) {
      const port = derived.ports[path.from];
      // Only the road a turnout is set to: a router marking out both would
      // scribe a line where there is no track.
      if (!port || !isPathActive(path, placed)) continue;

      const start = composePose(pose, entryPose(port));
      body.push(chain(start, path.segments, "TRACK"));

      for (const side of [half, -half]) {
        const edge = offsetPath(start, path.segments, side);
        body.push(chain(edge.start, edge.segments, "ROADBED"));
      }
    }
  }

  return [header(), tables(), section("ENTITIES", body.join("")), "0\nEOF\n"].join("");
}

function header(): string {
  // $INSUNITS 4 is millimetres. Without it a receiving program has to guess, and
  // a baseboard cut in inches is an expensive guess.
  return section("HEADER", ["9\n$INSUNITS\n70\n4\n", "9\n$MEASUREMENT\n70\n1\n"].join(""));
}

function tables(): string {
  const layers = LAYERS.map(
    (layer) => `0\nLAYER\n2\n${layer.name}\n70\n0\n62\n${layer.colour}\n6\nCONTINUOUS\n`,
  ).join("");

  return section("TABLES", `0\nTABLE\n2\nLAYER\n70\n${LAYERS.length}\n${layers}0\nENDTAB\n`);
}

function section(name: string, body: string): string {
  return `0\nSECTION\n2\n${name}\n${body}0\nENDSEC\n`;
}

/** A segment chain as separate LINE and ARC entities. */
function chain(
  start: Parameters<typeof advanceSegment>[0],
  segments: readonly Segment[],
  layer: string,
): string {
  const out: string[] = [];
  let current = start;

  for (const segment of segments) {
    const end = advanceSegment(current, segment);

    if (isArc(segment)) {
      out.push(arc(current, segment, layer));
    } else if (segment.line > 0) {
      out.push(line({ x: current.x, y: current.y }, { x: end.x, y: end.y }, layer));
    }
    current = end;
  }
  return out.join("");
}

function line(from: Vec, to: Vec, layer: string): string {
  return (
    `0\nLINE\n8\n${layer}\n` +
    `10\n${n(from.x)}\n20\n${n(-from.y)}\n30\n0\n` +
    `11\n${n(to.x)}\n21\n${n(-to.y)}\n31\n0\n`
  );
}

function arc(start: Parameters<typeof advanceSegment>[0], segment: Segment, layer: string): string {
  if (!isArc(segment)) return "";

  const centre = arcCentre(start, segment.arc);
  const end = advanceSegment(start, segment);
  const angleOf = (point: Vec) =>
    (Math.atan2(-(point.y - centre.y), point.x - centre.x) * 180) / Math.PI;

  // DXF sweeps anticlockwise from the first angle to the second. Mirroring y has
  // already turned our right-hand arcs into anticlockwise ones, so a positive
  // sweep runs start to end and a negative one runs the other way round.
  const [from, to] =
    segment.arc.sweep >= 0
      ? [angleOf({ x: start.x, y: start.y }), angleOf(end)]
      : [angleOf(end), angleOf({ x: start.x, y: start.y })];

  return (
    `0\nARC\n8\n${layer}\n` +
    `10\n${n(centre.x)}\n20\n${n(-centre.y)}\n30\n0\n` +
    `40\n${n(segment.arc.radius)}\n50\n${n(normalise(from))}\n51\n${n(normalise(to))}\n`
  );
}

function polyline(ring: readonly Vec[], layer: string): string {
  const vertices = ring.map((point) => `10\n${n(point.x)}\n20\n${n(-point.y)}\n`).join("");

  // 70 flag 1 closes it, which is what tells a router this is a boundary and not
  // an open path it should cut along and stop.
  return (
    `0\nLWPOLYLINE\n8\n${layer}\n100\nAcDbEntity\n100\nAcDbPolyline\n` +
    `90\n${ring.length}\n70\n1\n${vertices}`
  );
}

function normalise(degrees: number): number {
  const turned = degrees % 360;
  return turned < 0 ? turned + 360 : turned;
}

function n(value: number): string {
  return (Math.round(value * 1e6) / 1e6).toString();
}
