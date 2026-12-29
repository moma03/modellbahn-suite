import { z } from "zod";
import { LocalizedTextSchema } from "./schema.js";

/**
 * A signal, described by what it can show and how much room it needs.
 *
 * Modelled by prototype *type* rather than by catalogue article, because that is
 * where the facts are. What a German home signal can display, and how far from
 * the track it has to stand, are published in the signal book and are the same
 * whoever moulded the plastic. A vendor and article can be named once someone
 * has a catalogue in front of them - the fields are here and empty - but the
 * signal is useful for planning without them.
 *
 * Aspects carry the colours they light. For a semaphore those are its night
 * indications, which is a simplification, and a deliberate one: the night
 * indication is the part a plan needs to show, and drawing arms at angles would
 * be a lot of machinery for a symbol two millimetres across.
 */

export const SignalKindSchema = z.enum([
  /** Hauptsignal: protects the section ahead. */
  "home",
  /** Vorsignal: repeats, at braking distance, what the next home signal says. */
  "distant",
  /** Ks or Hl: one head doing both jobs. */
  "combined",
  /** Sperrsignal: permits or forbids a shunting move. */
  "shunting",
]);

/** The lamps a signal head can light. Semaphores use their night indication. */
export const AspectColourSchema = z.enum(["red", "green", "yellow", "white"]);

export const SignalAspectSchema = z.strictObject({
  /** Signal-book name, e.g. `hp0`. */
  id: z.string().min(1),
  name: LocalizedTextSchema,
  /** Lamps lit in this aspect, in reading order. */
  colours: z.array(AspectColourSchema).min(1),
});

/**
 * How the signal is drawn, as SVG files under `library/signals/`.
 *
 * Two styles, because two people are looking at the same plan. `schematic` is
 * the symbol a signal box diagram uses - a head on its side with its lamps in a
 * row - which is unreadable unless you already know it; `signal` is the thing
 * itself, front on, which anybody recognises.
 *
 * File names rather than drawing instructions: changing how a signal looks is
 * then a matter of editing an SVG in whatever draws SVGs, and never of touching
 * the planner. Paths are relative to `library/signals/`.
 */
export const SignalIconSchema = z
  .strictObject({
    /** Front view of the real thing. */
    signal: z.string().min(1).nullable().default(null),
    /** Panel symbol, as an interlocking diagram draws it. */
    schematic: z.string().min(1).nullable().default(null),
  })
  .default({ signal: null, schematic: null });

export const SignalSchema = z.strictObject({
  $schema: z.string().optional(),
  /** Canonical id, `<system>/<name>`, e.g. `db/hp-light`. */
  id: z.string().min(1),
  /** The signalling system it belongs to, e.g. `db`. */
  system: z.string().min(1),
  name: LocalizedTextSchema,
  scale: z.string().min(1),
  kind: SignalKindSchema,
  form: z.enum(["light", "semaphore"]),

  /** Everything it can show. The first is what a newly placed signal displays. */
  aspects: z.array(SignalAspectSchema).min(1),

  /** Model height above rail level, in mm. */
  heightMm: z.number().positive(),
  /**
   * How far the mast stands from the track centre, in mm.
   *
   * Not decoration: this is the number that decides whether a signal fits
   * between two parallel tracks, which is the mistake this library exists to
   * let the checks catch.
   */
  offsetMm: z.number().positive(),
  /** Footprint across the track, in mm - what has to stay clear beside the rail. */
  baseWidthMm: z.number().positive(),

  /** The drawings of it. Missing files leave a plain marker in their place. */
  icon: SignalIconSchema,

  /** Whoever makes one, once somebody has checked a catalogue. */
  vendor: z.string().min(1).nullable().default(null),
  article: z.string().min(1).nullable().default(null),

  source: z.string().min(1),
  verified: z.boolean().default(false),
});

export type SignalIcon = z.infer<typeof SignalIconSchema>;
export type SignalKind = z.infer<typeof SignalKindSchema>;
export type AspectColour = z.infer<typeof AspectColourSchema>;
export type SignalAspect = z.infer<typeof SignalAspectSchema>;
export type Signal = z.infer<typeof SignalSchema>;

/** What a newly placed signal shows: the first aspect, which is always the most restrictive. */
export function defaultAspect(signal: Signal): string {
  return signal.aspects[0]?.id ?? "";
}

export function aspectOf(signal: Signal, id: string): SignalAspect | undefined {
  return signal.aspects.find((aspect) => aspect.id === id);
}

/**
 * Every lamp the signal can light, once each, in the order it first shows them.
 *
 * This is what the library icon draws: the head as the manufacturer prints it,
 * with all its lamps, rather than one aspect it happens to be set to. A plan
 * does not set signals - it says where they stand - so which aspect is showing
 * is not a fact a layout has to hold.
 */
export function lamps(signal: Signal): AspectColour[] {
  const seen: AspectColour[] = [];
  for (const aspect of signal.aspects) {
    for (const colour of aspect.colours) if (!seen.includes(colour)) seen.push(colour);
  }
  return seen;
}
