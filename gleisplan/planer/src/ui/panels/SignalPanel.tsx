import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import { lookupSignal, signalChoices } from "@/app/library-source";
import { useEditor } from "@/app/store";
import type { Signal } from "@/core/library/signal";
import { SignalIcon } from "@/ui/SignalIcon";

const KINDS: Record<Signal["kind"], string> = {
  home: "Home",
  distant: "Distant",
  combined: "Combined",
  shunting: "Shunting",
};

/**
 * The signal library: everything anybody makes, in one list.
 *
 * Grouped by who signs the signal rather than split across pages, because the
 * question in front of you is "what stands here", not "whose catalogue am I in".
 * A signal is placed against a piece of track, so picking one puts it beside
 * whatever is selected; everything after that is settled on the board itself,
 * where the signal is standing.
 */
export function SignalPanel() {
  const addLineside = useEditor((state) => state.addLineside);
  const beginAccessoryDrag = useEditor((state) => state.beginAccessoryDrag);
  const selectSignal = useEditor((state) => state.selectSignal);
  const selectedSignal = useEditor((state) => state.selectedSignal);
  const accessories = useEditor((state) => state.layout.accessories);
  const anchor = useEditor((state) => state.selection[0] ?? state.activePort?.piece);

  const [query, setQuery] = useState("");

  const grouped = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matching = signalChoices.filter((signal) =>
      `${signal.name.en} ${signal.name.de ?? ""} ${signal.vendor ?? ""} ${signal.article ?? ""} ${signal.system}`
        .toLowerCase()
        .includes(needle),
    );

    const byMaker = new Map<string, Signal[]>();
    for (const signal of matching) {
      // Whoever makes it, or the signalling system it belongs to for the entries
      // that describe a prototype rather than a product.
      const maker = signal.vendor ?? `${signal.system.toUpperCase()} — prototype types`;
      byMaker.set(maker, [...(byMaker.get(maker) ?? []), signal]);
    }

    // Makers first and in name order, the prototype entries last: you come here
    // to buy something far more often than to describe one.
    return [...byMaker].sort(([a], [b]) => {
      const generic = (name: string) => Number(name.includes("prototype types"));
      return generic(a) - generic(b) || a.localeCompare(b);
    });
  }, [query]);

  const placed = Object.values(accessories);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-3 py-3">
        <label className="relative block">
          <Search size={14} className="absolute left-2.5 top-2 text-slate-400" />
          <input
            type="search"
            value={query}
            placeholder="Search signals…"
            aria-label="Search the signal library"
            onChange={(event) => setQuery(event.target.value)}
            className="w-full rounded-lg border border-slate-200 py-1.5 pl-8 pr-2 text-xs text-slate-700 placeholder:text-slate-400 focus:border-sky-400 focus:outline-none"
          />
        </label>

        <p className="mt-2 text-[11px] leading-snug text-slate-500">
          {anchor
            ? "Drag one onto the board, or click to stand it beside the selected track. It clicks against whatever road you drop it near."
            : "Drag one onto the board. It clicks against the road you drop it near; let go clear of the track and it stands beside nothing until you move it."}
        </p>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {grouped.length === 0 && (
          <p className="px-4 py-3 text-xs text-slate-400">No signal matches that.</p>
        )}

        {grouped.map(([maker, signals]) => (
          <section key={maker}>
            <h3 className="sticky top-0 z-10 flex items-center gap-1.5 border-b border-slate-100 bg-slate-50/95 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 backdrop-blur">
              {maker}
              <span className="ml-auto font-normal tabular-nums text-slate-400">
                {signals.length}
              </span>
            </h3>

            <ul className="p-2">
              {signals.map((signal) => (
                <li key={signal.id}>
                  <button
                    type="button"
                    onClick={() => addLineside(signal.id)}
                    // Press starts a drag onto the board; a press that never
                    // moves still fires click, so the "beside the selected
                    // piece" flow is untouched.
                    onPointerDown={(event) => {
                      if (event.button === 0) beginAccessoryDrag(signal.id);
                    }}
                    title={signal.name.de ?? signal.name.en}
                    className="mb-1 flex w-full items-center gap-3 rounded-lg border border-transparent px-2 py-1.5 text-left transition hover:border-sky-300 hover:bg-sky-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                  >
                    <span className="shrink-0">
                      <SignalIcon signal={signal} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs text-slate-700">
                        {signal.name.en}
                      </span>
                      <span className="block text-[11px] text-slate-400">
                        {KINDS[signal.kind]} ·{" "}
                        {signal.form === "light" ? "colour light" : "semaphore"}
                        {signal.article ? ` · ${signal.article}` : ""}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      {placed.length > 0 && (
        <div className="max-h-40 shrink-0 overflow-y-auto border-t border-slate-100 px-2 py-2">
          <h3 className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            On this plan
          </h3>
          <ul className="space-y-0.5">
            {placed.map((accessory) => {
              const signal = lookupSignal(accessory.def);

              return (
                <li key={accessory.uid}>
                  <button
                    type="button"
                    onClick={() => selectSignal(accessory.uid)}
                    className={`flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-[11px] transition ${
                      accessory.uid === selectedSignal
                        ? "bg-sky-50 text-sky-800"
                        : "text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    {signal && (
                      <span className="shrink-0">
                        <SignalIcon signal={signal} compact />
                      </span>
                    )}
                    <span className="min-w-0 flex-1 truncate">
                      {signal?.name.en ?? accessory.def}
                    </span>
                    <span className="shrink-0 tabular-nums text-slate-400">
                      {accessory.addresses.length > 0 ? accessory.addresses.join(", ") : "—"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
