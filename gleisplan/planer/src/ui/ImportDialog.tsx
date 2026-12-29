import { useMemo, useState } from "react";
import { closeImport, startUnderlayTool, useImport } from "@/app/import";
import { library } from "@/app/library-source";
import { useEditor } from "@/app/store";
import type { ImportResult } from "@/core/io/importers";
import { importUnderlay } from "@/core/io/importers/apply";
import { MATCH_TOLERANCE, type MatchResult, matchTracks } from "@/core/io/importers/match";

const UNITS: readonly [string, number][] = [
  ["millimetres", 1],
  ["centimetres", 10],
  ["metres", 1000],
  ["inches", 25.4],
  ["feet", 304.8],
];

/** The preview of an import: what was recognised, before anything changes. */
export function ImportDialog() {
  const pending = useImport((state) => state.pending);
  const error = useImport((state) => state.error);
  const reading = useImport((state) => state.reading);

  if (!pending && !error && !reading) return null;

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-3">
      <div
        role="dialog"
        aria-labelledby="import-title"
        className="flex max-h-full w-full max-w-md flex-col gap-3 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600 shadow-2xl"
      >
        <h2 id="import-title" className="text-sm font-semibold text-slate-900">
          Import from another program
        </h2>
        {reading && <p>Reading the file…</p>}
        {error && (
          <>
            <p role="alert">{error}</p>
            <button type="button" onClick={closeImport} className={BUTTON}>
              Close
            </button>
          </>
        )}
        {pending && <Preview key={pending.name} name={pending.name} result={pending.result} />}
      </div>
    </div>
  );
}

const BUTTON =
  "min-h-11 flex-1 rounded-xl border border-slate-200 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40";
const FIELD = "min-h-11 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm";

/** The system most of the file's pieces are found in, or none. */
function bestSystem(result: ImportResult): string {
  let best = "";
  let most: [number, number] = [0, 0];
  for (const system of library.systems.values()) {
    const { matched } = matchTracks(result, system, library.pieces.values());
    const named = matched.filter((match) => match.by === "article").length;
    if (named > most[0] || (named === most[0] && matched.length > most[1])) {
      best = system.id;
      most = [named, matched.length];
    }
  }
  return best;
}

/** `text` once, with how often it came up. */
function tally(texts: readonly string[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const text of texts) counts.set(text, (counts.get(text) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

const nameOf = (match: MatchResult["unmatched"][number]["track"]) =>
  [match.maker, match.article, match.name].filter(Boolean).join(" ") || "Track";

function Preview({ name, result }: { name: string; result: ImportResult }) {
  const [systemId, setSystemId] = useState(() => bestSystem(result));
  const [byShape, setByShape] = useState(true);
  const [unit, setUnit] = useState(0);

  const matches = useMemo(
    () =>
      matchTracks(result, library.systems.get(systemId) ?? null, library.pieces.values(), {
        byShape,
      }),
    [result, systemId, byShape],
  );
  const named = matches.matched.filter((match) => match.by === "article").length;
  const shaped = matches.matched.filter((match) => match.by === "shape");
  const mmPerUnit = result.units === "ask" ? unit : result.mmPerUnit;
  const drawn = result.lines.length > 0 || result.picture !== null || matches.unmatched.length > 0;

  const confirm = () => {
    const editor = useEditor.getState();
    const applied = importUnderlay(
      result,
      matches,
      name,
      mmPerUnit,
      editor.layout.underlays,
      Date.now().toString(36),
    );
    editor.applyImport(matches, applied.underlay, applied.asset);
    closeImport();
    if (result.units === "picture" && applied.underlay) {
      startUnderlayTool(applied.underlay.uid, "scale");
    }
  };

  return (
    <>
      <p className="break-all text-slate-900">
        {name} <span className="text-slate-400">· {result.format}</span>
      </p>
      <ul>
        {result.found.map(({ label, count }) => (
          <li key={label}>
            {count} {label}
          </li>
        ))}
        {result.layers.length > 0 && <li>Layers: {result.layers.join(", ")}</li>}
        {result.scaleName && <li>Modelling scale: {result.scaleName}</li>}
      </ul>

      {result.tracks.length > 0 && (
        <>
          <label className="flex flex-col gap-1">
            Track system
            <select
              value={systemId}
              onChange={(event) => setSystemId(event.target.value)}
              className={FIELD}
            >
              <option value="">None – only a drawing</option>
              {[...library.systems.values()].map((system) => (
                <option key={system.id} value={system.id}>
                  {system.name.en}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={byShape}
              onChange={(event) => setByShape(event.target.checked)}
              className="h-5 w-5"
            />
            Also take pieces of the same shape ({MATCH_TOLERANCE.positionMm} mm,{" "}
            {MATCH_TOLERANCE.angleDeg}°)
          </label>
          <div>
            <p className="font-medium text-slate-900">
              {matches.matched.length} of {result.tracks.length} pieces placed: {named} by article
              number, {shaped.length} by shape
            </p>
            <List
              items={tally(shaped.map((m) => `${nameOf(m.track)} → ${m.piece.piece.article}`))}
            />
          </div>
          {matches.unmatched.length > 0 && (
            <div>
              <p className="font-medium text-slate-900">
                {matches.unmatched.length} of {result.tracks.length} pieces not known – they go into
                the background drawing
              </p>
              <List
                items={tally(matches.unmatched.map((u) => `${nameOf(u.track)}: ${u.reason}`))}
              />
            </div>
          )}
        </>
      )}

      {result.units === "ask" && (
        <label className="flex flex-col gap-1">
          The file states no unit. It is drawn in
          <select
            value={unit}
            onChange={(event) => setUnit(Number(event.target.value))}
            className={FIELD}
          >
            <option value={0}>choose…</option>
            {UNITS.map(([label, mm]) => (
              <option key={label} value={mm}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}

      {result.warnings.map((warning) => (
        <p key={warning} className="text-amber-700">
          {warning}
        </p>
      ))}

      <div className="flex shrink-0 gap-2">
        <button type="button" onClick={closeImport} className={BUTTON}>
          Cancel
        </button>
        <button
          type="button"
          onClick={confirm}
          disabled={mmPerUnit === 0 || (matches.matched.length === 0 && !drawn)}
          className="min-h-11 flex-1 rounded-xl bg-sky-500 px-3 text-sm font-medium text-white hover:bg-sky-600 disabled:opacity-40"
        >
          Import
        </button>
      </div>
    </>
  );
}

function List({ items }: { items: [string, number][] }) {
  if (items.length === 0) return null;
  return (
    <ul className="mt-1 max-h-32 overflow-y-auto">
      {items.slice(0, 50).map(([text, count]) => (
        <li key={text}>
          {count} × {text}
        </li>
      ))}
      {items.length > 50 && <li>… and {items.length - 50} more kinds</li>}
    </ul>
  );
}
