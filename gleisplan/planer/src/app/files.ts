/**
 * Reading and writing files from the browser.
 *
 * Uses the File System Access API where it exists, so "Save" overwrites the file
 * you opened instead of dropping another copy in Downloads. Firefox and Safari
 * do not have it, so everything falls back to a download and a file input -
 * which works everywhere and needs no server either way.
 */

export const LAYOUT_EXTENSION = ".omrp";
const LAYOUT_MIME = "application/vnd.omrp+zip";

interface FilePickerOptions {
  suggestedName?: string;
  types?: { description: string; accept: Record<string, string[]> }[];
}

interface FileHandle {
  readonly name: string;
  getFile: () => Promise<File>;
  createWritable: () => Promise<{
    write: (data: BufferSource | Blob | string) => Promise<void>;
    close: () => Promise<void>;
  }>;
}

interface FilePickerWindow {
  showOpenFilePicker?: (options?: FilePickerOptions) => Promise<FileHandle[]>;
  showSaveFilePicker?: (options?: FilePickerOptions) => Promise<FileHandle>;
}

const picker = (): FilePickerWindow => window as unknown as FilePickerWindow;

// `.json` stays on the list so plans saved before the container still open.
const LAYOUT_TYPES = [
  {
    description: "Track layout",
    accept: { [LAYOUT_MIME]: [LAYOUT_EXTENSION], "application/json": [".json"] },
  },
];

export interface OpenedFile {
  readonly name: string;
  readonly bytes: Uint8Array;
  /** Present only when the browser can write back to the same file. */
  readonly handle: FileHandle | null;
}

export async function openLayoutFile(): Promise<OpenedFile | null> {
  const showOpenFilePicker = picker().showOpenFilePicker;

  if (showOpenFilePicker) {
    try {
      const [handle] = await showOpenFilePicker({ types: LAYOUT_TYPES });
      if (!handle) return null;

      return { name: handle.name, bytes: await readBytes(await handle.getFile()), handle };
    } catch (error) {
      // The picker throws AbortError when the user closes it; that is not a fault.
      if (isAbort(error)) return null;
      throw error;
    }
  }

  const file = await pickFileWithInput(`${LAYOUT_EXTENSION},.json`);
  return file ? { name: file.name, bytes: await readBytes(file), handle: null } : null;
}

/**
 * Writes `bytes`, reusing `handle` when there is one.
 * Returns the handle to keep, so the next save can go straight back to it.
 */
export async function saveLayoutFile(
  bytes: Uint8Array,
  suggestedName: string,
  handle: FileHandle | null,
): Promise<FileHandle | null> {
  const target = handle ?? (await requestSaveHandle(suggestedName));

  if (target) {
    const writable = await target.createWritable();
    // A fresh copy: the handle may hold the buffer past this call.
    await writable.write(new Uint8Array(bytes));
    await writable.close();
    return target;
  }

  downloadBlob(new Blob([new Uint8Array(bytes)], { type: LAYOUT_MIME }), suggestedName);
  return null;
}

async function readBytes(file: File): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer());
}

async function requestSaveHandle(suggestedName: string): Promise<FileHandle | null> {
  const showSaveFilePicker = picker().showSaveFilePicker;
  if (!showSaveFilePicker) return null;

  try {
    return await showSaveFilePicker({ suggestedName, types: LAYOUT_TYPES });
  } catch (error) {
    if (isAbort(error)) return null;
    throw error;
  }
}

export function downloadText(text: string, filename: string, type = "application/json"): void {
  downloadBlob(new Blob([text], { type }), filename);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function pickFileWithInput(accept = ".json,.omrp.json"): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;

    // No "cancel" event in older browsers, so an unresolved promise is the risk;
    // `cancel` fires in current ones and the change path covers the rest.
    input.addEventListener("cancel", () => resolve(null));
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null));
    input.click();
  });
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export type { FileHandle };
