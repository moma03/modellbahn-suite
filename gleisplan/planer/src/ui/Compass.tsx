import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEditor } from "@/app/store";
import { normalizeSignedDeg } from "@/core/geometry/angle";

/**
 * Which way is north, and how to get back to it.
 *
 * Turning the board is for working on a yard that does not run square to the
 * screen, and a tilted view is otherwise easy to mistake for a tilted layout -
 * so the needle stays on show beside the zoom, and one press on it puts the
 * board back square.
 */
export function Compass() {
  const rotation = useEditor((state) => normalizeSignedDeg(state.camera.rotation));
  const rotateViewBy = useEditor((state) => state.rotateViewBy);
  const resetViewRotation = useEditor((state) => state.resetViewRotation);

  const square = Math.round(rotation) === 0;

  return (
    <span className="flex items-center gap-0.5">
      <button
        type="button"
        aria-label="Turn the view 15° left"
        title="Turn the view 15° left"
        onClick={() => rotateViewBy(-15)}
        className="rounded-full p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
      >
        <ChevronLeft size={14} />
      </button>

      <button
        type="button"
        aria-label={
          square ? "The view is square" : `Square the view up, from ${Math.round(rotation)}°`
        }
        title={square ? "The view is square" : `${Math.round(rotation)}° — square the view up`}
        onClick={resetViewRotation}
        className="flex h-7 w-7 items-center justify-center rounded-full transition hover:bg-slate-100"
      >
        <svg viewBox="-12 -12 24 24" className="h-6 w-6" aria-hidden="true">
          {/* The needle holds north while the board turns under it, so it leans
              by the opposite of the view's own rotation. */}
          <g transform={`rotate(${-rotation})`}>
            <path
              d="M0 -9 L3.4 2 L0 -0.6 L-3.4 2 Z"
              className={square ? "fill-slate-400" : "fill-sky-500"}
            />
            <text
              y="9"
              textAnchor="middle"
              className={`text-[7px] font-semibold ${square ? "fill-slate-400" : "fill-sky-600"}`}
            >
              N
            </text>
          </g>
        </svg>
      </button>

      <button
        type="button"
        aria-label="Turn the view 15° right"
        title="Turn the view 15° right"
        onClick={() => rotateViewBy(15)}
        className="rounded-full p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
      >
        <ChevronRight size={14} />
      </button>
    </span>
  );
}
