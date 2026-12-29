import { create } from "zustand";
import { distance, type Vec } from "@/core/geometry/vec";
import type { PortRef } from "@/core/layout/model";
import { openPorts } from "@/core/layout/query";
import { nearestTrack } from "@/core/sim/pickup";
import {
  buildRoute,
  EMPTY_ROUTE,
  nearestOnRoute,
  poseAlongRoute,
  type Route,
  routeEnd,
  wrapDistance,
} from "@/core/sim/route";
import { type SweepResult, sweepRoute } from "@/core/sim/sweep";
import type { Vehicle } from "@/core/sim/vehicle";
import { lookupPiece, vehicles } from "./library-source";
import { useEditor } from "./store";

/**
 * The test vehicle, and where it stands.
 *
 * Deliberately a store of its own rather than part of the editor's. Pushing a
 * coach along a siding is not an edit: it changes nothing that would be saved,
 * and it must never become a step in the undo history that you have to wind back
 * through to reach the last thing you actually built.
 *
 * Only the position is held here. The route and the vehicle's pose are derived
 * from the layout every time, so throwing a turnout under a standing coach
 * re-routes it immediately - which is exactly the question the simulator exists
 * to answer.
 */

interface SimulatorState {
  /** Which vehicle is on the track. */
  vehicleId: string;
  /** Port the route is followed from; null when nothing is on the track. */
  from: PortRef | null;
  /** The rear pivot's distance along that route. */
  atMm: number;
  /**
   * Distance between the grabbed point and the rear pivot, held for the length
   * of a drag so the spot you took hold of stays under the pointer.
   */
  dragOffsetMm: number | null;
  showEnvelope: boolean;
  /** The last full run. Cleared as soon as the track changes under it. */
  sweep: SweepResult | null;
}

interface SimulatorActions {
  chooseVehicle: (vehicleId: string) => void;
  /** Put the vehicle on the track, following the route from `from`. */
  putOnTrack: (from?: PortRef) => void;
  takeOff: () => void;
  /** Follow the same track the other way. */
  reverse: () => void;

  moveTo: (atMm: number) => void;
  nudge: (byMm: number) => void;
  beginDrag: (worldPoint: Vec) => void;
  dragTo: (worldPoint: Vec) => void;
  endDrag: () => void;

  toggleEnvelope: () => void;
  runSweep: () => void;
}

/**
 * How far the pointer may stray from the rail before the drag is read as putting
 * the vehicle somewhere else entirely, in mm. About a roadbed's width: closer
 * than that and the pointer is plausibly still aimed at the track it is on.
 */
const HOP_MM = 22;

/**
 * The vehicle to reach for first: the one with its pivots furthest apart, since
 * that is the one most likely to show a problem. Offering a four-wheel van by
 * default would make a tool for finding overhang look as if it found none.
 */
const DEFAULT_VEHICLE =
  [...vehicles].sort((a, b) => b.pivotSpacingMm - a.pivotSpacingMm)[0]?.id ?? "";

/** Rolling stock for the picker, hardest first - the order that matters here. */
export const vehicleChoices: Vehicle[] = [...vehicles].sort(
  (a, b) => b.pivotSpacingMm - a.pivotSpacingMm,
);

export const useSimulator = create<SimulatorState & SimulatorActions>()((set, get) => ({
  vehicleId: DEFAULT_VEHICLE,
  from: null,
  atMm: 0,
  dragOffsetMm: null,
  showEnvelope: true,
  sweep: null,

  chooseVehicle: (vehicleId) => set({ vehicleId, sweep: null }),

  putOnTrack: (from) => {
    const start = from ?? defaultOrigin();
    if (!start) return;

    set({ from: start, atMm: 0, sweep: null });
  },

  takeOff: () => set({ from: null, sweep: null, dragOffsetMm: null }),

  reverse: () => {
    // The far end of the route is where a train would have to start to come
    // back, so reversing is just following the track from there instead.
    const last = routeNow().steps.at(-1);
    if (!last) return;

    set({ from: { piece: last.piece, port: last.exitPort }, atMm: 0, sweep: null });
  },

  moveTo: (atMm) => {
    const route = routeNow();
    if (route.lengthMm <= 0) return;

    // A loop carries on round; a route with ends stops at them. Those ends are
    // both ways from where the vehicle was set down, so the near one is negative.
    set({
      atMm: route.closed
        ? wrapDistance(route, atMm)
        : Math.min(Math.max(atMm, route.startMm), routeEnd(route)),
    });
  },

  nudge: (byMm) => get().moveTo(get().atMm + byMm),

  beginDrag: (worldPoint) =>
    set({ dragOffsetMm: get().atMm - nearestOnRoute(routeNow(), worldPoint) }),

  /**
   * Slide it along the track under the pointer - and put it on a different run
   * of track altogether if that is what the pointer is over.
   *
   * A plan in progress is several unjoined runs, and the coach you want to try
   * on the far siding is the whole reason for picking one up. Following only the
   * current route made that impossible: the siding was not on it, so the vehicle
   * slid to the nearest end of where it already was and stopped.
   */
  dragTo: (worldPoint) => {
    const { dragOffsetMm } = get();
    if (dragOffsetMm === null) return;

    const route = routeNow();
    const along = nearestOnRoute(route, worldPoint);
    const rail = poseAlongRoute(route, along);
    const away = rail ? distance(worldPoint, rail) : Number.POSITIVE_INFINITY;

    if (away > HOP_MM) {
      const here = nearestTrack(useEditor.getState().layout, lookupPiece, worldPoint);
      const onThisRoute = new Set(route.steps.map((step) => step.piece));

      // Only ever a hop to track this run does not already cover: within the run
      // it is a slide, and re-seating there would jerk the vehicle to the
      // pointer instead of keeping hold of the spot that was grabbed.
      if (here && !onThisRoute.has(here.from.piece)) {
        set({ from: here.from, atMm: here.atMm, dragOffsetMm: 0, sweep: null });
        return;
      }
    }

    get().moveTo(along + dragOffsetMm);
  },

  endDrag: () => set({ dragOffsetMm: null }),

  toggleEnvelope: () => set({ showEnvelope: !get().showEnvelope }),

  runSweep: () => {
    const vehicle = vehicleById(get().vehicleId);
    const route = routeNow();
    if (!vehicle || route.lengthMm <= 0) return;

    set({ sweep: sweepRoute(useEditor.getState().layout, lookupPiece, route, vehicle) });
  },
}));

export function vehicleById(id: string): Vehicle | null {
  return vehicles.find((vehicle) => vehicle.id === id) ?? null;
}

/** The route as the layout stands right now. */
function routeNow(): Route {
  const { from } = useSimulator.getState();
  return from ? buildRoute(useEditor.getState().layout, lookupPiece, from) : EMPTY_ROUTE;
}

/**
 * Where to set the vehicle down when nobody said.
 *
 * The highlighted end first, since that is where the user's attention already
 * is; failing that any open end, which is where a train would be put on in life.
 */
function defaultOrigin(): PortRef | null {
  const { layout, activePort } = useEditor.getState();
  if (activePort) return activePort;

  const open = openPorts(layout, lookupPiece)[0];
  if (open) return open.ref;

  // A closed circuit has no open end at all. Any port on it will do: the route
  // comes back round to itself whichever one you pick.
  const first = Object.values(layout.pieces)[0];
  const derived = first ? lookupPiece(first.def) : undefined;
  return first && derived ? { piece: first.uid, port: derived.piece.origin } : null;
}

// A sweep is a statement about one arrangement of track, so it cannot outlive a
// change to it - and neither can a vehicle standing on a piece that has gone.
useEditor.subscribe((state, previous) => {
  if (state.layout === previous.layout) return;

  const { from } = useSimulator.getState();
  useSimulator.setState({
    sweep: null,
    from: from && state.layout.pieces[from.piece] ? from : null,
  });
});
