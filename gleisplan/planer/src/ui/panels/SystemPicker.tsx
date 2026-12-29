import { Check, ChevronsUpDown, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { library } from "@/app/library-source";
import { libraryPieces } from "@/app/store";
import { useWorkspace } from "@/app/workspace";

/**
 * Which system the library is showing.
 *
 * A dropdown you can type into, because the list is short today and will not
 * stay short: a planner worth using ends up knowing every system anybody
 * contributes, and picking one out of forty by scrolling is a worse job every
 * time somebody adds one.
 */
export function SystemPicker() {
  const trackSystem = useWorkspace((state) => state.trackSystem);
  const setTrackSystem = useWorkspace((state) => state.setTrackSystem);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const box = useRef<HTMLDivElement>(null);

  // A press anywhere else is an answer too: it means "not this one".
  useEffect(() => {
    if (!open) return;

    const onDown = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [open]);

  const systems = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of libraryPieces) {
      counts.set(entry.piece.system, (counts.get(entry.piece.system) ?? 0) + 1);
    }

    return [...library.systems.values()]
      .map((system) => ({ system, pieces: counts.get(system.id) ?? 0 }))
      .filter(({ system }) =>
        `${system.name.en} ${system.vendor}`.toLowerCase().includes(query.trim().toLowerCase()),
      )
      .sort((a, b) => a.system.name.en.localeCompare(b.system.name.en));
  }, [query]);

  const current = trackSystem ? library.systems.get(trackSystem) : null;

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          setQuery("");
        }}
        className="flex w-full items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700 transition hover:border-slate-300 focus:border-sky-400 focus:outline-none"
      >
        <span className="min-w-0 flex-1 truncate text-left">
          {current ? current.name.en : "Every track system"}
        </span>
        <ChevronsUpDown size={13} className="shrink-0 text-slate-400" />
      </button>

      {open && (
        <div className="absolute z-30 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
          <label className="relative block border-b border-slate-100">
            <Search size={13} className="absolute left-2.5 top-2 text-slate-400" />
            {/* Focused on open, since the only reason to open a picker you can
                type into is to type into it. */}
            <input
              // biome-ignore lint/a11y/noAutofocus: the field is the point of the popover
              autoFocus
              type="search"
              value={query}
              placeholder="Search systems…"
              aria-label="Search track systems"
              onChange={(event) => setQuery(event.target.value)}
              className="w-full py-1.5 pl-8 pr-2 text-xs text-slate-700 placeholder:text-slate-400 focus:outline-none"
            />
          </label>

          <ul className="max-h-56 overflow-y-auto py-1">
            <Option
              label="Every track system"
              selected={trackSystem === null}
              onPick={() => {
                setTrackSystem(null);
                setOpen(false);
              }}
            />
            {systems.map(({ system, pieces }) => (
              <Option
                key={system.id}
                label={system.name.en}
                hint={`${pieces} ${pieces === 1 ? "piece" : "pieces"}`}
                selected={trackSystem === system.id}
                onPick={() => {
                  setTrackSystem(system.id);
                  setOpen(false);
                }}
              />
            ))}
            {systems.length === 0 && (
              <li className="px-3 py-2 text-xs text-slate-400">No system matches that.</li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

function Option({
  label,
  hint,
  selected,
  onPick,
}: {
  label: string;
  hint?: string;
  selected: boolean;
  onPick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onPick}
        className={`flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs transition hover:bg-slate-50 ${
          selected ? "text-sky-700" : "text-slate-600"
        }`}
      >
        <Check size={13} className={`shrink-0 ${selected ? "" : "invisible"}`} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {hint && <span className="shrink-0 text-[11px] text-slate-400">{hint}</span>}
      </button>
    </li>
  );
}
