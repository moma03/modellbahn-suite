import { Trash2 } from "lucide-react";
import { useState } from "react";
import { startUnderlayTool, useImport } from "@/app/import";
import { useEditor } from "@/app/store";
import type { Underlay } from "@/core/layout/underlay";

/** The drawings and pictures lying under the plan. */
export function UnderlayList() {
  const underlays = useEditor((state) => state.layout.underlays);
  if (underlays.length === 0) return null;

  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
        Background drawings
      </h3>
      {underlays.map((underlay) => (
        <Row key={underlay.uid} underlay={underlay} />
      ))}
    </section>
  );
}

const BUTTON =
  "min-h-11 rounded-lg border border-slate-200 px-3 text-xs text-slate-600 hover:border-sky-300 hover:bg-sky-50 disabled:opacity-40";

function Row({ underlay }: { underlay: Underlay }) {
  const change = useEditor((state) => state.changeUnderlay);
  const remove = useEditor((state) => state.removeUnderlay);
  const tool = useImport((state) => (state.tool?.uid === underlay.uid ? state.tool.kind : null));
  const set = (values: Parameters<typeof change>[1]) => change(underlay.uid, values);

  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-slate-200 p-2 text-xs text-slate-600">
      <p className="truncate font-medium text-slate-700" title={underlay.name}>
        {underlay.name}
      </p>
      <div className="flex flex-wrap items-center gap-x-4">
        <Check
          label="Visible"
          checked={underlay.visible}
          onChange={(visible) => set({ visible })}
        />
        <Check label="Locked" checked={underlay.locked} onChange={(locked) => set({ locked })} />
      </div>
      <NumberField
        label="Opacity %"
        value={underlay.opacity * 100}
        step={10}
        onChange={(v) => set({ opacity: Math.min(1, Math.max(0.1, v / 100)) })}
      />
      <NumberField
        label="Turned °"
        value={underlay.angle}
        step={15}
        onChange={(angle) => set({ angle })}
        disabled={underlay.locked}
      />
      <NumberField
        label="X mm"
        value={underlay.x}
        step={10}
        onChange={(x) => set({ x })}
        disabled={underlay.locked}
      />
      <NumberField
        label="Y mm"
        value={underlay.y}
        step={10}
        onChange={(y) => set({ y })}
        disabled={underlay.locked}
      />
      <div className="flex flex-wrap gap-1">
        <button
          type="button"
          className={BUTTON}
          aria-pressed={tool === "scale"}
          onClick={() => startUnderlayTool(underlay.uid, "scale")}
        >
          Set scale
        </button>
        <button
          type="button"
          className={BUTTON}
          aria-pressed={tool === "move"}
          disabled={underlay.locked}
          onClick={() => startUnderlayTool(underlay.uid, "move")}
        >
          Drag
        </button>
        <button
          type="button"
          className={`${BUTTON} ml-auto`}
          aria-label={`Remove ${underlay.name}`}
          onClick={() => remove(underlay.uid)}
        >
          <Trash2 size={14} />
        </button>
      </div>
    </div>
  );
}

function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 items-center gap-2">
      <input
        type="checkbox"
        className="h-5 w-5"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
    </label>
  );
}

/** A number that is written when the field is left or Enter is pressed: one undo step. */
function NumberField({
  label,
  value,
  step,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  step: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = String(Math.round(value * 10) / 10);
  const commit = () => {
    const next = Number(draft?.replace(",", "."));
    if (draft !== null && draft.trim() !== "" && Number.isFinite(next)) onChange(next);
    setDraft(null);
  };

  return (
    <div className="flex items-center gap-1">
      <span className="flex-1">{label}</span>
      <button
        type="button"
        className={BUTTON}
        disabled={disabled}
        aria-label={`${label} less`}
        onClick={() => onChange(value - step)}
      >
        −
      </button>
      <input
        inputMode="decimal"
        aria-label={label}
        disabled={disabled}
        value={draft ?? shown}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => event.key === "Enter" && commit()}
        className="min-h-11 w-20 rounded-lg border border-slate-200 bg-white px-2 text-right disabled:opacity-40"
      />
      <button
        type="button"
        className={BUTTON}
        disabled={disabled}
        aria-label={`${label} more`}
        onClick={() => onChange(value + step)}
      >
        +
      </button>
    </div>
  );
}
