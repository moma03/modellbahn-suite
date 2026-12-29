import { create } from "zustand";
import type { Vec } from "@/core/geometry/vec";
import { ImportError, type ImportResult, readImport } from "@/core/io/importers";
import { rescaleUnderlay, type Underlay } from "@/core/layout/underlay";
import { pickFileWithInput } from "./files";
import { useEditor } from "./store";

/**
 * Importing from another program, and handling the drawing underneath: what is
 * on screen while the user decides. Nothing here is part of the plan until it is
 * committed to the editor.
 */

/** Anything bigger is not read at all; the importers have tighter limits. */
const MAX_FILE_BYTES = 25 * 1024 * 1024;
/** A picture above either of these is scaled down, so that the plan stays small. */
const PICTURE_SIDE = 4000;
const PICTURE_BYTES = 3 * 1024 * 1024;

export interface UnderlayTool {
  readonly uid: string;
  readonly kind: "move" | "scale";
  /** The points tapped so far, for setting the scale. */
  readonly points: readonly Vec[];
}

interface ImportState {
  reading: boolean;
  pending: { name: string; result: ImportResult } | null;
  error: string | null;
  tool: UnderlayTool | null;
  /** A move in progress: where it started and how far it has gone. */
  drag: { from: Vec; dx: number; dy: number } | null;
}

export const useImport = create<ImportState>(() => ({
  reading: false,
  pending: null,
  error: null,
  tool: null,
  drag: null,
}));

export async function chooseImportFile(): Promise<void> {
  // No `accept`: a tablet would grey out the extensions it does not know.
  const file = await pickFileWithInput("");
  if (!file) return;
  useImport.setState({ reading: true, error: null, pending: null, tool: null });
  try {
    if (file.size > MAX_FILE_BYTES) throw new ImportError("This file is too large to import.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Let the "reading" notice be painted before a large file is chewed through.
    await new Promise((resolve) => setTimeout(resolve, 30));
    const result = await preparePicture(readImport(file.name, bytes));
    useImport.setState({ pending: { name: file.name, result } });
  } catch (error) {
    useImport.setState({
      error: error instanceof ImportError ? error.message : "This file could not be read.",
    });
  } finally {
    useImport.setState({ reading: false });
  }
}

/**
 * A photo states its size before it is turned the way up it was taken, and may
 * be far larger than a tracing needs. The browser knows both, so ask it.
 */
async function preparePicture(result: ImportResult): Promise<ImportResult> {
  const { picture } = result;
  if (!picture || picture.type === "svg" || typeof createImageBitmap !== "function") return result;

  const type = picture.type === "png" ? "image/png" : "image/jpeg";
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([picture.bytes as BlobPart], { type }));
  } catch {
    throw new ImportError("This picture is broken and could not be read.");
  }
  let { width, height } = bitmap;
  let { bytes, type: kind } = picture;

  if (Math.max(width, height) > PICTURE_SIDE || bytes.length > PICTURE_BYTES) {
    const factor = Math.min(1, PICTURE_SIDE / Math.max(width, height));
    width = Math.round(width * factor);
    height = Math.round(height * factor);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    const blob = await new Promise<Blob | null>((resolve) => {
      if (!context) return resolve(null);
      context.fillStyle = "#fff";
      context.fillRect(0, 0, width, height);
      context.drawImage(bitmap, 0, 0, width, height);
      canvas.toBlob(resolve, "image/jpeg", 0.8);
    });
    if (!blob) throw new ImportError("This picture is too large for this device.");
    bytes = new Uint8Array(await blob.arrayBuffer());
    kind = "jpg";
  }
  bitmap.close();

  const perUnit = (result.mmPerUnit * picture.width) / width;
  return { ...result, mmPerUnit: perUnit, picture: { bytes, type: kind, width, height } };
}

export const closeImport = (): void => useImport.setState({ pending: null, error: null });

export function startUnderlayTool(uid: string, kind: UnderlayTool["kind"]): void {
  useImport.setState({ tool: { uid, kind, points: [] }, drag: null });
}

export const stopUnderlayTool = (): void => useImport.setState({ tool: null, drag: null });

export function tapScalePoint(at: Vec): void {
  const { tool } = useImport.getState();
  if (tool?.kind !== "scale") return;
  const points = tool.points.length >= 2 ? [at] : [...tool.points, at];
  useImport.setState({ tool: { ...tool, points } });
}

/** The two tapped points are `realMm` apart. False when that cannot be so. */
export function applyScale(realMm: number): boolean {
  const { tool } = useImport.getState();
  const underlay = findUnderlay(tool?.uid);
  const [first, second] = tool?.points ?? [];
  if (!underlay || !first || !second) return false;
  const change = rescaleUnderlay(underlay, first, second, realMm);
  if (!change) return false;
  useEditor.getState().changeUnderlay(underlay.uid, change);
  stopUnderlayTool();
  useEditor.getState().fitToLayout();
  return true;
}

export function findUnderlay(uid: string | undefined): Underlay | undefined {
  return useEditor.getState().layout.underlays.find((underlay) => underlay.uid === uid);
}

export function beginUnderlayDrag(at: Vec): void {
  const underlay = findUnderlay(useImport.getState().tool?.uid);
  if (underlay && !underlay.locked) useImport.setState({ drag: { from: at, dx: 0, dy: 0 } });
}

export function updateUnderlayDrag(at: Vec): void {
  const { drag } = useImport.getState();
  if (drag)
    useImport.setState({ drag: { ...drag, dx: at.x - drag.from.x, dy: at.y - drag.from.y } });
}

/** A move is one undo step, taken when the finger lifts. */
export function endUnderlayDrag(): void {
  const { drag, tool } = useImport.getState();
  const underlay = findUnderlay(tool?.uid);
  useImport.setState({ drag: null });
  if (!drag || !underlay || (drag.dx === 0 && drag.dy === 0)) return;
  useEditor
    .getState()
    .changeUnderlay(underlay.uid, { x: underlay.x + drag.dx, y: underlay.y + drag.dy });
}
