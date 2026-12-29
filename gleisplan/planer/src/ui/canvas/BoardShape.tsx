import { type Board, boardEdges, boardUnion } from "@/core/layout/board";
import { formatLength } from "@/ui/format";

const EDGE = "#a8b8a0";
/**
 * A pastel the track reads against.
 *
 * The board is the one thing on the plan that is not railway, and it is
 * underneath everything else - so it wants a colour you notice the edge of and
 * then stop seeing. A soft board-green does that where near-white did not: on a
 * white canvas the plate was invisible until you looked for its outline.
 */
const FILL = "#eef3e6";

/**
 * The baseboard, drawn as the wood it would be cut from.
 *
 * The shapes it is built from are combined first, so two overlapping boards read
 * as one board with one edge - and every edge carries its length, because a plan
 * you are going to build from is a plan you will be measuring off.
 */
export function BoardShape({ board, scale }: { board: Board; scale: number }) {
  const rings = boardUnion(board);
  if (rings.length === 0) return null;

  // One path of many rings: the fill rule then makes the union a single opaque
  // shape, and holes come out as holes without any special handling.
  const outline = rings
    .map((ring) => `M ${ring.map((point) => `${point.x} ${point.y}`).join(" L ")} Z`)
    .join(" ");

  return (
    <g className="pointer-events-none">
      <path
        d={outline}
        fill={FILL}
        stroke={EDGE}
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
      />

      {boardEdges(board).map((edge) => (
        <text
          key={`${edge.a.x},${edge.a.y}-${edge.b.x},${edge.b.y}`}
          x={edge.midpoint.x}
          y={edge.midpoint.y}
          fontSize={11 / scale}
          textAnchor="middle"
          dominantBaseline="middle"
          fill="#94a3b8"
          transform={`rotate(${labelAngle(edge.a, edge.b)} ${edge.midpoint.x} ${edge.midpoint.y})`}
        >
          {formatLength(edge.lengthMm)}
        </text>
      ))}
    </g>
  );
}

/** Along the edge, but never upside down. */
function labelAngle(a: { x: number; y: number }, b: { x: number; y: number }): number {
  const degrees = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  return degrees > 90 || degrees < -90 ? degrees + 180 : degrees;
}
