import { DEG_TO_RAD, normalizeSignedDeg } from "../geometry/angle.js";
import {
  arcBow,
  type Bezier,
  bezierBetween,
  bezierMinRadiusMm,
  bezierSegments,
  DEFAULT_BOW,
} from "../geometry/bezier.js";
import { pathLength } from "../geometry/path.js";
import { IDENTITY_POSE, type Pose } from "../geometry/pose.js";
import type { Segment } from "../geometry/segment.js";
import { angleOf } from "../geometry/vec.js";
import { type DerivedPiece, ORIGIN_PORT } from "../library/derive.js";
import type { TrackPiece } from "../library/schema.js";

/**
 * Flexible track: a length of rail bent to fit rather than a shape from a
 * catalogue.
 *
 * Every other piece is the same in every plan - a 24188 is a 24188 - so its
 * geometry belongs to the library. A flex piece is the exception the library
 * cannot hold: what it *is* is decided when it is laid, by the two ends it has
 * to join. So the shape is stored with the piece on the plan, and the library
 * entry keeps only the two facts that are the same in every packet: how long the
 * piece is, and how far the rail will bend before it kinks.
 *
 * The shape is held as the far end's pose in the piece's own frame, plus how
 * hard the curve is pulled along each end tangent. Ends first, because the ends
 * are the part that is not free: they are wherever the track being joined
 * happens to be. What the rail does in between is the only thing left to choose,
 * and one number at each end is enough to choose it.
 */

export interface FlexShape {
  /**
   * The far end, in the piece's own frame: the origin port sits at (0,0) and
   * travel into the piece heads along +x, so this is where the rail comes out
   * and which way it is pointing when it does.
   */
  readonly to: Pose;
  /** How far the curve is pulled along the entry tangent, as a fraction of the chord. */
  readonly bowFrom: number;
  /** The same at the far end. */
  readonly bowTo: number;
}

/** What the packet says: how much rail there is, and what it will take. */
export interface FlexLimits {
  readonly maxLengthMm: number;
  readonly minRadiusMm: number;
}

/**
 * A little slack on the length, because the chain of arcs the curve is cut into
 * measures a hair differently from the curve itself, and nobody lays track to a
 * hundredth of a millimetre.
 */
export const FLEX_SLACK_MM = 0.5;

/**
 * How far under the stated minimum radius a curve may measure and still count.
 *
 * An even bend is laid as a true arc and needs none of this. A shape with its
 * ends forced - a flex bent to meet a joint at both ends - is a cubic, and a
 * cubic through a sharp turn dips a few percent tighter than the circle it
 * stands for somewhere in the middle. That dip is in the drawing, not in the
 * rail, and refusing a joint over it would be refusing something anybody could
 * lay. Five percent covers the dip up to about 145 degrees, which is more than
 * a single length of flex can turn at any sensible radius.
 */
export const FLEX_RADIUS_SLACK = 0.05;

export function flexLimits(piece: TrackPiece): FlexLimits | null {
  return piece.flex;
}

export function isFlex(piece: TrackPiece): boolean {
  return piece.flex !== null;
}

/**
 * A length of flex as it comes out of the packet: straight, and all of it.
 *
 * Every shape it can be bent into is shorter than this one, so this is both the
 * honest starting point and the only one that needs no decision from anybody.
 */
export function defaultFlexShape(piece: TrackPiece): FlexShape | null {
  const limits = flexLimits(piece);
  if (!limits) return null;

  const length = limits.maxLengthMm || nominalLength(piece);
  return { to: { x: length, y: 0, angle: 0 }, bowFrom: DEFAULT_BOW, bowTo: DEFAULT_BOW };
}

function nominalLength(piece: TrackPiece): number {
  const path = piece.paths[0];
  return path ? pathLength(path.segments) : 0;
}

export function flexCurve(shape: FlexShape): Bezier {
  return bezierBetween(IDENTITY_POSE, shape.to, shape.bowFrom, shape.bowTo);
}

/** True while it is still the straight length it came as. */
function isStraight(shape: FlexShape): boolean {
  return Math.abs(shape.to.y) < 1e-6 && Math.abs(shape.to.angle % 360) < 1e-6 && shape.to.x > 0;
}

/**
 * The plain circular bend, where that is what this shape is.
 *
 * Dragging a flex end makes an even curve, and an even curve is a circle - so
 * the commonest shape of all is one the track format can hold exactly, as the
 * arc it really is rather than as a cubic standing in for one. That matters
 * beyond tidiness: a flex bent to R 360 then reads as R 360 to the millimetre,
 * mates with the R1 curves either side of it, and is not turned away by a limit
 * it actually meets.
 *
 * A shape is that curve when its far end lies on the circle leaving the piece
 * along its own axis - the turn is twice the angle of the chord - and both
 * handles are pulled to the length that puts a cubic on that circle.
 */
function flexArc(shape: FlexShape): { radius: number; sweep: number } | null {
  const turn = normalizeSignedDeg(shape.to.angle);
  if (Math.abs(turn) < 1e-6) return null;

  const chordAngle = normalizeSignedDeg(angleOf({ x: shape.to.x, y: shape.to.y }));
  if (Math.abs(normalizeSignedDeg(turn - 2 * chordAngle)) > 1e-6) return null;

  const bow = arcBow(turn);
  if (Math.abs(shape.bowFrom - bow) > 1e-9 || Math.abs(shape.bowTo - bow) > 1e-9) return null;

  const chord = Math.hypot(shape.to.x, shape.to.y);
  return { radius: chord / (2 * Math.sin((Math.abs(turn) / 2) * DEG_TO_RAD)), sweep: turn };
}

export function flexSegments(shape: FlexShape): Segment[] {
  // Both of these are worth saying outright rather than cutting into two hundred
  // little pieces: an unbent length is one straight, an evenly bent one is one
  // arc, and everything downstream is happier for it.
  if (isStraight(shape)) return [{ line: shape.to.x }];

  const arc = flexArc(shape);
  if (arc) return [{ arc: { radius: arc.radius, sweep: arc.sweep } }];

  return bezierSegments(flexCurve(shape));
}

/** How much rail the shape uses - what has to be cut off the packet. */
export function flexLengthMm(shape: FlexShape): number {
  return pathLength(flexSegments(shape));
}

/** The tightest bend in it, in mm; `Infinity` while it is straight. */
export function flexRadiusMm(shape: FlexShape): number {
  if (isStraight(shape)) return Number.POSITIVE_INFINITY;

  const arc = flexArc(shape);
  return arc ? arc.radius : bezierMinRadiusMm(flexCurve(shape));
}

export type FlexFault = "too-long" | "too-tight";

/**
 * Why this shape cannot be built, if it cannot.
 *
 * Two ways to ask too much of a piece of flex: use more rail than the packet
 * holds, or bend it tighter than rail bends. Both are answered before the shape
 * is committed rather than after, so the end simply stops moving - which is what
 * the real thing does in your hands.
 */
export function flexFault(shape: FlexShape, limits: FlexLimits): FlexFault | null {
  if (flexLengthMm(shape) > limits.maxLengthMm + FLEX_SLACK_MM) return "too-long";
  if (flexRadiusMm(shape) < limits.minRadiusMm * (1 - FLEX_RADIUS_SLACK)) return "too-tight";
  return null;
}

/**
 * How hard to pull the curve out of each end, as multiples of the pull that
 * would make it a circle.
 *
 * The circle first, because an even bend is what rail does when it is left
 * alone and it is the gentlest shape between two ends. The rest are tried in
 * case the ends are set at angles no circle joins, which is the ordinary case
 * for an S between two straights.
 */
const BOW_FACTORS = [1, 0.8, 1.25, 0.62, 1.55, 0.48, 1.9];

/**
 * The gentlest way of bending this shape that the rail will actually take, or
 * `null` when there is none.
 *
 * Asked when both ends are spoken for - joining a flex to an open end fixes
 * where it goes and which way it points, leaving only how hard the curve leaves
 * each end. Rather than refuse the joint because the first guess kinks, the
 * curve is eased out until it is one that can be laid.
 */
export function easeFlex(shape: FlexShape, limits: FlexLimits): FlexShape | null {
  let best: FlexShape | null = null;
  let gentlest = 0;
  const circle = arcBow(shape.to.angle);

  // Each end is pulled independently: a curve that has to leave one end hard and
  // arrive gently at the other is a common shape on a real board, and insisting
  // on the same pull at both ends would refuse joints that can plainly be made.
  for (const from of BOW_FACTORS) {
    for (const to of BOW_FACTORS) {
      const candidate: FlexShape = {
        ...shape,
        bowFrom: circle * from,
        bowTo: circle * to,
      };

      // The tight bend is what usually rules a shape out, and it is the cheaper
      // of the two questions, so it is asked first.
      const radius = flexRadiusMm(candidate);
      if (radius <= gentlest || radius < limits.minRadiusMm) continue;
      if (flexFault(candidate, limits)) continue;

      gentlest = radius;
      best = candidate;
    }
  }
  return best;
}

/**
 * The piece as it has actually been bent.
 *
 * The definition's own straight is replaced by the curve, and the far port moves
 * to where the rail now ends. Everything downstream - drawing, the vehicle, the
 * checks, the parts list - goes on reading an ordinary piece with ordinary
 * segments, and never learns that this one was bent to fit.
 */
export function bendPiece(base: DerivedPiece, shape: FlexShape): DerivedPiece {
  const path = base.piece.paths[0];
  if (!path || base.piece.paths.length !== 1) return base;

  return {
    piece: { ...base.piece, paths: [{ ...path, segments: flexSegments(shape) }] },
    ports: {
      [path.from]: ORIGIN_PORT,
      [path.to]: { x: shape.to.x, y: shape.to.y, angle: shape.to.angle },
    },
  };
}

/** The same length of flex, taken to a different far end. */
export function flexTo(shape: FlexShape, to: Pose): FlexShape {
  return { ...shape, to };
}

/** Mirrored across the entry tangent, for a piece that has been flipped. */
export function mirrorFlex(shape: FlexShape): FlexShape {
  return { ...shape, to: { x: shape.to.x, y: -shape.to.y, angle: -shape.to.angle } };
}
