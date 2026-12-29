import { Check, CornerUpLeft, X } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { BOARD_STEP_DEG, BOARD_STEP_MM, useEditor } from "@/app/store";
import { type Camera, toScreen } from "@/render/camera";
import { draftReading, pointFromReading } from "./BoardEditor";

/**
 * The two numbers a shape is drawn by: how far, and at what angle.
 *
 * They read out live while the pointer moves, snapped to five centimetres and
 * five degrees - and either can be typed over, which is the thing a sketch in
 * CAD does that a drawing program does not. A baseboard is cut to a measurement,
 * so "1200 at 90°" has to be something you can say rather than approach.
 */
export function BoardDraftReadout({ camera }: { camera: Camera }) {
  const draft = useEditor((state) => state.boardDraft);
  const addBoardDraftPoint = useEditor((state) => state.addBoardDraftPoint);
  const undoBoardDraftPoint = useEditor((state) => state.undoBoardDraftPoint);
  const finishBoardDraft = useEditor((state) => state.finishBoardDraft);
  const cancelBoardDraft = useEditor((state) => state.cancelBoardDraft);

  // While a field is being typed into it holds its own value; empty means it is
  // following the pointer again.
  const [typedLength, setTypedLength] = useState("");
  const [typedAngle, setTypedAngle] = useState("");

  if (!draft) return null;

  const last = draft.points.at(-1);
  const anchor = last ?? draft.at;
  if (!anchor) {
    return (
      <Card at={{ x: 16, y: 16 }}>
        <p className="text-[11px] text-slate-500">Click the first corner.</p>
      </Card>
    );
  }

  const live = draftReading(draft.points, draft.at);
  const at = toScreen(camera, anchor);

  const place = () => {
    if (!last) return;

    const mm = typedLength === "" ? live.mm : Number(typedLength);
    const deg = typedAngle === "" ? live.deg : Number(typedAngle);
    if (!Number.isFinite(mm) || !Number.isFinite(deg) || mm <= 0) return;

    addBoardDraftPoint(pointFromReading(last, mm, deg));
    setTypedLength("");
    setTypedAngle("");
  };

  return (
    <Card at={{ x: at.x + 16, y: at.y + 16 }}>
      {last ? (
        <>
          <div className="flex items-center gap-1">
            <Reading
              label="mm"
              value={typedLength === "" ? Math.round(live.mm) : typedLength}
              step={BOARD_STEP_MM}
              onChange={setTypedLength}
              onEnter={place}
            />
            <Reading
              label="°"
              value={typedAngle === "" ? Math.round(live.deg) : typedAngle}
              step={BOARD_STEP_DEG}
              onChange={setTypedAngle}
              onEnter={place}
            />
          </div>

          <div className="mt-1.5 flex items-center gap-1">
            <button
              type="button"
              onClick={place}
              className="flex-1 rounded border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-600 transition hover:border-sky-300 hover:bg-sky-50"
            >
              Place
            </button>
            <button
              type="button"
              aria-label="Take back the last corner"
              title="Take back the last corner (Backspace)"
              onClick={undoBoardDraftPoint}
              className="rounded border border-slate-200 p-1 text-slate-500 transition hover:bg-slate-50"
            >
              <CornerUpLeft size={12} />
            </button>
            <button
              type="button"
              aria-label="Close the shape"
              title="Close the shape (Enter)"
              disabled={draft.points.length < 3}
              onClick={finishBoardDraft}
              className="rounded border border-slate-200 p-1 text-slate-500 transition hover:bg-emerald-50 hover:text-emerald-700 disabled:opacity-30"
            >
              <Check size={12} />
            </button>
            <button
              type="button"
              aria-label="Stop drawing"
              title="Stop drawing (Esc)"
              onClick={cancelBoardDraft}
              className="rounded border border-slate-200 p-1 text-slate-500 transition hover:bg-red-50 hover:text-red-600"
            >
              <X size={12} />
            </button>
          </div>
        </>
      ) : (
        <p className="text-[11px] text-slate-500">Click the first corner.</p>
      )}
    </Card>
  );
}

function Card({ at, children }: { at: { x: number; y: number }; children: ReactNode }) {
  return (
    <div
      className="absolute z-20 w-40 rounded-lg border border-slate-200 bg-white/95 p-1.5 shadow-lg backdrop-blur"
      style={{ left: at.x, top: at.y }}
    >
      {children}
    </div>
  );
}

function Reading({
  label,
  value,
  step,
  onChange,
  onEnter,
}: {
  label: string;
  value: number | string;
  step: number;
  onChange: (value: string) => void;
  onEnter: () => void;
}) {
  return (
    <label className="flex min-w-0 flex-1 items-center gap-1 text-[10px] text-slate-400">
      <input
        type="number"
        step={step}
        value={value}
        aria-label={label === "°" ? "Angle in degrees" : "Length in millimetres"}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            onEnter();
          }
        }}
        className="w-full min-w-0 rounded border border-slate-200 px-1 py-0.5 text-right font-mono text-[11px] tabular-nums text-slate-700 focus:border-sky-400 focus:outline-none"
      />
      {label}
    </label>
  );
}
