import { useEffect } from "react";
import { useSimulator } from "@/app/simulator";
import { useEditor } from "@/app/store";
import { useWorkspace } from "@/app/workspace";
import { MODES, SETTINGS_MODE } from "@/ui/modes";

/** How far an arrow key pushes the test vehicle, in mm; a coach-length with shift. */
const NUDGE_MM = 10;
const NUDGE_FAR_MM = 100;

/** Editor-wide keys. Ignored while a form control has focus. */
export function useKeyboardShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // The target is not always an element - it can be window or document.
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("input, textarea, select, [contenteditable]")
      ) {
        return;
      }

      const store = useEditor.getState();
      const modifier = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();

      if (modifier) {
        const action = {
          z: () => (event.shiftKey ? store.redo() : store.undo()),
          y: () => store.redo(),
          c: () => store.copySelection(),
          v: () => store.paste(),
          d: () => store.duplicateSelection(),
          a: () => store.setSelection(Object.keys(store.layout.pieces)),
          s: () => void store.saveLayout({ saveAs: event.shiftKey }),
          o: () => void store.openLayout(),
        }[key];

        if (action) {
          event.preventDefault();
          action();
        }
        return;
      }

      // A shape being drawn owns the keyboard while it is being drawn: Enter
      // closes it, Backspace takes back a corner, Escape gives up on it.
      if (store.boardDraft) {
        if (event.key === "Enter") {
          event.preventDefault();
          store.finishBoardDraft();
          return;
        }
        if (event.key === "Backspace") {
          event.preventDefault();
          store.undoBoardDraftPoint();
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          store.cancelBoardDraft();
          return;
        }
      }

      if (event.key === "Delete" || event.key === "Backspace") {
        // A picked length of wire is what the key is about when there is one:
        // nothing else is selected while you are working on the overhead line.
        if (store.selectedWire) {
          event.preventDefault();
          store.removeWire(store.selectedWire);
          return;
        }
        if (store.selection.length === 0) return;
        event.preventDefault();
        store.deleteSelected();
        return;
      }

      if (event.key === "Escape") {
        // Escape means "never mind": it drops what is marked and puts the
        // pointer back to plain selecting, so there is one way out of everything.
        useWorkspace.getState().setTool("select");
        useWorkspace.getState().toggleIssues(false);
        store.setActivePort(null);
        store.selectPiece(null);
        store.selectSignal(null);
        store.selectWire(null);
        // A run of wire ends where you stop it, which is here.
        store.cancelWire();
        store.setMeasureTo(null);
        return;
      }

      // The mode bar, by number, in the order it is drawn.
      const mode = [...MODES, SETTINGS_MODE].find((spec) => spec.key === event.key);
      if (mode) {
        event.preventDefault();
        useWorkspace.getState().setMode(mode.id);
        return;
      }

      // The hand, for pushing the view around without hunting for empty board.
      if (key === "h") {
        event.preventDefault();
        const workspace = useWorkspace.getState();
        workspace.setTool(workspace.tool === "pan" ? "select" : "pan");
        return;
      }

      // The test vehicle: on and off with V, pushed along with the arrows.
      const simulator = useSimulator.getState();

      if (key === "v") {
        event.preventDefault();
        if (simulator.from === null) simulator.putOnTrack();
        else simulator.takeOff();
        return;
      }

      if (simulator.from !== null && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        event.preventDefault();
        const step = event.shiftKey ? NUDGE_FAR_MM : NUDGE_MM;
        simulator.nudge(event.key === "ArrowRight" ? step : -step);
        return;
      }

      if (key === "?" || (key === "/" && event.shiftKey)) {
        event.preventDefault();
        store.toggleShortcuts();
        return;
      }

      const [only] = store.selection;

      // Throw the selected turnout.
      if (key === "t" && only !== undefined && store.selection.length === 1) {
        event.preventDefault();
        store.cyclePieceState(only);
        return;
      }

      // Turn the selected piece round.
      if (key === "f" && only !== undefined && store.selection.length === 1) {
        event.preventDefault();
        store.flipPiece(only);
        return;
      }

      if (store.selection.length === 0) return;

      if (key === "r") {
        event.preventDefault();
        store.rotateSelection(event.shiftKey ? -15 : 15);
        return;
      }
      if (key === "m") {
        event.preventDefault();
        store.mirrorSelection();
        return;
      }
      // Lay the selection flat on screen.
      if (key === "c") {
        event.preventDefault();
        store.levelSelection();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
