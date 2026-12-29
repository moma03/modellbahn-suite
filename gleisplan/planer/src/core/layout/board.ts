import polygonClipping from "polygon-clipping";
import { cosDeg, sinDeg } from "../geometry/angle.js";
import { type Bounds, boundsOf } from "../geometry/bounds.js";
import { distance, type Vec } from "../geometry/vec.js";

/**
 * The baseboard the layout has to fit on.
 *
 * Held as the shapes it was built from rather than as one outline, because that
 * is how anybody describes a baseboard out loud: a two-metre rectangle with a
 * peninsula on the end, a round table, an L of two boards. Keeping the shapes
 * means they stay editable - drag the circle's centre, pull the rectangle's
 * corner - which one flattened outline could never be.
 *
 * What the plan needs is their union: the wood you would actually cut. That is
 * worked out on demand, so the parts stay the truth and the outline stays a
 * consequence of them.
 *
 * Everything is in millimetres like the rest of the model; metres and
 * centimetres are a presentation choice, not a storage one.
 */

export type BoardPart =
  | {
      readonly kind: "rect";
      /** Centre, so turning and resizing both work about the middle. */
      readonly at: Vec;
      readonly widthMm: number;
      readonly heightMm: number;
      readonly angle: number;
    }
  | {
      readonly kind: "ellipse";
      readonly at: Vec;
      readonly radiusXMm: number;
      readonly radiusYMm: number;
      readonly angle: number;
    }
  | { readonly kind: "polygon"; readonly points: readonly Vec[] };

export interface Board {
  readonly parts: readonly BoardPart[];
}

/** Segments an ellipse is drawn and clipped with; 64 keeps a metre-wide curve smooth. */
const ELLIPSE_STEPS = 64;

export function rectangleBoard(
  widthMm: number,
  heightMm: number,
  origin: Vec = { x: 0, y: 0 },
): Board {
  return { parts: [rectanglePart(widthMm, heightMm, origin)] };
}

/** A rectangle given by its top-left corner, which is how a room is measured. */
export function rectanglePart(
  widthMm: number,
  heightMm: number,
  origin: Vec = { x: 0, y: 0 },
): BoardPart {
  return {
    kind: "rect",
    at: { x: origin.x + widthMm / 2, y: origin.y + heightMm / 2 },
    widthMm,
    heightMm,
    angle: 0,
  };
}

export function ellipsePart(radiusXMm: number, radiusYMm: number, at: Vec): BoardPart {
  return { kind: "ellipse", at, radiusXMm, radiusYMm, angle: 0 };
}

/** Where a part sits, whatever kind it is - the handle you drag to move it. */
export function partCentre(part: BoardPart): Vec {
  if (part.kind === "polygon") {
    const bounds = boundsOf(part.points);
    return bounds
      ? { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 }
      : { x: 0, y: 0 };
  }
  return part.at;
}

/** The same part, moved bodily by `delta`. */
export function movePart(part: BoardPart, delta: Vec): BoardPart {
  if (part.kind === "polygon") {
    return {
      ...part,
      points: part.points.map((point) => ({ x: point.x + delta.x, y: point.y + delta.y })),
    };
  }
  return { ...part, at: { x: part.at.x + delta.x, y: part.at.y + delta.y } };
}

/**
 * One part as a ring of points.
 *
 * Everything downstream - drawing, the union, the off-board test - works on
 * rings, so a circle is a many-sided polygon exactly once, here, rather than
 * every place that has to deal with one.
 */
export function partOutline(part: BoardPart): Vec[] {
  if (part.kind === "polygon") return [...part.points];

  if (part.kind === "rect") {
    const halfWidth = part.widthMm / 2;
    const halfHeight = part.heightMm / 2;

    return [
      { x: -halfWidth, y: -halfHeight },
      { x: halfWidth, y: -halfHeight },
      { x: halfWidth, y: halfHeight },
      { x: -halfWidth, y: halfHeight },
    ].map((corner) => turnedAbout(corner, part.angle, part.at));
  }

  const points: Vec[] = [];
  for (let i = 0; i < ELLIPSE_STEPS; i++) {
    const around = (360 * i) / ELLIPSE_STEPS;
    points.push(
      turnedAbout(
        { x: part.radiusXMm * cosDeg(around), y: part.radiusYMm * sinDeg(around) },
        part.angle,
        part.at,
      ),
    );
  }
  return points;
}

function turnedAbout(point: Vec, angle: number, centre: Vec): Vec {
  const cos = cosDeg(angle);
  const sin = sinDeg(angle);

  return {
    x: centre.x + point.x * cos - point.y * sin,
    y: centre.y + point.x * sin + point.y * cos,
  };
}

export function boardOutlines(board: Board): Vec[][] {
  return board.parts.map(partOutline);
}

/**
 * The board as one shape: the outline of the wood, holes and all.
 *
 * Each ring is a loop of points; the first of a group is its outer edge and any
 * that follow are holes in it, which is what you get when a C of boards closes
 * round a gap. Parts that do not touch simply come back as separate rings.
 */
export function boardUnion(board: Board): Vec[][] {
  const rings = boardOutlines(board)
    .filter((outline) => outline.length >= 3)
    .map((outline) => [closeRing(outline)]);
  if (rings.length === 0) return [];

  const [first, ...rest] = rings;
  if (!first) return [];

  const united = polygonClipping.union(first as never, ...(rest as never[]));

  // The clipper closes its rings by repeating the first point; everything here
  // treats a ring as a loop, and a repeat would be a zero-length edge in it.
  return united.flatMap((polygon) =>
    polygon.map((ring) => ring.slice(0, -1).map(([x, y]) => ({ x, y }))),
  );
}

/** Clipping wants a closed ring, as pairs. */
function closeRing(points: readonly Vec[]): [number, number][] {
  const ring: [number, number][] = points.map((point) => [point.x, point.y]);
  const first = ring[0];
  const last = ring.at(-1);
  if (first && last && (first[0] !== last[0] || first[1] !== last[1])) ring.push(first);
  return ring;
}

export function boardBounds(board: Board): Bounds | null {
  return boundsOf(boardOutlines(board).flat());
}

export interface BoardEdge {
  readonly a: Vec;
  readonly b: Vec;
  readonly midpoint: Vec;
  readonly lengthMm: number;
}

/**
 * The straight edges of the board as cut, not of the shapes it was drawn from.
 *
 * Measuring the parts would report seams that no saw ever meets: where two
 * rectangles overlap, the wood has one edge, not three - so the union is what is
 * measured. Runs that carry straight on through a point are joined back into one
 * edge, and a run is only an edge if it turns at the end of it: a curve is drawn
 * as fifty short straights, and fifty measurements along a circle is noise
 * rather than something you could cut to.
 */
export function boardEdges(board: Board, minLengthMm = 25, minTurnDeg = 12): BoardEdge[] {
  const edges: BoardEdge[] = [];

  for (const ring of boardUnion(board)) {
    for (const run of straightRuns(ring, minTurnDeg)) {
      const lengthMm = distance(run.a, run.b);
      if (lengthMm < minLengthMm) continue;

      edges.push({
        ...run,
        midpoint: { x: (run.a.x + run.b.x) / 2, y: (run.a.y + run.b.y) / 2 },
        lengthMm,
      });
    }
  }
  return edges;
}

/**
 * The ring cut at its corners: every stretch that runs straight from one turn to
 * the next. Stretches that only ever turn gently - the facets of a curve - are
 * left out, having no corner to be an edge between.
 */
function straightRuns(ring: readonly Vec[], minTurnDeg: number): { a: Vec; b: Vec }[] {
  if (ring.length < 3) return [];

  const heading = (from: Vec, to: Vec) => Math.atan2(to.y - from.y, to.x - from.x);
  const turnAt = (index: number): number => {
    const before = ring[(index - 1 + ring.length) % ring.length];
    const here = ring[index % ring.length];
    const after = ring[(index + 1) % ring.length];
    if (!before || !here || !after) return 0;

    const change = heading(here, after) - heading(before, here);
    return Math.abs((((change * 180) / Math.PI + 540) % 360) - 180);
  };

  const corners = ring.map((_, index) => index).filter((index) => turnAt(index) >= minTurnDeg);
  if (corners.length < 2) return [];

  const runs: { a: Vec; b: Vec }[] = [];
  for (let i = 0; i < corners.length; i++) {
    const from = corners[i];
    const to = corners[(i + 1) % corners.length];
    const a = from === undefined ? undefined : ring[from];
    const b = to === undefined ? undefined : ring[to];
    if (!a || !b) continue;

    // Two corners with a curve between them are not a straight edge, and the
    // straight line between them is not something to measure.
    const walked = walkLength(ring, from ?? 0, to ?? 0);
    if (walked > distance(a, b) * 1.01) continue;

    runs.push({ a, b });
  }
  return runs;
}

/** How far it is round the ring from one index to another, the long way round. */
function walkLength(ring: readonly Vec[], from: number, to: number): number {
  let total = 0;
  for (let i = from; i !== to; i = (i + 1) % ring.length) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (a && b) total += distance(a, b);
  }
  return total;
}

/**
 * Area of the wood in square millimetres.
 *
 * Of the union, so two overlapping boards are one board: adding the parts up
 * would count the overlap twice and tell you to buy plywood you already have.
 */
export function boardAreaMm2(board: Board): number {
  let area = 0;

  for (const ring of boardUnion(board)) {
    let twiceArea = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if (a && b) twiceArea += a.x * b.y - b.x * a.y;
    }
    // Holes wind the other way, so signed areas subtract themselves.
    area += twiceArea / 2;
  }
  return Math.abs(area);
}

/**
 * Whether a point is on the board.
 *
 * Any part will do - the board is their union - which also means this never has
 * to run the clipper. It is asked once per sampled point of every piece of
 * track, and that is a lot of asking.
 */
export function isInsideBoard(board: Board, point: Vec): boolean {
  return board.parts.some((part) => isInsidePart(part, point));
}

export function isInsidePart(part: BoardPart, point: Vec): boolean {
  // An ellipse answers for itself exactly, and cheaply, without its sampled ring.
  if (part.kind === "ellipse") {
    const local = turnedAbout({ x: point.x - part.at.x, y: point.y - part.at.y }, -part.angle, {
      x: 0,
      y: 0,
    });
    const x = local.x / part.radiusXMm;
    const y = local.y / part.radiusYMm;
    return x * x + y * y <= 1;
  }
  return isInsideRing(partOutline(part), point);
}

/** Even-odd ray cast. */
export function isInsideRing(ring: readonly Vec[], point: Vec): boolean {
  let inside = false;

  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (!a || !b) continue;

    const straddles = a.y > point.y !== b.y > point.y;
    if (straddles && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}
