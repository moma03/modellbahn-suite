import { pathLength } from "../geometry/path.js";
import { composePose, IDENTITY_POSE, type Pose } from "../geometry/pose.js";
import { toPose } from "../layout/model.js";
import { placementForPortAt } from "../layout/placement.js";
import type { DerivedPiece } from "../library/derive.js";

/**
 * One move the solver can make: attach a piece to the end of a run and carry on
 * from its far end.
 *
 * `transform` is the whole move reduced to a single rigid transform, expressed
 * in the frame of the end being attached to. That is what makes the search
 * tractable: chaining pieces becomes composing transforms, and any two runs that
 * arrive at the same pose are interchangeable from there on, whatever they were
 * made of.
 */
export interface ConnectorStep {
  readonly definitionId: string;
  /** Port of the new piece that mates with the end being extended. */
  readonly attachPort: string;
  /** Port the run carries on from. */
  readonly exitPort: string;
  /** State the piece must be set to for this route, or `null` for plain track. */
  readonly state: string | null;
  /** Where the far end lands, relative to the end attached to. */
  readonly transform: Pose;
  readonly lengthMm: number;
}

/**
 * Every move the library allows.
 *
 * Both directions through each route, because a curve entered from its far end
 * bends the other way and that is a genuinely different move. Turnout routes are
 * included with the state they need, so a gap can be closed with a turnout when
 * that is what fits.
 */
export function buildSteps(pieces: Iterable<DerivedPiece>): ConnectorStep[] {
  const steps: ConnectorStep[] = [];

  for (const derived of pieces) {
    for (const path of derived.piece.paths) {
      for (const [attachPort, exitPort] of [
        [path.from, path.to],
        [path.to, path.from],
      ] as const) {
        const attach = derived.ports[attachPort];
        const exit = derived.ports[exitPort];
        if (!attach || !exit) continue;

        steps.push({
          definitionId: derived.piece.id,
          attachPort,
          exitPort,
          state: path.state,
          transform: stepTransform(attach, exit),
          lengthMm: pathLength(path.segments),
        });
      }
    }
  }
  return steps;
}

/**
 * Reduce "place the piece so `attach` mates with the open end, then look at
 * `exit`" to one transform, by doing exactly that with the open end at the origin.
 */
function stepTransform(attach: Pose, exit: Pose): Pose {
  // Mating ends face opposite ways, so the attach port must end up at 180.
  const placement = placementForPortAt(attach, { x: 0, y: 0, angle: 180 });
  return composePose(toPose(placement), exit);
}

/** Longest reach of any single move, for bounding how far a run can still get. */
export function maxReach(steps: readonly ConnectorStep[]): number {
  let reach = 0;
  for (const step of steps) {
    reach = Math.max(reach, Math.hypot(step.transform.x, step.transform.y));
  }
  return reach;
}

export const NO_MOVE: Pose = IDENTITY_POSE;
