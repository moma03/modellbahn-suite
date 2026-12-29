import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

/**
 * The `.omrp` container.
 *
 * A layout is a zip rather than a bare JSON file, because a plan is going to
 * grow things that are not JSON: scenery artwork, building icons, a photo of the
 * room, a thumbnail for a file browser. Deciding that later would mean a second
 * import path and a flag day for every file already saved. Deciding it now costs
 * one dependency and nothing else.
 *
 * The layout itself still lives at `layout.json` inside, so the container is
 * inspectable with any zip tool - `unzip -p plan.omrp layout.json` is a
 * perfectly good way to read someone's plan.
 *
 * The first entry is an uncompressed `mimetype`, the trick ODF and EPUB use so
 * that `file(1)` and friends can identify the format from its first bytes rather
 * than guessing from the extension.
 */

export const MIMETYPE = "application/vnd.omrp+zip";
export const LAYOUT_ENTRY = "layout.json";
export const ASSET_PREFIX = "assets/";

export interface Archive {
  /** Parsed contents of `layout.json`, still unvalidated. */
  readonly layout: unknown;
  /**
   * Everything under `assets/`, kept as bytes.
   *
   * Nothing writes these yet. They are carried through save and reopen anyway,
   * so a file written by a later version that does use them survives a
   * round-trip through this one instead of being quietly stripped.
   */
  readonly assets: ReadonlyMap<string, Uint8Array>;
}

export function packArchive(
  layoutJson: string,
  assets: ReadonlyMap<string, Uint8Array> = new Map(),
): Uint8Array {
  const entries: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {
    // Stored, not deflated, and first: that is what makes it sniffable.
    mimetype: [strToU8(MIMETYPE), { level: 0 }],
    [LAYOUT_ENTRY]: strToU8(layoutJson),
  };

  for (const [name, bytes] of assets) {
    entries[name.startsWith(ASSET_PREFIX) ? name : `${ASSET_PREFIX}${name}`] = bytes;
  }

  return zipSync(entries);
}

export function unpackArchive(bytes: Uint8Array): Archive {
  const entries = unzipSync(bytes);

  const layoutBytes = entries[LAYOUT_ENTRY];
  if (!layoutBytes) {
    throw new Error(`Not a layout: the archive has no ${LAYOUT_ENTRY}.`);
  }

  const assets = new Map<string, Uint8Array>();
  for (const [name, content] of Object.entries(entries)) {
    if (name.startsWith(ASSET_PREFIX)) assets.set(name, content);
  }

  return { layout: JSON.parse(strFromU8(layoutBytes)), assets };
}

/** Zip files start with the local file header signature "PK\x03\x04". */
export function looksLikeZip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

/**
 * Read whatever was opened.
 *
 * Accepts a bare `layout.json` as well as a container. Costs four bytes of
 * sniffing and means plans saved before the container existed still open - a
 * reader should be forgiving even when the writer is not.
 */
export function readArchive(bytes: Uint8Array): Archive {
  if (looksLikeZip(bytes)) return unpackArchive(bytes);

  return { layout: JSON.parse(strFromU8(bytes)), assets: new Map() };
}
