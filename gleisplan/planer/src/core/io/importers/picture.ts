import {
  decodeText,
  head,
  type ImportedPicture,
  ImportError,
  type ImportResult,
  type Importer,
  num,
} from "./types.js";
import { parseXml, refuseDtd } from "./xml.js";

/**
 * A scan, photo or drawing as a picture under the plan.
 *
 * SVG is kept as a picture too: it is only ever shown through an image element,
 * where a browser runs no script and loads nothing from elsewhere - its markup
 * never becomes part of this page.
 */

/** The app scales anything large down before it is stored. */
export const MAX_PICTURE_BYTES = 20 * 1024 * 1024;
const MAX_SVG_BYTES = 4 * 1024 * 1024;
const MAX_PIXELS = 50_000_000;
const FIRST_WIDTH_MM = 3000;

const isPng = (b: Uint8Array) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
const isJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const isSvg = (b: Uint8Array) => /^\s*(<\?xml[\s\S]*?)?<svg[\s>]|<svg\s[^>]*xmlns/.test(head(b));

function pngSize(b: Uint8Array): [number, number] | null {
  if (b.length < 24) return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return [view.getUint32(16), view.getUint32(20)];
}

/** Walk the segments to the start-of-frame, which states the size. */
function jpegSize(b: Uint8Array): [number, number] | null {
  let at = 2;
  while (at + 9 < b.length && b[at] === 0xff) {
    const marker = b[at + 1] as number;
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = ((b[at + 5] as number) << 8) | (b[at + 6] as number);
      const width = ((b[at + 7] as number) << 8) | (b[at + 8] as number);
      return [width, height];
    }
    at += 2 + (((b[at + 2] as number) << 8) | (b[at + 3] as number));
  }
  return null;
}

function svgSize(b: Uint8Array): [number, number] | null {
  const text = decodeText(b);
  refuseDtd(text);
  const root = parseXml(text);
  if (root.name !== "svg") return null;
  const box = (root.attributes.viewBox ?? "")
    .trim()
    .split(/[\s,]+/)
    .map(num);
  const length = (value: string | undefined) => num(value?.replace(/(px|pt|mm|cm|in)$/, ""));
  const width = length(root.attributes.width) ?? box[2];
  const height = length(root.attributes.height) ?? box[3];
  return width && height ? [width, height] : null;
}

export const picture: Importer = {
  recognise: (_name, bytes) => isPng(bytes) || isJpeg(bytes) || isSvg(bytes),

  read(_name, bytes): ImportResult {
    const type: ImportedPicture["type"] = isPng(bytes) ? "png" : isJpeg(bytes) ? "jpg" : "svg";
    if (bytes.length > (type === "svg" ? MAX_SVG_BYTES : MAX_PICTURE_BYTES)) {
      throw new ImportError("This picture is too large. Export it smaller and try again.");
    }
    const size =
      type === "png" ? pngSize(bytes) : type === "jpg" ? jpegSize(bytes) : svgSize(bytes);
    const [width, height] = size ?? [0, 0];
    if (!(width > 0 && height > 0))
      throw new ImportError("This picture is broken or states no size.");
    if (type !== "svg" && width * height > MAX_PIXELS) {
      throw new ImportError("This picture has too many pixels (more than 50 million).");
    }
    return {
      format: type === "svg" ? "SVG picture" : "Picture",
      tracks: [],
      lines: [],
      picture: { bytes, type, width, height },
      layers: [],
      scaleName: null,
      units: "picture",
      mmPerUnit: FIRST_WIDTH_MM / width,
      found: [{ label: `pixels wide, ${Math.round(height)} high`, count: Math.round(width) }],
      warnings: ["Set the scale afterwards: tap two points and type the real distance."],
    };
  },
};
