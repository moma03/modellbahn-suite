import { Circle, Lock, LockOpen, PenLine, RectangleHorizontal, Trash2, X } from "lucide-react";
import type { ReactNode } from "react";
import { useEditor } from "@/app/store";
import { useWorkspace } from "@/app/workspace";
import {
  type BoardPart,
  boardAreaMm2,
  ellipsePart,
  partCentre,
  rectanglePart,
} from "@/core/layout/board";
import { formatArea } from "@/ui/format";

/**
 * The baseboard: the shapes it is built from, and the numbers behind them.
 *
 * A board is described out loud as shapes - "two metres by one, with a round
 * end" - so it is drawn that way here and stays that way afterwards. The board
 * is their union, which is the wood you would cut; the shapes remain yours to
 * move, pull about and take away again.
 */
export function BoardPanel() {
  const board = useEditor((state) => state.layout.board);
  const addBoardPart = useEditor((state) => state.addBoardPart);
  const beginBoardDraft = useEditor((state) => state.beginBoardDraft);
  const cancelBoardDraft = useEditor((state) => state.cancelBoardDraft);
  const drawing = useEditor((state) => state.boardDraft !== null);
  const setBoard = useEditor((state) => state.setBoard);

  const locked = useWorkspace((state) => state.boardLocked);
  const toggleBoardLock = useWorkspace((state) => state.toggleBoardLock);

  const parts = board?.parts ?? [];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-3 py-3">
        <div
          className={`grid grid-cols-3 gap-1.5 ${locked ? "pointer-events-none opacity-40" : ""}`}
        >
          <ShapeButton
            label="Rectangle"
            icon={<RectangleHorizontal size={18} />}
            onAdd={() => addBoardPart(rectanglePart(2400, 1200, { x: 0, y: 0 }))}
          />
          <ShapeButton
            label="Oval"
            icon={<Circle size={18} className="scale-x-125" />}
            onAdd={() => addBoardPart(ellipsePart(900, 600, { x: 1200, y: 600 }))}
          />
          <ShapeButton
            label="Circle"
            icon={<Circle size={18} />}
            onAdd={() => addBoardPart(ellipsePart(700, 700, { x: 1200, y: 600 }))}
          />
        </div>

        <button
          type="button"
          disabled={locked}
          onClick={() => (drawing ? cancelBoardDraft() : beginBoardDraft())}
          className={`mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs transition ${
            drawing
              ? "border-sky-400 bg-sky-50 text-sky-700"
              : "border-slate-200 text-slate-600 hover:border-sky-300 hover:bg-sky-50"
          }`}
        >
          {drawing ? <X size={13} /> : <PenLine size={13} />}
          {drawing ? "Stop drawing" : "Draw a shape"}
        </button>

        {/* Once the board is right it stops being something you are editing and
            becomes the thing everything else is measured against. */}
        <button
          type="button"
          aria-pressed={locked}
          onClick={() => toggleBoardLock()}
          className={`mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs transition ${
            locked
              ? "border-amber-300 bg-amber-50 text-amber-800"
              : "border-slate-200 text-slate-600 hover:border-slate-300"
          }`}
        >
          {locked ? <Lock size={13} /> : <LockOpen size={13} />}
          {locked ? "Board locked" : "Lock the board"}
        </button>

        <p className="mt-2 text-[11px] leading-snug text-slate-500">
          {locked
            ? "Held still: the shapes stay put and presses go to the view. Unlock to change them."
            : drawing
              ? "Click each corner. It snaps to 5° and 5 cm — type the exact length or angle to place one precisely, Enter to close, Esc to stop."
              : parts.length === 0
                ? "Add a shape, or draw one. Shapes can overlap: the board is whatever they cover together."
                : "Drag a shape to move it, or its handles to pull it about. Hold alt for anything off the 5 cm grid."}
        </p>
      </div>

      {parts.length > 0 && (
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          <ul className="space-y-1">
            {parts.map((part, index) => (
              // A shape's place in the list is its identity: that is what the
              // editor addresses it by, and what dragging one about never changes.
              // biome-ignore lint/suspicious/noArrayIndexKey: the index is the shape's id
              <li key={`${part.kind}-${index + 1}`}>
                <PartRow part={part} index={index} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {board && (
        <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500">
          <span>
            {parts.length} {parts.length === 1 ? "shape" : "shapes"} ·{" "}
            <span className="text-slate-700">{formatArea(boardAreaMm2(board))}</span>
          </span>
          <button
            type="button"
            onClick={() => setBoard(null)}
            className="text-slate-400 transition hover:text-red-600"
          >
            Remove the board
          </button>
        </div>
      )}
    </div>
  );
}

function ShapeButton({
  label,
  icon,
  onAdd,
}: {
  label: string;
  icon: ReactNode;
  onAdd: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onAdd}
      className="flex flex-col items-center gap-1 rounded-xl border border-transparent bg-slate-50 px-2 py-2.5 text-slate-500 transition hover:border-sky-300 hover:bg-sky-50 hover:text-sky-700"
    >
      {icon}
      <span className="text-[10px] leading-none">{label}</span>
    </button>
  );
}

/**
 * One shape, with the numbers that define it.
 *
 * Editable as numbers as well as by hand: a board is cut to a measurement, and
 * "1200" typed in is a different act from dragging until the readout says 1200.
 */
function PartRow({ part, index }: { part: BoardPart; index: number }) {
  const selected = useEditor((state) => state.selectedPart === index);
  const selectBoardPart = useEditor((state) => state.selectBoardPart);
  const updateBoardPart = useEditor((state) => state.updateBoardPart);
  const removeBoardPart = useEditor((state) => state.removeBoardPart);

  const centre = partCentre(part);

  return (
    <div
      className={`rounded-lg border px-2 py-1.5 transition ${
        selected ? "border-sky-300 bg-sky-50" : "border-slate-200"
      }`}
    >
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => selectBoardPart(selected ? null : index)}
          className="min-w-0 flex-1 truncate text-left text-xs text-slate-700"
        >
          {NAMES[part.kind]}
          <span className="ml-1.5 font-mono text-[10px] text-slate-400">
            {Math.round(centre.x)}, {Math.round(centre.y)} mm
          </span>
        </button>
        <button
          type="button"
          aria-label={`Remove this ${NAMES[part.kind].toLowerCase()}`}
          onClick={() => removeBoardPart(index)}
          className="rounded p-0.5 text-slate-400 transition hover:bg-red-50 hover:text-red-600"
        >
          <Trash2 size={12} />
        </button>
      </div>

      {part.kind === "rect" && (
        <div className="mt-1.5 flex items-center gap-1.5">
          <Field
            label="W"
            value={part.widthMm}
            onChange={(widthMm) => updateBoardPart(index, { ...part, widthMm })}
          />
          <Field
            label="D"
            value={part.heightMm}
            onChange={(heightMm) => updateBoardPart(index, { ...part, heightMm })}
          />
          <Field
            label="∠"
            value={part.angle}
            unit="°"
            onChange={(angle) => updateBoardPart(index, { ...part, angle })}
          />
        </div>
      )}

      {part.kind === "ellipse" && (
        <div className="mt-1.5 flex items-center gap-1.5">
          <Field
            label="R↔"
            value={part.radiusXMm}
            onChange={(radiusXMm) => updateBoardPart(index, { ...part, radiusXMm })}
          />
          <Field
            label="R↕"
            value={part.radiusYMm}
            onChange={(radiusYMm) => updateBoardPart(index, { ...part, radiusYMm })}
          />
        </div>
      )}

      {part.kind === "polygon" && (
        <p className="mt-1 text-[10px] text-slate-400">
          {part.points.length} corners — drag them on the board
        </p>
      )}
    </div>
  );
}

const NAMES: Record<BoardPart["kind"], string> = {
  rect: "Rectangle",
  ellipse: "Oval",
  polygon: "Drawn shape",
};

function Field({
  label,
  value,
  unit = "mm",
  onChange,
}: {
  label: string;
  value: number;
  unit?: string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex min-w-0 flex-1 items-center gap-1 text-[10px] text-slate-400">
      {label}
      <input
        type="number"
        value={Math.round(value)}
        step={unit === "°" ? 5 : 50}
        aria-label={`${label} in ${unit}`}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (Number.isFinite(next)) onChange(unit === "°" ? next : Math.max(next, 50));
        }}
        className="w-full min-w-0 rounded border border-slate-200 px-1 py-0.5 text-right font-mono text-[11px] tabular-nums text-slate-600 focus:border-sky-400 focus:outline-none"
      />
    </label>
  );
}
