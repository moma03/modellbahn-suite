import type { Vec } from "../geometry/vec.js";
import type { Layout, PortRef } from "../layout/model.js";
import type { PieceLookup } from "../layout/query.js";
import type { CatenaryLookup } from "../layout/wire.js";
import type { TrackSystem } from "../library/schema.js";
import type { Signal } from "../library/signal.js";

/**
 * What the checks report.
 *
 * A finding names the pieces involved so the editor can light them up, and
 * carries a point to take the view to. Severity is about consequence, not
 * confidence: an error is track that will not work, a warning is track that will
 * work but bite, and a note is something worth knowing about.
 */
export interface Finding {
  readonly rule: string;
  readonly severity: "error" | "warning" | "info";
  readonly message: string;
  readonly pieces: readonly string[];
  readonly ports?: readonly PortRef[];
  /** Where to look, in world millimetres. */
  readonly at?: Vec;
}

export interface CheckOptions {
  /**
   * Tightest curve the stock will take. Märklin mark a minimum radius on their
   * longer coaches; R1 is what a starter set gives you, so it is the default.
   */
  readonly minRadiusMm: number;
  /**
   * Straight needed between curves bending opposite ways. Without one, a long
   * coach is pulled one way at the front and the other at the back on the same
   * joint, which is what actually lifts wheels off the rail.
   */
  readonly minStraightBetweenCurvesMm: number;
  /** Steepest climb worth attempting, in percent. */
  readonly maxGradientPercent: number;
  /**
   * How far apart two ends may be and still count as a gap worth reporting -
   * provided they are also pointing at each other.
   *
   * Generous on purpose. A missing R1 curve leaves its ends 186 mm apart, so
   * anything tight would miss the commonest case of all; and since the ends must
   * face one another to count, two a metre apart and aimed at each other really
   * are an unfinished connection rather than a coincidence. The solver reaches
   * about two metres, so this stays well inside what can actually be offered.
   */
  readonly nearMissMm: number;
}

export const DEFAULT_CHECK_OPTIONS: CheckOptions = {
  minRadiusMm: 360,
  minStraightBetweenCurvesMm: 60,
  maxGradientPercent: 3,
  nearMissMm: 1000,
};

export interface CheckContext {
  readonly layout: Layout;
  readonly lookup: PieceLookup;
  readonly signals: (definitionId: string) => Signal | undefined;
  /** The overhead-line library, for the rules that have to know what a wire is. */
  readonly catenary: CatenaryLookup;
  /** The system the layout is built from, where all its pieces agree on one. */
  readonly system: TrackSystem | null;
  readonly options: CheckOptions;
}

export type Rule = (context: CheckContext) => Finding[];
