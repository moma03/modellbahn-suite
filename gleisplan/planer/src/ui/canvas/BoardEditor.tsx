import { BOARD_STEP_DEG, BOARD_STEP_MM, useEditor } from "@/app/store";
import { angleOf, distance, type Vec } from "@/core/geometry/vec";
import { type BoardPart, partCentre, partOutline } from "@/core/layout/board";

const HANDLE = "#0ea5e9";
const DRAFT = "#0284c7";

/**
 * The baseboard while you are working on it: every shape outlined, with handles
 * to pull it about, and the shape being drawn by hand.
 *
 * Only on show in board mode. The rest of the time a baseboard is scenery for
 * the track - something to check the plan fits on - and handles all over it
 * would be so much furniture between you and the railway.
 */
export function BoardEditor({ scale }: { scale: number }) {
  const board = useEditor((state) => state.layout.board);
  const selected = useEditor((state) => state.selectedPart);
  const boardDrag = useEditor((state) => state.boardDrag);
  const draft = useEditor((state) => state.boardDraft);

  const parts = board?.parts ?? [];

  return (
    <g>
      {parts.map((part, index) => (
        <PartShape
          // A shape's place in the list is what the editor addresses it by.
          // biome-ignore lint/suspicious/noArrayIndexKey: the index is the shape's id
          key={`${part.kind}-${index + 1}`}
          part={boardDrag?.index === index ? boardDrag.preview : part}
          index={index}
          selected={selected === index}
          scale={scale}
        />
      ))}

      {draft && <DraftShape points={draft.points} at={draft.at} scale={scale} />}
    </g>
  );
}

function PartShape({
  part,
  index,
  selected,
  scale,
}: {
  part: BoardPart;
  index: number;
  selected: boolean;
  scale: number;
}) {
  const outline = partOutline(part);
  const points = outline.map((point) => `${point.x},${point.y}`).join(" ");

  return (
    <g>
      <polygon
        data-board-part={index}
        points={points}
        fill={selected ? "#0ea5e9" : "transparent"}
        fillOpacity={selected ? 0.08 : 1}
        stroke={selected ? HANDLE : "#cbd5e1"}
        strokeWidth={selected ? 2 : 1}
        strokeDasharray={selected ? undefined : "6 4"}
        vectorEffect="non-scaling-stroke"
        className="cursor-move"
      />

      {selected &&
        handlesOf(part).map((handle) => (
          <circle
            key={handle.key}
            data-board-part={index}
            data-board-handle={handle.key}
            cx={handle.at.x}
            cy={handle.at.y}
            r={6 / scale}
            fill="#ffffff"
            stroke={HANDLE}
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
            className="cursor-pointer"
          />
        ))}
    </g>
  );
}

/**
 * Where a shape can be taken hold of: the corners of a rectangle, the two radii
 * of an oval, every corner of one drawn by hand.
 *
 * The key doubles as the instruction - `corner:2`, `radius:x` - so the canvas
 * can hand a press straight to the editor without a second lookup.
 */
function handlesOf(part: BoardPart): { key: string; at: Vec }[] {
  if (part.kind === "rect") {
    return partOutline(part).map((at, index) => ({ key: `corner:${index}`, at }));
  }

  if (part.kind === "ellipse") {
    const centre = partCentre(part);
    return [
      { key: "radius:x", at: { x: centre.x + part.radiusXMm, y: centre.y } },
      { key: "radius:y", at: { x: centre.x, y: centre.y + part.radiusYMm } },
    ];
  }
  return part.points.map((at, index) => ({ key: `vertex:${index}`, at }));
}

/**
 * The shape being drawn, with the length and angle of the segment in hand.
 *
 * The numbers are the point of the tool: a baseboard is cut from a measurement,
 * and a corner placed "about there" is a corner you have to measure afterwards.
 */
function DraftShape({
  points,
  at,
  scale,
}: {
  points: readonly Vec[];
  at: Vec | null;
  scale: number;
}) {
  const last = points.at(-1);
  const first = points[0];

  return (
    <g className="pointer-events-none">
      {points.length > 1 && (
        <polyline
          points={points.map((point) => `${point.x},${point.y}`).join(" ")}
          fill="none"
          stroke={DRAFT}
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
      )}

      {/* The line back to the first corner: what pressing Enter would close. */}
      {first && last && points.length > 2 && (
        <line
          x1={last.x}
          y1={last.y}
          x2={first.x}
          y2={first.y}
          stroke={DRAFT}
          strokeOpacity={0.35}
          strokeWidth={1.5}
          strokeDasharray="8 6"
          vectorEffect="non-scaling-stroke"
        />
      )}

      {last && at && (
        <line
          x1={last.x}
          y1={last.y}
          x2={at.x}
          y2={at.y}
          stroke={DRAFT}
          strokeWidth={2}
          strokeDasharray="6 4"
          vectorEffect="non-scaling-stroke"
        />
      )}

      {points.map((point, index) => (
        <circle
          // Corners are placed in order and never reordered, so the index is
          // exactly what identifies one.
          // biome-ignore lint/suspicious/noArrayIndexKey: corners are identified by order
          key={`corner-${index + 1}`}
          cx={point.x}
          cy={point.y}
          r={5 / scale}
          fill="#ffffff"
          stroke={DRAFT}
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
      ))}

      {at && <circle cx={at.x} cy={at.y} r={4 / scale} fill={DRAFT} />}
    </g>
  );
}

/** The segment in hand, as the two numbers a sketch is drawn by. */
export function draftReading(points: readonly Vec[], at: Vec | null): { mm: number; deg: number } {
  const last = points.at(-1);
  if (!last || !at) return { mm: 0, deg: 0 };

  const away = { x: at.x - last.x, y: at.y - last.y };
  return { mm: distance(last, at), deg: angleOf(away) };
}

/** Where a corner lands when the numbers are typed rather than pointed at. */
export function pointFromReading(last: Vec, mm: number, deg: number): Vec {
  const radians = (deg * Math.PI) / 180;
  return { x: last.x + mm * Math.cos(radians), y: last.y + mm * Math.sin(radians) };
}

export { BOARD_STEP_DEG, BOARD_STEP_MM };
