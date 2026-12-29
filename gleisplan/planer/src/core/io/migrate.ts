import { FORMAT_VERSION } from "./format.js";

/**
 * Brings an older file up to the current shape before it is parsed.
 *
 * There is nothing to do yet - version 1 is the first - but the hook exists from
 * the start so that the day the format changes, old plans keep opening. A
 * planner people keep files in for years cannot afford to add this later.
 */
export function migrate(raw: unknown): unknown {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("Not a layout file: expected a JSON object.");
  }

  const version = (raw as { formatVersion?: unknown }).formatVersion;
  if (typeof version !== "number") {
    throw new Error("Not a layout file: no formatVersion.");
  }
  if (version > FORMAT_VERSION) {
    throw new Error(
      `This file was written by a newer version (format ${version}, this build reads ${FORMAT_VERSION}).`,
    );
  }

  // Migrations chain here, oldest first.
  let file = raw as Record<string, unknown>;
  if (version < 2) file = toVersion2(file) as Record<string, unknown>;
  if (version < 3) file = toVersion3(file);
  if (version < 4) file = toVersion4(file);
  if (version < 5) file = toVersion5(file);
  if (version < 6) file = toVersion6(file);
  if (version < 7) file = toVersion7(file);
  return file;
}

/** Version 6 to 7: drawings and pictures may lie under the plan. */
function toVersion7(raw: Record<string, unknown>): Record<string, unknown> {
  return { ...raw, formatVersion: 7, underlays: raw.underlays ?? [] };
}

/**
 * Version 5 to 6: track may be flexible.
 *
 * Nothing to carry forward - no older file holds a bent piece - but the version
 * moves so that a build without flex track says so plainly rather than opening
 * the plan and drawing every carefully bent curve as the straight length it came
 * out of the packet as.
 */
function toVersion6(raw: Record<string, unknown>): Record<string, unknown> {
  return { ...raw, formatVersion: 6 };
}

/**
 * Version 4 to 5: plans gain the overhead line.
 *
 * Nothing to carry forward - no older file has any wire in it - but the version
 * moves so that a build without catenary says so plainly when handed a plan that
 * has some, rather than opening it and quietly leaving the wire off the drawing
 * and out of the parts list.
 */
function toVersion5(raw: Record<string, unknown>): Record<string, unknown> {
  return { ...raw, formatVersion: 5, wires: raw.wires ?? [] };
}

/**
 * Version 3 to 4: the baseboard becomes the shapes it is made of.
 *
 * An older file holds one polygon, which is exactly the drawn-by-hand case the
 * new model still has - so it arrives as a board of one such part, editable
 * corner by corner like anything drawn since.
 */
function toVersion4(raw: Record<string, unknown>): Record<string, unknown> {
  const board = raw.board;
  const shape =
    typeof board === "object" && board !== null ? (board as { shape?: unknown }).shape : undefined;

  return {
    ...raw,
    formatVersion: 4,
    board: Array.isArray(shape) ? { parts: [{ kind: "polygon", points: shape }] } : (board ?? null),
  };
}

/**
 * Version 2 to 3: signals gain a position of their own, for the ones standing
 * beside no track.
 *
 * Everything in an older file is mounted to a piece by definition, so this only
 * has to say so - but saying so is what stops the reader from having to guess
 * later whether a missing field means "mounted" or "nobody wrote it down".
 */
function toVersion3(raw: Record<string, unknown>): Record<string, unknown> {
  const accessories = Array.isArray(raw.accessories) ? raw.accessories : [];

  return {
    ...raw,
    formatVersion: 3,
    accessories: accessories.map((entry) =>
      typeof entry === "object" && entry !== null ? { at: null, ...entry } : entry,
    ),
  };
}

/**
 * Version 1 to 2: a signal's one `address` becomes a list, and the aspect it was
 * left showing is dropped.
 *
 * Planning says where signals stand, not what they are displaying, so the aspect
 * was a setting with nothing to set. The address had to grow because a signal
 * with more than two aspects is wired to more than one decoder output, and a
 * plan that could hold only the first would be wrong about exactly the signals
 * that take the most work to wire.
 */
function toVersion2(raw: Record<string, unknown>): unknown {
  const accessories = Array.isArray(raw.accessories) ? raw.accessories : [];

  return {
    ...raw,
    formatVersion: 2,
    accessories: accessories.map((entry) => {
      if (typeof entry !== "object" || entry === null) return entry;

      const { address, aspect: _aspect, ...rest } = entry as Record<string, unknown>;

      return {
        ...rest,
        addresses: typeof address === "number" ? [address] : [],
      };
    }),
  };
}
