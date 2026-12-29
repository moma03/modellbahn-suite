import { worldPortPose } from "../layout/placement.js";
import { crossSystemJoints, pieceGeometry } from "../layout/query.js";
import type { CheckContext, Finding } from "./types.js";

/**
 * Two track systems butted together with nothing made to join them.
 *
 * C-track does not mate with K-track: different rail profile, different roadbed,
 * different everything below the railhead. Märklin sell one article whose entire
 * job is that joint - 24922, the C-to-K transition - and a plan that runs one
 * system straight into the other is drawing track that cannot be built. It looks
 * perfectly ordinary on the screen, which is exactly why it is worth saying.
 */
export function checkSystemJoints({ layout, lookup, system }: CheckContext): Finding[] {
  void system;

  return crossSystemJoints(layout, lookup).flatMap(({ here, there }) => {
    const a = layout.pieces[here.piece];
    const b = layout.pieces[there.piece];
    const derivedA = a ? pieceGeometry(a, lookup) : undefined;
    const derivedB = b ? pieceGeometry(b, lookup) : undefined;
    if (!a || !b || !derivedA || !derivedB) return [];

    const port = derivedA.ports[here.port];

    return [
      {
        rule: "system-joint",
        severity: "error" as const,
        message:
          `${here.piece} (${derivedA.piece.article}, ${derivedA.piece.system}) meets ` +
          `${there.piece} (${derivedB.piece.article}, ${derivedB.piece.system}) with nothing ` +
          "made to join them. Two systems meet through a transition piece — 24922 takes " +
          "C-track to K-track — and not otherwise.",
        pieces: [here.piece, there.piece],
        at: port ? worldPortPose(a.placement, port) : undefined,
      },
    ];
  });
}
