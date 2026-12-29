import type { Vec } from "../../geometry/vec.js";

/**
 * What every importer produces, whatever it read: track pieces where the file
 * knows about pieces, plain lines for everything else, and what to tell the user.
 *
 * Positions are millimetres in the planner's frame (y down, headings clockwise
 * from +x) - except where `units` says the file did not state its unit, when they
 * are the file's own numbers and `mmPerUnit` is only a starting guess.
 *
 * Every importer treats its input as hostile: sizes, counts and depths are
 * limited, numbers that are not finite are dropped, and nothing a file points to
 * is ever loaded.
 */

export interface ImportedEnd {
  readonly x: number;
  readonly y: number;
  /** Outward heading in degrees. */
  readonly angle: number;
}

export interface ImportedTrack {
  readonly ends: readonly ImportedEnd[];
  /** The roads as flat polylines, for drawing what cannot be matched. */
  readonly lines: readonly number[][];
  readonly maker: string | null;
  readonly article: string | null;
  readonly name: string;
  readonly kind: "straight" | "curve" | "turnout" | "other";
  readonly lengthMm: number | null;
  readonly radiusMm: number | null;
  readonly angleDeg: number | null;
  readonly layer: number;
}

export interface ImportedPicture {
  readonly bytes: Uint8Array;
  readonly type: "png" | "jpg" | "svg";
  readonly width: number;
  readonly height: number;
}

export interface ImportResult {
  readonly format: string;
  readonly tracks: readonly ImportedTrack[];
  /** Everything that is not a track piece, as flat polylines. */
  readonly lines: readonly number[][];
  readonly picture: ImportedPicture | null;
  readonly layers: readonly string[];
  /** Modelling scale as the file states it, e.g. `H0`; `null` when it says none. */
  readonly scaleName: string | null;
  /** `mm`: true size. `ask`: the user names the unit. `picture`: set the scale afterwards. */
  readonly units: "mm" | "ask" | "picture";
  /** Millimetres per unit of the coordinates above; 1 when `units` is `mm`. */
  readonly mmPerUnit: number;
  /** What was found, for the preview. */
  readonly found: readonly { label: string; count: number }[];
  readonly warnings: readonly string[];
}

/** A file that will not be imported; the message is for the user. */
export class ImportError extends Error {}

export const MAX_TEXT_BYTES = 20 * 1024 * 1024;
export const MAX_TRACKS = 5000;
/** Points in all lines of one file together. */
export const MAX_POINTS = 200_000;
/** Nothing on a layout is further than a kilometre from the origin. */
const MAX_COORDINATE = 1e6;

/** A finite, sane number, or `null`. */
export function num(text: unknown): number | null {
  if (typeof text !== "string" || text.trim() === "") return null;
  const value = Number(text);
  return Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE ? value : null;
}

export function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Collects polylines and stops a file that has too many points. */
export class Lines {
  readonly all: number[][] = [];
  private points = 0;

  add(points: readonly Vec[]): void {
    if (points.length < 2) return;
    if (!points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) return;
    this.points += points.length;
    if (this.points > MAX_POINTS) {
      throw new ImportError("This drawing is too large to import (more than 200 000 points).");
    }
    this.all.push(points.flatMap((p) => [round(p.x), round(p.y)]));
  }
}

/** Points along a circle, angles in degrees, clockwise on screen. */
export function arcPoints(centre: Vec, radius: number, from: number, sweep: number): Vec[] {
  const turn = Math.max(-360, Math.min(360, sweep));
  const steps = Math.max(2, Math.ceil(Math.abs(turn) / 5));
  return Array.from({ length: steps + 1 }, (_, i) => {
    const angle = ((from + (turn * i) / steps) * Math.PI) / 180;
    return { x: centre.x + radius * Math.cos(angle), y: centre.y + radius * Math.sin(angle) };
  });
}

export function decodeText(bytes: Uint8Array): string {
  if (bytes.length > MAX_TEXT_BYTES) throw new ImportError("This file is too large to import.");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("latin1").decode(bytes);
  }
}

/** The first few kilobytes as text, for recognising a file. */
export function head(bytes: Uint8Array, length = 4096): string {
  return new TextDecoder("latin1").decode(bytes.subarray(0, length)).replace(/^ï»¿/, "");
}

export interface Importer {
  recognise(name: string, bytes: Uint8Array): boolean;
  read(name: string, bytes: Uint8Array): ImportResult;
}
