import { useMemo } from "react";
import { lookupPiece } from "@/app/library-source";
import type { Layout } from "@/core/layout/model";
import { portKey } from "@/core/layout/model";
import { describeStrain, strainedJoints } from "@/core/layout/strain";

/** Joints held together by force. Always drawn: joined ends lose their markers, and this one should not vanish. */
export function StrainedJointMarkers({ layout, scale }: { layout: Layout; scale: number }) {
  const joints = useMemo(() => strainedJoints(layout, lookupPiece), [layout]);

  return (
    <g>
      {joints.map((joint) => (
        <circle
          key={portKey(joint.here)}
          data-strained={portKey(joint.here)}
          cx={joint.at.x}
          cy={joint.at.y}
          r={9 / scale}
          fill="#f59e0b"
          fillOpacity={0.25}
          stroke="#d97706"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        >
          <title>{`Joined by force: ${describeStrain(joint)}`}</title>
        </circle>
      ))}
    </g>
  );
}
