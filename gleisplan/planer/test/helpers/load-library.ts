import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildLibrary, type Library, type RawFile } from "../../src/core/library/loader.js";

const LIBRARY_ROOT = join(process.cwd(), "library");

function readJsonFiles(dir: string): RawFile[] {
  const files: RawFile[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const path = join(entry.parentPath, entry.name);
    files.push({ path, data: JSON.parse(readFileSync(path, "utf8")) });
  }
  return files;
}

/** Reads the same on-disk library the browser build globs in. */
export function loadLibraryFromDisk(): Library {
  return buildLibrary(
    readJsonFiles(join(LIBRARY_ROOT, "track")),
    readJsonFiles(join(LIBRARY_ROOT, "systems")),
    readJsonFiles(join(LIBRARY_ROOT, "signals")),
    readJsonFiles(join(LIBRARY_ROOT, "catenary")),
  );
}
