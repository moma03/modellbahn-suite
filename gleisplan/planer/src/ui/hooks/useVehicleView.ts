import { useMemo } from "react";
import { lookupPiece } from "@/app/library-source";
import { useSimulator, vehicleById } from "@/app/simulator";
import { useEditor } from "@/app/store";
import { type Carriage, placeCarriage } from "@/core/sim/carriage";
import { buildRoute, EMPTY_ROUTE, type Route } from "@/core/sim/route";
import type { Vehicle } from "@/core/sim/vehicle";

export interface VehicleView {
  readonly vehicle: Vehicle | null;
  readonly route: Route;
  /** Null when there is not enough track under the vehicle where it stands. */
  readonly carriage: Carriage | null;
}

/**
 * Where the test vehicle actually is, worked out from the layout as it stands.
 *
 * Nothing here is stored: the route is rebuilt from the track and the vehicle is
 * stood on it afresh. That is what makes a turnout thrown under a waiting coach
 * take it somewhere else, rather than leaving it sitting on a route that no
 * longer exists.
 */
export function useVehicleView(): VehicleView {
  const layout = useEditor((state) => state.layout);
  const vehicleId = useSimulator((state) => state.vehicleId);
  const from = useSimulator((state) => state.from);
  const atMm = useSimulator((state) => state.atMm);

  const vehicle = useMemo(() => vehicleById(vehicleId), [vehicleId]);
  const route = useMemo(
    () => (from ? buildRoute(layout, lookupPiece, from) : EMPTY_ROUTE),
    [layout, from],
  );
  const carriage = useMemo(
    () => (vehicle && from ? placeCarriage(route, vehicle, atMm) : null),
    [route, vehicle, from, atMm],
  );

  return { vehicle, route, carriage };
}
