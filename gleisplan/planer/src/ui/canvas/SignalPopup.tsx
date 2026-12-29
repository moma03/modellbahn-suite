import { ArrowLeftRight, Plus, Trash2, X } from "lucide-react";
import { lookupLineside, lookupPiece, lookupSignal } from "@/app/library-source";
import { useEditor } from "@/app/store";
import { accessoryPose } from "@/core/layout/accessory";
import { type Camera, toScreen } from "@/render/camera";

/**
 * The settings for the signal you just clicked, at the signal.
 *
 * Which way it faces, which hand it stands on and what it is wired to are all
 * questions about one signal in one place, so they are answered there rather
 * than in a panel across the room. Everything else a signal used to carry -
 * which aspect it displays, how far along it sits - has gone: a plan does not
 * set signals, and sliding one along is a thing to do with a hand, not a slider.
 */
export function SignalPopup({ camera }: { camera: Camera }) {
  const layout = useEditor((state) => state.layout);
  const selectedSignal = useEditor((state) => state.selectedSignal);
  const updateSignal = useEditor((state) => state.updateSignal);
  const setSignalAddresses = useEditor((state) => state.setSignalAddresses);
  const removeSignal = useEditor((state) => state.removeSignal);
  const selectSignal = useEditor((state) => state.selectSignal);
  const dragging = useEditor((state) => state.signalDrag !== null);

  const accessory = selectedSignal ? layout.accessories[selectedSignal] : undefined;
  const item = accessory ? lookupLineside(accessory.def) : undefined;
  // Only a signal is wired to anything: a catenary mast holds a wire up and
  // answers to nobody, so it is offered no addresses.
  const wired = accessory ? lookupSignal(accessory.def) !== undefined : false;
  const standing = accessory && item ? accessoryPose(layout, lookupPiece, item, accessory) : null;

  // Out of the way while it is being slid: a card following the pointer would
  // cover the very track you are placing it against.
  if (!accessory || !item || !standing || dragging) return null;

  const at = toScreen(camera, { x: standing.pose.x, y: standing.pose.y });

  return (
    <div
      className="absolute z-20 w-56 -translate-x-1/2 translate-y-3 rounded-xl border border-slate-200 bg-white/95 p-2 shadow-xl backdrop-blur"
      style={{ left: at.x, top: at.y }}
    >
      <div className="flex items-start gap-1.5">
        <p className="min-w-0 flex-1 truncate text-[11px] font-medium text-slate-700">
          {item.name}
        </p>
        <button
          type="button"
          aria-label="Done with this signal"
          onClick={() => selectSignal(null)}
          className="rounded p-0.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-900"
        >
          <X size={13} />
        </button>
      </div>

      {accessory.piece === null && (
        <p className="mt-1 rounded bg-amber-50 px-1.5 py-1 text-[10px] leading-snug text-amber-800">
          Beside no track. Drag it onto a piece and it will click against it.
        </p>
      )}

      <div className="mt-1.5 flex gap-1">
        {/* Which hand it stands on is a fact about a road, so it is offered only
            while there is a road to stand beside. */}
        {accessory.piece !== null && (
          <button
            type="button"
            onClick={() =>
              updateSignal(accessory.uid, { side: accessory.side === "left" ? "right" : "left" })
            }
            title="Stand it on the other side of the track"
            className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 px-1.5 py-1 text-[11px] text-slate-600 transition hover:border-sky-300 hover:bg-sky-50"
          >
            <ArrowLeftRight size={12} />
            {accessory.side}
          </button>
        )}
        <button
          type="button"
          onClick={() => updateSignal(accessory.uid, { facing: !accessory.facing })}
          title="A signal governs one direction; this is which one"
          className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 px-1.5 py-1 text-[11px] text-slate-600 transition hover:border-sky-300 hover:bg-sky-50"
        >
          {accessory.facing ? "→" : "←"} facing
        </button>
        <button
          type="button"
          onClick={() => removeSignal(accessory.uid)}
          aria-label="Remove this signal"
          title="Remove this signal"
          className="rounded-lg border border-slate-200 px-1.5 py-1 text-slate-400 transition hover:border-red-300 hover:bg-red-50 hover:text-red-600"
        >
          <Trash2 size={12} />
        </button>
      </div>

      {wired && (
        <Addresses
          addresses={accessory.addresses}
          onChange={(addresses) => setSignalAddresses(accessory.uid, addresses)}
        />
      )}

      <p className="mt-1.5 text-[10px] leading-snug text-slate-400">
        Drag it anywhere; it clicks against the nearest road.
      </p>
    </div>
  );
}

/**
 * What it answers to. A list, because a signal showing more than two aspects is
 * wired to more than one decoder output, and the second one is exactly the thing
 * people forget to write down.
 */
function Addresses({
  addresses,
  onChange,
}: {
  addresses: readonly number[];
  onChange: (addresses: number[]) => void;
}) {
  const shown = addresses.length > 0 ? addresses : [Number.NaN];

  const replace = (index: number, value: number) => {
    const next = [...addresses];
    if (Number.isFinite(value) && value > 0) next[index] = Math.floor(value);
    else next.splice(index, 1);
    onChange(next.filter((address) => Number.isFinite(address)));
  };

  return (
    <div className="mt-1.5 flex items-center gap-1">
      <span className="w-12 shrink-0 text-[11px] text-slate-500">
        {addresses.length > 1 ? "Addresses" : "Address"}
      </span>
      {shown.map((address, index) => (
        <input
          // Position really is the identity here: an output is the second one
          // because of where it sits, and the number in the box changes with
          // every keystroke - keying on the value would remount the input mid-type
          // and take the caret with it.
          // biome-ignore lint/suspicious/noArrayIndexKey: the index is the decoder output
          key={`address-${index + 1}`}
          type="number"
          min={1}
          placeholder="—"
          aria-label={`Decoder address ${index + 1}`}
          value={Number.isFinite(address) ? address : ""}
          onChange={(event) => replace(index, Number(event.target.value))}
          className="w-12 rounded border border-slate-200 px-1 py-0.5 text-right text-[11px] tabular-nums text-slate-600 focus:border-sky-400 focus:outline-none"
        />
      ))}
      {addresses.length > 0 && addresses.length < 4 && (
        <button
          type="button"
          aria-label="Add another address"
          title="Some signals take a second decoder output"
          onClick={() => onChange([...addresses, Math.max(...addresses) + 1])}
          className="rounded p-0.5 text-slate-400 transition hover:bg-slate-100 hover:text-sky-700"
        >
          <Plus size={13} />
        </button>
      )}
    </div>
  );
}
