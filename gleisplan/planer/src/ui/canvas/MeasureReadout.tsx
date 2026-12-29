import { X } from "lucide-react";
import { useWorkspace } from "@/app/workspace";
import type { Measurement } from "@/core/layout/measure";

/**
 * The numbers, in a strip at the foot of the canvas.
 *
 * Whether two roads are parallel decides what the sideways offset even means:
 * between parallel tracks it is the spacing, and between anything else it is
 * just how far apart they happen to be at that point. So the readout says which
 * it is rather than printing a number that could be either.
 */
export function MeasureReadout({
  measurement,
  from,
  to,
  standard,
  onClear,
}: {
  measurement: Measurement;
  from: string;
  to: string;
  /** The system's own spacing, when the offset turns out to be one of them. */
  standard?: number;
  onClear: () => void;
}) {
  const { parallel, acrossMm, alongMm, angleDeg, distanceMm } = measurement;
  // Clear of the library panel and of the badge in the corner, both of which
  // are floating over this same corner of the board.
  const panelOpen = useWorkspace((state) => state.panelOpen);

  return (
    <div
      // Wraps rather than running under the zoom control on a narrow window:
      // the figures are the point, and one of them going missing is worse than
      // two lines.
      className={`chrome-measure pointer-events-auto absolute bottom-3 right-40 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-violet-200 bg-white/95 px-3 py-2 text-[11px] shadow-sm backdrop-blur ${
        panelOpen ? "left-[22rem]" : "left-40"
      }`}
    >
      <span className="font-mono text-slate-400">
        {from} → {to}
      </span>

      <Figure label="Apart" value={`${distanceMm.toFixed(1)} mm`} />
      <Figure
        label={parallel ? "Spacing" : "Sideways"}
        value={`${Math.abs(acrossMm).toFixed(1)} mm`}
        strong={parallel}
      />
      {/* Knowing the two roads are at the spacing the system is laid out on is
          a different fact from knowing how far apart they are, and it is the one
          that says the plan is right. */}
      {standard !== undefined && (
        <span className="rounded bg-violet-50 px-1.5 py-0.5 text-[10px] text-violet-700">
          the system's spacing
        </span>
      )}
      <Figure label="Along" value={`${alongMm.toFixed(1)} mm`} />
      <Figure
        label="Angle"
        value={parallel ? "parallel" : `${angleDeg.toFixed(2)}°`}
        strong={parallel}
      />

      <button
        type="button"
        onClick={onClear}
        aria-label="Clear measurement"
        className="rounded p-0.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-900"
      >
        <X size={13} />
      </button>
    </div>
  );
}

function Figure({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <span className="flex items-baseline gap-1">
      <span className="text-slate-400">{label}</span>
      <span className={`tabular-nums ${strong ? "font-medium text-violet-700" : "text-slate-700"}`}>
        {value}
      </span>
    </span>
  );
}
