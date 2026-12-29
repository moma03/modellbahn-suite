import { useEffect, useRef } from "react";
import { useEditor } from "@/app/store";

/**
 * The shortcut reference.
 *
 * Built on the native `<dialog>`, which brings focus trapping, Escape to close
 * and a backdrop with it - all the things a hand-rolled modal gets subtly wrong,
 * and no dependency.
 */

interface Shortcut {
  keys: string[];
  description: string;
}

const SECTIONS: { title: string; shortcuts: Shortcut[] }[] = [
  {
    title: "Laying track",
    shortcuts: [
      { keys: ["Click a palette piece"], description: "Attach it to the highlighted end" },
      {
        keys: ["Click the orange end"],
        description: "Lay another of the selected piece, or of the last one laid",
      },
      { keys: ["Drag from the palette"], description: "Drop a piece anywhere on the board" },
      { keys: ["Click an open end"], description: "Choose where the next piece goes" },
      { keys: ["Click one end, then another"], description: "Join those two ends" },
      {
        keys: ["Shift", "click an open end"],
        description: "Work out and lay the track between it and the highlighted end",
      },
      {
        keys: ["Alt", "click an open end"],
        description: "Measure it against the highlighted end: spacing, offset, angle",
      },
    ],
  },
  {
    title: "Selecting",
    shortcuts: [
      { keys: ["Click"], description: "Select a piece" },
      { keys: ["Double-click"], description: "Select the whole connected run" },
      { keys: ["Shift", "click"], description: "Add or remove a piece" },
      { keys: ["Shift", "drag background"], description: "Rubber-band select" },
      { keys: ["⌘", "A"], description: "Select everything" },
      { keys: ["Esc"], description: "Clear the selection" },
    ],
  },
  {
    title: "Moving and shaping",
    shortcuts: [
      { keys: ["Drag"], description: "Move; ends nearby glow green and click home" },
      { keys: ["Shift", "drag a selected piece"], description: "Turn it freely" },
      { keys: ["R", "Shift R"], description: "Turn the selection ±15°" },
      { keys: ["M"], description: "Mirror the selection" },
      { keys: ["F"], description: "Flip a piece end for end" },
      { keys: ["T"], description: "Throw a turnout" },
      { keys: ["Delete"], description: "Remove the selection" },
      { keys: ["⌘", "C"], description: "Copy" },
      { keys: ["⌘", "V"], description: "Paste" },
      { keys: ["⌘", "D"], description: "Duplicate" },
      { keys: ["⌘", "Z"], description: "Undo" },
      { keys: ["⇧", "⌘", "Z"], description: "Redo" },
    ],
  },
  {
    title: "Signals",
    shortcuts: [
      { keys: ["Select a piece"], description: "Then pick a signal to stand beside it" },
      { keys: ["Click a signal"], description: "Open its settings, right where it stands" },
      { keys: ["Drag a signal"], description: "Slide it along the track it governs" },
      { keys: ["Delete"], description: "Deleting track takes its signals with it" },
    ],
  },
  {
    title: "Test vehicle",
    shortcuts: [
      { keys: ["V"], description: "Put a vehicle on the track, or take it off" },
      { keys: ["←", "→"], description: "Push it along the route" },
      { keys: ["Shift", "←→"], description: "Push it a coach-length at a time" },
      { keys: ["Drag it"], description: "Slide it to anywhere on the route" },
      { keys: ["T"], description: "Throw a turnout under it and watch it re-route" },
    ],
  },
  {
    title: "Getting around",
    shortcuts: [
      { keys: ["1", "…", "5"], description: "Track, signals, digital, test, files" },
      { keys: ["Wheel"], description: "Zoom at the cursor" },
      { keys: ["Drag background"], description: "Pan" },
      { keys: ["H"], description: "The hand: drag anywhere to pan" },
      { keys: ["Esc"], description: "Back to selecting, and clear what is marked" },
      { keys: ["C"], description: "Turn the view so the selection lies flat" },
      { keys: ["⌘", "S"], description: "Save the layout" },
      { keys: ["⌘", "O"], description: "Open a layout" },
      { keys: ["?"], description: "This list" },
    ],
  },
];

export function ShortcutsDialog() {
  const open = useEditor((state) => state.shortcutsOpen);
  const toggleShortcuts = useEditor((state) => state.toggleShortcuts);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;

    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  // The click handler below only adds click-the-backdrop dismissal, which is a
  // mouse affordance. The keyboard path is Escape, handled by <dialog> itself and
  // arriving at the same place through onClose - so the rule's premise is false here.
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape is handled natively by <dialog>
    <dialog
      ref={ref}
      // Escape and backdrop dismissal both fire `close`, so the store follows the
      // element rather than trying to intercept every way out.
      onClose={() => toggleShortcuts(false)}
      onClick={(event) => {
        if (event.target === ref.current) toggleShortcuts(false);
      }}
      className="m-auto w-[min(46rem,92vw)] rounded-xl border border-slate-200 p-0 shadow-2xl backdrop:bg-slate-900/30"
    >
      <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
        <h2 className="text-sm font-semibold text-slate-900">Shortcuts</h2>
        <button
          type="button"
          onClick={() => toggleShortcuts(false)}
          className="rounded px-2 py-0.5 text-xs text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
        >
          Close
        </button>
      </div>

      <div className="grid max-h-[70vh] gap-x-8 gap-y-5 overflow-y-auto p-5 sm:grid-cols-2">
        {SECTIONS.map((section) => (
          <section key={section.title}>
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              {section.title}
            </h3>
            <dl className="space-y-1">
              {section.shortcuts.map((shortcut) => (
                <div key={shortcut.description} className="flex items-baseline gap-3">
                  <dt className="flex shrink-0 gap-1">
                    {shortcut.keys.map((key) => (
                      <kbd
                        key={key}
                        className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-600"
                      >
                        {key}
                      </kbd>
                    ))}
                  </dt>
                  <dd className="min-w-0 flex-1 text-right text-xs text-slate-600">
                    {shortcut.description}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </dialog>
  );
}
