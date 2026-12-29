import { boundsHeight, boundsWidth } from "@/core/geometry/bounds";
import { segmentsToSvgPath } from "../path-to-svg";
import type { Scene, SceneItem } from "../scene";

/**
 * The scene as a standalone SVG document.
 *
 * Self-contained on purpose: no stylesheet, no fonts to fetch, no script. That
 * is what lets the same string be pasted into somebody's club site, opened in a
 * drawing program, or handed to a canvas to be turned into a PNG.
 */

export interface SvgOptions {
  /** Painted behind everything. `null` leaves it transparent. */
  readonly background?: string | null;
  /** Overrides the physical size; by default the drawing is its true size in mm. */
  readonly widthPx?: number;
  readonly title?: string;
}

export function sceneToSvg(scene: Scene, options: SvgOptions = {}): string {
  const { bounds } = scene;
  const width = boundsWidth(bounds);
  const height = boundsHeight(bounds);
  const size =
    options.widthPx === undefined
      ? `width="${round(width)}mm" height="${round(height)}mm"`
      : `width="${round(options.widthPx)}" height="${round((options.widthPx * height) / width)}"`;

  const background =
    options.background == null
      ? ""
      : `<rect x="${round(bounds.minX)}" y="${round(bounds.minY)}" width="${round(width)}" ` +
        `height="${round(height)}" fill="${options.background}"/>`;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" ${size}`,
    ` viewBox="${round(bounds.minX)} ${round(bounds.minY)} ${round(width)} ${round(height)}">`,
    options.title ? `<title>${escapeXml(options.title)}</title>` : "",
    background,
    // Round joins everywhere: track is a continuous ribbon, and a mitre at the
    // join between two segments of one piece would show as a spike.
    `<g stroke-linecap="round" stroke-linejoin="round">`,
    ...scene.items.map(toSvg),
    `</g></svg>`,
  ].join("");
}

function toSvg(item: SceneItem): string {
  if (item.kind === "label") {
    // Painted stroke-first, so the halo knocks the track out from under the text
    // rather than sitting on top of it. An article number with a centreline
    // through it is exactly as useful as no article number.
    return (
      `<text x="${round(item.at.x)}" y="${round(item.at.y)}" font-size="${round(item.sizeMm)}"` +
      ` text-anchor="middle" dominant-baseline="middle" fill="${item.colour}"` +
      ` stroke="#ffffff" stroke-width="${round(item.sizeMm * 0.4)}" paint-order="stroke"` +
      ` font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${escapeXml(item.text)}</text>`
    );
  }

  if (item.kind === "rings") {
    const d = item.rings.map(ringToPath).join(" ");
    return (
      `<path d="${d}" fill="${item.fill ?? "none"}" stroke="${item.colour}"` +
      ` stroke-width="${round(item.widthMm)}"/>`
    );
  }

  const dash = item.dashed
    ? ` stroke-dasharray="${round(item.widthMm * 3)} ${round(item.widthMm * 2)}"`
    : "";
  return (
    `<path d="${segmentsToSvgPath(item.start, item.segments)}" fill="none"` +
    ` stroke="${item.colour}" stroke-width="${round(item.widthMm)}"${dash}/>`
  );
}

function ringToPath(ring: readonly { x: number; y: number }[]): string {
  if (ring.length === 0) return "";

  const [first, ...rest] = ring;
  if (!first) return "";

  return `M ${round(first.x)} ${round(first.y)} ${rest
    .map((point) => `L ${round(point.x)} ${round(point.y)}`)
    .join(" ")} Z`;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
