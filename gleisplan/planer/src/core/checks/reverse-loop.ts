import type { Layout } from "../layout/model.js";
import { parsePortKey } from "../layout/model.js";
import type { PieceLookup } from "../layout/query.js";
import type { CheckContext, Finding } from "./types.js";

/**
 * Loops that bring a train back onto its own track facing the other way.
 *
 * On two-rail DC this is a dead short: the returning train's left rail meets
 * what was the right one. It is the classic wiring trap, and it costs an
 * isolated section and a reversing module.
 *
 * On Märklin's three-rail AC it is a non-event - the centre stud carries the
 * feed and both running rails are common - which is why this reports against the
 * system the track actually belongs to rather than assuming the worst.
 *
 * ## How it is detected
 *
 * Give every piece a variable saying whether its rails are "as labelled" or
 * swapped. Each joint constrains two of them: mating ends face opposite ways, so
 * running out of one piece's far end and into the next piece's near end keeps
 * left as left, while meeting far-end to far-end - or near to near - swaps them.
 *
 * That makes the whole layout a two-colouring problem, and a reversing loop is
 * precisely a colouring that cannot be satisfied: two routes to the same piece
 * that disagree about which rail is which. Ordinary loops like a circle colour
 * fine, which is the point - they are not shorts and must not be reported.
 */
export function checkReverseLoops(context: CheckContext): Finding[] {
  const { layout, lookup, system } = context;
  const loops = findReversingSections(layout, lookup);
  if (loops.length === 0) return [];

  const twoRail = system?.currentSystem === "dc-2-rail";

  return loops.map((pieces) => ({
    rule: "reverse-loop",
    severity: twoRail ? "warning" : "info",
    message: twoRail
      ? "A train can return onto its own track facing the other way. On two-rail that " +
        "is a short unless this section is isolated and switched."
      : "A reversing loop. Nothing to do on three-rail AC, where the centre stud carries " +
        "the feed - but worth knowing it is there.",
    pieces,
  }));
}

/**
 * Which end of a piece a port is.
 *
 * Zero for the port the piece is laid from, one for anything it leads to. A
 * turnout's two exits are both "far" ends, which is right: a train reaching
 * either of them has run through the piece the same way round.
 */
function portParity(lookup: PieceLookup, definitionId: string, port: string): number {
  return lookup(definitionId)?.piece.origin === port ? 0 : 1;
}

/** Connected runs whose rails cannot be consistently labelled. */
function findReversingSections(layout: Layout, lookup: PieceLookup): string[][] {
  const colour = new Map<string, number>();
  const sections: string[][] = [];

  for (const start of Object.keys(layout.pieces)) {
    if (colour.has(start)) continue;

    colour.set(start, 0);
    const queue = [start];
    const section: string[] = [];
    let inconsistent = false;

    while (queue.length > 0) {
      const uid = queue.pop();
      if (uid === undefined) break;
      section.push(uid);

      const placed = layout.pieces[uid];
      if (!placed) continue;

      for (const [key, partner] of Object.entries(layout.links)) {
        const here = parsePortKey(key);
        if (here.piece !== uid) continue;

        const neighbour = layout.pieces[partner.piece];
        if (!neighbour) continue;

        // Two far ends meeting, or two near ends, swaps the rails over.
        const flip =
          portParity(lookup, placed.def, here.port) ===
          portParity(lookup, neighbour.def, partner.port)
            ? 1
            : 0;
        const expected = ((colour.get(uid) ?? 0) + flip) % 2;
        const known = colour.get(partner.piece);

        if (known === undefined) {
          colour.set(partner.piece, expected);
          queue.push(partner.piece);
        } else if (known !== expected) {
          inconsistent = true;
        }
      }
    }

    if (inconsistent) sections.push(section);
  }
  return sections;
}
