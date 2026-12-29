import { ImportError } from "./types.js";

/**
 * A reader for the little XML these importers need: elements and attributes.
 *
 * It refuses a DTD outright - which is where entity expansion and references to
 * other files live - knows only the five built-in entities and character
 * references, and limits depth and number of elements.
 */

export interface XmlElement {
  readonly name: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: XmlElement[];
}

const MAX_DEPTH = 64;
const MAX_ELEMENTS = 200_000;
const MAX_TAG = 1 << 20;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]{1,7}|[a-z]{2,4});/g, (whole, name: string) => {
    if (name[0] !== "#") return ENTITIES[name] ?? whole;
    const code = name[1] === "x" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

export function refuseDtd(text: string): void {
  if (/<!(DOCTYPE|ENTITY)/i.test(text)) {
    throw new ImportError("This XML file carries a DTD, which is refused.");
  }
}

export function parseXml(text: string): XmlElement {
  refuseDtd(text);
  const root: XmlElement = { name: "", attributes: {}, children: [] };
  const stack: XmlElement[] = [root];
  let count = 0;
  let at = text.indexOf("<");

  const broken = () => new ImportError("This XML file is broken or cut off.");

  while (at !== -1) {
    if (text.startsWith("<!--", at) || text.startsWith("<![CDATA[", at)) {
      const end = text.indexOf(text[at + 2] === "-" ? "-->" : "]]>", at);
      if (end === -1) throw broken();
      at = text.indexOf("<", end + 3);
      continue;
    }
    // The closing bracket, not one inside a quoted value.
    let end = at + 1;
    let quote = "";
    for (; end < text.length; end++) {
      const c = text[end] as string;
      if (quote) {
        if (c === quote) quote = "";
      } else if (c === '"' || c === "'") quote = c;
      else if (c === ">") break;
    }
    if (end >= text.length || end - at > MAX_TAG) throw broken();
    const tag = text.slice(at + 1, end);
    at = text.indexOf("<", end + 1);

    if (tag[0] === "?" || tag[0] === "!") continue;
    if (tag[0] === "/") {
      const open = stack.pop();
      if (!open || stack.length === 0 || open.name !== tag.slice(1).trim()) throw broken();
      continue;
    }

    const name = /^[^\s/]+/.exec(tag)?.[0];
    if (!name) throw broken();
    const attributes: Record<string, string> = Object.create(null);
    const pattern = /([^\s=/<>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g;
    pattern.lastIndex = name.length;
    for (let match = pattern.exec(tag); match; match = pattern.exec(tag)) {
      attributes[match[1] as string] = decodeEntities(match[2] ?? match[3] ?? "");
    }

    if (++count > MAX_ELEMENTS) throw new ImportError("This XML file has too many elements.");
    const element: XmlElement = { name, attributes, children: [] };
    (stack[stack.length - 1] as XmlElement).children.push(element);
    if (!tag.endsWith("/")) {
      stack.push(element);
      if (stack.length > MAX_DEPTH) throw new ImportError("This XML file is nested too deeply.");
    }
  }

  const first = root.children[0];
  if (stack.length !== 1 || !first) throw broken();
  return first;
}
