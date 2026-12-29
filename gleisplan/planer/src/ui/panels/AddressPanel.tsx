import { Download } from "lucide-react";
import { useMemo } from "react";
import { lookupPiece, lookupSignal } from "@/app/library-source";
import { useEditor } from "@/app/store";
import { type AddressLine, buildAddressList } from "@/core/inventory/addresses";

const KIND_LABELS: Record<AddressLine["kind"], string> = {
  turnout: "Turnout",
  signal: "Signal",
  contact: "Contact",
  switch: "Switch",
  uncouple: "Uncoupler",
};

/**
 * Everything on the plan a decoder can move, and what it answers to.
 *
 * The unwired are listed with the wired rather than hidden, because the question
 * this table is opened to answer is nearly always "what still needs an address?".
 * Two things sharing one address are marked here as well as in the checks: this
 * is where you are looking when you make that mistake.
 */
export function AddressPanel() {
  const layout = useEditor((state) => state.layout);
  const setAddress = useEditor((state) => state.setAddress);
  const setSignalAddresses = useEditor((state) => state.setSignalAddresses);
  const selectPiece = useEditor((state) => state.selectPiece);
  const selectSignal = useEditor((state) => state.selectSignal);
  const exportAddressList = useEditor((state) => state.exportAddressList);
  const selection = useEditor((state) => state.selection);
  const selectedSignal = useEditor((state) => state.selectedSignal);

  const lines = useMemo(() => buildAddressList(layout, lookupPiece, lookupSignal), [layout]);

  // A number used twice is the fault worth showing; counting first means each
  // row can be marked without rescanning the list per row. Every output counts,
  // since a signal wired to two of them can clash on either.
  const clashes = useMemo(() => {
    const seen = new Map<number, number>();
    for (const line of lines) {
      for (const address of line.addresses) seen.set(address, (seen.get(address) ?? 0) + 1);
    }
    return new Set([...seen].filter(([, count]) => count > 1).map(([address]) => address));
  }, [lines]);

  const wired = lines.filter((line) => line.addresses.length > 0).length;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between px-4 py-3">
        <p className="text-xs text-slate-500">
          {lines.length === 0 ? (
            "Nothing to wire yet."
          ) : (
            <>
              <span className="text-slate-700">{wired} wired</span>
              {lines.length - wired > 0 && (
                <span className="text-amber-600"> · {lines.length - wired} to do</span>
              )}
              {clashes.size > 0 && <span className="text-red-600"> · {clashes.size} clash</span>}
            </>
          )}
        </p>
        <button
          type="button"
          onClick={exportAddressList}
          title="Export every turnout and signal with its address"
          aria-label="Export address list"
          disabled={lines.length === 0}
          className="rounded p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30"
        >
          <Download size={14} />
        </button>
      </div>

      {lines.length === 0 ? (
        <p className="px-4 pb-3 text-[11px] leading-snug text-slate-400">
          Turnouts, signals and contact tracks appear here as you lay them, wired or not.
        </p>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-white/95 backdrop-blur">
              <tr className="text-[11px] uppercase tracking-wide text-slate-400">
                <th className="w-16 px-2 py-1 text-left font-semibold">Addr</th>
                <th className="px-1 py-1 text-left font-semibold">What</th>
                <th className="px-1 py-1 text-right font-semibold">Set to</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => {
                const picked =
                  line.kind === "signal"
                    ? selectedSignal === line.uid
                    : selection.includes(line.uid);

                return (
                  <tr
                    key={line.uid}
                    className={`border-t border-slate-100 ${picked ? "bg-sky-50" : ""}`}
                  >
                    <td className="px-2 py-1">
                      <span className="flex flex-wrap gap-0.5">
                        {/* One box per decoder output. A signal with several is
                            edited here as well as at the signal itself, because
                            wiring is done down a list, not signal by signal. */}
                        {(line.addresses.length > 0 ? [...line.addresses] : [Number.NaN]).map(
                          (address, index) => (
                            <input
                              // The index is the decoder output; the value in the
                              // box changes as it is typed, so it cannot be the key.
                              // biome-ignore lint/suspicious/noArrayIndexKey: the index is the decoder output
                              key={`${line.uid}-${index + 1}`}
                              type="number"
                              min={1}
                              placeholder="—"
                              aria-label={`Address ${index + 1} for ${line.name}`}
                              value={Number.isFinite(address) ? address : ""}
                              onChange={(event) => {
                                const value = positiveOrNull(Number(event.target.value));
                                if (line.kind === "signal") {
                                  const next = [...line.addresses];
                                  if (value === null) next.splice(index, 1);
                                  else next[index] = value;
                                  setSignalAddresses(line.uid, next);
                                } else {
                                  setAddress(line.uid, value);
                                }
                              }}
                              className={`w-14 rounded border px-1 py-0.5 text-right tabular-nums focus:border-sky-400 focus:outline-none ${
                                Number.isFinite(address) && clashes.has(address)
                                  ? "border-red-300 bg-red-50 text-red-700"
                                  : "border-transparent text-slate-600 hover:border-slate-200"
                              }`}
                            />
                          ),
                        )}
                      </span>
                    </td>
                    <td className="min-w-0 px-1 py-1">
                      <button
                        type="button"
                        title={`${line.name} · show it on the plan`}
                        onClick={() =>
                          line.kind === "signal" ? selectSignal(line.uid) : selectPiece(line.uid)
                        }
                        className="block w-full truncate text-left text-slate-600 transition hover:text-sky-700"
                      >
                        {KIND_LABELS[line.kind]}
                        <span className="ml-1 font-mono text-[11px] text-slate-400">
                          {line.uid}
                        </span>
                      </button>
                    </td>
                    <td className="px-1 py-1 text-right text-slate-500">{line.setting}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function positiveOrNull(value: number): number | null {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : null;
}
