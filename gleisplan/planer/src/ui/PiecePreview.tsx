import { samplePath } from "@/core/geometry/path";
import { type DerivedPiece, entryPose } from "@/core/library/derive";
import { RAIL, ROADBED_EDGE, ROADBED_FILL } from "@/ui/canvas/PieceShape";
import { pieceStrokes } from "@/ui/canvas/piece-paths";

/**
 * A track piece drawn in its own frame, auto-fitted to the box.
 *
 * Uses the same roadbed-and-rails treatment as the board, so a symbol in the
 * library reads as the thing you will actually get rather than a bare line.
 */
export function PiecePreview({ piece: derived }: { piece: DerivedPiece }) {
  const { piece } = derived;
  const strokes = pieceStrokes(derived);
  const width = piece.roadbedWidth;

  return (
    <svg
      viewBox={fitViewBox(derived)}
      className="h-9 w-full overflow-visible"
      role="img"
      aria-label={piece.name.en}
      preserveAspectRatio="xMidYMid meet"
    >
      <title>{piece.name.en}</title>

      {strokes.map((stroke) => (
        <path
          key={`edge-${stroke.key}`}
          d={stroke.d}
          fill="none"
          stroke={ROADBED_EDGE}
          strokeWidth={width}
        />
      ))}
      {strokes.map((stroke) => (
        <path
          key={`bed-${stroke.key}`}
          d={stroke.d}
          fill="none"
          stroke={ROADBED_FILL}
          strokeWidth={width - 2.4}
        />
      ))}
      {strokes.map((stroke) => (
        <path
          key={stroke.key}
          d={stroke.d}
          fill="none"
          stroke={stroke.active ? RAIL : "#94a3b8"}
          strokeWidth={5}
          strokeDasharray={stroke.active ? undefined : "14 10"}
        />
      ))}
    </svg>
  );
}

/** Bounding box over sampled centrelines, padded by the roadbed half-width. */
function fitViewBox({ piece, ports }: DerivedPiece): string {
  const xs: number[] = [];
  const ys: number[] = [];

  for (const path of piece.paths) {
    const from = ports[path.from];
    if (!from) continue;
    for (const pose of samplePath(entryPose(from), path.segments)) {
      xs.push(pose.x);
      ys.push(pose.y);
    }
  }
  if (xs.length === 0) return "0 0 1 1";

  const pad = piece.roadbedWidth / 2 + 2;
  const minX = Math.min(...xs) - pad;
  const minY = Math.min(...ys) - pad;

  return `${minX} ${minY} ${Math.max(...xs) + pad - minX} ${Math.max(...ys) + pad - minY}`;
}
