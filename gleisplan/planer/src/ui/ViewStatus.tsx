import { useEditor } from "@/app/store";
import { Compass } from "./Compass";

/**
 * Where the view stands: how far in, which way round, and what is picked out.
 *
 * Together in one corner because they answer the same question - "what am I
 * looking at?" - and each number is also the button that undoes it.
 */
export function ViewStatus() {
  const scale = useEditor((state) => state.camera.scale);
  const zoomBy = useEditor((state) => state.zoomBy);
  const selectionCount = useEditor((state) => state.selection.length);

  return (
    <div className="chrome-status absolute bottom-[max(1rem,env(safe-area-inset-bottom))] right-[max(1rem,env(safe-area-inset-right))] z-20 flex items-center gap-1.5 rounded-full border border-slate-200 bg-white/95 py-1 pl-3 pr-1.5 text-xs shadow-lg backdrop-blur">
      {selectionCount > 0 && (
        <>
          <span className="text-sky-600">{selectionCount} selected</span>
          <span className="h-3 w-px bg-slate-200" aria-hidden="true" />
        </>
      )}
      <button
        type="button"
        title="Back to actual size"
        onClick={() => zoomBy(1 / scale)}
        className="tabular-nums text-slate-500 transition hover:text-slate-900"
      >
        {Math.round(scale * 100)}%
      </button>
      <span className="h-3 w-px bg-slate-200" aria-hidden="true" />
      <Compass />
    </div>
  );
}
