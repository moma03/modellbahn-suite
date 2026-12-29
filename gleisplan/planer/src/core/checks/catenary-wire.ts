import { catenaryIndex, drawnWires, wireFallsShort } from "../layout/wire.js";
import type { CheckContext, Finding } from "./types.js";

/**
 * Wire strung further than the piece it was cut from will reach.
 *
 * Contact wire is bought in fixed lengths and cut to fit, so a span shorter than
 * the piece is no fault at all - it is the normal case, and where the masts go
 * is decided by the track rather than by what is in the packet. The other way
 * round is a fault: move two masts apart after stringing the wire between them
 * and the plan is quietly claiming a 360 mm piece covers 420 mm, which nobody
 * would discover until the wire was in their hands and too short.
 */
export function checkCatenaryWire({ layout, lookup, catenary }: CheckContext): Finding[] {
  const findings: Finding[] = [];
  const masts = catenaryIndex(layout, lookup, catenary);

  for (const { wire, from, to, spanMm } of drawnWires(layout, masts)) {
    const at = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    const part = wire.def ? catenary(wire.def) : undefined;

    if (!wire.def) {
      findings.push({
        rule: "catenary-wire",
        severity: "warning",
        message:
          `${wire.uid} spans ${Math.round(spanMm)} mm, which no wire in the library reaches. ` +
          "Stand a mast between the two.",
        pieces: [],
        at,
      });
      continue;
    }

    if (wireFallsShort(part, spanMm)) {
      findings.push({
        rule: "catenary-wire",
        severity: "warning",
        message:
          `${wire.uid} now spans ${Math.round(spanMm)} mm, but ${part?.article} is a ` +
          `${part?.lengthMm} mm piece. Move the masts closer, or string a longer one.`,
        pieces: [],
        at,
      });
    }
  }
  return findings;
}
