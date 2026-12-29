/**
 * Just enough PDF to write a drawing.
 *
 * Hand-written rather than pulled in, because the subset a track template needs
 * is tiny - pages, lines, curves, a little text - and because a 1:1 template
 * has to be exactly 1:1. Generating the file ourselves fixes the media box at
 * A4 to the point, so "actual size" on any printer is the real thing; going
 * through the browser's print dialog leaves the scale to whatever the user's
 * driver last remembered, which for a template you lay track on is not a
 * detail.
 */

/** PostScript points per millimetre. */
export const MM_TO_PT = 72 / 25.4;

export interface PdfPage {
  readonly widthPt: number;
  readonly heightPt: number;
  /** Content stream operators, already assembled. */
  readonly content: string;
}

export interface PdfInfo {
  readonly title?: string;
  readonly creator?: string;
}

export function buildPdf(pages: readonly PdfPage[], info: PdfInfo = {}): Uint8Array {
  const objects: string[] = [];
  /** Reserve an object number now, fill it in later; ids are 1-based. */
  const reserve = () => objects.push("");

  reserve(); // 1 catalog
  reserve(); // 2 page tree
  reserve(); // 3 font
  reserve(); // 4 document info

  const pageIds: number[] = [];
  for (const page of pages) {
    const contentId = objects.push(
      `<< /Length ${byteLength(page.content)} >>\nstream\n${page.content}\nendstream`,
    );
    const pageId = objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${round(page.widthPt)} ${round(page.heightPt)}] ` +
        `/Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  objects[0] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  // WinAnsi so an umlaut in a layout's name prints as one.
  objects[2] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  objects[3] = `<< /Title ${pdfString(info.title ?? "Track plan")} /Creator ${pdfString(info.creator ?? "Open Model Railway Planner")} >>`;

  return assemble(objects);
}

function assemble(objects: readonly string[]): Uint8Array {
  let out = "%PDF-1.4\n";
  // A comment of high bytes, which is what tells a transfer program the file is
  // binary even though most of it reads as text.
  out += "%âãÏÓ\n";

  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(byteLength(out));
    out += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });

  const xref = byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 4 0 R >>\n`;
  out += `startxref\n${xref}\n%%EOF\n`;

  return latin1(out);
}

/** A PDF literal string, with the three characters that must be escaped. */
export function pdfString(value: string): string {
  const safe = [...value]
    .map((character) => ((character.codePointAt(0) ?? 63) > 255 ? "?" : character))
    .join("");

  return `(${safe.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)")})`;
}

/**
 * Bytes, not characters: the cross-reference table is a table of byte offsets,
 * and one accented character in a title would push every later object out by
 * one and make the file unreadable.
 */
function byteLength(value: string): number {
  return value.length;
}

function latin1(value: string): Uint8Array {
  const bytes = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i++) bytes[i] = value.charCodeAt(i) & 0xff;
  return bytes;
}

export function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** `r g b` in the 0-1 PDF takes, from the colours a scene carries. */
export function pdfColour(colour: string): string {
  const rgb = parseColour(colour);
  return `${round(rgb[0])} ${round(rgb[1])} ${round(rgb[2])}`;
}

function parseColour(colour: string): [number, number, number] {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(colour.trim());
  if (hex?.[1]) {
    const digits =
      hex[1].length === 3 ? [...hex[1]].map((character) => character + character).join("") : hex[1];
    return [0, 2, 4].map((at) => Number.parseInt(digits.slice(at, at + 2), 16) / 255) as [
      number,
      number,
      number,
    ];
  }

  const hsl = /^hsl\(\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%\s*\)$/i.exec(colour.trim());
  if (hsl) {
    return fromHsl(Number(hsl[1]), Number(hsl[2]) / 100, Number(hsl[3]) / 100);
  }
  return [0, 0, 0];
}

function fromHsl(hue: number, saturation: number, lightness: number): [number, number, number] {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const shade = (n: number) => {
    const k = (n + hue / 30) % 12;
    return lightness - (chroma / 2) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [shade(0), shade(8), shade(4)];
}
