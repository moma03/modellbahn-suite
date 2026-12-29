import { Check, CircleHelp, Pencil, Redo2, Undo2 } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useController } from "@/app/controller";
import { useEditor } from "@/app/store";
import { useWorkspace } from "@/app/workspace";
import { BackToStellwerk, SuiteCorner } from "./ControllerUi";
import { MODES, type ModeSpec, SETTINGS_MODE } from "./modes";

/**
 * The chrome along the top, floating over the board in three clusters: what the
 * plan is called, which job you are doing, and the things that apply whatever
 * job it is.
 *
 * Three cards rather than one bar because the board runs under all of it. A
 * full-width strip would cut the window in half and take a strip of plan with
 * it; this way the drawing is one surface with the tools resting on top.
 */
export function TopBar() {
  const undo = useEditor((state) => state.undo);
  const redo = useEditor((state) => state.redo);
  const canUndo = useEditor((state) => state.past.length > 0);
  const canRedo = useEditor((state) => state.future.length > 0);
  const toggleShortcuts = useEditor((state) => state.toggleShortcuts);

  return (
    <>
      <div className="chrome-name absolute left-[max(1rem,env(safe-area-inset-left))] top-[max(1rem,env(safe-area-inset-top))] z-30 max-w-64">
        <Card>
          <div className="flex items-center gap-1">
            <BackToStellwerk />
            <DocumentName />
          </div>
        </Card>
      </div>

      <nav
        aria-label="Editing mode"
        className="chrome-modes absolute left-1/2 top-4 z-30 -translate-x-1/2"
      >
        <Card>
          <div className="chrome-mode-row flex items-center gap-1">
            {MODES.map((mode) => (
              <ModeButton key={mode.id} spec={mode} />
            ))}
            <span className="mx-1 h-8 w-px bg-slate-200" aria-hidden="true" />
            <ModeButton spec={SETTINGS_MODE} />
          </div>
        </Card>
      </nav>

      <div className="chrome-actions absolute right-[max(1rem,env(safe-area-inset-right))] top-[max(1rem,env(safe-area-inset-top))] z-30">
        <Card>
          <div className="flex items-center gap-1">
            <IconButton label="Undo (⌘Z)" onClick={undo} disabled={!canUndo}>
              <Undo2 size={17} />
            </IconButton>
            <IconButton label="Redo (⇧⌘Z)" onClick={redo} disabled={!canRedo}>
              <Redo2 size={17} />
            </IconButton>
            <IconButton label="Shortcuts (?)" onClick={() => toggleShortcuts()}>
              <CircleHelp size={17} />
            </IconButton>
            <SaveState />
          </div>
        </Card>
      </div>

      <SuiteCorner />
    </>
  );
}

function Card({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white/95 px-2 py-1.5 shadow-lg backdrop-blur">
      {children}
    </div>
  );
}

function ModeButton({ spec }: { spec: ModeSpec }) {
  const mode = useWorkspace((state) => state.mode);
  const panelOpen = useWorkspace((state) => state.panelOpen);
  const setMode = useWorkspace((state) => state.setMode);

  const current = mode === spec.id;
  const Icon = spec.icon;

  return (
    <button
      type="button"
      // Pressed means "this is the mode", not "the panel is showing": the panel
      // shuts without leaving the job you are in.
      aria-pressed={current}
      title={`${spec.title} (${spec.key})`}
      onClick={() => setMode(spec.id)}
      className="group flex w-16 flex-col items-center gap-0.5 rounded-lg py-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
    >
      <span
        className={`flex h-8 w-8 items-center justify-center rounded-xl transition ${
          current
            ? "bg-sky-500 text-white shadow-sm"
            : "text-slate-500 group-hover:bg-slate-100 group-hover:text-slate-900"
        } ${current && !panelOpen ? "opacity-70" : ""}`}
      >
        <Icon size={17} />
      </span>
      <span
        className={`text-[10px] leading-none transition ${
          current ? "font-medium text-sky-700" : "text-slate-500 group-hover:text-slate-700"
        }`}
      >
        {spec.label}
      </span>
    </button>
  );
}

/**
 * The plan's name, and renaming it.
 *
 * Editable where it is shown, rather than behind a dialog: the name is a label
 * on the thing in front of you, and the shortest path to changing it is to write
 * over it.
 */
function DocumentName() {
  const documentName = useEditor((state) => state.documentName);
  const renameDocument = useEditor((state) => state.renameDocument);
  const pieceCount = useEditor((state) => Object.keys(state.layout.pieces).length);

  const [draft, setDraft] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const renaming = draft !== null;

  // Only when the rename opens. Keyed on the text instead, this would grab the
  // caret back on every keystroke and leave you typing over yourself.
  useEffect(() => {
    if (renaming) input.current?.select();
  }, [renaming]);

  const commit = () => {
    if (draft !== null) renameDocument(draft);
    setDraft(null);
  };

  return (
    <div className="px-1.5 py-0.5">
      {draft === null ? (
        <button
          type="button"
          title="Rename this plan"
          onClick={() => setDraft(documentName)}
          className="group flex w-full items-center gap-1.5 text-left"
        >
          <span className="truncate text-sm font-semibold tracking-tight text-slate-900">
            {documentName}
          </span>
          <Pencil
            size={12}
            className="shrink-0 text-slate-300 transition group-hover:text-slate-500"
          />
        </button>
      ) : (
        <span className="flex items-center gap-1">
          <input
            ref={input}
            value={draft}
            aria-label="Name of this plan"
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === "Enter") commit();
              // Escape leaves the name as it was, which is the only way back out
              // of a rename you have started typing and thought better of.
              if (event.key === "Escape") setDraft(null);
            }}
            className="w-40 rounded border border-sky-300 px-1 py-0.5 text-sm font-semibold text-slate-900 focus:outline-none"
          />
          <button
            type="button"
            aria-label="Keep this name"
            onClick={commit}
            className="rounded p-0.5 text-slate-400 transition hover:bg-slate-100 hover:text-emerald-600"
          >
            <Check size={14} />
          </button>
        </span>
      )}
      <p className="truncate text-[11px] text-slate-400">
        {pieceCount} {pieceCount === 1 ? "piece" : "pieces"}
      </p>
    </div>
  );
}

/**
 * Saved or not, and the way to change that. A dot rather than a word carries it
 * at a glance; the word is there because a dot alone never says which way round.
 */
function SaveState() {
  const dirty = useEditor((state) => state.dirty);
  const saveLayout = useEditor((state) => state.saveLayout);
  const connected = useController((state) => state.connected);
  const status = useController((state) => state.status);

  // On the controller the plan saves itself, so the pill reports how that is
  // going; the unsaved-or-not question only means something for a plain file.
  const pi = connected
    ? {
        saved: { text: "Saved on the Pi", warn: false },
        saving: { text: "Saving…", warn: true },
        offline: { text: "Offline – will retry", warn: true },
        conflict: { text: "Changed elsewhere", warn: true },
        failed: { text: "Could not load the plan", warn: true },
      }[status]
    : null;
  const warn = pi ? pi.warn : dirty;

  return (
    <button
      type="button"
      onClick={() => void saveLayout()}
      title={
        pi
          ? "Save to the Pi now (⌘S)"
          : dirty
            ? "Save the layout (⌘S)"
            : "Everything is written to file"
      }
      className={`ml-1 flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 text-xs transition pointer-coarse:py-2.5 pointer-coarse:text-sm ${
        warn
          ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
          : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${warn ? "bg-amber-500" : "bg-emerald-500"}`}
        aria-hidden="true"
      />
      {pi ? pi.text : dirty ? "Unsaved changes" : "Saved"}
    </button>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="rounded-lg p-2 pointer-coarse:p-3 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 disabled:pointer-events-none disabled:opacity-30 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
    >
      {children}
    </button>
  );
}
