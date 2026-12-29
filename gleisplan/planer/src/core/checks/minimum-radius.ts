import { minimumRadius } from "../geometry/path.js";
import { toPose } from "../layout/model.js";
import { pieceGeometry } from "../layout/query.js";
import type { CheckContext, Finding } from "./types.js";

/**
 * Curves tighter than the stock will take.
 *
 * The commonest reason a layout that looks fine on paper does not run: R1 is
 * what comes in a starter set, and plenty of longer coaches and bogie wagons
 * will not go round it.
 */
export function checkMinimumRadius({ layout, lookup, options }: CheckContext): Finding[] {
  const findings: Finding[] = [];

  for (const placed of Object.values(layout.pieces)) {
    const derived = pieceGeometry(placed, lookup);
    if (!derived) continue;

    let tightest: number | null = null;
    for (const path of derived.piece.paths) {
      // A turnout's diverging road counts even when it is not thrown that way -
      // it is still track a train will one day be sent down.
      const radius = minimumRadius(path.segments);
      if (radius !== null && (tightest === null || radius < tightest)) tightest = radius;
    }

    if (tightest === null || tightest >= options.minRadiusMm) continue;

    const pose = toPose(placed.placement);
    findings.push({
      rule: "minimum-radius",
      severity: "warning",
      message:
        `${derived.piece.article} curves at ${tightest} mm, tighter than the ` +
        `${options.minRadiusMm} mm your stock is set to need.`,
      pieces: [placed.uid],
      at: { x: pose.x, y: pose.y },
    });
  }

  // Keep the noise down: one line per article, not per piece.
  return dedupeByArticle(findings, layout, lookup);
}

function dedupeByArticle(
  findings: Finding[],
  layout: CheckContext["layout"],
  lookup: CheckContext["lookup"],
): Finding[] {
  const byArticle = new Map<string, Finding[]>();

  for (const finding of findings) {
    const uid = finding.pieces[0];
    const article = uid ? lookup(layout.pieces[uid]?.def ?? "")?.piece.article : undefined;
    const key = article ?? finding.message;

    const list = byArticle.get(key);
    if (list) list.push(finding);
    else byArticle.set(key, [finding]);
  }

  return [...byArticle.values()].flatMap((group) => {
    const first = group[0];
    if (!first) return [];
    if (group.length === 1) return first;

    return {
      ...first,
      message: `${first.message} (${group.length} pieces)`,
      pieces: group.flatMap((finding) => finding.pieces),
    };
  });
}
