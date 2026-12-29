import { z } from "zod";
import { TrackPieceSchema } from "../library/schema.js";
import { SignalSchema } from "../library/signal.js";

/**
 * The saved layout file, `.omrp.json`.
 *
 * Two decisions shape it.
 *
 * Connections are a flat list rather than the symmetric index the editor keeps,
 * because a file should state each joint once. The index is rebuilt on load.
 *
 * Every piece definition the layout uses is embedded. It costs a few kilobytes
 * and means a plan still opens exactly as drawn years later, even if the library
 * entry was since corrected or renumbered - which, for a library people are
 * meant to contribute to, is a matter of when rather than if. Signals are
 * embedded on the same terms.
 *
 * New sections default to empty, so a file written before they existed still
 * loads. An added feature is therefore not a version bump; a bump is for changes
 * that would otherwise be misread. Version 2 was one: a signal's single `address`
 * became a list, and the aspect it was set to went away. Version 3 is another: a
 * signal may now stand beside no track at all, so `piece` can be null and `at`
 * carries where it stands when it is. Version 4 is a third: a baseboard is the
 * shapes it was built from rather than one polygon. Version 5 is a fourth: the
 * overhead line is strung between the masts that carry it, and a build that
 * dropped it would understate the parts list by every length of wire on the
 * plan. Version 6 is a fifth: a length of flexible track carries the shape it
 * was bent into, and a build that dropped that would redraw somebody's curve as
 * a straight - which is not their plan at all. Older files are brought forward
 * in `migrate`, and an older build is told plainly that it cannot read a newer
 * one rather than silently dropping half the wiring, every unmounted signal, the
 * shape of the board, or the shape of the track. Version 7 adds the drawings and
 * pictures lying under a plan; a plan without any is still written as version 6,
 * so that it opens wherever it did before.
 */

export const FORMAT_VERSION = 7;
/** What a plan without underlays is written as. */
export const PLAIN_FORMAT_VERSION = 6;

const VecSchema = z.strictObject({ x: z.number(), y: z.number() });

const PlacementSchema = z.strictObject({
  x: z.number(),
  y: z.number(),
  z: z.number().default(0),
  angle: z.number(),
});

const PortRefSchema = z.strictObject({
  piece: z.string().min(1),
  port: z.string().min(1),
});

const FlexShapeSchema = z.strictObject({
  /** Where the far end comes out, and which way it points when it does. */
  to: z.strictObject({ x: z.number(), y: z.number(), angle: z.number() }),
  /** How hard the curve is pulled along each end tangent, as a fraction of the chord. */
  bowFrom: z.number().nonnegative(),
  bowTo: z.number().nonnegative(),
});

const WireEndSchema = z.strictObject({
  /** The fitting it hangs on, or `null` when it hangs on another length of wire. */
  accessory: z.string().min(1).nullable().default(null),
  pin: z.number().int().nonnegative().default(0),
  /** The wire it hangs from, for anything strung under a cross span. */
  wire: z.string().min(1).nullable().default(null),
  /** A fraction along that span, or `null` at the pin itself. */
  alongSpan: z.number().min(0).max(1).nullable().default(null),
});

const UnderlaySchema = z.strictObject({
  uid: z.string().min(1),
  name: z.string().max(200),
  kind: z.enum(["lines", "image"]),
  x: z.number(),
  y: z.number(),
  angle: z.number(),
  scale: z.number().positive(),
  opacity: z.number().min(0).max(1),
  visible: z.boolean(),
  locked: z.boolean(),
  lines: z.array(z.array(z.number())).default([]),
  asset: z
    .string()
    .regex(/^assets\/underlay-[\w-]+\.(png|jpg|svg)$/)
    .nullable()
    .default(null),
  width: z.number().nonnegative(),
  height: z.number().nonnegative(),
});

export const LayoutFileSchema = z.strictObject({
  $schema: z.string().optional(),
  formatVersion: z.number().int().positive(),
  /** Free text, for anyone opening the file in an editor. */
  generator: z.string().optional(),
  savedAt: z.string().optional(),

  pieces: z.array(
    z.strictObject({
      uid: z.string().min(1),
      def: z.string().min(1),
      placement: PlacementSchema,
      state: z.string().nullable().default(null),
      /**
       * The shape a length of flexible track was bent into, in the piece's own
       * frame. `null` on every piece whose shape belongs to its article.
       */
      flex: FlexShapeSchema.nullable().default(null),
      address: z.number().int().positive().nullable().default(null),
    }),
  ),
  connections: z.array(z.strictObject({ a: PortRefSchema, b: PortRefSchema })).default([]),

  /** Signals and other lineside fittings, each anchored to the piece it belongs to. */
  accessories: z
    .array(
      z.strictObject({
        uid: z.string().min(1),
        def: z.string().min(1),
        /** `null` for a signal standing beside no track. */
        piece: z.string().min(1).nullable(),
        atMm: z.number().nonnegative(),
        /** Where it stands while it belongs to no piece. */
        at: z
          .strictObject({ x: z.number(), y: z.number(), angle: z.number() })
          .nullable()
          .default(null),
        side: z.enum(["left", "right"]),
        facing: z.boolean().default(true),
        /** One per decoder output; a many-aspect signal takes more than one. */
        addresses: z.array(z.number().int().positive()).default([]),
      }),
    )
    .default([]),

  /**
   * The overhead line: which two fixings each length of wire is strung between.
   *
   * Ends name a mast and one of its pins rather than a point in the air, so wire
   * moves with the masts that hold it up.
   */
  wires: z
    .array(
      z.strictObject({
        uid: z.string().min(1),
        /** The catalogue piece it is cut from; `null` when none in the library reaches. */
        def: z.string().min(1).nullable().default(null),
        from: WireEndSchema,
        to: WireEndSchema,
      }),
    )
    .default([]),

  /** The shapes the baseboard is built from; the board is their union. */
  board: z
    .strictObject({
      parts: z
        .array(
          z.discriminatedUnion("kind", [
            z.strictObject({
              kind: z.literal("rect"),
              at: VecSchema,
              widthMm: z.number().positive(),
              heightMm: z.number().positive(),
              angle: z.number().default(0),
            }),
            z.strictObject({
              kind: z.literal("ellipse"),
              at: VecSchema,
              radiusXMm: z.number().positive(),
              radiusYMm: z.number().positive(),
              angle: z.number().default(0),
            }),
            z.strictObject({
              kind: z.literal("polygon"),
              points: z.array(VecSchema).min(3),
            }),
          ]),
        )
        .min(1),
    })
    .nullable()
    .default(null),
  grid: z
    .strictObject({
      spacingMm: z.number().positive().nullable().default(null),
      origin: VecSchema.default({ x: 0, y: 0 }),
      angle: z.number().default(0),
    })
    .default({ spacingMm: null, origin: { x: 0, y: 0 }, angle: 0 }),

  /** Owned stock, keyed by piece id. */
  inventory: z.record(z.string(), z.number().int().nonnegative()).default({}),
  underlays: z.array(UnderlaySchema).max(50).optional(),
  /** Snapshot of the definitions this layout uses, so the file stands alone. */
  definitions: z.record(z.string(), TrackPieceSchema).default({}),
  /** The same for the signals it places. */
  signalDefinitions: z.record(z.string(), SignalSchema).default({}),
});

export type LayoutFile = z.infer<typeof LayoutFileSchema>;
