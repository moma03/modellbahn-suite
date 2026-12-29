import { Layers, Signpost } from "lucide-react";
import { useMemo } from "react";
import { library } from "@/app/library-source";
import { libraryPieces, useEditor } from "@/app/store";
import { useWorkspace } from "@/app/workspace";
import { GridPanel } from "./GridPanel";

/**
 * How the board behaves, as against what is on it.
 *
 * The grid lives here rather than beside the track library because it is a
 * property of the drawing board, not of the plan: you set it once for the way
 * you work and then forget it.
 */
export function SettingsPanel() {
  return (
    <div className="divide-y divide-slate-100">
      <GridPanel />
      <SystemJointSection />
      <SignalSection />
    </div>
  );
}

/**
 * Whether joints between two systems are marked on the board.
 *
 * Which system the library shows is a question about what you are laying, so it
 * lives with the library on the track page. This is a question about what the
 * board shows you, which is what settings are for.
 */
function SystemJointSection() {
  const highlight = useWorkspace((state) => state.highlightSystemJoints);
  const setHighlight = useWorkspace((state) => state.setHighlightSystemJoints);
  const pieces = useEditor((state) => state.layout.pieces);

  const inUse = useMemo(() => {
    const systems = new Set<string>();
    for (const placed of Object.values(pieces)) {
      const system = libraryPieces.find((entry) => entry.piece.id === placed.def)?.piece.system;
      if (system) systems.add(system);
    }
    return [...systems].sort();
  }, [pieces]);

  return (
    <section className="px-4 py-3">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
        <Layers size={14} className="text-slate-400" />
        Track systems
      </h3>

      <p className="mt-1.5 text-[11px] leading-snug text-slate-400">
        {inUse.length === 0
          ? "Nothing laid yet, so the plan is not committed to a system."
          : `This plan uses ${inUse.map((id) => library.systems.get(id)?.name.en ?? id).join(", ")}.`}
      </p>

      <label className="mt-3 flex items-start gap-2 text-xs text-slate-600">
        <input
          type="checkbox"
          checked={highlight}
          onChange={(event) => setHighlight(event.target.checked)}
          className="mt-0.5 accent-sky-600"
        />
        <span>
          Mark joints between systems
          <span className="mt-0.5 block text-[11px] leading-snug text-slate-400">
            Two systems do not simply mate — C-track meets K-track through a transition piece
            (24922) and not otherwise. Joints made without one are ringed on the board and reported
            by the checks.
          </span>
        </span>
      </label>
    </section>
  );
}
/**
 * Which drawing of a signal to show, and how big.
 *
 * The panel symbol is what signal box diagrams use and what a signalling
 * enthusiast reads at a glance; it is also meaningless to everybody else, so the
 * picture of the signal is the default and this is how you get the other. Size
 * is here for the same reason: a signal legible at the zoom you signal at is a
 * speck at the zoom you plan at, and which of those you are doing is not
 * something the planner can know.
 */
function SignalSection() {
  const style = useWorkspace((state) => state.signalIconStyle);
  const setStyle = useWorkspace((state) => state.setSignalIconStyle);
  const scale = useWorkspace((state) => state.signalScale);
  const setScale = useWorkspace((state) => state.setSignalScale);

  return (
    <section className="px-4 py-3">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
        <Signpost size={14} className="text-slate-400" />
        Signals
      </h3>

      <div className="mt-2 flex gap-1">
        {(
          [
            { id: "signal", label: "Real signal", hint: "A picture of the signal itself" },
            { id: "schematic", label: "Panel symbol", hint: "As a signal box diagram draws it" },
          ] as const
        ).map((choice) => (
          <button
            key={choice.id}
            type="button"
            aria-pressed={style === choice.id}
            title={choice.hint}
            onClick={() => setStyle(choice.id)}
            className={`flex-1 rounded-lg border px-2 py-1.5 text-xs transition ${
              style === choice.id
                ? "border-sky-400 bg-sky-50 text-sky-700"
                : "border-slate-200 text-slate-600 hover:border-slate-300"
            }`}
          >
            {choice.label}
          </button>
        ))}
      </div>

      <label className="mt-3 flex items-center gap-2 text-xs text-slate-500">
        <span className="w-10 shrink-0">Size</span>
        <input
          type="range"
          min={0.5}
          max={3}
          step={0.1}
          value={scale}
          aria-label="Signal size on the board"
          onChange={(event) => setScale(Number(event.target.value))}
          className="min-w-0 flex-1 accent-sky-600"
        />
        <button
          type="button"
          title="Back to normal size"
          onClick={() => setScale(1)}
          className="w-10 shrink-0 text-right tabular-nums transition hover:text-slate-900"
        >
          {Math.round(scale * 100)}%
        </button>
      </label>

      <p className="mt-1.5 text-[11px] leading-snug text-slate-400">
        Both drawings come from SVG files in{" "}
        <code className="font-mono">library/signals/icons</code>, so a signal is redrawn by editing
        a file rather than the planner.
      </p>
    </section>
  );
}
