import { create } from "zustand";
import type { IconStyle } from "./library-source";

export type { IconStyle };

/**
 * The shape of the workbench, as opposed to the plan on it.
 *
 * Which job you are doing, whether the panel is showing, what a press on the
 * board means and whether the issue log is open are all questions about the
 * window rather than the layout: none of them belong in undo history, none of
 * them are saved with a plan, and a drag must not shuffle any of them. Keeping
 * them apart leaves the editor store about the thing being edited.
 */

/** The job in hand. Everything on the left of the screen follows from it. */
export type Mode =
  | "board"
  | "track"
  | "signals"
  | "catenary"
  | "digital"
  | "test"
  | "files"
  | "settings";

/** What a press on the board does. */
export type Tool =
  /** Pick things up, drag them, rubber-band them. */
  | "select"
  /** Push the view around, whatever is under the pointer. */
  | "pan"
  /** Point at two open ends and have the track between them worked out. */
  | "connect"
  /** Point at two ends and be told how they stand relative to each other. */
  | "measure";

interface WorkspaceState {
  mode: Mode;
  /** The library and properties panel on the left. */
  panelOpen: boolean;
  tool: Tool;
  /** The check log, hanging off the badge in the corner. */
  issuesOpen: boolean;
  /**
   * Baseboard shapes held still.
   *
   * A board is set out once and then lived with, while the track on top of it
   * changes every few minutes - so once it is right, locking it stops a stray
   * press moving the plate the whole plan is measured against.
   */
  boardLocked: boolean;
  /** Taps add to the selection and empty-board drags rubber-band, like holding Shift. */
  multiSelect: boolean;

  /**
   * How signals are drawn, in the library and on the board.
   *
   * The panel symbol is what a signal box diagram uses and what most planning
   * software shows, which is fine if you already read them and no help at all if
   * you do not - so the default is a picture of the signal itself.
   */
  signalIconStyle: IconStyle;
  /**
   * How big signals are drawn on the board, as a multiple of their normal size.
   *
   * A signal is a small thing beside a big plan: legible at the zoom you signal
   * at, a speck at the zoom you plan at. Rather than pick one size and be wrong
   * half the time, it is yours to set.
   */
  signalScale: number;
  /**
   * Paint every piece by its article number.
   *
   * A plan is a grey ribbon by design, which is exactly wrong when the question
   * is "where do the six 24188s go?" - so the parts list can colour the board by
   * what each piece is.
   */
  colourByArticle: boolean;
  /**
   * Track system the library is narrowed to, or `null` for everything.
   *
   * A view preference rather than a property of the plan: a layout says which
   * systems it is built from by the pieces in it, and pinning a second answer in
   * the file would only give the two a chance to disagree.
   */
  trackSystem: string | null;
  /**
   * Mark joints where two systems meet with nothing made to join them.
   *
   * C-track does not mate with K-track; Märklin sell a transition piece (24922)
   * for exactly that joint. Where one has not been used, the plan is drawing a
   * connection that cannot be built, which is worth seeing on the board rather
   * than discovering with the track in your hands.
   */
  highlightSystemJoints: boolean;
}

interface WorkspaceActions {
  /** Pressing the mode you are already in closes the panel, the way a tab does. */
  setMode: (mode: Mode) => void;
  setPanelOpen: (open: boolean) => void;
  setTool: (tool: Tool) => void;
  toggleMultiSelect: () => void;
  toggleIssues: (open?: boolean) => void;
  toggleBoardLock: (locked?: boolean) => void;
  setSignalIconStyle: (style: IconStyle) => void;
  setSignalScale: (scale: number) => void;
  toggleColourByArticle: (on?: boolean) => void;
  setTrackSystem: (system: string | null) => void;
  setHighlightSystemJoints: (highlight: boolean) => void;
}

export const useWorkspace = create<WorkspaceState & WorkspaceActions>()((set) => ({
  mode: "track",
  // On a phone the panel would cover half the board before anything was asked.
  panelOpen: !(typeof matchMedia === "function" && matchMedia("(max-width: 639px)").matches),
  tool: "select",
  issuesOpen: false,
  boardLocked: false,
  multiSelect: false,
  signalIconStyle: "signal",
  signalScale: 1,
  colourByArticle: false,
  trackSystem: null,
  highlightSystemJoints: true,

  setMode: (mode) =>
    set((state) => ({ mode, panelOpen: state.mode === mode ? !state.panelOpen : true })),
  setPanelOpen: (panelOpen) => set({ panelOpen }),
  setTool: (tool) => set({ tool }),
  toggleMultiSelect: () => set((state) => ({ multiSelect: !state.multiSelect })),
  toggleIssues: (open) => set((state) => ({ issuesOpen: open ?? !state.issuesOpen })),
  toggleBoardLock: (locked) => set((state) => ({ boardLocked: locked ?? !state.boardLocked })),
  setSignalIconStyle: (signalIconStyle) => set({ signalIconStyle }),
  // Clamped rather than trusted: this comes from a slider today and could come
  // from a saved preference tomorrow, and a signal drawn at zero is one nobody
  // can ever click again.
  setSignalScale: (scale) => set({ signalScale: Math.min(Math.max(scale, 0.5), 3) }),
  toggleColourByArticle: (on) =>
    set((state) => ({ colourByArticle: on ?? !state.colourByArticle })),
  setTrackSystem: (trackSystem) => set({ trackSystem }),
  setHighlightSystemJoints: (highlightSystemJoints) => set({ highlightSystemJoints }),
}));
