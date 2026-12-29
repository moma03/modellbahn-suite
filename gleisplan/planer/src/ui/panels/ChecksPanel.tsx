import {
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Info,
  TriangleAlert,
  Unlink,
  Wand2,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useEditor } from "@/app/store";
import type { Finding } from "@/core/checks/index";
import { useChecks } from "@/ui/hooks/useChecks";

const ICONS = {
  error: CircleAlert,
  warning: TriangleAlert,
  info: Info,
} as const;

const TONES = {
  error: "text-red-600",
  warning: "text-amber-600",
  info: "text-sky-600",
} as const;

/**
 * What a rule is about, for the line that stands in for a dozen of its findings.
 *
 * The findings themselves each name their own pieces and numbers, which is what
 * you want when you are fixing one and no help at all when you are looking at
 * thirty. Unknown rules fall back to their id, so a rule added later still reads
 * as something rather than as nothing.
 */
const RULE_LABELS: Record<string, string> = {
  overlap: "Track overlapping track",
  "off-board": "Track off the baseboard",
  "minimum-radius": "Curves tighter than your stock takes",
  "reverse-curve": "Counter-curves with no straight between",
  "signal-clearance": "Signals too close to another track",
  "unmounted-signal": "Signals beside no track",
  "duplicate-address": "Decoder addresses used twice",
  "strained-joint": "Joints closed by force",
  gradient: "Gradients too steep",
  closure: "Gaps that could be closed",
  "reverse-loop": "Reverse loops",
};

/**
 * What is wrong with the plan.
 *
 * Findings are clickable: the point of a check is to take you to the problem,
 * not to describe it and leave you hunting. A gap that needs pieces gets a
 * button to work out which ones and lay them.
 *
 * They are stacked by rule, because faults come in droves - one piece dropped on
 * a yard throat overlaps six others - and thirty lines of the same sentence bury
 * the one other thing the plan was trying to tell you. The stack opens on a
 * press; a rule that found one thing is shown as that one thing.
 */
export function ChecksPanel() {
  const showFinding = useEditor((state) => state.showFinding);
  const pieces = useEditor((state) => Object.keys(state.layout.pieces).length);
  const result = useChecks();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());

  // Rules keep the order the run put them in, which is worst first.
  const groups = useMemo(() => {
    const byRule = new Map<string, Finding[]>();
    for (const finding of result.findings) {
      byRule.set(finding.rule, [...(byRule.get(finding.rule) ?? []), finding]);
    }
    return [...byRule];
  }, [result]);

  const toggle = (rule: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(rule)) next.add(rule);
      return next;
    });

  if (result.findings.length === 0) {
    return (
      <p className="flex items-center gap-1.5 px-4 py-3 text-xs text-slate-400">
        {pieces > 0 && <CircleCheck size={13} className="text-emerald-500" />}
        {pieces === 0 ? "Nothing laid yet." : "Nothing to report."}
      </p>
    );
  }

  return (
    <ul className="max-h-80 overflow-y-auto p-2">
      {groups.map(([rule, findings]) => {
        const [only] = findings;
        if (findings.length === 1 && only) {
          return (
            <li key={rule}>
              <FindingRow finding={only} onShow={() => showFinding(only)} />
            </li>
          );
        }

        const expanded = open.has(rule);
        const worst = findings[0]?.severity ?? "info";
        const Icon = ICONS[worst];

        return (
          <li key={rule}>
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => toggle(rule)}
              className="mb-0.5 flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left transition hover:bg-slate-50"
            >
              <Icon size={13} className={`shrink-0 ${TONES[worst]}`} />
              <span className="min-w-0 flex-1 text-xs leading-snug text-slate-600">
                {RULE_LABELS[rule] ?? rule}
              </span>
              <span className="shrink-0 rounded-full bg-slate-100 px-1.5 text-[11px] tabular-nums text-slate-500">
                {findings.length}
              </span>
              <ChevronRight
                size={13}
                className={`shrink-0 text-slate-400 transition-transform ${
                  expanded ? "rotate-90" : ""
                }`}
              />
            </button>

            {expanded && (
              <ul className="mb-1 ml-3 border-l border-slate-100 pl-1">
                {findings.map((finding) => (
                  <li key={keyOf(finding)}>
                    <FindingRow finding={finding} onShow={() => showFinding(finding)} />
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function keyOf(finding: Finding): string {
  return `${finding.rule}-${finding.pieces.join()}-${finding.message}`;
}

function FindingRow({ finding, onShow }: { finding: Finding; onShow: () => void }) {
  const closeGap = useEditor((state) => state.closeGap);
  const separateJoint = useEditor((state) => state.separateJoint);
  const Icon = ICONS[finding.severity];

  // A gap has exactly two ends, and naming them both is what lets the solver be
  // offered here rather than only in a dialog of its own.
  const [from, to] = finding.rule === "closure" ? (finding.ports ?? []) : [];
  const [forced] = finding.rule === "strained-joint" ? (finding.ports ?? []) : [];

  return (
    <div className="mb-0.5 flex items-start gap-1.5 rounded-lg px-2 py-1.5 transition hover:bg-slate-50">
      <button
        type="button"
        onClick={onShow}
        className="flex min-w-0 flex-1 items-start gap-1.5 text-left"
      >
        <Icon size={13} className={`mt-0.5 shrink-0 ${TONES[finding.severity]}`} />
        <span className="min-w-0 text-xs leading-snug text-slate-600">{finding.message}</span>
      </button>

      {from && to && (
        <button
          type="button"
          onClick={() => closeGap(from, to)}
          title="Join these ends: lay the missing pieces, or force the joint if none fit"
          className="mt-0.5 shrink-0 rounded p-0.5 text-slate-400 transition hover:bg-sky-100 hover:text-sky-700"
        >
          <Wand2 size={13} />
        </button>
      )}
      {forced && (
        <button
          type="button"
          onClick={() => separateJoint(forced)}
          title="Take this joint apart again"
          aria-label="Take this joint apart again"
          className="mt-0.5 shrink-0 rounded p-0.5 text-slate-400 transition hover:bg-sky-100 hover:text-sky-700"
        >
          <Unlink size={13} />
        </button>
      )}
    </div>
  );
}
