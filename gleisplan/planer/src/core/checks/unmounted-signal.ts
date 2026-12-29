import { accessoryPose } from "../layout/accessory.js";
import type { CheckContext, Finding } from "./types.js";

/**
 * A signal standing beside no track.
 *
 * It happens the moment you let one go clear of everything, and it is worth
 * saying out loud: the signal is on the drawing, it looks like part of the plan,
 * and it governs nothing. The alternative - refusing the drop, or snapping it to
 * whichever track happened to be nearest - would either fight the hand that put
 * it there or move it somewhere nobody asked for.
 */
export function checkUnmountedSignals({ layout, lookup, signals }: CheckContext): Finding[] {
  const findings: Finding[] = [];

  for (const accessory of Object.values(layout.accessories)) {
    if (accessory.piece !== null) continue;

    const signal = signals(accessory.def);
    const standing = signal ? accessoryPose(layout, lookup, signal, accessory) : null;

    findings.push({
      rule: "unmounted-signal",
      severity: "warning",
      message:
        `${accessory.uid} (${signal?.name.en ?? accessory.def}) stands beside no track. ` +
        "Drag it onto a piece and it will click against it.",
      pieces: [],
      at: standing ? { x: standing.pose.x, y: standing.pose.y } : undefined,
    });
  }
  return findings;
}
