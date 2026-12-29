import { ArrowLeftRight, Crosshair, Gauge, TrainFront } from "lucide-react";
import { useSimulator, vehicleChoices } from "@/app/simulator";
import { useEditor } from "@/app/store";
import type { SweepPoint } from "@/core/sim/sweep";
import { useVehicleView } from "@/ui/hooks/useVehicleView";

/**
 * Pushing a vehicle round the plan.
 *
 * The live figures answer "does it fit here"; the full run answers "does it fit
 * anywhere", which is the question that actually decides a layout. Every worst
 * case it finds is a button, because a number without the place it happened is
 * not much use.
 */
export function VehiclePanel() {
  const { vehicle, route, carriage } = useVehicleView();
  const vehicleId = useSimulator((state) => state.vehicleId);
  const from = useSimulator((state) => state.from);
  const atMm = useSimulator((state) => state.atMm);
  const showEnvelope = useSimulator((state) => state.showEnvelope);
  const sweep = useSimulator((state) => state.sweep);

  const chooseVehicle = useSimulator((state) => state.chooseVehicle);
  const putOnTrack = useSimulator((state) => state.putOnTrack);
  const takeOff = useSimulator((state) => state.takeOff);
  const reverse = useSimulator((state) => state.reverse);
  const toggleEnvelope = useSimulator((state) => state.toggleEnvelope);
  const runSweep = useSimulator((state) => state.runSweep);

  const activePort = useEditor((state) => state.activePort);
  const hasTrack = useEditor((state) => Object.keys(state.layout.pieces).length > 0);

  return (
    <section className="px-4 py-3">
      {from && (
        <div className="mb-2 flex justify-end">
          <button
            type="button"
            onClick={takeOff}
            className="text-xs text-slate-400 transition hover:text-slate-700"
          >
            Take off
          </button>
        </div>
      )}

      <select
        value={vehicleId}
        onChange={(event) => chooseVehicle(event.target.value)}
        aria-label="Vehicle"
        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 focus:border-sky-400 focus:outline-none"
      >
        {vehicleChoices.map((choice) => (
          <option key={choice.id} value={choice.id}>
            {choice.name.en} — {Math.round(choice.pivotSpacingMm)} mm pivots
          </option>
        ))}
      </select>

      {!from ? (
        <button
          type="button"
          disabled={!hasTrack || !vehicle}
          onClick={() => putOnTrack()}
          title={
            activePort
              ? "Set it down at the highlighted end"
              : "Set it down at the first open end of the layout"
          }
          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 transition hover:border-indigo-300 hover:bg-indigo-50 disabled:pointer-events-none disabled:opacity-40"
        >
          <TrainFront size={13} />
          Put it on the track
        </button>
      ) : (
        <>
          <div className="mt-2 flex items-center gap-1">
            <button
              type="button"
              onClick={reverse}
              title="Follow the same track from the other end"
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-2 py-1.5 text-xs text-slate-600 transition hover:border-indigo-300 hover:bg-indigo-50"
            >
              <ArrowLeftRight size={13} />
              Reverse
            </button>
            <button
              type="button"
              disabled={!activePort}
              onClick={() => activePort && putOnTrack(activePort)}
              title="Start again from the highlighted end"
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-2 py-1.5 text-xs text-slate-600 transition hover:border-indigo-300 hover:bg-indigo-50 disabled:pointer-events-none disabled:opacity-40"
            >
              <Crosshair size={13} />
              Re-seat
            </button>
          </div>

          {/* No slider: a slider asks you to look at the panel while the thing
              you are watching is on the board. Push it with a hand or with the
              arrow keys, and read the run here. */}
          <p className="mt-2 flex justify-between font-mono text-[11px] text-slate-400">
            <span>
              {Math.round(atMm - route.startMm)} / {Math.round(route.lengthMm)} mm
            </span>
            <span>
              {route.steps.length} piece{route.steps.length === 1 ? "" : "s"}
              {route.closed ? " · loop" : ""}
            </span>
          </p>
          <p className="mt-1 text-[11px] leading-snug text-slate-400">
            Drag it along the track, or push it with ← and → (shift for a coach-length). Drag it
            onto another run of track to try it there.
          </p>

          {carriage ? (
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
              <Figure
                label="End throw"
                value={carriage.endThrowMm}
                hint="How far the body ends swing outside the rail - what fouls a platform or a tunnel mouth"
              />
              <Figure
                label="Centre throw"
                value={carriage.centreThrowMm}
                hint="How far the middle cuts inside the rail - what meets a train on the next track"
              />
            </dl>
          ) : (
            <p className="mt-2 text-[11px] leading-snug text-amber-600">
              Not enough track under it here — the road runs out before both bogies are on it.
            </p>
          )}

          <label className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-500">
            <input
              type="checkbox"
              checked={showEnvelope}
              onChange={toggleEnvelope}
              className="accent-indigo-600"
            />
            Show the space it sweeps
          </label>

          <button
            type="button"
            onClick={runSweep}
            title="Push it over every millimetre of this route and keep the worst of each"
            className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 transition hover:border-indigo-300 hover:bg-indigo-50"
          >
            <Gauge size={13} />
            Run the whole route
          </button>

          {sweep && (
            <dl className="mt-2 space-y-0.5 text-[11px]">
              <Worst
                label="Worst end throw"
                point={sweep.worstEndThrow}
                read={(point) => point.endThrowMm}
              />
              <Worst
                label="Closest to other track"
                point={sweep.worstClearance}
                read={(point) => point.clearanceMm}
              />
              <Worst
                label="Buffers pushed apart"
                point={sweep.worstBufferOffset}
                read={(point) => point.bufferOffsetMm}
              />
              {sweep.unreachableMm > 0 && (
                <p className="pt-1 leading-snug text-amber-600">
                  {Math.round(sweep.unreachableMm)} mm of this route is shorter than the vehicle.
                </p>
              )}
            </dl>
          )}
        </>
      )}
    </section>
  );
}

function Figure({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <div className="flex justify-between gap-2" title={hint}>
      <dt>{label}</dt>
      <dd className="tabular-nums text-slate-700">{value.toFixed(1)} mm</dd>
    </div>
  );
}

/** A worst case, and a way to go and look at it. */
function Worst({
  label,
  point,
  read,
}: {
  label: string;
  point: SweepPoint | null;
  read: (point: SweepPoint) => number;
}) {
  const moveTo = useSimulator((state) => state.moveTo);

  if (!point || !Number.isFinite(read(point))) return null;

  return (
    <button
      type="button"
      onClick={() => moveTo(point.atMm)}
      title={`Take the vehicle to ${Math.round(point.atMm)} mm along, where this happens`}
      className="flex w-full justify-between gap-2 rounded px-1 py-0.5 text-left text-slate-500 transition hover:bg-indigo-50 hover:text-indigo-700"
    >
      <span>{label}</span>
      <span className="tabular-nums text-slate-700">{read(point).toFixed(1)} mm</span>
    </button>
  );
}
