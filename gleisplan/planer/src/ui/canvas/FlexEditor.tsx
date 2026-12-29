import { lookupPiece } from "@/app/library-source";
import { type FlexHandle, flexReadout, useEditor } from "@/app/store";
import { transformPoint } from "@/core/geometry/pose";
import type { Vec } from "@/core/geometry/vec";
import { type FlexShape, flexCurve, flexLimits } from "@/core/layout/flex";
import { toPose } from "@/core/layout/model";
import { isPortOpen, pieceGeometry } from "@/core/layout/query";
import { type Camera, toScreen } from "@/render/camera";

const HANDLE = "#0ea5e9";
const GUIDE = "#94a3b8";

/**
 * The handles a length of flex is bent by.
 *
 * Three of them, and they are the three things about a bent rail that can
 * actually be chosen: where the far end goes, and how hard the curve leaves each
 * end. Where the near end goes is not among them - that is where the piece is
 * laid, and moving it is moving the piece.
 *
 * An end that has been joined to something does not move, because it is where
 * that something is. Its handle is still there to pull the curve out of it,
 * which is the whole trick of flex between two fixed ends: both ends are
 * spoken for, and the shape between them is yours.
 */
export function FlexEditor({ scale }: { scale: number }) {
  const layout = useEditor((state) => state.layout);
  const selection = useEditor((state) => state.selection);
  const flexDrag = useEditor((state) => state.flexDrag);

  const bending = selection.map((uid) => layout.pieces[uid]).filter((placed) => placed?.flex);

  return (
    <g>
      {bending.map((placed) => {
        if (!placed?.flex) return null;

        const shape = flexDrag?.uid === placed.uid ? flexDrag.shape : placed.flex;
        const derived = pieceGeometry(placed, lookupPiece);
        const far = derived?.piece.paths[0]?.to;

        // A joined end is wherever the track it joins is; only its pull is free.
        const jointed = far === undefined || !isPortOpen(layout, { piece: placed.uid, port: far });

        const frame = toPose(placed.placement);
        const curve = flexCurve(shape);
        const world = (local: Vec) => transformPoint(frame, local);

        return (
          <g key={placed.uid} data-flex={placed.uid}>
            <Guide from={world(curve.p0)} to={world(curve.p1)} />
            <Guide from={world(curve.p3)} to={world(curve.p2)} />

            <Handle at={world(curve.p1)} scale={scale} handle="bow:from" />
            <Handle at={world(curve.p2)} scale={scale} handle="bow:to" />
            {!jointed && <Handle at={world(curve.p3)} scale={scale} handle="end" end />}
          </g>
        );
      })}
    </g>
  );
}

function Guide({ from, to }: { from: Vec; to: Vec }) {
  return (
    <line
      x1={from.x}
      y1={from.y}
      x2={to.x}
      y2={to.y}
      stroke={GUIDE}
      strokeWidth={1}
      strokeDasharray="3 3"
      vectorEffect="non-scaling-stroke"
      className="pointer-events-none"
    />
  );
}

function Handle({
  at,
  scale,
  handle,
  end = false,
}: {
  at: Vec;
  scale: number;
  handle: string;
  end?: boolean;
}) {
  const r = (end ? 6 : 4.5) / scale;

  return (
    <circle
      data-flex-handle={handle}
      cx={at.x}
      cy={at.y}
      r={r}
      fill={end ? "#ffffff" : HANDLE}
      stroke={HANDLE}
      strokeWidth={end ? 2 : 1}
      vectorEffect="non-scaling-stroke"
      className="cursor-grab active:cursor-grabbing"
    />
  );
}

/** `end`, `bow:from`, `bow:to` - what the press landed on. */
export function parseFlexHandle(key: string): FlexHandle {
  return key === "bow:from"
    ? { kind: "bow", at: "from" }
    : key === "bow:to"
      ? { kind: "bow", at: "to" }
      : { kind: "end" };
}

/**
 * What the bend measures while it is being made.
 *
 * Rail used against rail in the packet, and the tightest curve in it, because
 * those are the two numbers that decide whether the shape on the screen is one
 * that can be laid on a board. Both go amber as they come up against the limit -
 * which is also the moment the end stops following the pointer.
 */
export function FlexReadout({ camera }: { camera: Camera }) {
  const flexDrag = useEditor((state) => state.flexDrag);
  const placed = useEditor((state) => (flexDrag ? state.layout.pieces[flexDrag.uid] : undefined));

  if (!flexDrag || !placed) return null;

  const base = lookupPiece(placed.def);
  const limits = base ? flexLimits(base.piece) : null;
  if (!limits) return null;

  const reading = flexReadout(flexDrag.shape, limits);
  const end = endOf(flexDrag.shape, placed.placement.x, placed.placement.y, placed.placement.angle);
  const at = toScreen(camera, end);

  return (
    <div
      className="pointer-events-none absolute z-20 -translate-x-1/2 translate-y-4 rounded-lg border border-slate-200 bg-white/95 px-2 py-1 shadow-lg backdrop-blur"
      style={{ left: at.x, top: at.y }}
    >
      <p className="flex items-center gap-2 text-[11px] tabular-nums">
        <span className={reading.atLengthLimit ? "text-amber-700" : "text-slate-600"}>
          {Math.round(reading.lengthMm)} mm
        </span>
        <span className="text-slate-300">|</span>
        <span className={reading.atRadiusLimit ? "text-amber-700" : "text-slate-600"}>
          {Number.isFinite(reading.radiusMm) ? `R ${Math.round(reading.radiusMm)}` : "straight"}
        </span>
        <span className="text-slate-300">|</span>
        <span className="text-slate-400">{Math.round(reading.offcutMm)} mm left</span>
      </p>
      {flexDrag.snap && (
        <p className="text-[10px] leading-snug text-sky-700">Joins the end it is resting on</p>
      )}
    </div>
  );
}

/** The far end in world millimetres, for putting the readout beside it. */
function endOf(shape: FlexShape, x: number, y: number, angle: number): Vec {
  return transformPoint({ x, y, angle }, { x: shape.to.x, y: shape.to.y });
}
