import { normalizeDeg } from "../geometry/angle.js";
import { pathEnd, reversePath } from "../geometry/path.js";
import type { Pose } from "../geometry/pose.js";
import type { PortPose, TrackPiece } from "./schema.js";

/**
 * Segments are authoritative; port poses are derived from them.
 *
 * A library file therefore cannot contain a port that disagrees with its own
 * geometry - the disagreement is not representable. Catalog dimensions go in
 * `assertPorts` and are checked against the derived values in `validate.ts`.
 */

export interface DerivedPiece {
  readonly piece: TrackPiece;
  readonly ports: Readonly<Record<string, PortPose>>;
}

/** The origin port is pinned here; every other port falls out of the segments. */
export const ORIGIN_PORT: PortPose = { x: 0, y: 0, angle: 180 };

/**
 * Pose for travelling *into* the piece from a port. Port angles face outward, so
 * entering means heading the opposite way.
 */
export function entryPose(port: PortPose): Pose {
  return { x: port.x, y: port.y, angle: port.angle + 180 };
}

/** A traversal ends at a port, still heading outward - which is the port's angle. */
function portAtExit(exit: Pose): PortPose {
  return { x: exit.x, y: exit.y, angle: normalizeDeg(exit.angle) };
}

export interface DerivationResult {
  readonly ports: Record<string, PortPose>;
  /** Ports named by a path but not reachable from the origin. */
  readonly unresolved: string[];
}

export function derivePorts(piece: TrackPiece): DerivationResult {
  const ports: Record<string, PortPose> = { [piece.origin]: ORIGIN_PORT };

  // A road the origin cannot reach has to say where it starts - see `at` in the
  // schema. Seeded first so the relaxation below can walk outward from it.
  for (const path of piece.paths) {
    if (path.at) ports[path.from] ??= path.at;
  }

  // Paths may be listed in any order and walked from either end, so relax until
  // nothing new resolves rather than assuming a convenient ordering.
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const path of piece.paths) {
      const from = ports[path.from];
      const to = ports[path.to];

      if (from && !to) {
        ports[path.to] = portAtExit(pathEnd(entryPose(from), path.segments));
        progressed = true;
      } else if (to && !from) {
        ports[path.from] = portAtExit(pathEnd(entryPose(to), reversePath(path.segments)));
        progressed = true;
      }
    }
  }

  const named = new Set(piece.paths.flatMap((path) => [path.from, path.to]));
  const unresolved = [...named].filter((name) => !ports[name]).sort();

  return { ports, unresolved };
}

/** All port names, origin first, then alphabetical. */
export function portNames(derived: DerivedPiece): string[] {
  const rest = Object.keys(derived.ports)
    .filter((name) => name !== derived.piece.origin)
    .sort();
  return [derived.piece.origin, ...rest];
}
