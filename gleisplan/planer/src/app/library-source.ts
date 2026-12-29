import type { LinesideItem } from "@/core/layout/accessory";
import { type CatenaryPart, catenaryOffsetMm } from "@/core/library/catenary";
import type { DerivedPiece } from "@/core/library/derive";
import { buildLibrary, type Library, type RawFile } from "@/core/library/loader";
import type { Signal } from "@/core/library/signal";
import { type Vehicle, VehicleSchema } from "@/core/sim/vehicle";

/**
 * Binds the on-disk library to the browser build.
 *
 * `core` stays free of build-tool specifics: it takes files as data. This module
 * is the only place that knows they arrive through Vite's glob import, and the
 * tests read the very same files from disk instead.
 */

const pieceModules = import.meta.glob("../../library/track/**/*.json", { eager: true });
const systemModules = import.meta.glob("../../library/systems/*.json", { eager: true });
const vehicleModules = import.meta.glob("../../library/vehicles/*.json", { eager: true });
const signalModules = import.meta.glob("../../library/signals/**/*.json", { eager: true });
const catenaryModules = import.meta.glob("../../library/catenary/**/*.json", { eager: true });
/**
 * The signal drawings, as files rather than code.
 *
 * A signal's look is data like the rest of it: editing an SVG in whatever draws
 * SVGs changes how the planner shows that signal, with nothing to rebuild and no
 * component to go and find.
 */
const iconModules = import.meta.glob("../../library/signals/**/*.svg", {
  eager: true,
  query: "?url",
  import: "default",
});
const catenaryIconModules = import.meta.glob("../../library/catenary/**/*.svg", {
  eager: true,
  query: "?url",
  import: "default",
});

function toRawFiles(modules: Record<string, unknown>): RawFile[] {
  return Object.entries(modules).map(([path, module]) => ({
    path,
    data: (module as { default: unknown }).default,
  }));
}

export const library: Library = buildLibrary(
  toRawFiles(pieceModules),
  toRawFiles(systemModules),
  toRawFiles(signalModules),
  toRawFiles(catenaryModules),
);

/** Rolling stock available to the simulator, in the order the files are found. */
export const vehicles: Vehicle[] = toRawFiles(vehicleModules).flatMap((file) => {
  const parsed = VehicleSchema.safeParse(file.data);
  return parsed.success ? [parsed.data] : [];
});

/**
 * Definitions carried by the file currently open.
 *
 * A saved layout embeds the pieces it uses, and those win over the shipped
 * library: a plan must keep drawing as it was drawn, even if the library entry
 * has since been corrected. Without this, opening an old file would silently
 * redraw it with today's geometry.
 */
let documentDefinitions: ReadonlyMap<string, DerivedPiece> = new Map();
let documentSignals: ReadonlyMap<string, Signal> = new Map();

export function setDocumentDefinitions(
  definitions: ReadonlyMap<string, DerivedPiece>,
  signals: ReadonlyMap<string, Signal> = new Map(),
): void {
  documentDefinitions = definitions;
  documentSignals = signals;
}

/** The `PieceLookup` the layout operations expect: document first, then library. */
export const lookupPiece = (definitionId: string): DerivedPiece | undefined =>
  documentDefinitions.get(definitionId) ?? library.pieces.get(definitionId);

/**
 * The same for signals - except that only the geometry comes from the file.
 *
 * Where a signal stands (height, offset, base) is geometry and stays as the
 * file has it. Its drawing, name and aspects are what the signal is: when the
 * library knows the same signal, those come from the library, so a plan never
 * shows a signal differently from the list it was picked from just because the
 * entry has been improved since the plan was saved.
 */
export const lookupSignal = (definitionId: string): Signal | undefined => {
  const saved = documentSignals.get(definitionId);
  const shipped = library.signals.get(definitionId);
  if (!saved) return shipped;
  if (!shipped) return saved;
  return { ...shipped, heightMm: saved.heightMm, offsetMm: saved.offsetMm, baseWidthMm: saved.baseWidthMm };
};

/** Icon paths in a definition are relative to this folder. */
const ICON_ROOT = "../../library/signals/";

const iconUrls = new Map(
  Object.entries(iconModules).map(([path, url]) => [path.slice(ICON_ROOT.length), url as string]),
);

/** Which drawing of a signal to use: the thing itself, or the panel symbol. */
export type IconStyle = "signal" | "schematic";

/**
 * Where to find a signal's drawing, or `undefined` when the library names none.
 *
 * Falls back to the other style rather than to nothing: a definition that only
 * carries one drawing is better shown in the wrong style than not at all.
 */
export function signalIconUrl(signal: Signal, style: IconStyle): string | undefined {
  const other = style === "signal" ? "schematic" : "signal";
  const name = signal.icon[style] ?? signal.icon[other];
  return name ? iconUrls.get(name) : undefined;
}

/** Signals offered in the palette, in the order they read best. */
export const signalChoices: Signal[] = [...library.signals.values()].sort((a, b) =>
  a.id.localeCompare(b.id),
);

const CATENARY_ROOT = "../../library/catenary/";

const catenaryIconUrls = new Map(
  Object.entries(catenaryIconModules).map(([path, url]) => [
    path.slice(CATENARY_ROOT.length),
    url as string,
  ]),
);

/** Overhead line, by catalogue article - which is how catenary is bought. */
export const catenaryChoices: CatenaryPart[] = [...library.catenary.values()].sort(
  (a, b) => a.vendor.localeCompare(b.vendor) || a.article.localeCompare(b.article),
);

export const lookupCatenary = (definitionId: string): CatenaryPart | undefined =>
  library.catenary.get(definitionId);

export function catenaryIconUrl(part: CatenaryPart): string | undefined {
  return part.icon ? catenaryIconUrls.get(part.icon) : undefined;
}

/**
 * The drawing to put on the plan: the view from above.
 *
 * A plan is a view from above, so a mast on one is its footprint beside the
 * rail rather than a picture of it standing up. The catalogue drawing stands in
 * where an article names no top view - better the wrong angle than a blank.
 */
export function catenaryTopIconUrl(part: CatenaryPart): string | undefined {
  const name = part.topIcon ?? part.icon;
  return name ? catenaryIconUrls.get(name) : undefined;
}

/**
 * Anything that stands beside the track, whichever library it came from.
 *
 * A signal and a catenary mast are the same thing to the plan: something with a
 * name, standing a stated distance from the middle of the road it belongs to.
 * The article number comes along because the other question asked of all of them
 * is what it costs to buy, and that is asked by number.
 */
export function lookupLineside(
  definitionId: string,
): (LinesideItem & { name: string; article: string | null }) | undefined {
  const signal = lookupSignal(definitionId);
  if (signal) return { name: signal.name.en, article: signal.article, offsetMm: signal.offsetMm };

  const part = lookupCatenary(definitionId);
  return part
    ? { name: part.name.en, article: part.article, offsetMm: catenaryOffsetMm(part) }
    : undefined;
}
