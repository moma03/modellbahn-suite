import { lookupPiece } from "@/app/library-source";
import type { Vec } from "@/core/geometry/vec";
import type { DragSnap } from "@/core/layout/snap";
import { RAIL, ROADBED_FILL } from "./PieceShape";
import { pieceStrokes } from "./piece-paths";

/**
 * Translucent preview of a piece being dragged in from the palette, shown where
 * it would actually land - swung onto the joint when one is on offer.
 */
export function GhostPiece({
  definitionId,
  at,
  snap,
}: {
  definitionId: string;
  at: Vec;
  snap: DragSnap | null;
}) {
  const derived = lookupPiece(definitionId);
  if (!derived) return null;

  const strokes = pieceStrokes(derived, { x: at.x, y: at.y, angle: 0 });
  const transform = snap
    ? `translate(${snap.correction.x} ${snap.correction.y}) ` +
      `rotate(${snap.rotation} ${snap.pivot.x} ${snap.pivot.y})`
    : undefined;

  return (
    <g className="pointer-events-none" opacity={0.65} transform={transform}>
      {strokes.map((stroke) => (
        <path
          key={`bed-${stroke.key}`}
          d={stroke.d}
          fill="none"
          stroke={ROADBED_FILL}
          strokeWidth={derived.piece.roadbedWidth}
        />
      ))}
      {strokes.map((stroke) => (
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
