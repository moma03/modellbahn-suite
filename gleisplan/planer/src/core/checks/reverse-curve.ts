import { type PortRef, parsePortKey, portKey } from "../layout/model.js";
import {
  isPathActive,
  pieceGeometry,
  turnEnteringBy,
  turnLeavingBy,
  worldPorts,
} from "../layout/query.js";
import type { CheckContext, Finding } from "./types.js";

/**
 * Curves bending opposite ways with nothing between them.
 *
 * This is the classic derailer, and it is not about the radius. On a reverse
 * curve a long coach is pulled one way at the leading bogie and the other at the
 * trailing one across a single joint; couplings are thrown sideways and buffers
 * ride over each other. A short straight between the two lets the vehicle
 * straighten out before it is asked to bend back.
 *
 * A turnout's diverging road counts as a curve, which is why a turnout laid
 * straight into a counter-curve is such a common cause of trouble.
 */
export function checkReverseCurves(context: CheckContext): Finding[] {
  const { layout, lookup, options } = context;
  const findings: Finding[] = [];
  const seen = new Set<string>();

  for (const [key, partner] of Object.entries(layout.links)) {
    if (seen.has(key)) continue;
    seen.add(key);
    seen.add(portKey(partner));

    const here = parsePortKey(key);
    const leaving = turnLeavingBy(layout, lookup, here);
    if (leaving === null || Math.abs(leaving) < 0.01) continue;

    const neighbour = layout.pieces[partner.piece];
    const neighbourDerived = neighbour ? pieceGeometry(neighbour, lookup) : undefined;
    if (!neighbour || !neighbourDerived) continue;

    const entering = turnEnteringBy(neighbourDerived, partner.port);
    if (entering === null || Math.abs(entering) < 0.01) continue;
    if (Math.sign(leaving) === Math.sign(entering)) continue;

    // Both bend, and they bend opposite ways across one joint.
    const straight = straightAtJoint(context, here) + straightAtJoint(context, partner);
    if (straight >= options.minStraightBetweenCurvesMm) continue;

    const at = worldPorts(layout, lookup, here.piece)[here.port];
    findings.push({
      rule: "reverse-curve",
      severity: "warning",
      message:
        `Curves bend opposite ways here with nothing between them. Long stock needs ` +
        `about ${options.minStraightBetweenCurvesMm} mm of straight between counter-curves.`,
      pieces: [here.piece, partner.piece],
      ports: [here, partner] as PortRef[],
      at: at ? { x: at.x, y: at.y } : undefined,
    });
  }
  return findings;
}

/**
 * Straight run on a piece's approach to a joint.
 *
 * A piece is not always all curve - a turnout's diverging road is an arc with a
 * lead, and some curves carry a short tangent - so measure rather than assume.
 */
function straightAtJoint({ layout, lookup }: CheckContext, ref: PortRef): number {
  const placed = layout.pieces[ref.piece];
  const derived = placed ? pieceGeometry(placed, lookup) : undefined;
  if (!placed || !derived) return 0;

  const route = derived.piece.paths.find(
    (path) => isPathActive(path, placed) && (path.from === ref.port || path.to === ref.port),
  );
  if (!route) return 0;

  // Only the run touching this joint counts; a straight at the far end of the
  // piece does nothing for a vehicle crossing here.
  const segments = route.to === ref.port ? [...route.segments].reverse() : route.segments;
  let straight = 0;
  for (const segment of segments) {
    if (!("line" in segment)) break;
    straight += segment.line;
  }
  return straight;
}
