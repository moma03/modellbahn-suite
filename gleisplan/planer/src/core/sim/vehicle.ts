import { z } from "zod";
import { LocalizedTextSchema } from "../library/schema.js";

/**
 * A vehicle, described by the handful of dimensions that decide whether it will
 * go round your track.
 *
 * Length matters far less than people expect; what decides everything is the
 * distance between the pivots, because that is the rigid chord the body spans
 * while both ends follow the rail. A long coach on short bogie centres behaves
 * far better than a shorter one with its pivots near its ends.
 *
 * Dimensions are model millimetres. Prototype figures divided by the scale are
 * fine and are what the seeded library uses - stated in `source`, as with track.
 */

export const VehicleSchema = z.strictObject({
  $schema: z.string().optional(),
  id: z.string().min(1),
  name: LocalizedTextSchema,
  scale: z.string().min(1),
  kind: z.enum(["coach", "wagon", "locomotive", "railcar"]),

  /** Length over buffers - what the vehicle occupies in a siding. */
  lengthOverBuffersMm: z.number().positive(),
  /** Body length, excluding buffers: the part that swings out on a curve. */
  bodyLengthMm: z.number().positive(),
  bodyWidthMm: z.number().positive(),

  /**
   * Distance between bogie pivots, or between axles on a rigid wagon.
   *
   * The single most important number here. A rigid wagon is just the case where
   * the axles are the pivots, so it needs no separate treatment.
   */
  pivotSpacingMm: z.number().positive(),
  /** Wheelbase within one bogie; zero for a rigid vehicle. */
  bogieWheelbaseMm: z.number().nonnegative().default(0),

  /** Tightest curve the maker says it will take, if stated. */
  minRadiusMm: z.number().positive().nullable().default(null),

  source: z.string().min(1),
  verified: z.boolean().default(false),
});

export type Vehicle = z.infer<typeof VehicleSchema>;

/** Overhang beyond each pivot, which is what actually swings wide on a curve. */
export function endOverhangMm(vehicle: Vehicle): number {
  return Math.max((vehicle.bodyLengthMm - vehicle.pivotSpacingMm) / 2, 0);
}

/** Pivot-to-pivot distance across a coupling between two vehicles. */
export function couplingSpacingMm(a: Vehicle, b: Vehicle): number {
  return (
    (a.lengthOverBuffersMm - a.pivotSpacingMm) / 2 + (b.lengthOverBuffersMm - b.pivotSpacingMm) / 2
  );
}
