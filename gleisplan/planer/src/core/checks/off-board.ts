import { samplePathEvenly } from "../geometry/path.js";
import { composePose } from "../geometry/pose.js";
import { isInsideBoard } from "../layout/board.js";
import { toPose } from "../layout/model.js";
import { pieceGeometry } from "../layout/query.js";
import { entryPose } from "../library/derive.js";
import type { CheckContext, Finding } from "./types.js";

/**
 * Track running off the baseboard.
 *
 * The point of drawing the board at all: a plan that does not fit is the one
 * problem you cannot discover by looking at the track alone.
 */
export function checkOffBoard({ layout, lookup }: CheckContext): Finding[] {
  const board = layout.board;
  if (!board) return [];

  const strayed: string[] = [];
  let firstPoint: { x: number; y: number } | undefined;

  for (const placed of Object.values(layout.pieces)) {
    const derived = pieceGeometry(placed, lookup);
    if (!derived) continue;

    const pose = toPose(placed.placement);
    let outside = false;

    for (const path of derived.piece.paths) {
      const port = derived.ports[path.from];
      if (!port) continue;

      // Evenly: a long straight can leave the board and come back between its ends.
      for (const sample of samplePathEvenly(
        composePose(pose, entryPose(port)),
        path.segments,
        20,
      )) {
        if (isInsideBoard(board, sample)) continue;

        outside = true;
        firstPoint ??= { x: sample.x, y: sample.y };
        break;
      }
      if (outside) break;
    }
    if (outside) strayed.push(placed.uid);
  }

  if (strayed.length === 0) return [];

  return [
    {
      rule: "off-board",
      severity: "error",
      message: `${strayed.length} ${strayed.length === 1 ? "piece runs" : "pieces run"} off the baseboard.`,
      pieces: strayed,
      at: firstPoint,
    },
  ];
}
