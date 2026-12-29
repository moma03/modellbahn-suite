import { useMemo } from "react";
import { catenaryTopIconUrl, lookupCatenary, lookupPiece } from "@/app/library-source";
import { useEditor } from "@/app/store";
import { useWorkspace } from "@/app/workspace";
import type { Vec } from "@/core/geometry/vec";
import type { Layout } from "@/core/layout/model";
import {
  catenaryIndex,
  type DrawnWire,
  drawnWires,
  endPoint,
  type StandingCatenary,
  standingCatenary,
} from "@/core/layout/wire";

const MAST = "#334155";
/** Contact wire: warm against grey track, because it is not track. */
const WIRE = "#b45309";
/** A cross span carries wire rather than being it, so it reads as structure. */
const SPAN = "#475569";
const PICKED = "#0ea5e9";

/**
 * Overhead line on the plan, seen from above.
 *
 * A mast is drawn as its own footprint beside the rail with its brackets
 * reaching out over the roads it carries, which is what a plan of one would
 * show - the picture of a mast standing up belongs in the catalogue, not on a
 * drawing looking straight down at the railway. The bracket is drawn rather than
 * pictured because its length is a published number: how far that mast holds the
 * wire from its own foot.
 *
 * The pin at the end of each bracket is the point of all of it. Wire is strung
 * from pin to pin, and a cross span's own wire is a pin's worth of fixing all
 * along its length, so the roads under it can be wired wherever they run.
 */
export function CatenaryShapes({
  layout,
  selected,
  scale,
}: {
  layout: Layout;
  selected: string | null;
  scale: number;
}) {
  const signalDrag = useEditor((state) => state.signalDrag);
  const accessoryDrag = useEditor((state) => state.accessoryDrag);
  const selectedWire = useEditor((state) => state.selectedWire);
  const wireFrom = useEditor((state) => state.wireFrom);
  const wireTo = useEditor((state) => state.wireTo);
  const size = useWorkspace((state) => state.signalScale);
  const mode = useWorkspace((state) => state.mode);

  // Stringing wire is the catenary job, and pins are only in the way of the
  // others: they would sit over the very track a signal is being placed against.
  const stringing = mode === "catenary";

  // The mast being dragged stands where it would land rather than where it still
  // is, so the wire on it follows the pointer with it.
  const shown = useMemo(
    () =>
      signalDrag
        ? {
            ...layout,
            accessories: { ...layout.accessories, [signalDrag.uid]: signalDrag.preview },
          }
        : layout,
    [layout, signalDrag],
  );

  const masts = useMemo(() => catenaryIndex(shown, lookupPiece, lookupCatenary), [shown]);
  const wires = useMemo(() => drawnWires(shown, masts), [shown, masts]);

  const ghost = accessoryDrag?.preview
    ? standingCatenary(shown, lookupPiece, lookupCatenary, accessoryDrag.preview)
    : null;
  const armedAt = wireFrom ? endPoint(shown, masts, wireFrom) : null;

  return (
    <g>
      {/* Under the masts, so a mast is never buried by what hangs off it. */}
      {wires.map((drawn) => (
        <WireLine
          key={drawn.wire.uid}
          drawn={drawn}
          selected={drawn.wire.uid === selectedWire}
          scale={scale}
        />
      ))}

      {[...masts.values()].map((mast) => (
        <MastShape
          key={mast.uid}
          mast={mast}
          selected={mast.uid === selected}
          scale={scale}
          size={size}
          stringing={stringing}
          armed={wireFrom?.accessory === mast.uid ? wireFrom.pin : null}
        />
      ))}

      {/* One coming in from the library, drawn exactly where it would land. */}
      {ghost && (
        <g opacity={0.65} className="pointer-events-none">
          <MastShape
            mast={ghost}
            selected={false}
            scale={scale}
            size={size}
            stringing={false}
            armed={null}
          />
        </g>
      )}

      {/* The run in hand: from the fixing you armed to wherever the pointer is,
          so the span you are about to make is one you can see first. */}
      {armedAt && wireTo && (
        <line
          x1={armedAt.x}
          y1={armedAt.y}
          x2={wireTo.x}
          y2={wireTo.y}
          stroke={WIRE}
          strokeWidth={1.5}
          strokeDasharray="5 4"
          vectorEffect="non-scaling-stroke"
          className="pointer-events-none"
        />
      )}
    </g>
  );
}

function MastShape({
  mast,
  selected,
  scale,
  size,
  stringing,
  armed,
}: {
  mast: StandingCatenary;
  selected: boolean;
  scale: number;
  /** Multiple of the drawing's normal size, from the settings. */
  size: number;
  stringing: boolean;
  /** Which of this mast's pins wire is being strung from, if any. */
  armed: number | null;
}) {
  const { uid, part, pose, onTrack, pins, span } = mast;

  // The published footprint where there is one, and a legible minimum where
  // there is not: a mast is a few millimetres square, which is nothing at the
  // zoom a whole layout is drawn at.
  const footMm = Math.max((part.baseWidthMm ?? 8) * size, 9 / scale);
  const url = catenaryTopIconUrl(part);

  // The drawing is made with its top toward the road the mast serves, so it is
  // turned to face that way: on the right hand of the track that is the way the
  // rail runs, on the left it is the other way about.
  const turn = pose.angle + (mast.side === "right" ? 0 : 180);

  return (
    <g data-signal={uid} className="cursor-pointer">
      <title>
        {part.name.en} ({part.article})
      </title>

      {/* Each bracket, out to the pin it holds the wire at. */}
      {pins.map((pin, index) => (
        <line
          // The pin's number is its identity: it is the second bracket because
          // of where the library lists it, not because of where it happens to be.
          // biome-ignore lint/suspicious/noArrayIndexKey: the index is the pin
          key={`bracket-${index}`}
          x1={pose.x}
          y1={pose.y}
          x2={pin.x}
          y2={pin.y}
          stroke={MAST}
          strokeWidth={1.2}
          vectorEffect="non-scaling-stroke"
        />
      ))}

      {/* A cross span's own wire, which is a fixing all along its length. */}
      {span && pins[0] && pins[1] && (
        <>
          <line
            x1={pins[0].x}
            y1={pins[0].y}
            x2={pins[1].x}
            y2={pins[1].y}
            stroke={SPAN}
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
          />
          {stringing && (
            <line
              data-catenary-span={`${uid}:0`}
              x1={pins[0].x}
              y1={pins[0].y}
              x2={pins[1].x}
              y2={pins[1].y}
              stroke="transparent"
              strokeWidth={12 / scale}
              className="cursor-crosshair"
            />
          )}
        </>
      )}

      {/* Standing beside no track at all, which the checks report. */}
      {!onTrack && (
        <circle
          cx={pose.x}
          cy={pose.y}
          r={footMm + 3}
          fill="none"
          stroke="#d97706"
          strokeWidth={1.5}
          strokeDasharray="4 3"
          vectorEffect="non-scaling-stroke"
        />
      )}

      <g transform={`translate(${pose.x} ${pose.y}) rotate(${turn})`}>
        {selected && (
          <rect
            x={-footMm / 2 - 2}
            y={-footMm / 2 - 2}
            width={footMm + 4}
            height={footMm + 4}
            rx={2}
            fill={PICKED}
            fillOpacity={0.3}
          />
        )}

        {url ? (
          <image
            href={url}
            x={-footMm / 2}
            y={-footMm / 2}
            width={footMm}
            height={footMm}
            preserveAspectRatio="xMidYMid meet"
          />
        ) : (
          <rect x={-footMm / 2} y={-footMm / 2} width={footMm} height={footMm} fill="#94a3b8" />
        )}
      </g>

      {/* Grab area for the mast itself, before the pins so they stay on top. */}
      <circle cx={pose.x} cy={pose.y} r={Math.max(footMm, 8 / scale)} fill="transparent" />

      {stringing &&
        pins.map((pin, index) => (
          <Pin
            // biome-ignore lint/suspicious/noArrayIndexKey: the index is the pin
            key={`pin-${index}`}
            uid={uid}
            index={index}
            at={pin}
            armed={armed === index}
            scale={scale}
          />
        ))}
    </g>
  );
}

/**
 * A point wire hangs from, and the thing you actually click.
 *
 * Sized in pixels rather than millimetres: a fixing is a hook, and how big a
 * hook is has nothing to do with how far out the plan is zoomed.
 */
function Pin({
  uid,
  index,
  at,
  armed,
  scale,
}: {
  uid: string;
  index: number;
  at: Vec;
  armed: boolean;
  scale: number;
}) {
  return (
    <circle
      data-catenary-pin={`${uid}:${index}`}
      cx={at.x}
      cy={at.y}
      r={Math.max(4 / scale, 1.2)}
      className={`cursor-crosshair ${armed ? "fill-amber-400" : "fill-white hover:fill-sky-300"}`}
      stroke={armed ? "#b45309" : MAST}
      strokeWidth={1.2}
      vectorEffect="non-scaling-stroke"
    />
  );
}

function WireLine({
  drawn,
  selected,
  scale,
}: {
  drawn: DrawnWire;
  selected: boolean;
  scale: number;
}) {
  const { wire, from, to, spanMm } = drawn;

  return (
    <g data-wire={wire.uid} className="cursor-pointer">
      <title>{`${Math.round(spanMm)} mm span`}</title>

      <line
        x1={from.x}
        y1={from.y}
        x2={to.x}
        y2={to.y}
        stroke={selected ? PICKED : WIRE}
        strokeWidth={selected ? 2.5 : 1.6}
        vectorEffect="non-scaling-stroke"
      />
      {/* Wire is a hair's breadth on the board and has to be catchable anyway -
          both to pick it, and to hang more wire from it. */}
      <line
        x1={from.x}
        y1={from.y}
        x2={to.x}
        y2={to.y}
        stroke="transparent"
        strokeWidth={10 / scale}
      />
    </g>
  );
}
