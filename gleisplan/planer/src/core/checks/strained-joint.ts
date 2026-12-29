import { describeStrain, strainedJoints } from "../layout/strain.js";
import type { CheckContext, Finding } from "./types.js";

/** Joints that only close by force, for as long as they are in the plan. */
export function checkStrainedJoints({ layout, lookup }: CheckContext): Finding[] {
  return strainedJoints(layout, lookup).map((joint) => ({
    rule: "strained-joint",
    severity: "warning" as const,
    message: `Joined by force: ${describeStrain(joint)}. The track has to bend to fit, and that can damage it.`,
    pieces: [joint.here.piece, joint.there.piece],
    ports: [joint.here, joint.there],
    at: joint.at,
  }));
}
