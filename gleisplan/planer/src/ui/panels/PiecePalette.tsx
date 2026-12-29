import { ChevronRight, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { libraryPieces, useEditor } from "@/app/store";
import { useWorkspace } from "@/app/workspace";
import type { DerivedPiece } from "@/core/library/derive";
import type { PieceKind } from "@/core/library/schema";
import { PiecePreview } from "@/ui/PiecePreview";
import { SystemPicker } from "./SystemPicker";

/**
 * Clicking a piece attaches it to the active end and moves the active end to the
 * new far end, so a run of track is laid by clicking the same entry repeatedly.
 *
 * Laid out as symbols rather than rows: what you are looking for is a shape, and
 * a picture of it is faster to find than its article number is to read.
 */

const GROUPS: { label: string; kinds: PieceKind[] }[] = [
  { label: "Straight", kinds: ["straight"] },
  { label: "Curved", kinds: ["curve"] },
  { label: "Turnouts", kinds: ["turnout", "slip", "crossing"] },
  { label: "Flexible", kinds: ["flex"] },
  { label: "Other", kinds: ["end", "special"] },
];

export function PiecePalette() {
  const addPiece = useEditor((state) => state.addPiece);
  const activePort = useEditor((state) => state.activePort);
  const trackSystem = useWorkspace((state) => state.trackSystem);
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());

  const toggle = (label: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(label)) next.add(label);
      return next;
    });

  const grouped = useMemo(() => {
    const sorted = [...libraryPieces].sort((a, b) =>
      a.piece.article.localeCompare(b.piece.article),
    );
    const wanted = matcher(query);

    return GROUPS.map((group) => ({
      ...group,
      pieces: sorted.filter(
        (entry) =>
          group.kinds.includes(entry.piece.kind) &&
          (trackSystem === null || entry.piece.system === trackSystem) &&
          wanted(entry),
      ),
    })).filter((group) => group.pieces.length > 0);
  }, [query, trackSystem]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-3 py-3">
        {/* Which system, then what in it: the wider question first, and the one
            that decides what searching can even find. */}
        <SystemPicker />

        <label className="relative mt-2 block">
          <Search size={14} className="absolute left-2.5 top-2 text-slate-400" />
          <input
            type="search"
            value={query}
            placeholder="Search the library…"
            aria-label="Search the track library"
            onChange={(event) => setQuery(event.target.value)}
            className="w-full rounded-lg border border-slate-200 py-1.5 pl-8 pr-2 text-xs text-slate-700 placeholder:text-slate-400 focus:border-sky-400 focus:outline-none"
          />
        </label>

        <p className="mt-2 text-[11px] leading-snug text-slate-500">
          {activePort
            ? "Adds to the highlighted end. Point at a second end and the run between them is worked out for you."
            : "Click an open end to build from it, or drag a piece onto the board."}
        </p>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {grouped.length === 0 && (
          <p className="px-4 py-3 text-xs text-slate-400">Nothing in the library matches that.</p>
        )}

        {grouped.map((group) => {
          // A search has already narrowed things down; collapsing on top of that
          // would hide the very answer it just found.
          const open = query.trim() !== "" || !collapsed.has(group.label);

          return (
            <section key={group.label}>
              <h3 className="sticky top-0 z-10">
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => toggle(group.label)}
                  className="flex w-full items-center gap-1.5 border-b border-slate-100 bg-slate-50/95 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 backdrop-blur transition hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500"
                >
                  <ChevronRight
                    size={13}
                    className={`shrink-0 transition-transform ${open ? "rotate-90" : ""}`}
                  />
                  {group.label}
                  <span className="ml-auto font-normal tabular-nums text-slate-400">
                    {group.pieces.length}
                  </span>
                </button>
              </h3>

              {open && (
                <ul className="grid grid-cols-3 gap-1.5 p-2">
                  {group.pieces.map((derived) => (
                    <li key={derived.piece.id}>
                      <PaletteItem derived={derived} onAdd={addPiece} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function PaletteItem({
  derived,
  onAdd,
}: {
  derived: DerivedPiece;
  onAdd: (definitionId: string) => void;
}) {
  const beginPaletteDrag = useEditor((state) => state.beginPaletteDrag);

  return (
    <button
      type="button"
      title={`${derived.piece.article} · ${derived.piece.name.de ?? derived.piece.name.en}`}
      onClick={() => onAdd(derived.piece.id)}
      // Press starts a drag onto the board; a press that never moves still
      // fires click, so the quick "append to the active end" flow is untouched.
      onPointerDown={(event) => {
        if (event.button === 0) beginPaletteDrag(derived.piece.id);
      }}
      className="flex h-full w-full flex-col items-center gap-1 rounded-xl border border-transparent bg-slate-50 px-1.5 py-2 transition hover:border-sky-300 hover:bg-sky-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
    >
      <span className="pointer-events-none w-full">
        <PiecePreview piece={derived} />
      </span>
      <span className="line-clamp-2 text-center text-[10px] leading-tight text-slate-600">
        {shortLabel(derived)}
      </span>
    </button>
  );
}

/** Article number or name, in whichever language the piece carries. */
function matcher(query: string): (derived: DerivedPiece) => boolean {
  const needle = query.trim().toLowerCase();
  if (needle === "") return () => true;

  return ({ piece }) =>
    `${piece.article} ${piece.name.en} ${piece.name.de ?? ""}`.toLowerCase().includes(needle);
}

/** The article name minus the category prefix, which the group heading already says. */
function shortLabel({ piece }: DerivedPiece): string {
  return piece.name.en
    .replace(/^Straight track[,\s]\s*/, "")
    .replace(/^Curved track[,\s]\s*/, "")
    .replace(/^Transition track\s*/, "")
    .replace(/^Turnout\s*/, "")
    .replace(/^Three-way turnout,\s*/, "3-way ");
}
