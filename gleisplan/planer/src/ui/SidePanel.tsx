import { X } from "lucide-react";
import { type ReactNode, useState } from "react";
import type { Mode } from "@/app/workspace";
import { useWorkspace } from "@/app/workspace";
import { modeSpec } from "./modes";
import { AddressPanel } from "./panels/AddressPanel";
import { BoardPanel } from "./panels/BoardPanel";
import { CatenaryPanel } from "./panels/CatenaryPanel";
import { FilePanel } from "./panels/FilePanel";
import { PartsPanel } from "./panels/PartsPanel";
import { PiecePalette } from "./panels/PiecePalette";
import { SettingsPanel } from "./panels/SettingsPanel";
import { SignalPanel } from "./panels/SignalPanel";
import { VehiclePanel } from "./panels/VehiclePanel";

/**
 * The panel that follows the mode: the track library, the signals, the wiring,
 * the test train, the file.
 *
 * It floats over the board rather than pushing it aside, because the plan is the
 * thing being worked on and it should not jump sideways every time a panel opens.
 * Closing it leaves the mode alone - the mode button brings it straight back.
 */

interface Tab {
  readonly id: string;
  readonly label: string;
  readonly render: () => ReactNode;
}

const TABS: Record<Mode, Tab[]> = {
  // The board is its own job, and the first one: everything else is laid on it.
  // It is a page rather than a tab because what goes here is growing - a plate
  // today, a shape you draw yourself before long.
  board: [{ id: "board", label: "Baseboard", render: () => <BoardPanel /> }],
  track: [{ id: "library", label: "Track library", render: () => <PiecePalette /> }],
  signals: [{ id: "signals", label: "Signals", render: () => <SignalPanel /> }],
  catenary: [{ id: "catenary", label: "Overhead line", render: () => <CatenaryPanel /> }],
  digital: [{ id: "digital", label: "Addresses", render: () => <AddressPanel /> }],
  test: [{ id: "test", label: "Test vehicle", render: () => <VehiclePanel /> }],
  files: [
    { id: "file", label: "File", render: () => <FilePanel /> },
    { id: "parts", label: "Parts", render: () => <PartsPanel /> },
  ],
  settings: [{ id: "settings", label: "Settings", render: () => <SettingsPanel /> }],
};

/**
 * Width the panel takes off the left of the board, in pixels: its own width plus
 * the gap either side. The editor frames plans in what is left.
 */
export const PANEL_INSET = 352;

export function SidePanel() {
  const mode = useWorkspace((state) => state.mode);
  const open = useWorkspace((state) => state.panelOpen);

  if (!open) return null;

  // Keyed on the mode so each one opens on its first tab rather than remembering
  // a tab from a job you have since left.
  return <Panel key={mode} mode={mode} />;
}

function Panel({ mode }: { mode: Mode }) {
  const setPanelOpen = useWorkspace((state) => state.setPanelOpen);
  const spec = modeSpec(mode);
  const tabs = TABS[mode];
  const [tabId, setTabId] = useState(tabs[0]?.id);

  const current = tabs.find((tab) => tab.id === tabId) ?? tabs[0];
  const Icon = spec.icon;

  return (
    <aside className="chrome-panel absolute bottom-16 left-[max(1rem,env(safe-area-inset-left))] top-20 z-20 flex w-80 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white/95 shadow-xl backdrop-blur">
      <header className="flex items-center gap-2.5 px-4 py-3">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
          <Icon size={17} />
        </span>
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-900">
          {spec.title}
        </h2>
        <button
          type="button"
          aria-label="Close the panel"
          title="Close the panel"
          onClick={() => setPanelOpen(false)}
          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-900"
        >
          <X size={16} />
        </button>
      </header>

      {tabs.length > 1 && (
        <div className="flex gap-1 px-3 pb-2" role="tablist" aria-label={spec.title}>
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={tab.id === current?.id}
              onClick={() => setTabId(tab.id)}
              className={`flex-1 rounded-lg px-3 py-1.5 text-xs transition ${
                tab.id === current?.id
                  ? "bg-sky-50 font-medium text-sky-700"
                  : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto border-t border-slate-100">
        {current?.render()}
      </div>
    </aside>
  );
}
