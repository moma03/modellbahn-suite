import { signalIconUrl } from "@/app/library-source";
import { useWorkspace } from "@/app/workspace";
import type { Signal } from "@/core/library/signal";

/**
 * A signal, as its library file draws it.
 *
 * The drawing is an SVG under `library/signals/`, not something built here: a
 * signal's appearance is part of what the library knows about it, and changing
 * one should be a matter of editing a file rather than of editing the planner.
 */
export function SignalIcon({ signal, compact }: { signal: Signal; compact?: boolean }) {
  const style = useWorkspace((state) => state.signalIconStyle);
  const url = signalIconUrl(signal, style);

  // The two styles are different shapes - one stands up, one lies down - so the
  // box follows the style rather than making every drawing fit a compromise.
  const className =
    style === "signal" ? (compact ? "h-6 w-4" : "h-12 w-9") : compact ? "h-4 w-10" : "h-8 w-16";

  // Only where a definition names no drawing at all: a plain marker, so the
  // entry is still there to be picked while somebody draws it one.
  if (!url) {
    return (
      <span
        className={`inline-block rounded bg-slate-300 ${className}`}
        title={`${signal.name.en} — no icon in the library`}
      />
    );
  }

  return <img src={url} alt={signal.name.en} className={`object-contain ${className}`} />;
}
