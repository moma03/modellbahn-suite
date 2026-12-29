import { Compass, Crosshair } from "lucide-react";
import { useEditor } from "@/app/store";
import { DEFAULT_GRID } from "@/core/layout/model";

/**
 * Track systems are laid out on their own distances - Märklin C-track works to a
 * 360 mm route grid - so these presets are the ones that make a plan fall into
 * place, not arbitrary round numbers.
 */
const PRESETS: { label: string; spacingMm: number | null; hint?: string }[] = [
  { label: "Auto", spacingMm: null },
  { label: "360", spacingMm: 360, hint: "C-track route grid" },
  { label: "188", spacingMm: 188.3, hint: "Turnout length" },
  { label: "100", spacingMm: 100 },
];

export function GridPanel() {
  const grid = useEditor((state) => state.layout.grid);
  const setGrid = useEditor((state) => state.setGrid);
  const alignGridToActivePort = useEditor((state) => state.alignGridToActivePort);
  const alignViewToGrid = useEditor((state) => state.alignViewToGrid);
  const hasActivePort = useEditor((state) => state.activePort !== null);
  const viewRotation = useEditor((state) => state.camera.rotation);

  const anchored = grid.origin.x !== 0 || grid.origin.y !== 0 || grid.angle !== 0;
  const viewIsSquareToGrid = Math.abs(viewRotation + grid.angle) < 0.01;

  return (
    <section className="px-4 py-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-slate-900">Grid</h2>
        {anchored && (
          <button
            type="button"
            onClick={() => setGrid({ origin: DEFAULT_GRID.origin, angle: DEFAULT_GRID.angle })}
            className="text-xs text-slate-400 transition hover:text-slate-700"
          >
            Reset anchor
          </button>
        )}
      </div>

      <div className="mt-2 flex gap-1">
        {PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            title={preset.hint}
            onClick={() => setGrid({ spacingMm: preset.spacingMm })}
            className={`flex-1 rounded border px-1.5 py-1 font-mono text-[11px] transition ${
              grid.spacingMm === preset.spacingMm
                ? "border-sky-400 bg-sky-50 text-sky-700"
                : "border-slate-200 text-slate-600 hover:border-slate-300"
            }`}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <button
        type="button"
        disabled={!hasActivePort}
        onClick={alignGridToActivePort}
        title="Anchor the grid on the highlighted end and run it along that track"
        className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 transition hover:border-sky-300 hover:bg-sky-50 disabled:pointer-events-none disabled:opacity-40"
      >
        <Crosshair size={13} />
        Anchor to selected end
      </button>

      {anchored && (
        <>
          <button
            type="button"
            onClick={alignViewToGrid}
            disabled={viewIsSquareToGrid}
            title="Turn the whole board so this grid runs square on screen"
            className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 transition hover:border-sky-300 hover:bg-sky-50 disabled:pointer-events-none disabled:opacity-40"
          >
            <Compass size={13} />
            Square the view to it
          </button>
          <p className="mt-1.5 font-mono text-[11px] text-slate-400">
            {Math.round(grid.origin.x)}, {Math.round(grid.origin.y)} mm @ {grid.angle.toFixed(1)}°
          </p>
        </>
      )}
    </section>
  );
}
