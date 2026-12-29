import { pathEnd } from "../geometry/path.js";
import { type PoseTolerance, poseGap } from "../geometry/pose.js";
import { type DerivedPiece, derivePorts, entryPose } from "./derive.js";
import type { PortPose, TrackPiece } from "./schema.js";

/**
 * Semantic and geometric validation of a library entry.
 *
 * Separate from the Zod schemas on purpose: none of these rules are expressible
 * in JSON Schema, and keeping them here means the geometric assertions sit next
 * to the structural ones instead of being split across two layers.
 */

export type Severity = "error" | "warning";

export interface Diagnostic {
  readonly severity: Severity;
  readonly code: string;
  readonly message: string;
  readonly pieceId: string;
}

/**
 * Paths within one piece are generated from the same numbers, so agreement
 * should be near-exact. Anything looser is a real modelling mistake.
 */
const INTERNAL_TOLERANCE: PoseTolerance = { position: 0.01, angle: 0.01 };

/** Catalog figures are rounded to a tenth of a millimetre, so allow more slack. */
const CATALOG_TOLERANCE: PoseTolerance = { position: 0.5, angle: 0.5 };

export function validatePiece(piece: TrackPiece): {
  derived: DerivedPiece;
  diagnostics: Diagnostic[];
} {
  const diagnostics: Diagnostic[] = [];
  const report = (severity: Severity, code: string, message: string) =>
    diagnostics.push({ severity, code, message, pieceId: piece.id });

  if (piece.id !== `${piece.system}/${piece.article}`) {
    report("error", "id-mismatch", `id should be "${piece.system}/${piece.article}"`);
  }

  for (const path of piece.paths) {
    if (path.from === path.to) {
      report("error", "self-loop", `path starts and ends at port "${path.from}"`);
    }
  }

  checkStates(piece, report);

  const { ports, unresolved } = derivePorts(piece);
  for (const name of unresolved) {
    report(
      "error",
      "unreachable-port",
      `port "${name}" is not reachable from origin "${piece.origin}"`,
    );
  }

  if (!piece.paths.some((path) => path.from === piece.origin || path.to === piece.origin)) {
    report("error", "origin-unused", `origin "${piece.origin}" is not used by any path`);
  }

  checkPathConsistency(piece, ports, report);
  checkAssertedPorts(piece, ports, report);

  return { derived: { piece, ports }, diagnostics };
}

type Report = (severity: Severity, code: string, message: string) => void;

function checkStates(piece: TrackPiece, report: Report): void {
  const states = piece.states;
  const usedStates = new Set(
    piece.paths.map((path) => path.state).filter((state): state is string => state !== null),
  );

  if (states === null) {
    if (usedStates.size > 0) {
      report(
        "error",
        "state-undeclared",
        `paths reference states [${[...usedStates].join(", ")}] but "states" is null`,
      );
    }
    if (piece.defaultState !== null) {
      report("error", "default-state-undeclared", `defaultState set but "states" is null`);
    }
    if (piece.kind === "turnout" || piece.kind === "slip") {
      report("error", "states-required", `a ${piece.kind} must declare its states`);
    }
    return;
  }

  for (const state of usedStates) {
    if (!states.includes(state)) {
      report("error", "unknown-state", `path state "${state}" is not in "states"`);
    }
  }
  for (const state of states) {
    if (!usedStates.has(state)) {
      report("warning", "unused-state", `state "${state}" is never used by a path`);
    }
  }
  if (piece.defaultState === null) {
    report("error", "default-state-missing", `"states" declared but defaultState is null`);
  } else if (!states.includes(piece.defaultState)) {
    report(
      "error",
      "unknown-default-state",
      `defaultState "${piece.defaultState}" is not in "states"`,
    );
  }
}

/**
 * Walk every path and confirm it lands on its declared port.
 *
 * For a path that derived its own endpoint this is trivially true. For any
 * *redundant* path - the second diagonal of a crossing, the fourth route of a
 * double slip - both ends were already fixed by other paths, so this is a real
 * constraint and catches a mistyped radius immediately.
 */
function checkPathConsistency(
  piece: TrackPiece,
  ports: Record<string, PortPose>,
  report: Report,
): void {
  for (const path of piece.paths) {
    const from = ports[path.from];
    const to = ports[path.to];
    if (!from || !to) continue;

    const exit = pathEnd(entryPose(from), path.segments);
    const gap = poseGap(exit, { x: to.x, y: to.y, angle: to.angle });

    if (gap.position > INTERNAL_TOLERANCE.position || gap.angle > INTERNAL_TOLERANCE.angle) {
      report(
        "error",
        "path-inconsistent",
        `path ${path.from}->${path.to} misses port "${path.to}" by ` +
          `${gap.position.toFixed(3)} mm / ${gap.angle.toFixed(3)}°`,
      );
    }
  }
}

function checkAssertedPorts(
  piece: TrackPiece,
  ports: Record<string, PortPose>,
  report: Report,
): void {
  for (const [name, expected] of Object.entries(piece.assertPorts ?? {})) {
    const actual = ports[name];
    if (!actual) {
      report("error", "assert-unknown-port", `assertPorts names unknown port "${name}"`);
      continue;
    }

    const gap = poseGap(actual, expected);
    if (gap.position > CATALOG_TOLERANCE.position || gap.angle > CATALOG_TOLERANCE.angle) {
      report(
        "error",
        "assert-port-mismatch",
        `port "${name}" derives to (${actual.x.toFixed(2)}, ${actual.y.toFixed(2)}) @ ${actual.angle.toFixed(2)}° ` +
          `but catalog says (${expected.x}, ${expected.y}) @ ${expected.angle}° ` +
          `- off by ${gap.position.toFixed(2)} mm / ${gap.angle.toFixed(2)}°`,
      );
    }
  }
}
