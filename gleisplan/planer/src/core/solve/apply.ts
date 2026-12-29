import { type Layout, nextPieceId } from "../layout/model.js";
import { appendPiece, setPieceState } from "../layout/operations.js";
import { worldPortPose } from "../layout/placement.js";
import type { PieceLookup, PortAt } from "../layout/query.js";
import type { ConnectorPlan } from "./connector.js";

/**
 * Lay a solved run of track.
 *
 * Each piece goes on the end of the last, by the port the plan chose - which is
 * the whole point of the plan carrying attach ports rather than just a list of
 * articles. A curve laid from the wrong end bends the wrong way and the run
 * misses.
 */
export function applyConnector(
  layout: Layout,
  lookup: PieceLookup,
  from: PortAt,
  plan: ConnectorPlan,
): string[] {
  const laid: string[] = [];
  let target = from;

  for (const step of plan.steps) {
    const derived = lookup(step.definitionId);
    if (!derived) break;

    const uid = nextPieceId(layout);
    appendPiece(layout, lookup, uid, derived, target, step.attachPort);
    if (step.state !== null) setPieceState(layout, uid, step.state);
    laid.push(uid);

    const exit = derived.ports[step.exitPort];
    const placed = layout.pieces[uid];
    if (!exit || !placed) break;

    target = {
      ref: { piece: uid, port: step.exitPort },
      pose: worldPortPose(placed.placement, exit),
    };
  }
  return laid;
}
