import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import {
  catenaryChoices,
  catenaryIconUrl,
  lookupCatenary,
  lookupPiece,
} from "@/app/library-source";
import { useEditor } from "@/app/store";
import { catenaryIndex, drawnWires } from "@/core/layout/wire";
import { type CatenaryPart, catenaryOffsetMm } from "@/core/library/catenary";

const KINDS: Record<CatenaryPart["kind"], string> = {
  mast: "Mast",
  "middle-mast": "Centre mast",
  "anchor-mast": "Anchor mast",
  portal: "Span",
  wire: "Contact wire",
};

/**
 * Overhead line, by maker.
 *
 * Catenary is bought by the box and the boxes differ between makers who all
 * model the same wire, so the library reads by manufacturer and by article
 * number - Märklin, Sommerfeldt, Viessmann - rather than by prototype the way
 * signals do.
 *
 * Masts stand beside the track exactly as signals do: drag one onto the board
 * and it clicks against the nearest road, on the hand you dropped it. Wire is
 * not placed but strung - from the pin on one mast to the pin on the next - so
 * the wire in this list is a choice of packet rather than a thing to drop.
 */
export function CatenaryPanel() {
  const addLineside = useEditor((state) => state.addLineside);
  const beginAccessoryDrag = useEditor((state) => state.beginAccessoryDrag);
  const wireArticle = useEditor((state) => state.wireArticle);
  const setWireArticle = useEditor((state) => state.setWireArticle);
  const layout = useEditor((state) => state.layout);
  const selectSignal = useEditor((state) => state.selectSignal);
  const selectedSignal = useEditor((state) => state.selectedSignal);
  const accessories = useEditor((state) => state.layout.accessories);
  const anchor = useEditor((state) => state.selection[0] ?? state.activePort?.piece);

  const [query, setQuery] = useState("");

  const grouped = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matching = catenaryChoices.filter((part) =>
      `${part.name.en} ${part.name.de ?? ""} ${part.vendor} ${part.article}`
        .toLowerCase()
        .includes(needle),
    );

    const byVendor = new Map<string, CatenaryPart[]>();
    for (const part of matching) {
      byVendor.set(part.vendor, [...(byVendor.get(part.vendor) ?? []), part]);
    }
    return [...byVendor].sort(([a], [b]) => a.localeCompare(b));
  }, [query]);

  // What is already up: catenary standing on the plan, as against signals.
  const placed = Object.values(accessories).filter((accessory) => lookupCatenary(accessory.def));
  const chosen = wireArticle ? lookupCatenary(wireArticle) : undefined;

  // How much wire is up, which is the one number the list itself cannot show:
  // wire is bought by the piece but strung by the metre.
  const strung = useMemo(() => {
    const runs = drawnWires(layout, catenaryIndex(layout, lookupPiece, lookupCatenary));
    return { runs: runs.length, lengthMm: runs.reduce((sum, run) => sum + run.spanMm, 0) };
  }, [layout]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-3 py-3">
        <label className="relative block">
          <Search size={14} className="absolute left-2.5 top-2 text-slate-400" />
          <input
            type="search"
            value={query}
            placeholder="Search catenary…"
            aria-label="Search the catenary library"
            onChange={(event) => setQuery(event.target.value)}
            className="w-full rounded-lg border border-slate-200 py-1.5 pl-8 pr-2 text-xs text-slate-700 placeholder:text-slate-400 focus:border-sky-400 focus:outline-none"
          />
        </label>

        <p className="mt-2 text-[11px] leading-snug text-slate-500">
          {anchor
            ? "Drag a mast onto the board, or click to stand it beside the selected track."
            : "Drag a mast onto the board; it clicks against the road you drop it near."}{" "}
          Then click the pin on one mast and the pin on the next to string wire between them — click
          on and on for a whole run, escape to stop.
        </p>

        <p className="mt-1.5 text-[11px] leading-snug text-slate-400">
          {chosen
            ? `Cut from ${chosen.article} where it reaches.`
            : "Wire is cut to fit, so the shortest piece that reaches is chosen for each span. Click a wire below to insist on one."}
        </p>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {grouped.length === 0 && (
          <p className="px-4 py-3 text-xs text-slate-400">
            Nothing in the catenary library matches that.
          </p>
        )}

        {grouped.map(([vendor, parts]) => (
          <section key={vendor}>
            <h3 className="sticky top-0 z-10 flex items-center gap-1.5 border-b border-slate-100 bg-slate-50/95 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 backdrop-blur">
              {vendor}
              <span className="ml-auto font-normal tabular-nums text-slate-400">
                {parts.length}
              </span>
            </h3>

            <ul className="p-2">
              {parts.map((part) => (
                <li key={part.id}>
                  <button
                    type="button"
                    // Wire is strung between masts rather than stood beside the
                    // track, so a wire in the list is the packet to cut from -
                    // clicked again, it goes back to whatever reaches.
                    onClick={() =>
                      part.kind === "wire"
                        ? setWireArticle(wireArticle === part.id ? null : part.id)
                        : addLineside(part.id)
                    }
                    // Press starts a drag onto the board; a press that never
                    // moves still fires click, so both ways of placing work.
                    onPointerDown={(event) => {
                      if (event.button === 0 && part.kind !== "wire") beginAccessoryDrag(part.id);
                    }}
                    title={part.name.de ?? part.name.en}
                    aria-pressed={part.kind === "wire" ? wireArticle === part.id : undefined}
                    className={`mb-1 flex w-full items-center gap-3 rounded-lg border px-2 py-1.5 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                      wireArticle === part.id
                        ? "border-sky-300 bg-sky-50"
                        : "border-transparent hover:border-sky-300 hover:bg-sky-50"
                    }`}
                  >
                    <CatenaryIcon part={part} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs text-slate-700">{part.name.en}</span>
                      <span className="block text-[11px] text-slate-400">
                        {KINDS[part.kind]} · {part.article}
                        {describe(part)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      {strung.runs > 0 && (
        <p className="shrink-0 border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500">
          {strung.runs} {strung.runs === 1 ? "length" : "lengths"} of wire up,{" "}
          {(strung.lengthMm / 1000).toFixed(2)} m in all
        </p>
      )}

      {placed.length > 0 && (
        <div className="max-h-40 shrink-0 overflow-y-auto border-t border-slate-100 px-2 py-2">
          <h3 className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            On this plan
          </h3>
          <ul className="space-y-0.5">
            {placed.map((accessory) => {
              const part = lookupCatenary(accessory.def);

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
                    <span className="min-w-0 flex-1 truncate">
                      {part?.name.en ?? accessory.def}
                    </span>
                    <span className="shrink-0 font-mono text-slate-400">{part?.article}</span>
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

/** The numbers worth having on the line beneath the name. */
function describe(part: CatenaryPart): string {
  if (part.kind === "wire") {
    const length = part.lengthMm ? ` · ${part.lengthMm} mm` : "";
    return part.forRadiusMm ? `${length} · R ${part.forRadiusMm} mm` : length;
  }

  const height = part.heightMm ? ` · ${part.heightMm} mm high` : "";
  const span = part.spanMm ? ` · ${part.spanMm} mm span` : "";
  return `${height}${span} · ${catenaryOffsetMm(part)} mm off centre`;
}

function CatenaryIcon({ part }: { part: CatenaryPart }) {
  const url = catenaryIconUrl(part);

  if (!url) {
    return <span className="inline-block h-10 w-8 shrink-0 rounded bg-slate-200" />;
  }
  return (
    <img
      src={url}
      alt={part.name.en}
      className={`shrink-0 object-contain ${part.kind === "wire" ? "h-6 w-12" : "h-10 w-8"}`}
    />
  );
}
