import { angleDelta } from "../../geometry/angle.js";
import { type Pose, transformPoint } from "../../geometry/pose.js";
import type { DerivedPiece } from "../../library/derive.js";
import type { TrackSystem } from "../../library/schema.js";
import type { ImportedTrack, ImportResult } from "./types.js";

/**
 * Which piece of the chosen track system an imported one is: first by article
 * number, then by shape. Both need the shape to fit, within the tolerance below,
 * so a wrong article number never puts the wrong piece on the board.
 */
export const MATCH_TOLERANCE = { positionMm: 1, angleDeg: 1 } as const;

export interface Match {
  readonly track: ImportedTrack;
  readonly piece: DerivedPiece;
  readonly pose: Pose;
  readonly by: "article" | "shape";
}

export interface Unmatched {
  readonly track: ImportedTrack;
  readonly reason: string;
}

export interface MatchResult {
  readonly matched: readonly Match[];
  readonly unmatched: readonly Unmatched[];
}

const plain = (text: string) => text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** `HO` as XTrackCAD writes it and `H0` as we do are the same scale. */
const gauge = (name: string) => plain(name).replaceAll("o", "0");

/** Where `piece` would have to lie for its ends to be the imported ones, or `null`. */
export function fitPiece(track: ImportedTrack, piece: DerivedPiece): Pose | null {
  const ports = Object.values(piece.ports);
  const [first] = track.ends;
  if (!first || ports.length !== track.ends.length) return null;

  for (const port of ports) {
    const angle = first.angle - port.angle;
    const turned = transformPoint({ x: 0, y: 0, angle }, port);
    const pose = { x: first.x - turned.x, y: first.y - turned.y, angle };
    const free = new Set(ports);
    const fits = track.ends.every((end) => {
      for (const candidate of free) {
        const at = transformPoint(pose, candidate);
        if (
          Math.hypot(at.x - end.x, at.y - end.y) <= MATCH_TOLERANCE.positionMm &&
          Math.abs(angleDelta(candidate.angle + angle, end.angle)) <= MATCH_TOLERANCE.angleDeg
        ) {
          free.delete(candidate);
          return true;
        }
      }
      return false;
    });
    if (fits) return pose;
  }
  return null;
}

export function matchTracks(
  result: Pick<ImportResult, "tracks" | "scaleName">,
  system: TrackSystem | null,
  pieces: Iterable<DerivedPiece>,
  options: { byShape?: boolean } = {},
): MatchResult {
  const matched: Match[] = [];
  const unmatched: Unmatched[] = [];
  const own = system
    ? [...pieces].filter((p) => p.piece.system === system.id && p.piece.kind !== "flex")
    : [];
  const byArticle = new Map(own.map((p) => [plain(p.piece.article), p]));
  // A plan in another scale may share shapes by accident; it never shares pieces.
  const otherScale =
    system !== null && result.scaleName !== null && gauge(result.scaleName) !== gauge(system.scale);

  for (const track of result.tracks) {
    const miss = (reason: string) => unmatched.push({ track, reason });
    if (!system) {
      miss("no track system chosen");
      continue;
    }
    if (otherScale) {
      miss(`the plan is scale ${result.scaleName}, ${system.name.en} is ${system.scale}`);
      continue;
    }

    const maker = track.maker ? plain(track.maker) : null;
    const vendor = plain(system.vendor);
    const sameMaker = !maker || maker.includes(vendor) || vendor.includes(maker);
    const named = sameMaker && track.article ? byArticle.get(plain(track.article)) : undefined;
    const namedPose = named ? fitPiece(track, named) : null;
    if (named && namedPose) {
      matched.push({ track, piece: named, pose: namedPose, by: "article" });
      continue;
    }

    let found = false;
    for (const piece of options.byShape === false ? [] : own) {
      const pose = fitPiece(track, piece);
      if (pose) {
        matched.push({ track, piece, pose, by: "shape" });
        found = true;
        break;
      }
    }
    if (found) continue;

    miss(
      named
        ? `article ${track.article} has another shape here`
        : `no piece of this shape in ${system.name.en}`,
    );
  }
  return { matched, unmatched };
}
