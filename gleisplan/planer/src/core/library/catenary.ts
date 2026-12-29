import { z } from "zod";
import { LocalizedTextSchema } from "./schema.js";

/**
 * Overhead line: the masts that carry it and the wire between them.
 *
 * Modelled by catalogue article rather than by prototype, which is the other way
 * round from signals - and for a good reason. What a German home signal can
 * display is a fact about railways; how far a mast stands from track centre and
 * how long a piece of contact wire is are facts about a product, and they differ
 * between makers who all model the same prototype. You buy catenary by the box,
 * so the box is what the library describes.
 *
 * The two numbers that decide whether a plan works are `offsetMm` - how far the
 * mast stands from the middle of the track, which is what makes it clear a
 * passing train and its neighbour - and, for wire, the length or radius it is
 * cut to, because contact wire is bought to match the track under it.
 */

export const CatenaryKindSchema = z.enum([
  /** Ordinary lineside mast carrying one track. */
  "mast",
  /** Stands between two tracks and carries both. */
  "middle-mast",
  /** Anchors the wire at the end of a tension length. */
  "anchor-mast",
  /** A span or portal across several tracks. */
  "portal",
  /** A length of contact wire. */
  "wire",
]);

/**
 * A point wire can be hung from, in mm from the mast's own foot.
 *
 * `acrossMm` runs toward the road the mast serves, so a plain lineside mast
 * carries one pin at its own offset - directly over the middle of that road -
 * and a cross span carries one at each foot with the tracks in between.
 * `alongMm` is along the rail, for a fitting whose bracket is not square to it.
 */
export const CatenaryPinSchema = z.strictObject({
  alongMm: z.number().default(0),
  acrossMm: z.number(),
});

export const CatenarySchema = z.strictObject({
  $schema: z.string().optional(),
  /** Canonical id, `<vendor>/<article>`, e.g. `sommerfeldt/185`. */
  id: z.string().min(1),
  /** Who makes it. Catenary is bought by make, so this is how the library reads. */
  vendor: z.string().min(1),
  article: z.string().min(1),
  name: LocalizedTextSchema,
  scale: z.string().min(1),
  kind: CatenaryKindSchema,

  /** Model height above rail level, in mm. */
  heightMm: z.number().positive().nullable().default(null),
  /**
   * Mast centre to track centre, in mm.
   *
   * The number that decides whether a mast fouls the train beside it, and the
   * one the makers who publish anything publish: 34 mm is the H0 figure both
   * Sommerfeldt and Viessmann give for a plain lineside mast.
   */
  offsetMm: z.number().positive().nullable().default(null),
  /** Footprint across the track, in mm - what has to stay clear beside the rail. */
  baseWidthMm: z.number().positive().nullable().default(null),

  /** For a middle mast or a portal: the track spacing or span it is built for. */
  spanMm: z.number().positive().nullable().default(null),
  /** For wire: the length of the piece. */
  lengthMm: z.number().positive().nullable().default(null),
  /** For curved wire: the track radius it is cut to. */
  forRadiusMm: z.number().positive().nullable().default(null),

  /**
   * Where wire may be hooked on to this one.
   *
   * Left out, they follow from the kind and the numbers above, which is right
   * for every article catalogued so far: a bracket reaches over the road its
   * mast stands beside. An article whose arms are somewhere else says so here
   * rather than needing anybody to touch the code.
   */
  pins: z.array(CatenaryPinSchema).nullable().default(null),

  /** How it is drawn in the catalogue, as an SVG file under `library/catenary/`. */
  icon: z.string().min(1).nullable().default(null),
  /**
   * How it is drawn on the plan, seen from above.
   *
   * A plan is a view from above, so that is what a mast on one should look like:
   * its footprint beside the rail, not a picture of it standing up. The
   * catalogue drawing is used where an article names no top view.
   */
  topIcon: z.string().min(1).nullable().default(null),

  source: z.string().min(1),
  verified: z.boolean().default(false),
});

export type CatenaryKind = z.infer<typeof CatenaryKindSchema>;
export type CatenaryPin = z.infer<typeof CatenaryPinSchema>;
export type CatenaryPart = z.infer<typeof CatenarySchema>;

/**
 * How far from track centre this thing stands, with the trade's own default
 * where a maker does not say.
 *
 * A mast whose offset nobody publishes is still a mast at the standard distance:
 * every H0 maker builds to it, because the trains are the same trains.
 */
export const STANDARD_OFFSET_MM = 34;

export function catenaryOffsetMm(part: CatenaryPart): number {
  return part.offsetMm ?? STANDARD_OFFSET_MM;
}

/**
 * The points this fitting can carry wire at, in mm from its foot.
 *
 * Where the library says nothing, they follow from what the thing is: an
 * ordinary mast holds the wire over the middle of the road it stands beside; a
 * mast between two roads holds one over each; a cross span stands on one foot
 * and reaches to a second across the tracks. Wire itself carries nothing - it is
 * the thing being carried.
 */
export function catenaryPins(part: CatenaryPart): CatenaryPin[] {
  if (part.pins) return [...part.pins];

  const offset = catenaryOffsetMm(part);

  switch (part.kind) {
    case "wire":
      return [];
    case "portal":
      return [
        { alongMm: 0, acrossMm: 0 },
        { alongMm: 0, acrossMm: part.spanMm ?? 2 * offset },
      ];
    case "middle-mast":
      // The far road is the track spacing away from the near one, which puts it
      // on the other side of the mast.
      return [
        { alongMm: 0, acrossMm: offset },
        { alongMm: 0, acrossMm: offset - (part.spanMm ?? 2 * offset) },
      ];
    default:
      return [{ alongMm: 0, acrossMm: offset }];
  }
}

/**
 * True when the wire between this fitting's own pins is itself something to hang
 * wire from.
 *
 * That is what a Quertragwerk is for: one wire across everything, and the
 * contact wire of each road under it hung wherever that road happens to run.
 */
export function carriesSpan(part: CatenaryPart): boolean {
  return part.kind === "portal";
}
