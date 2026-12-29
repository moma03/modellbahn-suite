import type { ZodError, ZodType } from "zod";
import { type CatenaryPart, CatenarySchema } from "./catenary.js";
import type { DerivedPiece } from "./derive.js";
import {
  type TrackPiece,
  TrackPieceSchema,
  type TrackSystem,
  TrackSystemBundleSchema,
  TrackSystemSchema,
} from "./schema.js";
import { type Signal, SignalSchema } from "./signal.js";
import { type Diagnostic, validatePiece } from "./validate.js";

/**
 * Turns raw parsed JSON into a validated library.
 *
 * Deliberately takes the files as data rather than reading them: the browser app
 * supplies them through Vite's glob import and the tests read them from disk, and
 * neither concern belongs in `core`.
 */

export interface RawFile {
  /** Used to locate the problem when a file fails to parse. */
  readonly path: string;
  readonly data: unknown;
}

export interface Library {
  readonly systems: ReadonlyMap<string, TrackSystem>;
  readonly pieces: ReadonlyMap<string, DerivedPiece>;
  readonly signals: ReadonlyMap<string, Signal>;
  /** Overhead line, by catalogue article: masts, spans and contact wire. */
  readonly catenary: ReadonlyMap<string, CatenaryPart>;
  readonly diagnostics: readonly Diagnostic[];
}

export function buildLibrary(
  pieceFiles: readonly RawFile[],
  systemFiles: readonly RawFile[],
  signalFiles: readonly RawFile[] = [],
  catenaryFiles: readonly RawFile[] = [],
): Library {
  const diagnostics: Diagnostic[] = [];
  const systems = new Map<string, TrackSystem>();
  const pieces = new Map<string, DerivedPiece>();
  const signals = new Map<string, Signal>();
  const catenary = new Map<string, CatenaryPart>();

  const addSystem = (system: TrackSystem, path: string): void => {
    if (systems.has(system.id)) {
      diagnostics.push(error(path, "duplicate-system", `duplicate system id "${system.id}"`));
      return;
    }
    systems.set(system.id, system);
  };

  for (const file of systemFiles) {
    const system = parseFile(TrackSystemSchema, file, diagnostics);
    if (system) addSystem(system, file.path);
  }

  // A file may be a whole system rather than a single piece. Systems are taken
  // from those first, so the pieces in them are never checked against a library
  // that has not read their own system yet.
  const loose: { file: RawFile; piece: TrackPiece }[] = [];

  for (const file of pieceFiles) {
    if (isBundle(file.data)) {
      const bundle = parseFile(TrackSystemBundleSchema, file, diagnostics);
      if (!bundle) continue;

      addSystem(bundle.system, file.path);
      for (const piece of bundle.pieces) loose.push({ file, piece });
      continue;
    }

    const piece = parseFile(TrackPieceSchema, file, diagnostics);
    if (piece) loose.push({ file, piece });
  }

  for (const { file, piece } of loose) {
    if (pieces.has(piece.id)) {
      diagnostics.push(error(file.path, "duplicate-piece", `duplicate piece id "${piece.id}"`));
      continue;
    }
    if (!systems.has(piece.system)) {
      diagnostics.push(
        error(piece.id, "unknown-system", `references unknown system "${piece.system}"`),
      );
    }

    const { derived, diagnostics: pieceDiagnostics } = validatePiece(piece);
    diagnostics.push(...pieceDiagnostics);
    pieces.set(piece.id, derived);
  }

  for (const file of signalFiles) {
    const signal = parseFile(SignalSchema, file, diagnostics);
    if (!signal) continue;

    if (signals.has(signal.id)) {
      diagnostics.push(error(file.path, "duplicate-signal", `duplicate signal id "${signal.id}"`));
      continue;
    }
    // Aspects are addressed by id, so two of a name would make one unreachable.
    const ids = new Set(signal.aspects.map((aspect) => aspect.id));
    if (ids.size !== signal.aspects.length) {
      diagnostics.push(error(signal.id, "duplicate-aspect", "declares the same aspect twice"));
    }
    signals.set(signal.id, signal);
  }

  for (const file of catenaryFiles) {
    const part = parseFile(CatenarySchema, file, diagnostics);
    if (!part) continue;

    if (catenary.has(part.id)) {
      diagnostics.push(error(file.path, "duplicate-catenary", `duplicate id "${part.id}"`));
      continue;
    }
    catenary.set(part.id, part);
  }

  diagnostics.push(...checkMirrorPairs(pieces));

  return { systems, pieces, signals, catenary, diagnostics };
}

/** A bundle names its system as an object; a single piece names it as a string. */
function isBundle(data: unknown): boolean {
  return (
    typeof data === "object" &&
    data !== null &&
    typeof (data as { system?: unknown }).system === "object"
  );
}

/**
 * Handedness has to agree from both sides, or flipping a piece becomes a
 * one-way trip. Checked here rather than per file because it spans two.
 */
function checkMirrorPairs(pieces: ReadonlyMap<string, DerivedPiece>): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];

  for (const [id, { piece }] of pieces) {
    const mirrorId = piece.mirror;
    if (!mirrorId) continue;

    const counterpart = pieces.get(mirrorId);
    if (!counterpart) {
      diagnostics.push(error(id, "mirror-missing", `mirror "${mirrorId}" is not in the library`));
      continue;
    }
    if (counterpart.piece.mirror !== id) {
      diagnostics.push(
        error(id, "mirror-asymmetric", `mirror "${mirrorId}" does not name "${id}" back`),
      );
    }
  }
  return diagnostics;
}

export function hasErrors(diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.some((diagnostic) => diagnostic.severity === "error");
}

export function formatDiagnostics(diagnostics: readonly Diagnostic[]): string {
  return diagnostics
    .map((d) => `  [${d.severity}] ${d.pieceId} (${d.code}): ${d.message}`)
    .join("\n");
}

function parseFile<T>(schema: ZodType<T>, file: RawFile, diagnostics: Diagnostic[]): T | null {
  const result = schema.safeParse(file.data);
  if (result.success) return result.data;

  diagnostics.push(error(file.path, "schema", formatZodError(result.error)));
  return null;
}

function formatZodError(zodError: ZodError): string {
  return zodError.issues
    .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
    .join("; ");
}

function error(pieceId: string, code: string, message: string): Diagnostic {
  return { severity: "error", code, message, pieceId };
}
