import { flexFault, flexLengthMm, flexLimits, flexRadiusMm } from "../layout/flex.js";
import { pieceGeometry } from "../layout/query.js";
import type { CheckContext, Finding } from "./types.js";

/**
 * A length of flex asked to do more than the rail in the packet will.
 *
 * Bending one in the editor stops at both limits, so this is not the everyday
 * way of meeting them - it is the backstop for the ways round: a plan brought
 * forward from a file somebody edited by hand, or a shape that was legal until
 * an undo moved what it was joined to. Worth saying either way, because both
 * faults are the sort you would otherwise discover with the track in your hands.
 */
export function checkFlexTrack({ layout, lookup }: CheckContext): Finding[] {
  const findings: Finding[] = [];

  for (const placed of Object.values(layout.pieces)) {
    const base = lookup(placed.def);
    const limits = base ? flexLimits(base.piece) : null;
    if (!placed.flex || !limits) continue;

    const fault = flexFault(placed.flex, limits);
    if (!fault) continue;

    const derived = pieceGeometry(placed, lookup);
    const at = derived ? { x: placed.placement.x, y: placed.placement.y } : undefined;

    findings.push({
      rule: "flex-track",
      severity: "error",
      message:
        fault === "too-long"
          ? `${placed.uid} is drawn ${Math.round(flexLengthMm(placed.flex))} mm long, but ` +
            `${base?.piece.article} is ${limits.maxLengthMm} mm of track. Shorten the curve.`
          : `${placed.uid} is bent to R ${Math.round(flexRadiusMm(placed.flex))} mm, tighter ` +
            `than the ${limits.minRadiusMm} mm this track takes. Ease the curve out.`,
      pieces: [placed.uid],
      at,
    });
  }
  return findings;
}
