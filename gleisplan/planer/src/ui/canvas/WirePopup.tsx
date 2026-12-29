import { Trash2, X } from "lucide-react";
import { useMemo } from "react";
import { catenaryChoices, lookupCatenary, lookupPiece } from "@/app/library-source";
import { useEditor } from "@/app/store";
import { catenaryIndex, drawnWires, wireFallsShort } from "@/core/layout/wire";
import { type Camera, toScreen } from "@/render/camera";

/**
 * The length of wire you just picked, at the wire.
 *
 * What there is to say about one is which piece it is cut from and how far it
 * has to reach, and those two numbers only mean anything next to each other: a
 * 360 mm piece over a 285 mm span is a piece with 75 mm to trim off, and over a
 * 420 mm span it is a piece that does not reach.
 */
export function WirePopup({ camera }: { camera: Camera }) {
  const layout = useEditor((state) => state.layout);
  const selectedWire = useEditor((state) => state.selectedWire);
  const setWirePiece = useEditor((state) => state.setWirePiece);
  const removeWire = useEditor((state) => state.removeWire);
  const selectWire = useEditor((state) => state.selectWire);
  const stringing = useEditor((state) => state.wireFrom !== null);

  const drawn = useMemo(() => {
    if (!selectedWire) return null;

    const masts = catenaryIndex(layout, lookupPiece, lookupCatenary);
    return drawnWires(layout, masts).find((entry) => entry.wire.uid === selectedWire) ?? null;
  }, [layout, selectedWire]);

  // Out of the way while a run is being strung: the card would sit over the very
  // masts the next span is going to.
  if (!drawn || stringing) return null;

  const { wire, from, to, spanMm } = drawn;
  const part = wire.def ? lookupCatenary(wire.def) : undefined;
  const short = wireFallsShort(part, spanMm);
  const at = toScreen(camera, { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });

  const pieces = catenaryChoices.filter((entry) => entry.kind === "wire");

  return (
    <div
      className="absolute z-20 w-60 -translate-x-1/2 translate-y-3 rounded-xl border border-slate-200 bg-white/95 p-2 shadow-xl backdrop-blur"
      style={{ left: at.x, top: at.y }}
    >
      <div className="flex items-start gap-1.5">
        <p className="min-w-0 flex-1 truncate text-[11px] font-medium text-slate-700">
          Wire · {Math.round(spanMm)} mm span
        </p>
        <button
          type="button"
          aria-label="Done with this wire"
          onClick={() => selectWire(null)}
          className="rounded p-0.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-900"
        >
          <X size={13} />
        </button>
      </div>

      <div className="mt-1.5 flex items-center gap-1">
        <select
          aria-label="Which piece this wire is cut from"
          value={wire.def ?? ""}
          onChange={(event) => setWirePiece(wire.uid, event.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-slate-200 px-1.5 py-1 text-[11px] text-slate-600 focus:border-sky-400 focus:outline-none"
        >
          {!wire.def && <option value="">Nothing in the library reaches</option>}
          {pieces.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.article} · {entry.lengthMm} mm
              {entry.forRadiusMm ? ` · R ${entry.forRadiusMm}` : ""}
              {wireFallsShort(entry, spanMm) ? " · short" : ""}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => removeWire(wire.uid)}
          aria-label="Take this wire down"
          title="Take this wire down"
          className="rounded-lg border border-slate-200 px-1.5 py-1 text-slate-400 transition hover:border-red-300 hover:bg-red-50 hover:text-red-600"
        >
          <Trash2 size={12} />
        </button>
      </div>

      {/* The offcut, or the shortfall. Wire is bought long and cut down, so the
          first is the ordinary case and worth stating rather than warning about. */}
      {part?.lengthMm != null && (
        <p
          className={`mt-1.5 rounded px-1.5 py-1 text-[10px] leading-snug ${
            short ? "bg-amber-50 text-amber-800" : "text-slate-400"
          }`}
        >
          {short
            ? `${part.article} is ${part.lengthMm} mm and does not reach. Move the masts closer, or string a longer piece.`
            : `${part.lengthMm} mm piece, cut to ${Math.round(spanMm)} mm.`}
        </p>
      )}
    </div>
  );
}
