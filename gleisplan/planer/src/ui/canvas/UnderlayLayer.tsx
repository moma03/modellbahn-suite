import { useEffect, useMemo, useState } from "react";
import { useImport } from "@/app/import";
import { useEditor } from "@/app/store";
import type { Underlay } from "@/core/layout/underlay";

/** The drawings and pictures under the plan. Scenery: no press ever lands on them. */
export function UnderlayLayer({ underlays }: { underlays: readonly Underlay[] }) {
  return (
    <g pointerEvents="none">
      {underlays.map((underlay) =>
        underlay.visible ? <Sheet key={underlay.uid} underlay={underlay} /> : null,
      )}
    </g>
  );
}

function Sheet({ underlay }: { underlay: Underlay }) {
  const moving = useImport((state) => (state.tool?.uid === underlay.uid ? state.drag : null));
  const x = underlay.x + (moving?.dx ?? 0);
  const y = underlay.y + (moving?.dy ?? 0);
  const path = useMemo(
    () => underlay.lines.map((line) => `M${line.join(" ")}`).join(""),
    [underlay.lines],
  );

  return (
    <g
      transform={`translate(${x} ${y}) rotate(${underlay.angle}) scale(${underlay.scale})`}
      opacity={underlay.opacity}
    >
      {underlay.kind === "image" ? (
        <Picture underlay={underlay} />
      ) : (
        <path
          d={path}
          fill="none"
          stroke="#475569"
          strokeWidth={1.25}
          vectorEffect="non-scaling-stroke"
        />
      )}
    </g>
  );
}

const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  svg: "image/svg+xml",
};

/**
 * The picture through an `<image>` element: for SVG that is the browser's locked
 * down mode, with no scripts and nothing loaded from elsewhere.
 */
function Picture({ underlay }: { underlay: Underlay }) {
  const bytes = useEditor((state) => state.documentAssets.get(underlay.asset ?? ""));
  const [url, setUrl] = useState<string>();

  useEffect(() => {
    if (!bytes) return;
    const type = TYPES[underlay.asset?.split(".").pop() ?? ""] ?? "";
    const next = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [bytes, underlay.asset]);

  return url ? (
    <image href={url} width={underlay.width} height={underlay.height} preserveAspectRatio="none" />
  ) : null;
}

/** The points tapped while setting the scale. */
export function ScaleMarks({ scale }: { scale: number }) {
  const tool = useImport((state) => state.tool);
  if (!tool || tool.points.length === 0) return null;
  const [first, second] = tool.points;

  return (
    <g pointerEvents="none" stroke="#dc2626" strokeWidth={2 / scale}>
      {first && second && <line x1={first.x} y1={first.y} x2={second.x} y2={second.y} />}
      {tool.points.map((point) => (
        <circle key={`${point.x} ${point.y}`} cx={point.x} cy={point.y} r={7 / scale} fill="none" />
      ))}
    </g>
  );
}
