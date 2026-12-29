/**
 * An SVG drawing rasterised to a PNG.
 *
 * The one export that needs a browser: everything else here is a string or a
 * byte array a test can read, but a bitmap needs something that can actually
 * paint. Done through an image and a canvas rather than a library, since that
 * is a dozen lines and any library would be doing the same thing.
 *
 * The SVG has to be self-contained for this to work at all - no stylesheet, no
 * web font, no external image - which it is, because the same string is also
 * what gets pasted into somebody's website.
 */

/** Beyond this the browser starts refusing to allocate, and nobody needs it. */
const MAX_PIXELS = 40e6;

export async function svgToPng(svg: string, widthPx: number, heightPx: number): Promise<Blob> {
  const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (widthPx * heightPx)));
  const width = Math.max(1, Math.round(widthPx * scale));
  const height = Math.max(1, Math.round(heightPx * scale));

  const image = await load(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser would not give us a canvas to draw on.");

  context.drawImage(image, 0, 0, width, height);

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("The image could not be encoded."))),
      "image/png",
    );
  });
}

function load(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The drawing could not be rendered as an image."));
    image.src = source;
  });
}
