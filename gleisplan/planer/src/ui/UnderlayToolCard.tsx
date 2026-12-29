import { useState } from "react";
import { applyScale, stopUnderlayTool, useImport } from "@/app/import";

/** What to do next while moving a drawing or setting its scale. */
export function UnderlayToolCard() {
  const tool = useImport((state) => state.tool);
  const [distance, setDistance] = useState("");
  const [refused, setRefused] = useState(false);
  if (!tool) return null;

  const ready = tool.kind === "scale" && tool.points.length === 2;
  const hint =
    tool.kind === "move"
      ? "Drag to move the drawing."
      : ready
        ? "How far apart are the two points really?"
        : `Tap the ${tool.points.length === 0 ? "first" : "second"} point of a known distance.`;

  return (
    <form
      className="absolute top-20 left-1/2 z-40 flex w-[min(22rem,calc(100%-1.5rem))] -translate-x-1/2 flex-col gap-2 rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-2xl backdrop-blur"
      onSubmit={(event) => {
        event.preventDefault();
        const done = applyScale(Number(distance.replace(",", ".")));
        setRefused(!done);
        if (done) setDistance("");
      }}
    >
      <p className="text-xs text-slate-700">{hint}</p>
      {ready && (
        <label className="flex items-center gap-2 text-xs text-slate-600">
          <input
            inputMode="decimal"
            value={distance}
            onChange={(event) => setDistance(event.target.value)}
            aria-label="Real distance in millimetres"
            className="min-h-11 min-w-0 flex-1 rounded-lg border border-slate-200 px-3 text-base"
          />
          mm
          <button
            type="submit"
            className="min-h-11 rounded-lg bg-sky-500 px-4 font-medium text-white hover:bg-sky-600"
          >
            Set
          </button>
        </label>
      )}
      {refused && ready && <p className="text-xs text-red-600">That is not a usable distance.</p>}
      <button
        type="button"
        onClick={stopUnderlayTool}
        className="min-h-11 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
      >
        {tool.kind === "move" ? "Done" : "Cancel"}
      </button>
    </form>
  );
}
