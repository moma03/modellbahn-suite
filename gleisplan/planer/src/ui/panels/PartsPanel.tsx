import { Download, Palette, Upload } from "lucide-react";
import { useMemo } from "react";
import { lookupLineside, lookupPiece } from "@/app/library-source";
import { useEditor } from "@/app/store";
import { useWorkspace } from "@/app/workspace";
import { buildBom } from "@/core/inventory/bom";
import { layoutStats } from "@/core/layout/stats";
import { articleColour } from "@/render/colours";
import { formatLength } from "@/ui/format";

/**
 * What the plan needs against what you own.
 *
 * Stock is editable in place, because the common case is not importing a
 * spreadsheet - it is counting what is in the box and typing it in.
 */
export function PartsPanel() {
  const layout = useEditor((state) => state.layout);
  const importInventory = useEditor((state) => state.importInventory);
  const exportPartsList = useEditor((state) => state.exportPartsList);
  const setOwned = useEditor((state) => state.setOwned);

  const colourByArticle = useWorkspace((state) => state.colourByArticle);
  const toggleColourByArticle = useWorkspace((state) => state.toggleColourByArticle);

  // Track and lineside in one list: what has to be bought is one question.
  const bom = useMemo(() => buildBom(layout, lookupPiece, lookupLineside), [layout]);
  const stats = useMemo(() => layoutStats(layout, lookupPiece), [layout]);

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between px-4 py-3">
        <p className="text-xs text-slate-500">What the plan needs, against what you own</p>
        <span className="flex gap-1">
          {/* Colouring is the list's answer to "where are they all?": the swatch
              beside a line is the colour that line's pieces turn on the board. */}
          <button
            type="button"
            title="Paint every piece on the board by its article number"
            aria-label="Colour the plan by article"
            aria-pressed={colourByArticle}
            onClick={() => toggleColourByArticle()}
            className={`rounded p-1 transition ${
              colourByArticle
                ? "bg-sky-100 text-sky-700"
                : "text-slate-400 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            <Palette size={14} />
          </button>
          <button
            type="button"
            title="Import a stock list (CSV: article, quantity)"
            aria-label="Import stock list"
            onClick={importInventory}
            className="rounded p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <Upload size={14} />
          </button>
          <button
            type="button"
            title="Export the parts list as CSV"
            aria-label="Export parts list"
            onClick={exportPartsList}
            disabled={bom.lines.length === 0}
            className="rounded p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30"
          >
            <Download size={14} />
          </button>
        </span>
      </div>

      {bom.lines.length === 0 ? (
        <p className="px-4 pb-3 text-xs text-slate-400">
          Lay some track, or import a list of what you already own.
        </p>
      ) : (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto px-2">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-white">
                <tr className="text-[11px] uppercase tracking-wide text-slate-400">
                  <th className="px-2 py-1 text-left font-semibold">Article</th>
                  <th className="px-1 py-1 text-right font-semibold">Need</th>
                  <th className="px-1 py-1 text-right font-semibold">Have</th>
                  <th className="px-1 py-1 text-right font-semibold">Buy</th>
                </tr>
              </thead>
              <tbody>
                {bom.lines.map((line) => (
                  <tr key={line.definitionId} className="border-t border-slate-100">
                    <td className="px-2 py-1 font-mono text-slate-600" title={line.name}>
                      <span className="flex items-center gap-1.5">
                        {colourByArticle && (
                          <span
                            aria-hidden="true"
                            className="h-2.5 w-2.5 shrink-0 rounded-sm ring-1 ring-slate-300"
                            style={{ backgroundColor: articleColour(line.definitionId) }}
                          />
                        )}
                        {line.article}
                      </span>
                    </td>
                    <td className="px-1 py-1 text-right tabular-nums text-slate-700">
                      {line.needed}
                    </td>
                    <td className="px-1 py-1 text-right">
                      <input
                        type="number"
                        min={0}
                        value={line.owned}
                        aria-label={`Owned ${line.article}`}
                        onChange={(event) =>
                          setOwned(line.definitionId, Number(event.target.value) || 0)
                        }
                        className="w-12 rounded border border-transparent px-1 py-0.5 text-right tabular-nums text-slate-600 hover:border-slate-200 focus:border-sky-400 focus:outline-none"
                      />
                    </td>
                    <td
                      className={`px-1 py-1 text-right tabular-nums ${
                        line.shortfall > 0 ? "font-medium text-amber-600" : "text-slate-300"
                      }`}
                    >
                      {line.shortfall > 0 ? line.shortfall : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5 border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500">
            <Stat label="Pieces" value={String(stats.pieces)} />
            <Stat label="Turnouts" value={String(stats.turnouts)} />
            <Stat label="Track" value={formatLength(stats.trackLengthMm)} />
            <Stat label="Open ends" value={String(stats.openEnds)} />
            {bom.totalShortfall > 0 && (
              <Stat label="To buy" value={`${bom.totalShortfall} pieces`} highlight />
            )}
          </dl>
        </>
      )}
    </section>
  );
}

function Stat({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className="flex justify-between gap-2">
      <dt>{label}</dt>
      <dd className={highlight ? "font-medium text-amber-600" : "tabular-nums text-slate-700"}>
        {value}
      </dd>
    </div>
  );
}
