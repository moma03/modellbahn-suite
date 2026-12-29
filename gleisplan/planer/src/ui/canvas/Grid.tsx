import { rotate } from "@/core/geometry/vec";
import type { GridSettings } from "@/core/layout/model";
import { type Camera, type Size, visibleBounds } from "@/render/camera";

/**
 * The drawing grid, in its own frame.
 *
 * With a spacing set it is a design tool rather than decoration: Märklin C-track
 * lays out on a 360 mm route grid, so a 360 mm grid anchored on a real joint
 * shows you directly where the next junction can land. Left on automatic it just
 * thins out as you zoom away.
 */
const AUTO_STEPS_MM = [10, 25, 50, 100, 250, 500, 1000, 2500];
const COARSEST_STEP_MM = 2500;
const MIN_PIXEL_SPACING = 14;

function autoStep(scale: number): number {
  return AUTO_STEPS_MM.find((step) => step * scale >= MIN_PIXEL_SPACING) ?? COARSEST_STEP_MM;
}

function ticks(from: number, to: number, step: number): number[] {
  const values: number[] = [];
  const start = Math.floor(from / step) * step;

  // A chosen spacing can be far finer than the zoom can show; cap the work.
  for (let value = start; value <= to && values.length < 400; value += step) values.push(value);
  return values;
}

export function Grid({
  camera,
  size,
  settings,
}: {
  camera: Camera;
  size: Size;
  settings: GridSettings;
}) {
  if (size.width === 0) return null;

  const step = settings.spacingMm ?? autoStep(camera.scale);
  if (step * camera.scale < 3) return null; // too dense to read; drawing it is just noise

  // Work out which grid lines are visible by taking the viewport's world box
  // into the grid's own frame, so origin and angle need no special cases.
  const world = visibleBounds(camera, size);
  const corners = [
    { x: world.minX, y: world.minY },
    { x: world.maxX, y: world.minY },
    { x: world.maxX, y: world.maxY },
    { x: world.minX, y: world.maxY },
  ].map((point) =>
    rotate({ x: point.x - settings.origin.x, y: point.y - settings.origin.y }, -settings.angle),
  );

  const minX = Math.min(...corners.map((point) => point.x));
  const maxX = Math.max(...corners.map((point) => point.x));
  const minY = Math.min(...corners.map((point) => point.y));
  const maxY = Math.max(...corners.map((point) => point.y));

  const major = step * 5;
  const colour = (value: number) =>
    value === 0 ? "#94a3b8" : value % major === 0 ? "#cbd5e1" : "#e2e8f0";

  return (
    // Scenery, not a target: presses go to whatever is drawn beneath it.
    <g
      className="pointer-events-none"
      aria-hidden
      transform={`translate(${settings.origin.x} ${settings.origin.y}) rotate(${settings.angle})`}
    >
      {ticks(minX, maxX, step).map((x) => (
        <line
          key={`v${x}`}
          x1={x}
          y1={minY}
          x2={x}
          y2={maxY}
          stroke={colour(x)}
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {ticks(minY, maxY, step).map((y) => (
        <line
          key={`h${y}`}
          x1={minX}
          y1={y}
          x2={maxX}
          y2={y}
          stroke={colour(y)}
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </g>
  );
}
