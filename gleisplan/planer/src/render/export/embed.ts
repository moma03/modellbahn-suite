import { boundsHeight, boundsWidth } from "@/core/geometry/bounds";
import type { Scene } from "../scene";
import { sceneToSvg } from "./svg";

/**
 * A plan someone can paste into a forum post or a club page.
 *
 * Inline SVG rather than a link to an image: it needs nothing hosted anywhere,
 * it stays sharp at any size, and it is a few kilobytes where a screenshot of
 * the same plan is a few hundred. The wrapper keeps its shape as the page it
 * lands in gets narrower, which is the one thing that goes wrong when a fixed
 * drawing meets a column of text on a phone.
 */

export interface EmbedOptions {
  readonly title: string;
  /** A line under the drawing: size, piece count, whatever the plan is. */
  readonly caption?: string;
}

export function sceneToEmbed(scene: Scene, options: EmbedOptions): string {
  const width = boundsWidth(scene.bounds);
  const height = boundsHeight(scene.bounds);
  // The physical size comes off, because the wrapper's aspect ratio is what
  // holds the shape now. Leaving a width in millimetres on it would fix the
  // drawing at its real size and burst out of any column narrower than a
  // baseboard.
  const svg = sceneToSvg(scene, { background: "#ffffff", title: options.title }).replace(
    /^(<svg [^>]*?)width="[^"]*" height="[^"]*"/,
    '$1width="100%" height="100%"',
  );

  return [
    `<figure style="margin:0;max-width:100%">`,
    `<div style="position:relative;width:100%;aspect-ratio:${round(width)}/${round(height)}">`,
    svg.replace("<svg ", '<svg style="position:absolute;inset:0;width:100%;height:100%" '),
    `</div>`,
    options.caption
      ? `<figcaption style="font:12px/1.5 system-ui,sans-serif;color:#64748b;padding-top:6px">` +
        `${escapeHtml(options.caption)}</figcaption>`
      : "",
    `</figure>`,
  ]
    .filter(Boolean)
    .join("\n");
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
