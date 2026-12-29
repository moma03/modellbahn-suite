import { boundsHeight, boundsWidth } from "@/core/geometry/bounds";
import type { Layout } from "@/core/layout/model";
import type { PieceLookup } from "@/core/layout/query";
import { layoutStats } from "@/core/layout/stats";
import { layoutToDxf } from "@/render/export/dxf";
import { sceneToEmbed } from "@/render/export/embed";
import { sceneToTiledPdf } from "@/render/export/pdf";
import { svgToPng } from "@/render/export/png";
import { sceneToSvg } from "@/render/export/svg";
import { buildScene } from "@/render/scene";
import { formatLength } from "@/ui/format";
import { downloadBlob, downloadText } from "./files";

/**
 * Taking the plan somewhere else.
 *
 * Four errands, and each wants a different picture of the same layout: a
 * builder's template is line art at full size, a forum post is a small colour
 * drawing, and a router wants no picture at all - only the outline it has to
 * cut. They share the scene and part company after it.
 */

/** Wide enough to read the article numbers on a phone, small enough to post. */
const PNG_WIDTH_PX = 2400;

export interface ExportResult {
  readonly message: string;
}

export function exportPdf(layout: Layout, lookup: PieceLookup, name: string): ExportResult {
  const scene = buildScene(layout, lookup, { style: "print" });
  const { bytes, sheets, columns, rows } = sceneToTiledPdf(scene, name);

  downloadBlob(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), `${name} 1to1.pdf`);
  return {
    message:
      `${sheets} A4 sheet${sheets === 1 ? "" : "s"}, ${columns} across by ${rows} down. ` +
      `Print at 100% with no page scaling, then check the 100 mm bar before you cut.`,
  };
}

export async function exportPng(
  layout: Layout,
  lookup: PieceLookup,
  name: string,
  byArticle: boolean,
): Promise<ExportResult> {
  const scene = buildScene(layout, lookup, { byArticle });
  const width = boundsWidth(scene.bounds);
  const height = boundsHeight(scene.bounds);
  const svg = sceneToSvg(scene, { background: "#ffffff", widthPx: PNG_WIDTH_PX });

  const blob = await svgToPng(svg, PNG_WIDTH_PX, (PNG_WIDTH_PX * height) / width);
  downloadBlob(blob, `${name}.png`);
  return { message: `Written as a ${PNG_WIDTH_PX} pixel wide PNG.` };
}

export function exportDxf(layout: Layout, lookup: PieceLookup, name: string): ExportResult {
  downloadText(layoutToDxf(layout, lookup), `${name}.dxf`, "application/dxf");

  const board = layout.board
    ? ""
    : " There is no baseboard on this plan, so only the track went out.";
  return {
    message: `Written in millimetres, on layers BOARD, ROADBED and TRACK.${board}`,
  };
}

/**
 * The embed goes to the clipboard, because that is where it is going next.
 * Some browsers refuse the clipboard outside a user gesture, so a file is the
 * fallback rather than a dead button.
 */
export async function exportEmbed(
  layout: Layout,
  lookup: PieceLookup,
  name: string,
): Promise<ExportResult> {
  const scene = buildScene(layout, lookup);
  const stats = layoutStats(layout, lookup);
  const html = sceneToEmbed(scene, {
    title: name,
    caption:
      `${name} — ${formatLength(boundsWidth(scene.bounds))} × ` +
      `${formatLength(boundsHeight(scene.bounds))}, ${stats.pieces} pieces, ` +
      `${formatLength(stats.trackLengthMm)} of track`,
  });

  try {
    await navigator.clipboard.writeText(html);
    return { message: "Embed code copied. Paste it into your page or post." };
  } catch {
    downloadText(html, `${name} embed.html`, "text/html");
    return { message: "The clipboard was not available, so the embed went to a file instead." };
  }
}
