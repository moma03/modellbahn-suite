import { DEFAULT_TOLERANCE, type Pose, type PoseTolerance, poseGap } from "../geometry/pose.js";
import { measureBetween } from "./measure.js";
import { type Layout, type PortRef, parsePortKey, portKey } from "./model.js";
import { isPortOpen, type PieceLookup, worldPorts } from "./query.js";

/**
 * Joints between ends that do not line up.
 *
 * A long run comes back a few millimetres out, and on the floor you push it
 * together anyway. The plan has to be able to say so, or a loop that exists stays
 * open in every export made from it. Nothing is moved to make it true: the pieces
 * stay where their geometry puts them and the misfit stays visible, because the
 * track has to be bent by exactly that much.
 */

/** Beyond this it is no longer forcing a joint, it is track that is missing or wrong. */
export const STRAIN_LIMIT: PoseTolerance = { position: 30, angle: 15 };
/** Placed this far apart in height, one end is on a bridge over the other. */
const LEVEL_SEPARATION_MM = 20;

export interface Strain {
  /** How far apart the two ends are, in mm. */
  readonly position: number;
  /** How far off facing each other squarely, in degrees. */
  readonly angle: number;
  /** True when the ends have run past each other, so the track is too long rather than too short. */
  readonly overlapping: boolean;
}

export function strainBetween(a: Pose, b: Pose): Strain {
  const gap = poseGap({ ...a, angle: a.angle + 180 }, b);
  return { ...gap, overlapping: measureBetween(a, b).alongMm < 0 };
}

export function withinStrainLimit(strain: Strain): boolean {
  return strain.position <= STRAIN_LIMIT.position && strain.angle <= STRAIN_LIMIT.angle;
}

/** The misfit two open ends would have to be forced across, or null where they cannot be. */
export function forcibleStrain(
  layout: Layout,
  lookup: PieceLookup,
  a: PortRef,
  b: PortRef,
): Strain | null {
  const [pieceA, pieceB] = [layout.pieces[a.piece], layout.pieces[b.piece]];
  if (!pieceA || !pieceB || a.piece === b.piece) return null;
  if (!isPortOpen(layout, a) || !isPortOpen(layout, b)) return null;
  if (Math.abs(pieceA.placement.z - pieceB.placement.z) >= LEVEL_SEPARATION_MM) return null;

  const here = worldPorts(layout, lookup, a.piece)[a.port];
  const there = worldPorts(layout, lookup, b.piece)[b.port];
  if (!here || !there) return null;

  const strain = strainBetween(here, there);
  return withinStrainLimit(strain) ? strain : null;
}

export interface StrainedJoint extends Strain {
  readonly here: PortRef;
  readonly there: PortRef;
  readonly at: { readonly x: number; readonly y: number };
}

/** Every joint whose ends do not actually meet, each once. */
export function strainedJoints(layout: Layout, lookup: PieceLookup): StrainedJoint[] {
  const joints: StrainedJoint[] = [];
  const seen = new Set<string>();

  for (const [key, partner] of Object.entries(layout.links)) {
    if (seen.has(key)) continue;
    seen.add(portKey(partner));

    const ref = parsePortKey(key);
    const here = worldPorts(layout, lookup, ref.piece)[ref.port];
    const there = worldPorts(layout, lookup, partner.piece)[partner.port];
    if (!here || !there) continue;

    const strain = strainBetween(here, there);
    if (strain.position <= DEFAULT_TOLERANCE.position && strain.angle <= DEFAULT_TOLERANCE.angle) {
      continue;
    }
    joints.push({
      ...strain,
      here: ref,
      there: partner,
      at: { x: (here.x + there.x) / 2, y: (here.y + there.y) / 2 },
    });
  }
  return joints;
}

/** "5.9 mm too long and 0.4° out of line", for the messages. */
export function describeStrain({ position, angle, overlapping }: Strain): string {
  const parts = [];
  if (position > 0.05)
    parts.push(`${position.toFixed(1)} mm ${overlapping ? "too long" : "apart"}`);
  if (angle > 0.05) parts.push(`${angle.toFixed(1)}° out of line`);
  return parts.join(" and ") || "a hair out";
}
