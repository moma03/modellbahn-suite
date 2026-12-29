import { fromAngle } from "@/core/geometry/vec";
import type { PlacedPiece } from "@/core/layout/model";
import { worldPortPose } from "@/core/layout/placement";
import type { DerivedPiece } from "@/core/library/derive";
import { articleColour } from "@/render/colours";
import type { PlacedLabel } from "@/render/labels";
import { type PieceStroke, placedStrokes } from "./piece-paths";

/**
 * Pieces draw in two passes - every roadbed, then every rail - so that track
 * butts cleanly where pieces meet instead of one piece's roadbed overprinting
 * its neighbour's rails.
 */

export const ROADBED_FILL = "#dbe2ea";
export const ROADBED_EDGE = "#94a3b8";
export const RAIL = "#1e293b";
/** Edge thickness in mm; drawn as the sliver between two stacked strokes. */
const EDGE_MM = 1.2;

interface ShapeProps {
  readonly placed: PlacedPiece;
  readonly derived: DerivedPiece;
  readonly selected: boolean;
  /** Ballast painted by article, so each length of track can be told apart. */
  readonly byArticle?: boolean;
}

/**
 * The ballast body plus its outline.
 *
 * The outline is the gap between a wide stroke and a slightly narrower one on
 * top: SVG cannot outline a stroke directly, and stacking is both cheaper and
 * exactly aligned compared with computing an offset outline per piece.
 */
export function PieceRoadbed({ placed, derived, selected, byArticle }: ShapeProps) {
  const strokes = placedStrokes(placed, derived);
  const width = derived.piece.roadbedWidth;
  const fill = byArticle ? articleColour(placed.def) : ROADBED_FILL;

  return (
    <g>
      {selected &&
        strokes.map((stroke: PieceStroke) => (
          <path
            key={`halo-${stroke.key}`}
            d={stroke.d}
            fill="none"
            stroke="#0ea5e9"
            strokeOpacity={0.35}
            strokeWidth={width + 10}
          />
        ))}
      {strokes.map((stroke) => (
        <path
          key={`edge-${stroke.key}`}
          d={stroke.d}
          fill="none"
          stroke={ROADBED_EDGE}
          strokeWidth={width}
        />
      ))}
      {strokes.map((stroke) => (
        <path
          key={stroke.key}
          d={stroke.d}
          fill="none"
          stroke={fill}
          strokeWidth={width - EDGE_MM * 2}
        />
      ))}
    </g>
  );
}

/**
 * The line where one piece ends and the next begins.
 *
 * Track laid on a plan is a continuous grey ribbon, and a run of six straights
 * looks exactly like one long one - which matters, because the parts list is
 * counting the six. A hairline across the ballast at every joint gives the
 * ribbon its sleepers back.
 */
export function PieceEdges({ placed, derived }: Omit<ShapeProps, "selected">) {
  const half = derived.piece.roadbedWidth / 2;

  return (
    <g className="pointer-events-none">
      {Object.entries(derived.ports).map(([name, port]) => {
        const pose = worldPortPose(placed.placement, port);
        const across = fromAngle(pose.angle + 90, half);

        return (
          <line
            key={name}
            x1={pose.x - across.x}
            y1={pose.y - across.y}
            x2={pose.x + across.x}
            y2={pose.y + across.y}
            stroke={ROADBED_EDGE}
            strokeOpacity={0.55}
            strokeWidth={0.8}
            vectorEffect="non-scaling-stroke"
          />
        );
      })}
    </g>
  );
}

export function PieceRails({ placed, derived }: Omit<ShapeProps, "selected">) {
  return (
    <g>
      {placedStrokes(placed, derived).map((stroke) => (
        <path
          key={stroke.key}
          d={stroke.d}
          fill="none"
          stroke={stroke.active ? RAIL : "#94a3b8"}
          strokeWidth={2.4}
          strokeDasharray={stroke.active ? undefined : "8 6"}
        />
      ))}
    </g>
  );
}

/** Article numbers, positioned by the label layout so they miss each other and the track. */
export function PieceLabels({ labels, scale }: { labels: readonly PlacedLabel[]; scale: number }) {
  return (
    <g className="pointer-events-none select-none">
      {labels.map((label) => (
        <text
          key={label.uid}
          x={label.x}
          y={label.y}
          fontSize={11 / scale}
          textAnchor="middle"
          dominantBaseline="middle"
          fill="#64748b"
          style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" }}
        >
          {label.text}
        </text>
      ))}
    </g>
  );
}

/**
 * Invisible wide stroke that makes a piece easy to grab at any zoom. The
 * `data-piece` attribute is how the canvas's single pointer handler works out
 * what was hit.
 */
export function PieceHitArea({ placed, derived }: Omit<ShapeProps, "selected">) {
  return (
    <g data-piece={placed.uid} className="cursor-grab">
      {placedStrokes(placed, derived).map((stroke) => (
        <path
          key={stroke.key}
          d={stroke.d}
          fill="none"
          stroke="transparent"
          strokeWidth={derived.piece.roadbedWidth}
        />
      ))}
    </g>
  );
}
