import { useEffect } from "react";
import { hasErrors } from "@/core/library/loader";
import { ConflictDialog, TakeOverDialog } from "@/ui/ControllerUi";
import { ImportDialog } from "@/ui/ImportDialog";
import { UnderlayToolCard } from "@/ui/UnderlayToolCard";
import { LayoutCanvas } from "@/ui/canvas/LayoutCanvas";
import { useKeyboardShortcuts } from "@/ui/hooks/useKeyboardShortcuts";
import { IssuesBadge } from "@/ui/IssuesBadge";
import { ShortcutsDialog } from "@/ui/ShortcutsDialog";
import { PANEL_INSET, SidePanel } from "@/ui/SidePanel";
import { ToolRail } from "@/ui/ToolRail";
import { TopBar } from "@/ui/TopBar";
import { ViewStatus } from "@/ui/ViewStatus";
import { library } from "./library-source";
import { useEditor } from "./store";
import { useWorkspace } from "./workspace";

/**
 * The window: the board, full-bleed, with every tool floating on top of it.
 *
 * Nothing takes space away from the plan. That means the plan also runs under
 * the chrome, so the editor is told which edges are covered - see `setInsets` -
 * and frames things in the clear part rather than the middle of the window.
 */
export function App() {
  useKeyboardShortcuts();
  useCanvasInsets();

  return (
    <div className="relative h-dvh w-screen overflow-hidden bg-white text-slate-900">
      <LayoutCanvas />

      <TopBar />
      <SidePanel />
      <ToolRail />
      <IssuesBadge />
      <ViewStatus />
      <Notices />

      <ShortcutsDialog />
      <ConflictDialog />
      <TakeOverDialog />
      <ImportDialog />
      <UnderlayToolCard />
    </div>
  );
}

/** Room the floating chrome takes up along each edge, in pixels. */
const CHROME = { top: 80, right: 88, bottom: 64, edge: 16 };

/** The same for the window as it is: see the narrow layouts in index.css. */
function insets(panelOpen: boolean) {
  const { innerWidth: width, innerHeight: height } = window;
  const left = panelOpen ? PANEL_INSET : CHROME.edge;
  if (width >= 1200) return { left, ...pick(CHROME) };
  const modes = width < 560 ? 124 : 72;
  if (width >= 640) return { left, ...pick(CHROME), bottom: CHROME.bottom + modes };
  return {
    left: CHROME.edge,
    right: 72,
    top: 144,
    bottom: modes + (panelOpen ? Math.round(height * 0.4) : 64),
  };
}

const pick = ({ right, top, bottom }: typeof CHROME) => ({ right, top, bottom });

function useCanvasInsets() {
  const panelOpen = useWorkspace((state) => state.panelOpen);
  const setInsets = useEditor((state) => state.setInsets);

  useEffect(() => {
    const apply = () => setInsets(insets(panelOpen));
    apply();
    window.addEventListener("resize", apply);
    return () => window.removeEventListener("resize", apply);
  }, [panelOpen, setInsets]);
}

/**
 * Anything the app has to say about the last thing that happened, over the board
 * rather than as a strip that shoves it down: a message about an import should
 * not move the track you are looking at.
 */
function Notices() {
  const notice = useEditor((state) => state.notice);
  const dismissNotice = useEditor((state) => state.dismissNotice);
  const forceJoin = useEditor((state) => state.forceJoin);

  const libraryFailed = hasErrors(library.diagnostics);
  if (!notice && !libraryFailed) return null;

  return (
    <div className="chrome-notices pointer-events-none absolute bottom-20 left-1/2 z-40 flex w-[min(32rem,calc(100%-2rem))] -translate-x-1/2 flex-col gap-2">
      {libraryFailed && (
        <p className="pointer-events-auto rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-900 shadow-lg">
          The track library failed to load cleanly. Run <code>npm test</code> for details.
        </p>
      )}

      {notice && (
        <div
          className={`pointer-events-auto flex items-start gap-3 rounded-xl border px-4 py-2 text-xs shadow-lg ${
            notice.tone === "warning"
              ? "border-amber-200 bg-amber-50 text-amber-900"
              : "border-sky-200 bg-sky-50 text-sky-900"
          }`}
        >
          <span className="min-w-0 flex-1">{notice.message}</span>
          {notice.forceJoin && (
            <button
              type="button"
              onClick={() => notice.forceJoin && forceJoin(...notice.forceJoin)}
              className="shrink-0 rounded-lg bg-amber-600 px-3 py-2 font-medium text-white transition hover:bg-amber-700"
            >
              Join anyway
            </button>
          )}
          <button
            type="button"
            onClick={dismissNotice}
            className={`shrink-0 underline ${notice.forceJoin ? "py-2" : ""}`}
          >
            {notice.forceJoin ? "Cancel" : "Dismiss"}
          </button>
        </div>
      )}
    </div>
  );
}
