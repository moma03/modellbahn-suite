import { normalizeDeg } from "../geometry/angle.js";
import {
  composePose,
  DEFAULT_TOLERANCE,
  invertPose,
  type Pose,
  type PoseTolerance,
  poseGap,
} from "../geometry/pose.js";
import type { ConnectorStep } from "./steps.js";
import { maxReach } from "./steps.js";

/**
 * Finding a run of track that joins two open ends.
 *
 * The problem is a search in SE(2): each piece is a fixed rigid transform from
 * the end you attach to, to the end you leave by, and a run is their product.
 * Close the gap and you need that product to equal it.
 *
 * A table over poses is hopeless on its own - a two-metre board at half a
 * millimetre and half a degree is billions of cells. What saves it is the shape
 * of the problem: the answer is nearly always two to six pieces, while the
 * library offers around sixty moves. Deep-and-narrow would suit a plain search;
 * shallow-and-wide suits meeting in the middle. Tabulating poses reachable in i
 * moves from one end and j moves from the other, then joining the two tables,
 * turns b^n work into roughly 2·b^(n/2) - for six pieces, thousands of states
 * instead of tens of billions.
 *
 * It is still dynamic programming; the memo key is a quantised pose, and the
 * observation it rests on is that two runs arriving at the same pose are
 * interchangeable from there on, whatever they were made of.
 */

export interface ConnectorPlan {
  /** The pieces to lay, in order from the starting end. */
  readonly steps: ConnectorStep[];
  /** How far the joint still misses by, once these are laid. */
  readonly gap: { position: number; angle: number };
  /** Pieces the plan needs beyond what the inventory holds. */
  readonly toBuy: number;
}

export interface ConnectorOptions {
  readonly maxPieces?: number;
  readonly tolerance?: PoseTolerance;
  /** Owned stock by piece id; plans that use it are preferred. */
  readonly inventory?: Readonly<Record<string, number>>;
  /** Give up rather than grind: states examined before returning nothing. */
  readonly stateBudget?: number;
}

const DEFAULTS = {
  maxPieces: 6,
  tolerance: DEFAULT_TOLERANCE,
  stateBudget: 400_000,
};

interface Node {
  readonly pose: Pose;
  readonly steps: ConnectorStep[];
}

/**
 * A run of pieces taking `from` to `to`, both being open ends in world space.
 *
 * Returns the fewest pieces that close the gap, preferring plans that use track
 * already owned, or `null` if nothing within `maxPieces` will do it.
 */
export function findConnector(
  from: Pose,
  to: Pose,
  steps: readonly ConnectorStep[],
  options: ConnectorOptions = {},
): ConnectorPlan | null {
  const maxPieces = options.maxPieces ?? DEFAULTS.maxPieces;
  const tolerance = options.tolerance ?? DEFAULTS.tolerance;
  const budget = options.stateBudget ?? DEFAULTS.stateBudget;
  if (steps.length === 0 || maxPieces < 1) return null;

  // Everything is relative to the starting end, and the run has to arrive facing
  // back into the destination - two mating ends point opposite ways.
  const goal = composePose(invertPose(from), { ...to, angle: to.angle + 180 });
  const reach = maxReach(steps);

  const forward: Table[] = [tableOf([{ pose: { x: 0, y: 0, angle: 0 }, steps: [] }], tolerance)];
  const backward: Table[] = [tableOf([{ pose: goal, steps: [] }], tolerance)];

  let examined = 0;

  // Shortest first: check every split of n moves before growing the tables for
  // n+1, so the first plan found is the one with the fewest pieces.
  for (let total = 1; total <= maxPieces; total++) {
    const forwardDepth = Math.ceil(total / 2);
    const backwardDepth = total - forwardDepth;

    while (forward.length <= forwardDepth) {
      const deepest = forward.at(-1);
      if (!deepest) break;

      const grown = grow(deepest, steps, goal, reach, maxPieces, tolerance, false);
      examined += grown.size;
      forward.push(grown);
    }
    while (backward.length <= backwardDepth) {
      const deepest = backward.at(-1);
      if (!deepest) break;

      const grown = grow(deepest, steps, goal, reach, maxPieces, tolerance, true);
      examined += grown.size;
      backward.push(grown);
    }
    if (examined > budget) return null;

    for (let ahead = 0; ahead <= total; ahead++) {
      const behindTable = backward[total - ahead];
      const aheadTable = forward[ahead];
      if (!aheadTable || !behindTable) continue;

      const plan = join(aheadTable, behindTable, goal, tolerance, options.inventory);
      if (plan) return plan;
    }
  }
  return null;
}

// --------------------------------------------------------------- tabulation

/** Reachable poses at one depth, best plan per quantised pose. */
type Table = Map<string, Node>;

function tableOf(nodes: readonly Node[], tolerance: PoseTolerance): Table {
  const table: Table = new Map();
  for (const node of nodes) table.set(key(node.pose, tolerance), node);
  return table;
}

/**
 * One move deeper.
 *
 * Backward growth walks the goal towards the start: the forward half must reach
 * `goal · R⁻¹` for the remaining run R, so appending a move backwards means
 * right-multiplying by that move's inverse.
 */
function grow(
  previous: Table,
  steps: readonly ConnectorStep[],
  goal: Pose,
  reach: number,
  maxPieces: number,
  tolerance: PoseTolerance,
  backwards: boolean,
): Table {
  const next: Table = new Map();

  for (const node of previous.values()) {
    for (const step of steps) {
      const pose = backwards
        ? composePose(node.pose, invertPose(step.transform))
        : composePose(node.pose, step.transform);

      // Nothing can close a gap it cannot physically still cross.
      const remaining = maxPieces - node.steps.length - 1;
      if (!withinReach(pose, goal, remaining, reach, tolerance, backwards)) continue;

      const slot = key(pose, tolerance);
      if (next.has(slot)) continue;

      next.set(slot, {
        pose,
        steps: backwards ? [step, ...node.steps] : [...node.steps, step],
      });
    }
  }
  return next;
}

/**
 * Could a run still get from here to where it must be?
 *
 * Straight-line distance over the longest single move is a lower bound on the
 * moves left, so anything beyond it is unreachable and can be dropped. Cheap,
 * admissible, and it does most of the pruning.
 */
function withinReach(
  pose: Pose,
  goal: Pose,
  remaining: number,
  reach: number,
  tolerance: PoseTolerance,
  backwards: boolean,
): boolean {
  const target = backwards ? { x: 0, y: 0 } : goal;
  const distance = Math.hypot(pose.x - target.x, pose.y - target.y);

  return distance <= remaining * reach + tolerance.position;
}

// ------------------------------------------------------------------- joining

function join(
  forward: Table,
  backward: Table,
  goal: Pose,
  tolerance: PoseTolerance,
  inventory: Readonly<Record<string, number>> | undefined,
): ConnectorPlan | null {
  let best: ConnectorPlan | null = null;

  for (const node of forward.values()) {
    // The two halves meet at a pose, so probe the cells around it: quantising
    // puts near-identical poses in neighbouring buckets as often as the same one.
    for (const slot of neighbourhood(node.pose, tolerance)) {
      const other = backward.get(slot);
      if (!other) continue;

      const plan = assess([...node.steps, ...other.steps], goal, tolerance, inventory);
      if (plan && (best === null || better(plan, best))) best = plan;
    }
  }
  return best;
}

/** Does the run actually land on the goal, and what does it cost to build? */
function assess(
  steps: ConnectorStep[],
  goal: Pose,
  tolerance: PoseTolerance,
  inventory: Readonly<Record<string, number>> | undefined,
): ConnectorPlan | null {
  let pose: Pose = { x: 0, y: 0, angle: 0 };
  for (const step of steps) pose = composePose(pose, step.transform);

  const gap = poseGap(pose, goal);
  if (gap.position > tolerance.position || gap.angle > tolerance.angle) return null;

  return { steps, gap, toBuy: countToBuy(steps, inventory) };
}

/** How many pieces the plan needs that are not already in the box. */
function countToBuy(
  steps: readonly ConnectorStep[],
  inventory: Readonly<Record<string, number>> | undefined,
): number {
  if (!inventory) return 0;

  const remaining = new Map<string, number>();
  let toBuy = 0;

  for (const step of steps) {
    const left = remaining.get(step.definitionId) ?? inventory[step.definitionId] ?? 0;
    if (left > 0) remaining.set(step.definitionId, left - 1);
    else {
      remaining.set(step.definitionId, 0);
      toBuy += 1;
    }
  }
  return toBuy;
}

/** Fewer pieces first, then fewer to buy, then the tighter joint. */
function better(candidate: ConnectorPlan, incumbent: ConnectorPlan): boolean {
  if (candidate.steps.length !== incumbent.steps.length) {
    return candidate.steps.length < incumbent.steps.length;
  }
  if (candidate.toBuy !== incumbent.toBuy) return candidate.toBuy < incumbent.toBuy;
  return candidate.gap.position < incumbent.gap.position;
}

// -------------------------------------------------------------- quantisation

function key(pose: Pose, tolerance: PoseTolerance): string {
  const turns = Math.round(360 / tolerance.angle);
  const angle = Math.round(normalizeDeg(pose.angle) / tolerance.angle) % turns;

  return `${Math.round(pose.x / tolerance.position)}:${Math.round(pose.y / tolerance.position)}:${angle}`;
}

/** The cell a pose falls in, and the twenty-six around it. */
function neighbourhood(pose: Pose, tolerance: PoseTolerance): string[] {
  const turns = Math.round(360 / tolerance.angle);
  const x = Math.round(pose.x / tolerance.position);
  const y = Math.round(pose.y / tolerance.position);
  const a = Math.round(normalizeDeg(pose.angle) / tolerance.angle);

  const slots: string[] = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let da = -1; da <= 1; da++) {
        slots.push(`${x + dx}:${y + dy}:${(((a + da) % turns) + turns) % turns}`);
      }
    }
  }
  return slots;
}
