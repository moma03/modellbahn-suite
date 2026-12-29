import { dxf } from "./dxf.js";
import { jmri } from "./jmri.js";
import { picture } from "./picture.js";
import { head, ImportError, type Importer, type ImportResult } from "./types.js";
import { xtc } from "./xtc.js";

export * from "./types.js";

const IMPORTERS: readonly Importer[] = [xtc, jmri, picture, dxf];

/** Formats only their own program reads, and what to export from it instead. */
const CLOSED: readonly [RegExp, string][] = [
  [
    /\.(tra|wtp)$/i,
    "WinTrack files cannot be read here: in WinTrack, export the plan as DXF and import that.",
  ],
  [
    /\.any$/i,
    "AnyRail files cannot be read here: in AnyRail, export to JMRI (XML) and import that.",
  ],
  [
    /\.scarm$/i,
    "SCARM files cannot be read here: in SCARM, export the plan as a picture (PNG) and import that.",
  ],
];

/** Read a file from another planning program, recognised by its content. */
export function readImport(name: string, bytes: Uint8Array): ImportResult {
  for (const [extension, advice] of CLOSED) {
    if (extension.test(name)) throw new ImportError(advice);
  }
  if (head(bytes, 2) === "PK" && /\.omrp$/i.test(name)) {
    throw new ImportError("This is a plan of this planner: use “Open a layout”.");
  }
  const importer = IMPORTERS.find((candidate) => candidate.recognise(name, bytes));
  if (!importer) {
    throw new ImportError(
      "This file is not recognised. Supported: XTrackCAD (.xtc), JMRI Layout Editor (XML), DXF, PNG, JPEG and SVG.",
    );
  }
  try {
    return importer.read(name, bytes);
  } catch (error) {
    if (error instanceof ImportError) throw error;
    throw new ImportError("This file is broken and could not be read.");
  }
}
