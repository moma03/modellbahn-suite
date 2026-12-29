import { fromAngle } from "@/core/geometry/vec";
import { type PortRef, portKey, samePort } from "@/core/layout/model";
import type { PortAt } from "@/core/layout/query";

/**
 * Free ends of the layout. One of them is "active": the next piece taken from
 * the palette attaches there, so a whole run of track can be laid without ever
 * positioning anything by hand.
 *
 * When a piece is selected, clicking a port sends that piece to it instead.
 */
/** Whether the main pointer is a finger, which needs a much bigger target than a mouse. */
const COARSE_POINTER =
  typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;
/** Screen radius of the invisible target under a finger. */
const TOUCH_HIT_PX = 22;

export function PortMarkers({
  ports,
  active,
  scale,
  targeting,
  transformFor,
  highlighted,
  repeatHint,
  bridgeHint,
}: {
  ports: readonly PortAt[];
  active: PortRef | null;
  scale: number;
  /** What another click on the active end would lay, if anything. */
  repeatHint?: string;
  /** Offered on every *other* end while one is marked: shift-click bridges the two. */
  bridgeHint?: string;
  /** True when a click would move the selected piece here rather than mark the end. */
  targeting: boolean;
  /**
   * Live transform for markers on pieces being dragged. Shares the pieces'
   * transform, so an end stays welded to its piece through a snap's rotation
   * instead of catching up only once the drag is committed.
   */
  transformFor?: (ref: PortRef) => string | undefined;
  /** Ends that would join if the drag were released now. */
  highlighted?: ReadonlySet<string>;
}) {
  // Markers are sized in world units but drawn at a constant size on screen.
  const radius = 5 / scale;
  const tick = 16 / scale;

  return (
    <g>
      {ports.map((port) => {
        const isActive = active !== null && samePort(active, port.ref);
        const willJoin = highlighted?.has(portKey(port.ref)) ?? false;
        const direction = fromAngle(port.pose.angle, tick);

        return (
          <g
            key={portKey(port.ref)}
            data-port-key={portKey(port.ref)}
            transform={transformFor?.(port.ref)}
            className={targeting ? "cursor-copy" : "cursor-pointer"}
          >
            {isActive && repeatHint && <title>{repeatHint}</title>}
            {!isActive && bridgeHint && <title>{bridgeHint}</title>}
            {willJoin && (
              <circle
                cx={port.pose.x}
                cy={port.pose.y}
                r={radius * 3}
                fill="#22c55e"
                fillOpacity={0.25}
                stroke="#16a34a"
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
              />
            )}
            {isActive && (
              <line
                x1={port.pose.x}
                y1={port.pose.y}
                x2={port.pose.x + direction.x}
                y2={port.pose.y + direction.y}
                stroke="#f59e0b"
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
              />
            )}
            <circle
              cx={port.pose.x}
              cy={port.pose.y}
              r={isActive ? radius * 1.6 : radius}
              fill={willJoin ? "#22c55e" : isActive ? "#f59e0b" : targeting ? "#bae6fd" : "#ffffff"}
              stroke={willJoin ? "#15803d" : isActive ? "#b45309" : "#0ea5e9"}
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
            {/* Generous invisible target so ports stay clickable when zoomed out. */}
            <circle
              cx={port.pose.x}
              cy={port.pose.y}
              r={COARSE_POINTER ? TOUCH_HIT_PX / scale : radius * 2.5}
              fill="transparent"
            />
          </g>
        );
      })}
    </g>
  );
}
