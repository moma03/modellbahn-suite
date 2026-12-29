import { useMemo } from "react";
import { useSimulator } from "@/app/simulator";
import type { Vec } from "@/core/geometry/vec";
import type { Carriage } from "@/core/sim/carriage";
import type { Route } from "@/core/sim/route";
import { sweptOutlines } from "@/core/sim/sweep";
import type { Vehicle } from "@/core/sim/vehicle";
import { segmentsToSvgPath } from "@/render/path-to-svg";

const BODY_FILL = "#eef2ff";
const BODY_EDGE = "#4338ca";
const ENVELOPE = "#6366f1";

/** Envelope outlines at most this far apart, so the band's edge stays smooth. */
const ENVELOPE_STEP_MM = 6;
/** ...but never more than this many, so a long route stays light to draw. */
const ENVELOPE_MAX_OUTLINES = 500;

/**
 * The test vehicle on the track, and the space it needs.
 *
 * Three things, in the order they matter: the road the train will take, the
 * envelope its body sweeps along the whole of that road, and the vehicle itself
 * where it stands. The envelope is the point of the exercise - it is the space
 * that has to stay clear, and it is wider than the track everywhere it curves.
 */
export function VehicleShape({
  route,
  vehicle,
  carriage,
  scale,
}: {
  route: Route;
  vehicle: Vehicle;
  carriage: Carriage | null;
  scale: number;
}) {
  const showEnvelope = useSimulator((state) => state.showEnvelope);

  const envelope = useMemo(
    () => (showEnvelope ? envelopePath(route, vehicle) : ""),
    [showEnvelope, route, vehicle],
  );

  const pivotRadius = 4 / scale;

  return (
    <g className="pointer-events-none">
      <g>
        {/* Piece and entry port together: a route enters each end at most once. */}
        {route.steps.map((step) => (
          <path
            key={`${step.piece}-${step.entryPort}`}
            d={segmentsToSvgPath(step.start, step.segments)}
            fill="none"
            stroke={ENVELOPE}
            strokeOpacity={0.22}
            strokeWidth={10}
            strokeLinecap="round"
          />
        ))}
      </g>

      {/* One path, so the outlines union rather than darkening where they overlap. */}
      {envelope && <path d={envelope} fill={ENVELOPE} fillOpacity={0.16} stroke="none" />}

      {carriage && (
        <g data-vehicle="1" className="pointer-events-auto cursor-grab">
          <title>
            {vehicle.name.en} — drag it along the track. End throw {carriage.endThrowMm.toFixed(1)}{" "}
            mm, centre throw {carriage.centreThrowMm.toFixed(1)} mm
          </title>

          <polygon
            points={outlinePoints(carriage.outline)}
            fill={BODY_FILL}
            fillOpacity={0.92}
            stroke={BODY_EDGE}
            strokeWidth={1.5}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />

          {/* The chord between the pivots: the whole model, drawn. */}
          <line
            x1={carriage.rearPivot.x}
            y1={carriage.rearPivot.y}
            x2={carriage.frontPivot.x}
            y2={carriage.frontPivot.y}
            stroke={BODY_EDGE}
            strokeOpacity={0.45}
            strokeWidth={1}
            strokeDasharray="5 4"
            vectorEffect="non-scaling-stroke"
          />

          {/* Solid ahead, hollow behind, so which way it faces is never in doubt. */}
          <circle
            cx={carriage.rearPivot.x}
            cy={carriage.rearPivot.y}
            r={pivotRadius}
            fill="#ffffff"
            stroke={BODY_EDGE}
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
          />
          <circle
            cx={carriage.frontPivot.x}
            cy={carriage.frontPivot.y}
            r={pivotRadius}
            fill={BODY_EDGE}
          />
        </g>
      )}
    </g>
  );
}

function outlinePoints(outline: readonly Vec[]): string {
  return outline.map((corner) => `${round(corner.x)},${round(corner.y)}`).join(" ");
}

/** Every body position along the route, as closed subpaths of a single path. */
function envelopePath(route: Route, vehicle: Vehicle): string {
  const step = Math.max(ENVELOPE_STEP_MM, route.lengthMm / ENVELOPE_MAX_OUTLINES);

  return sweptOutlines(route, vehicle, step)
    .map((outline) => {
      const [first, ...rest] = outline;
      if (!first) return "";

      const corners = rest.map((corner) => `L ${round(corner.x)} ${round(corner.y)}`).join(" ");
      return `M ${round(first.x)} ${round(first.y)} ${corners} Z`;
    })
    .join(" ");
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
