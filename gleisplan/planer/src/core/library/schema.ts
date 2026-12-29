import { z } from "zod";

/**
 * Single source of truth for every library file.
 *
 * These schemas give us runtime validation, inferred TypeScript types, and - via
 * `scripts/emit-schema.ts` - the JSON Schema that gives contributors autocomplete
 * and inline errors while hand-editing library files.
 *
 * Deliberately shape-only. Cross-field rules ("a turnout must declare states")
 * and geometric rules ("the derived port must match the catalog") live in
 * `validate.ts`, because JSON Schema cannot express them and because they belong
 * with the geometric diagnostics rather than scattered across two layers.
 */

export const LocalizedTextSchema = z.strictObject({
  en: z.string().min(1),
  de: z.string().min(1).optional(),
});

/** Lowercase alphanumeric, e.g. `a`, `b`, `c1`. */
export const PortNameSchema = z.string().regex(/^[a-z][a-z0-9]*$/);

export const SegmentSchema = z.union([
  z.strictObject({ line: z.number().positive() }),
  z.strictObject({
    arc: z.strictObject({
      radius: z.number().positive(),
      /** Positive curves right, negative curves left. */
      sweep: z.number(),
    }),
  }),
]);

export const PortPoseSchema = z.strictObject({
  x: z.number(),
  y: z.number(),
  /** Outward direction: away from the piece, so two joined ports are 180 apart. */
  angle: z.number(),
});

export const TrackPathSchema = z.strictObject({
  from: PortNameSchema,
  to: PortNameSchema,
  /** `null` for always-open paths; otherwise the state in which this path conducts. */
  state: z.string().nullable().default(null),
  segments: z.array(SegmentSchema).min(1),

  /**
   * Pose of the `from` port, for a road no chain of segments can reach.
   *
   * The two roads of a plain crossing never meet: you cannot travel from one to
   * the other, so where the second sits relative to the first is a fact about
   * the piece that no sequence of segments encodes. That is the one case where
   * a port has to be stated rather than derived, and stating it anywhere else
   * would reintroduce exactly the disagreement this format exists to prevent -
   * so a double slip, whose slip roads do join the two, must not use it.
   */
  at: PortPoseSchema.optional(),
});

export const PieceKindSchema = z.enum([
  "straight",
  "curve",
  "turnout",
  "crossing",
  "slip",
  "end",
  "special",
  "flex",
]);

export const TrackPieceSchema = z.strictObject({
  /** Relative path to the emitted JSON Schema, so editors offer autocomplete. */
  $schema: z.string().optional(),
  /** Canonical id, always `<system>/<article>`. */
  id: z.string().min(1),
  system: z.string().min(1),
  article: z.string().min(1),
  name: LocalizedTextSchema,
  kind: PieceKindSchema,

  /** The port pinned at (0,0) facing 180 degrees; the piece extends towards +x. */
  origin: PortNameSchema,
  paths: z.array(TrackPathSchema).min(1),

  /** Selectable states, e.g. `["straight","diverging"]`. `null` for plain track. */
  states: z.array(z.string().min(1)).min(2).nullable().default(null),
  defaultState: z.string().min(1).nullable().default(null),

  /** Roadbed width in mm, used for drawing and overlap checks. */
  roadbedWidth: z.number().positive(),

  /**
   * Whether the ballast shoulder comes off.
   *
   * Some pieces are made to be laid tight against another track - the 70.8 mm
   * straight and the slim turnouts' diverging side among them - and their
   * shoulder snaps away so they can be. Without knowing that, the overlap check
   * reports the very arrangement those pieces exist to make possible.
   */
  ballast: z.enum(["fixed", "removable"]).default("fixed"),

  /**
   * What the piece does besides carry a train, if anything.
   *
   * Geometrically a contact track is a straight like any other, so this is the
   * only thing that distinguishes it - and it is the whole reason to own one.
   * Carried here so the wiring list can name them rather than leaving them as
   * straights with unusual article numbers.
   */
  feature: z.enum(["contact", "switch", "uncouple", "buffer"]).nullable().default(null),

  /**
   * Flexible track: how much rail is in the packet, and what it will take.
   *
   * The one kind of piece whose shape is not a fact about the article. A flex
   * piece is bent to fit when it is laid, so the plan holds the shape and the
   * library holds only what is true of every packet: its length, and how tightly
   * the rail may be bent before it kinks or the sleepers spread. `null` on
   * everything else, which is nearly everything.
   */
  flex: z
    .strictObject({
      maxLengthMm: z.number().positive(),
      minRadiusMm: z.number().positive(),
    })
    .nullable()
    .default(null),

  /**
   * The other system this piece's far end mates with, where that is its whole
   * purpose - Märklin's 24922 takes C-track to K-track and exists for no other
   * reason. `null` on everything else, which is nearly everything.
   *
   * Two systems do not otherwise join: the rail profiles and the roadbed do not
   * meet, so a plan that runs one straight into the other is drawing a joint
   * that cannot be built. Declared here so that joint can be told from the one
   * article made to make it.
   */
  transitionTo: z.string().min(1).nullable().default(null),

  /**
   * Id of the handed counterpart, e.g. a left turnout naming the right one.
   * Must be declared on both sides.
   *
   * Only pieces that are genuinely handed need this. A plain curve does not: it
   * is physically symmetric, so entering it from the other end already curves the
   * other way. A turnout is not - entered from the frog end, a left turnout is
   * still a left turnout - so it needs a separate article.
   */
  mirror: z.string().min(1).nullable().default(null),

  /**
   * Optional catalog connection dimensions. Ports are *derived* from the
   * segments; anything listed here is asserted against the derived value, which
   * turns published catalog data into a regression test on the library.
   */
  assertPorts: z.record(PortNameSchema, PortPoseSchema).optional(),

  /** Where the geometry came from. Required: the library is only as good as its provenance. */
  source: z.string().min(1),
  /** Set once a human has checked the numbers against the catalog. */
  verified: z.boolean().default(false),
  tags: z.array(z.string()).default([]),
});

export const TrackSystemSchema = z.strictObject({
  $schema: z.string().optional(),
  id: z.string().min(1),
  name: LocalizedTextSchema,
  vendor: z.string().min(1),
  scale: z.string().min(1),
  gaugeMm: z.number().positive(),
  /** Drives the reverse-loop check: 3-rail AC tolerates them, 2-rail DC does not. */
  currentSystem: z.enum(["ac-3-rail", "dc-2-rail"]),
  roadbedWidth: z.number().positive(),
  /** Standard parallel track spacings in mm, smallest first. */
  parallelSpacings: z.array(z.number().positive()),
  /** Named radii, e.g. `{ "R1": 360 }`. */
  radii: z.record(z.string(), z.number().positive()),
  source: z.string().min(1),
});

/**
 * A whole track system in one file: the system, then every piece in it.
 *
 * The alternative - a file per piece - is what the C-track library grew up as,
 * and it suits a system somebody is still measuring article by article. A system
 * that arrives in one go arrives as one document, and reads better as one: the
 * radii at the top, the pieces that use them underneath, nothing repeated forty
 * times. Both shapes load, and a directory may hold either.
 */
export const TrackSystemBundleSchema = z.strictObject({
  $schema: z.string().optional(),
  system: TrackSystemSchema,
  pieces: z.array(TrackPieceSchema).min(1),
});

export type LocalizedText = z.infer<typeof LocalizedTextSchema>;
export type PortPose = z.infer<typeof PortPoseSchema>;
export type TrackPath = z.infer<typeof TrackPathSchema>;
export type PieceKind = z.infer<typeof PieceKindSchema>;
export type TrackPiece = z.infer<typeof TrackPieceSchema>;
export type TrackSystem = z.infer<typeof TrackSystemSchema>;
export type TrackSystemBundle = z.infer<typeof TrackSystemBundleSchema>;
