import { create } from "zustand";
import { packLayout } from "@/core/io/serialise";
import { lookupPiece, lookupSignal } from "./library-source";
import { controllerHook, useEditor } from "./store";

/**
 * The layout controller: the model railway suite, which serves this planner from
 * `/gleisplan/` and keeps the one plan for the whole layout - in the Stellwerk
 * (the interlocking panel) if that is running, otherwise in a file of its own.
 *
 * When the planner finds it, it opens the plan stored there and writes every
 * change back by itself, so a tablet on its own is all it takes. Served from
 * anywhere else none of this runs and the planner works on files as before.
 */

const API = "api/";
const PLAN_URL = `${API}gleisplan`;

/** Quiet time after the last change before it is written. */
const DEBOUNCE_MS = 2000;
/** Longest a stream of changes may go unwritten. */
const MAX_WAIT_MS = 15000;
const RETRY_MIN_MS = 2000;
const RETRY_MAX_MS = 30000;
/** Browsers cap keepalive bodies at 64 KB across all requests in flight. */
const KEEPALIVE_MAX_BYTES = 60 * 1024;
/** How long a gesture in progress holds a save back before looking again. */
const GESTURE_RECHECK_MS = 500;

export type PlanStatus =
  /** Everything is on the Pi, or nothing has changed. */
  | "saved"
  /** Changes waiting for, or on their way to, the Pi. */
  | "saving"
  | "offline"
  /** Somebody else changed the plan; waiting for a choice. */
  | "conflict"
  /** The stored plan could not be read, so nothing is written over it. */
  | "failed";

interface ControllerState {
  connected: boolean;
  status: PlanStatus;
  /** The Stellwerk is running, so there is a control panel to go to. */
  stellwerk: boolean;
  /**
   * The planner's own stored plan, on offer to the Stellwerk that has none yet:
   * the planner was used on its own before. Waiting for an answer.
   */
  offer: { bytes: Uint8Array; name: string } | null;
}

export const useController = create<ControllerState>(() => ({
  connected: false,
  status: "saved",
  stellwerk: false,
  offer: null,
}));

const setStatus = (status: PlanStatus) => useController.setState({ status });

// Everything below is the one connection's working state.
let stand: number | null = null;
/** Where the server keeps the plan: a version number only means something there. */
let ablage: string | null = null;
/** The layout the Pi is known to hold, by identity: layouts are immutable. */
let savedLayout: unknown = null;
let ready = false;
let inFlight: Promise<void> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let firstPendingAt: number | null = null;
let retryAt = 0;
let retryDelay = RETRY_MIN_MS;
let unsubscribe: (() => void) | null = null;
let listening = false;

/** Forget the connection. Only the tests need this. */
export function resetController(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  stand = null;
  ablage = null;
  savedLayout = null;
  ready = false;
  inFlight = null;
  firstPendingAt = null;
  retryAt = 0;
  retryDelay = RETRY_MIN_MS;
  controllerHook.save = null;
  controllerHook.beforeReplace = null;
  unsubscribe?.();
  unsubscribe = null;
  useController.setState({ connected: false, status: "saved", stellwerk: false, offer: null });
}

function needsSave(): boolean {
  const state = useEditor.getState();
  return state.dirty || state.layout !== savedLayout;
}

function gestureActive(): boolean {
  const s = useEditor.getState();
  return Boolean(
    s.drag ||
      s.rotateDrag ||
      s.flexDrag ||
      s.signalDrag ||
      s.boardDrag ||
      s.marquee ||
      s.paletteDrag ||
      s.accessoryDrag,
  );
}

/**
 * Find the controller and, if it is there, open its plan and start watching for
 * changes. Resolves to whether it is connected.
 */
export async function startController(options: { force?: boolean } = {}): Promise<boolean> {
  if (!options.force) {
    if (typeof location === "undefined") return false;
    if (!/^https?:$/.test(location.protocol) || !location.pathname.includes("/gleisplan/")) {
      return false;
    }
  }

  try {
    if (!(await readInfo())) return false;
  } catch {
    return false;
  }

  useController.setState({ connected: true, status: "saved" });
  controllerHook.save = () => flush();
  controllerHook.beforeReplace = () =>
    Object.keys(useEditor.getState().layout.pieces).length === 0 ||
    confirm("Replace the plan on the Pi with this file?");

  unsubscribe?.();
  unsubscribe = useEditor.subscribe((state, previous) => {
    if (state.layout !== previous.layout || state.dirty !== previous.dirty) schedule();
  });
  if (typeof document !== "undefined" && !listening) {
    listening = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") void pump({ urgent: true, leaving: true });
    });
    window.addEventListener("pagehide", () => void pump({ urgent: true, leaving: true }));
  }

  void loadFromPi();
  return true;
}

/** Ask the server who it is and where the plan lives. False for anything else. */
async function readInfo(): Promise<boolean> {
  const response = await fetch(`${API}info`);
  if (!response.ok) return false;
  const info = (await response.json()) as { name?: unknown; ablage?: unknown; stellwerk?: unknown };
  if (info.name !== "gleisplan") return false;
  ablage = typeof info.ablage === "string" ? info.ablage : null;
  useController.setState({ stellwerk: info.stellwerk === true });
  return true;
}

/**
 * Fetch the stored plan; 404 means there is none yet and the empty one stands.
 * Work done here while the server could not be reached is never replaced
 * without asking, unless `theirs` says that was the answer already.
 */
async function loadFromPi(theirs = false): Promise<void> {
  try {
    await readInfo();
    const response = await fetch(PLAN_URL);

    if (response.status === 404) {
      // "None yet" is a version too: of two devices creating the first plan,
      // the second is told.
      stand = 0;
      adopt();
      if (needsSave() && useEditor.getState().dirty) {
        savedLayout = null;
        schedule();
      } else if (ablage === "stellwerk") {
        await offerOwnPlan();
      }
      return;
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    if (!theirs && useEditor.getState().dirty) {
      ready = true;
      savedLayout = null;
      stand = readStand(response);
      setStatus("conflict");
      return;
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    const name = decodeName(response.headers.get("X-Name"));
    const loaded = useEditor.getState().loadBytes(bytes, name, null);
    if (!loaded) {
      // Never write over a plan this build could not read.
      setStatus("failed");
      return;
    }
    // A plan drawn on a big screen would otherwise open beside a small one.
    fitOnceVisible();
    stand = readStand(response);
    adopt();
  } catch {
    setStatus("offline");
    setTimeout(() => void loadFromPi(theirs), nextRetryDelay());
  }
}

/**
 * The Stellwerk holds no plan: if the planner stored one itself before the
 * Stellwerk was there, ask whether to take it over. Failing to find out is no
 * reason to disturb anything.
 */
async function offerOwnPlan(): Promise<void> {
  try {
    const response = await fetch(`${PLAN_URL}/eigen`);
    if (!response.ok) return;
    const bytes = new Uint8Array(await response.arrayBuffer());
    const name = decodeName(response.headers.get("X-Name"));
    useController.setState({ offer: { bytes, name } });
  } catch {
    // Asked again the next time the planner is opened.
  }
}

/** The answer to the offer. The own copy stays where it is either way. */
export async function answerOffer(take: boolean): Promise<void> {
  const { offer } = useController.getState();
  useController.setState({ offer: null });
  if (!take || !offer) return;
  if (!useEditor.getState().loadBytes(offer.bytes, offer.name, null)) return;
  fitOnceVisible();
  // Saved as the Stellwerk's first plan: if one appeared meanwhile, that is a conflict.
  await flush();
}

/** Frame the plan - later, if the board has not been measured yet (a hidden tab). */
function fitOnceVisible(): void {
  if (useEditor.getState().viewport.width > 0) {
    useEditor.getState().fitToLayout();
    return;
  }
  const stop = useEditor.subscribe((state) => {
    if (state.viewport.width === 0) return;
    stop();
    state.fitToLayout();
  });
}

/** What is in the editor now is what the Pi has. */
function adopt(): void {
  savedLayout = useEditor.getState().layout;
  ready = true;
  retryDelay = RETRY_MIN_MS;
  setStatus("saved");
}

function readStand(response: Response): number | null {
  const value = Number(response.headers.get("X-Stand"));
  return Number.isFinite(value) && response.headers.get("X-Stand") !== null ? value : null;
}

function decodeName(raw: string | null): string {
  if (!raw) return "Layout";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function nextRetryDelay(): number {
  const delay = retryDelay;
  retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS);
  return delay;
}

/** Note that something changed, and arm the timer that will write it. */
function schedule(): void {
  if (!ready || useController.getState().status === "conflict" || !needsSave()) return;

  const now = Date.now();
  firstPendingAt ??= now;
  if (useController.getState().status !== "offline") setStatus("saving");

  // Waiting out a retry back-off: a new change does not cut the wait short.
  if (retryAt > now) return;

  const delay = Math.max(0, Math.min(DEBOUNCE_MS, firstPendingAt + MAX_WAIT_MS - now));
  arm(delay);
}

function arm(delay: number): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void pump({});
  }, delay);
}

interface PumpOptions {
  /** Write now, even in the middle of a drag. */
  urgent?: boolean;
  /** The page is going away: let the request outlive it, if it is small enough. */
  leaving?: boolean;
  /** Overwrite what the Pi has, without saying which version this was based on. */
  overwrite?: boolean;
}

/** Write the plan if it needs it and nothing else is being written. */
async function pump(options: PumpOptions): Promise<void> {
  if (!ready || inFlight || !needsSave()) return;
  if (useController.getState().status === "conflict" && !options.overwrite) return;

  if (!options.urgent && gestureActive()) {
    arm(GESTURE_RECHECK_MS);
    return;
  }

  if (timer) clearTimeout(timer);
  timer = null;
  firstPendingAt = null;

  const run = write(options).finally(() => {
    inFlight = null;
  });
  inFlight = run;
  await run;
}

async function write(options: PumpOptions): Promise<void> {
  const { layout, documentName, documentAssets } = useEditor.getState();
  const bytes = packLayout(layout, lookupPiece, documentAssets, lookupSignal);

  const headers: Record<string, string> = {
    "Content-Type": "application/zip",
    "X-Name": encodeURIComponent(documentName),
  };
  if (stand !== null && !options.overwrite) headers["X-Stand"] = String(stand);
  if (ablage !== null) headers["X-Ablage"] = ablage;

  setStatus("saving");

  try {
    const response = await fetch(PLAN_URL, {
      method: "PUT",
      headers,
      body: bytes as BodyInit,
      keepalive: options.leaving === true && bytes.length < KEEPALIVE_MAX_BYTES,
    });

    if (response.status === 409) {
      setStatus("conflict");
      return;
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const body = (await response.json().catch(() => null)) as { stand?: number } | null;
    if (typeof body?.stand === "number") stand = body.stand;
    savedLayout = layout;
    retryDelay = RETRY_MIN_MS;
    retryAt = 0;

    // Only what was packed counts as written: an edit made while the request was
    // out is not on the Pi yet, and must still read as unsaved.
    const now = useEditor.getState();
    if (now.layout === layout && now.documentName === documentName) {
      useEditor.setState({ dirty: false });
      setStatus("saved");
    } else {
      setStatus("saving");
      arm(DEBOUNCE_MS);
    }
  } catch {
    setStatus("offline");
    const delay = nextRetryDelay();
    retryAt = Date.now() + delay;
    arm(delay);
  }
}

/** Write whatever is pending and wait for it - for Save, and before leaving. */
export async function flush(): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (inFlight) await inFlight;
    if (!needsSave() || !ready) return;
    if (useController.getState().status === "conflict") return;
    await pump({ urgent: true });
    if (useController.getState().status === "offline") return;
  }
}

/** Leave for another page of the controller, with the plan safely written first. */
export async function leaveTo(url: string): Promise<void> {
  await Promise.race([flush(), new Promise((resolve) => setTimeout(resolve, 4000))]);
  location.assign(url);
}

/** After a conflict: take what the Pi has. */
export async function loadTheirs(): Promise<void> {
  ready = false;
  await loadFromPi(true);
}

/** After a conflict: keep this plan and overwrite the Pi's. */
export async function keepMine(): Promise<void> {
  setStatus("saving");
  await readInfo().catch(() => false);
  await pump({ overwrite: true });
}

/** Whether closing the page now would lose work. */
export function unsavedWork(): boolean {
  if (!useEditor.getState().dirty) return false;
  const { connected, status } = useController.getState();
  // With a server the plan writes itself, unless something is in the way.
  return !connected || (status !== "saved" && status !== "saving");
}
