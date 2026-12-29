import type { Layout } from "../layout/model.js";
import type { PieceLookup } from "../layout/query.js";
import type { CatenaryLookup } from "../layout/wire.js";
import type { TrackSystem } from "../library/schema.js";
import type { Signal } from "../library/signal.js";
import { checkCatenaryWire } from "./catenary-wire.js";
import { checkClosure } from "./closure.js";
import { checkDuplicateAddresses } from "./duplicate-address.js";
import { checkFlexTrack } from "./flex-track.js";
import { checkGradients } from "./gradient.js";
import { checkMinimumRadius } from "./minimum-radius.js";
import { checkOffBoard } from "./off-board.js";
import { checkOverlaps } from "./overlap.js";
import { checkReverseCurves } from "./reverse-curve.js";
import { checkReverseLoops } from "./reverse-loop.js";
import { checkSignalClearance } from "./signal-clearance.js";
import { checkStrainedJoints } from "./strained-joint.js";
import { checkSystemJoints } from "./system-joint.js";
import {
  type CheckContext,
  type CheckOptions,
  DEFAULT_CHECK_OPTIONS,
  type Finding,
  type Rule,
} from "./types.js";
import { checkUnmountedSignals } from "./unmounted-signal.js";

export type { CheckOptions, Finding };
export { DEFAULT_CHECK_OPTIONS };

/**
 * Every rule, in the order their findings read best: what will not work, then
 * what will work but bite, then what is merely worth knowing.
 */
const RULES: Rule[] = [
  checkOverlaps,
  checkFlexTrack,
  checkOffBoard,
  checkSystemJoints,
  checkStrainedJoints,
  checkMinimumRadius,
  checkReverseCurves,
  checkSignalClearance,
  checkUnmountedSignals,
  checkCatenaryWire,
  checkDuplicateAddresses,
  checkGradients,
  checkClosure,
  checkReverseLoops,
];

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 } as const;

export interface CheckResult {
  readonly findings: Finding[];
  readonly errors: number;
  readonly warnings: number;
}

export interface CheckInputs {
  readonly system?: TrackSystem | null;
  readonly signals?: (definitionId: string) => Signal | undefined;
  readonly catenary?: CatenaryLookup;
  readonly options?: Partial<CheckOptions>;
}

export function runChecks(
  layout: Layout,
  lookup: PieceLookup,
  inputs: CheckInputs = {},
): CheckResult {
  const context: CheckContext = {
    layout,
    lookup,
    signals: inputs.signals ?? (() => undefined),
    catenary: inputs.catenary ?? (() => undefined),
    system: inputs.system ?? null,
    options: { ...DEFAULT_CHECK_OPTIONS, ...inputs.options },
  };

  const findings = RULES.flatMap((rule) => rule(context)).sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity],
  );

  return {
    findings,
    errors: findings.filter((finding) => finding.severity === "error").length,
    warnings: findings.filter((finding) => finding.severity === "warning").length,
  };
}
