import { pathLength } from "../geometry/path.js";
import { type PlacedPiece, parsePortKey, portKey } from "../layout/model.js";
import { isPathActive, pieceGeometry, worldPorts } from "../layout/query.js";
import type { CheckContext, Finding } from "./types.js";

/**
 * Climbs steeper than a locomotive will pull.
 *
 * Model traction is far worse than the real thing: a rake that runs happily on
 * the level will stall on 4%, and anything above about 3% wants a shorter train
 * or a banker. Measured across each joint, since that is where the height
 * actually changes.
 */
export function checkGradients({ layout, lookup, options }: CheckContext): Finding[] {
  const findings: Finding[] = [];
  const seen = new Set<string>();

  for (const [key, partner] of Object.entries(layout.links)) {
    if (seen.has(key)) continue;
    seen.add(key);
    seen.add(portKey(partner));

    const here = parsePortKey(key);
    const from = layout.pieces[here.piece];
    const to = layout.pieces[partner.piece];
    if (!from || !to) continue;

    const rise = Math.abs(to.placement.z - from.placement.z);
    if (rise === 0) continue;

    // Over the run of the piece being climbed, not the joint itself.
    const run = routeLength(lookup, from, here.port) || routeLength(lookup, to, partner.port);
    if (run <= 0) continue;

    const percent = (rise / run) * 100;
    if (percent <= options.maxGradientPercent) continue;

    const at = worldPorts(layout, lookup, here.piece)[here.port];
    findings.push({
      rule: "gradient",
      severity: "warning",
      message:
        `A climb of ${percent.toFixed(1)}% here, steeper than the ` +
        `${options.maxGradientPercent}% most locomotives will pull a train up.`,
      pieces: [here.piece, partner.piece],
      at: at ? { x: at.x, y: at.y } : undefined,
    });
  }
  return findings;
}

function routeLength(lookup: CheckContext["lookup"], placed: PlacedPiece, port: string): number {
  const derived = pieceGeometry(placed, lookup);
  const route = derived?.piece.paths.find(
    (path) => isPathActive(path, placed) && (path.from === port || path.to === port),
  );
  return route ? pathLength(route.segments) : 0;
}
