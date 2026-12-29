import { CircleCheck, TriangleAlert, X } from "lucide-react";
import { useWorkspace } from "@/app/workspace";
import { useChecks } from "@/ui/hooks/useChecks";
import { ChecksPanel } from "@/ui/panels/ChecksPanel";

/**
 * The state of the plan, kept in the corner rather than in a panel.
 *
 * Checks are worth a glance constantly and a read occasionally, so the count is
 * always on show and the list is one press away. The colour is the worst thing
 * in the list: track that will not work turns it red, track that will work but
 * bite turns it amber, and everything else leaves it quiet.
 */
export function IssuesBadge() {
  const open = useWorkspace((state) => state.issuesOpen);
  const panelOpen = useWorkspace((state) => state.panelOpen);
  const toggleIssues = useWorkspace((state) => state.toggleIssues);
  const { findings, errors, warnings } = useChecks();

  const count = findings.length;
  const tone =
    errors > 0
      ? "border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
      : warnings > 0
        ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
        : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50";

  return (
    <>
      {open && (
        // Beside the panel when there is one, above the badge when there is not:
        // the log is a second reading of the same corner, and the two must not
        // be stacked on top of each other.
        <div
          className={`chrome-checks absolute bottom-16 z-30 w-80 overflow-hidden rounded-2xl border border-slate-200 bg-white/95 shadow-xl backdrop-blur transition-[left] ${
            panelOpen ? "left-[22rem]" : "left-4"
          }`}
        >
          <header className="flex items-center gap-2 px-4 py-2.5">
            <h2 className="flex-1 text-sm font-semibold text-slate-900">Checks</h2>
            <Summary errors={errors} warnings={warnings} />
            <button
              type="button"
              aria-label="Close the check log"
              onClick={() => toggleIssues(false)}
              className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-900"
            >
              <X size={15} />
            </button>
          </header>
          <div className="border-t border-slate-100">
            <ChecksPanel />
          </div>
        </div>
      )}

      <button
        type="button"
        aria-expanded={open}
        title={
          count === 0
            ? "Nothing to report"
            : `${count} finding${count === 1 ? "" : "s"} - open the log`
        }
        onClick={() => toggleIssues()}
        className={`chrome-badge absolute bottom-[max(1rem,env(safe-area-inset-bottom))] left-[max(1rem,env(safe-area-inset-left))] z-30 flex items-center gap-2 rounded-full border px-3 py-2 text-xs font-medium shadow-lg transition ${tone}`}
      >
        {count === 0 ? <CircleCheck size={16} /> : <TriangleAlert size={16} />}
        <span className="tabular-nums">{count === 0 ? "All clear" : count}</span>
      </button>
    </>
  );
}

function Summary({ errors, warnings }: { errors: number; warnings: number }) {
  if (errors === 0 && warnings === 0) return null;

  return (
    <span className="flex gap-2 text-[11px]">
      {errors > 0 && <span className="text-red-600">{errors} to fix</span>}
      {warnings > 0 && <span className="text-amber-600">{warnings} to watch</span>}
    </span>
  );
}
