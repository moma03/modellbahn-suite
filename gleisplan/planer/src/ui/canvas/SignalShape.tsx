import { lookupCatenary, lookupPiece, lookupSignal, signalIconUrl } from "@/app/library-source";
import { useEditor } from "@/app/store";
import { type IconStyle, useWorkspace } from "@/app/workspace";
import { accessoryPose } from "@/core/layout/accessory";
import type { Layout, PlacedAccessory } from "@/core/layout/model";

const MAST = "#334155";

/**
 * How big the drawing is on the board, in mm, per style.
 *
 * The real signal is drawn standing up from the track; the panel symbol lies
 * along it, head first, the way an interlocking diagram draws one. Both are
 * boxes the file's own drawing is fitted into, so a replacement SVG of any shape
 * lands in the right place without anybody touching these numbers.
 */
const BOX: Record<IconStyle, { widthMm: number; heightMm: number }> = {
  signal: { widthMm: 20, heightMm: 48 },
  schematic: { widthMm: 44, heightMm: 16 },
};

/**
 * Signals, drawn where the track puts them and turned with it.
 *
 * Turned with it, rather than kept upright on screen: a plan you have swung
 * round to work on a yard head-on would otherwise have every signal facing a
 * direction the railway does not go. The real-signal drawing stands up from the
 * rail it governs, on the side it stands; the panel symbol lies along the track,
 * pointing the way it reads.
 */
export function SignalShapes({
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
  const style = useWorkspace((state) => state.signalIconStyle);
  const signalScale = useWorkspace((state) => state.signalScale);

  // Catenary stands beside the track the same way and is drawn by its own
  // component: a plan shows a mast from above, and a signal as the signal.
  const signals = Object.values(layout.accessories).filter(
    (accessory) => lookupCatenary(accessory.def) === undefined,
  );

  return (
    <g>
      {signals.map((accessory) => (
        <SignalShape
          key={accessory.uid}
          // While it is being dragged the preview holds where it would land, so
          // the signal follows the pointer - and shows the road it has clicked
          // against - without every millimetre becoming an edit.
          accessory={signalDrag?.uid === accessory.uid ? signalDrag.preview : accessory}
          layout={layout}
          selected={accessory.uid === selected}
          scale={scale}
          style={style}
          size={signalScale}
        />
      ))}

      {/* One coming in from the library, drawn exactly where it would land - so
          the drop is a decision you can see before you make it. */}
      {accessoryDrag?.preview && !lookupCatenary(accessoryDrag.preview.def) && (
        <g opacity={0.65} className="pointer-events-none">
          <SignalShape
            accessory={accessoryDrag.preview}
            layout={layout}
            selected={false}
            scale={scale}
            style={style}
            size={signalScale}
          />
        </g>
      )}
    </g>
  );
}

function SignalShape({
  accessory,
  layout,
  selected,
  scale,
  style,
  size,
}: {
  accessory: PlacedAccessory;
  layout: Layout;
  selected: boolean;
  scale: number;
  style: IconStyle;
  /** Multiple of the drawing's normal size, from the settings. */
  size: number;
}) {
  const signal = lookupSignal(accessory.def);
  const standing = signal ? accessoryPose(layout, lookupPiece, signal, accessory) : null;
  if (!signal || !standing) return null;

  const { pose, onTrack } = standing;
  const url = signalIconUrl(signal, style);
  const normal = BOX[style];
  const box = { widthMm: normal.widthMm * size, heightMm: normal.heightMm * size };

  // Both drawings lie along the track rather than upright on screen: a plan
  // swung round to work on a yard head-on would otherwise have every signal
  // pointing a way the railway does not go. The panel symbol reads head first
  // along the direction of travel; the real signal is turned so its own top -
  // the head a driver reads - points that same way.
  const turn = style === "schematic" ? pose.angle : pose.angle + 90;

  return (
    <g data-signal={accessory.uid} className="cursor-pointer">
      <title>
        {signal.name.en}
        {accessory.addresses.length === 0
          ? " (not wired)"
          : ` (address ${accessory.addresses.join(", ")})`}
      </title>

      {/* The tie back to the rail it governs. A signal beside four parallel
          tracks is otherwise a symbol floating in the ballast with no way of
          telling which road it belongs to - and one beside no track at all gets
          a ring instead, since there is nothing to tie it to. */}
      {onTrack ? (
        <line
          x1={onTrack.x}
          y1={onTrack.y}
          x2={pose.x}
          y2={pose.y}
          stroke={MAST}
          strokeOpacity={0.5}
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
      ) : (
        <circle
          cx={pose.x}
          cy={pose.y}
          r={Math.max(box.widthMm, box.heightMm) / 2 + 3}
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
            x={-box.widthMm / 2 - 2}
            y={-box.heightMm / 2 - 2}
            width={box.widthMm + 4}
            height={box.heightMm + 4}
            rx={3}
            fill="#0ea5e9"
            fillOpacity={0.3}
          />
        )}

        {url ? (
          <image
            href={url}
            x={-box.widthMm / 2}
            y={-box.heightMm / 2}
            width={box.widthMm}
            height={box.heightMm}
            preserveAspectRatio="xMidYMid meet"
          />
        ) : (
          // Only where the library names no drawing: something to click, and a
          // visible gap where a signal ought to be pictured.
          <rect
            x={-box.widthMm / 2}
            y={-box.heightMm / 2}
            width={box.widthMm}
            height={box.heightMm}
            rx={2}
            fill="#94a3b8"
          />
        )}
      </g>

      {/* Generous invisible target, so a signal stays clickable when zoomed out. */}
      <circle cx={pose.x} cy={pose.y} r={Math.max(box.widthMm, 10 / scale)} fill="transparent" />
    </g>
  );
}
