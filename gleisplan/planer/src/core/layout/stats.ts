import { pathLength } from "../geometry/path.js";
import { boardAreaMm2 } from "./board.js";
import type { Layout } from "./model.js";
import { isPathActive, isPortOpen, type PieceLookup, pieceGeometry } from "./query.js";

/** A quick read on the size and shape of a plan. */
export interface LayoutStats {
  readonly pieces: number;
  readonly turnouts: number;
  /** Centreline length of the routes currently set, in mm. */
  readonly trackLengthMm: number;
  /** Ends still open - buffer stops waiting to happen, or gaps. */
  readonly openEnds: number;
  readonly boardAreaMm2: number | null;
}

export function layoutStats(layout: Layout, lookup: PieceLookup): LayoutStats {
  let turnouts = 0;
  let trackLengthMm = 0;
  let openEnds = 0;

  for (const placed of Object.values(layout.pieces)) {
    const derived = pieceGeometry(placed, lookup);
    if (!derived) continue;

    if (derived.piece.states !== null) turnouts += 1;

    // The route that is set, not every route a turnout could take: a plan's
    // length is what a train would run, not the sum of every branch.
    for (const path of derived.piece.paths) {
      if (isPathActive(path, placed)) trackLengthMm += pathLength(path.segments);
    }

    for (const name of Object.keys(derived.ports)) {
      if (isPortOpen(layout, { piece: placed.uid, port: name })) openEnds += 1;
    }
  }

  return {
    pieces: Object.keys(layout.pieces).length,
    turnouts,
    trackLengthMm,
    openEnds,
    boardAreaMm2: layout.board ? boardAreaMm2(layout.board) : null,
  };
}
