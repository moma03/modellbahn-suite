import { lookupPiece } from "@/app/library-source";
import type { Layout } from "@/core/layout/model";
import { worldPortPose } from "@/core/layout/placement";
import { crossSystemJoints, pieceGeometry } from "@/core/layout/query";

/**
 * Joints where two track systems have been butted together with nothing made to
 * join them.
 *
 * Drawn on the board rather than only listed, because this is a fault you can
 * only see in place: the plan looks perfectly ordinary, and the two systems only
 * refuse to meet once the track is in your hands.
 */
export function SystemJointMarkers({ layout, scale }: { layout: Layout; scale: number }) {
  const joints = crossSystemJoints(layout, lookupPiece);
  if (joints.length === 0) return null;

  const radius = 9 / scale;

  return (
    <g>
      {joints.map(({ here: ref }) => {
        const placed = layout.pieces[ref.piece];
        const derived = placed ? pieceGeometry(placed, lookupPiece) : undefined;
        const port = derived?.ports[ref.port];
        if (!placed || !port) return null;

        const pose = worldPortPose(placed.placement, port);

        return (
          <g key={`${ref.piece}:${ref.port}`}>
            <title>These two systems need a transition piece to join.</title>
            <circle
              cx={pose.x}
              cy={pose.y}
              r={radius}
              fill="#f59e0b"
              fillOpacity={0.15}
              stroke="#d97706"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
            <line
              x1={pose.x - radius * 0.5}
              y1={pose.y - radius * 0.5}
              x2={pose.x + radius * 0.5}
              y2={pose.y + radius * 0.5}
              stroke="#d97706"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
          </g>
        );
      })}
    </g>
  );
}
