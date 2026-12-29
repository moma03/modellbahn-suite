import { composePose, type Pose } from "../geometry/pose.js";
import { rotate } from "../geometry/vec.js";
import type { PortPose } from "../library/schema.js";
import { type Placement, toPose } from "./model.js";

/** World pose of a port on a placed piece. */
export function worldPortPose(placement: Placement, port: PortPose): Pose {
  return composePose(toPose(placement), port);
}

/**
 * The placement that puts `localPort` exactly at `target`.
 *
 * Solves `compose(placement, localPort) = target` directly rather than searching:
 * the rotation is the difference of the two headings, and the translation is
 * whatever is left once the port's own offset has been rotated into place.
 */
export function placementForPortAt(localPort: PortPose, target: Pose, z = 0): Placement {
  const angle = target.angle - localPort.angle;
  const offset = rotate({ x: localPort.x, y: localPort.y }, angle);

  return { x: target.x - offset.x, y: target.y - offset.y, z, angle };
}

/**
 * The placement that joins `localPort` to an existing open port.
 *
 * Two joined ports occupy the same point facing opposite ways, so the target
 * heading is the open port's heading turned around.
 */
export function placementForConnection(localPort: PortPose, openPort: Pose, z = 0): Placement {
  return placementForPortAt(localPort, { ...openPort, angle: openPort.angle + 180 }, z);
}
