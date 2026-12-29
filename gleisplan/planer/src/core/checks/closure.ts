import { angleDelta } from "../geometry/angle.js";
import { DEFAULT_TOLERANCE, poseGap } from "../geometry/pose.js";
import { angleOf, distance, sub } from "../geometry/vec.js";
import { openPorts, type PortAt } from "../layout/query.js";
import { forcibleStrain } from "../layout/strain.js";
import type { CheckContext, Finding } from "./types.js";

/**
 * Ends that nearly meet.
 *
 * This is the one that stings on a real layout: twelve curves that should make a
 * circle come back a millimetre and a half out, because the maker's own angles
 * are rounded. Reporting the miss as a number turns "why will this not go
 * together?" into "you are 1.5 mm short", which is a question with an answer.
 *
 * Anything within reach but plainly not touching is worth flagging too, since
 * an unclosed loop is usually an oversight rather than a design.
 */
export function checkClosure({ layout, lookup, options }: CheckContext): Finding[] {
  const ends = openPorts(layout, lookup);
  const findings: Finding[] = [];
  const paired = new Set<string>();

  for (let i = 0; i < ends.length; i++) {
    for (let j = i + 1; j < ends.length; j++) {
      const a = ends[i];
      const b = ends[j];
      if (!a || !b || a.ref.piece === b.ref.piece) continue;

      const apart = distance({ x: a.pose.x, y: a.pose.y }, { x: b.pose.x, y: b.pose.y });
      if (apart > options.nearMissMm) continue;

      // Ends that have run past each other look away, but they still belong
      // together: the run is a few millimetres too long, not unfinished.
      const strain = forcibleStrain(layout, lookup, a.ref, b.ref);
      const overlong = strain?.overlapping === true;
      if (!overlong && !faceEachOther(a, b, apart)) continue;

      const key = [portName(a), portName(b)].sort().join("|");
      if (paired.has(key)) continue;
      paired.add(key);

      // How far off being a joint: position, and how squarely they face.
      const gap = poseGap({ ...a.pose, angle: a.pose.angle + 180 }, b.pose);
      const tight = gap.position <= DEFAULT_TOLERANCE.position * 8 && gap.angle <= 2;

      findings.push({
        rule: "closure",
        severity: tight || overlong ? "warning" : "info",
        message: overlong
          ? `These two ends overlap by ${gap.position.toFixed(1)} mm. The run is that much too long to close.`
          : tight
            ? `These two ends are ${gap.position.toFixed(2)} mm and ${gap.angle.toFixed(2)}° from meeting.`
            : `Two open ends ${apart.toFixed(0)} mm apart. Something may be missing between them.`,
        pieces: [a.ref.piece, b.ref.piece],
        ports: [a.ref, b.ref],
        at: { x: (a.pose.x + b.pose.x) / 2, y: (a.pose.y + b.pose.y) / 2 },
      });
    }
  }
  return findings;
}

function portName(port: PortAt): string {
  return `${port.ref.piece}:${port.ref.port}`;
}

/** Widest a gap may lean off the line between two ends and still be one. */
const FACING_TOLERANCE_DEG = 75;

/**
 * Are these two ends looking at each other?
 *
 * Distance alone is the wrong question. Two ends a hand's width apart but
 * pointing away are the ends of a siding and a headshunt that happen to be near
 * each other; two ends further apart but aimed straight at one another are a
 * gap with a missing piece in it. Ends facing away would need a whole loop of
 * track between them, which is not something to nag anyone about.
 */
function faceEachOther(a: PortAt, b: PortAt, apart: number): boolean {
  if (apart < 1e-6) return true;

  const towards = angleOf(sub({ x: b.pose.x, y: b.pose.y }, { x: a.pose.x, y: a.pose.y }));

  return (
    Math.abs(angleDelta(a.pose.angle, towards)) <= FACING_TOLERANCE_DEG &&
    Math.abs(angleDelta(b.pose.angle, towards + 180)) <= FACING_TOLERANCE_DEG
  );
}
