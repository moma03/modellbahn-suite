import type { Pose } from "@/core/geometry/pose";
import type { Measurement } from "@/core/layout/measure";

const INK = "#7c3aed";

/**
 * The line being measured, drawn between the two ends.
 *
 * Just the line and the distance: the breakdown belongs in the readout, where
 * there is room for it and where it will not sit on top of the track.
 */
export function MeasureOverlay({
  from,
  to,
  measurement,
  scale,
}: {
  from: Pose;
  to: Pose;
  measurement: Measurement;
  scale: number;
}) {
  const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };

  return (
    <g className="pointer-events-none select-none">
      <line
        x1={from.x}
        y1={from.y}
        x2={to.x}
        y2={to.y}
        stroke={INK}
        strokeWidth={1.5}
        strokeDasharray="6 4"
        vectorEffect="non-scaling-stroke"
      />
      {[from, to].map((end) => (
        <circle
          key={`${end.x},${end.y}`}
          cx={end.x}
          cy={end.y}
          r={4 / scale}
          fill={INK}
          fillOpacity={0.8}
        />
      ))}

      <text
        x={mid.x}
        y={mid.y - 8 / scale}
        fontSize={12 / scale}
        textAnchor="middle"
        fill={INK}
        style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" }}
      >
        {measurement.distanceMm.toFixed(1)} mm
      </text>
    </g>
  );
}
