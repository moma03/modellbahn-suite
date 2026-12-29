import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  answerOffer,
  flush,
  keepMine,
  loadTheirs,
  resetController,
  startController,
  unsavedWork,
  useController,
} from "../src/app/controller.js";
import { lookupPiece } from "../src/app/library-source.js";
import { useEditor } from "../src/app/store.js";
import { packLayout } from "../src/core/io/serialise.js";
import { emptyLayout } from "../src/core/layout/model.js";

const STRAIGHT = "maerklin-c/24188";

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
}

let calls: Call[];
let planBytes: Uint8Array | null;
let ablage: string;
let ownBytes: Uint8Array | null;
let putHandler: () => Promise<Response>;

const puts = () => calls.filter((call) => call.method === "PUT");
const editor = () => useEditor.getState();
const edit = () => editor().addPiece(STRAIGHT, null as never);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  vi.useFakeTimers();
  resetController();
  calls = [];
  planBytes = null;
  ablage = "eigen";
  ownBytes = null;
  let counter = 10;
  putHandler = async () => json({ stand: ++counter });

  editor().newLayout();
  useEditor.setState({ viewport: { width: 1000, height: 800 } });

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method, headers: (init?.headers ?? {}) as Record<string, string> });
      if (url.endsWith("api/info")) return json({ name: "gleisplan", ablage, stellwerk: false });
      if (method === "PUT") return putHandler();
      if (url.endsWith("gleisplan/eigen")) {
        return ownBytes
          ? new Response(ownBytes as BodyInit, { headers: { "X-Name": "Old%20yard" } })
          : json({ fehler: "none" }, 404);
      }
      if (!planBytes) return json({ fehler: "none" }, 404);
      return new Response(planBytes as BodyInit, {
        headers: { "X-Stand": "5", "X-Name": "Yard%20A" },
      });
    }),
  );
});

afterEach(() => {
  resetController();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function connect() {
  expect(await startController({ force: true })).toBe(true);
  await vi.advanceTimersByTimeAsync(0);
}

describe("controller", () => {
  it("stays out of the way when the info endpoint is not the planner module", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ name: "other" })),
    );
    expect(await startController({ force: true })).toBe(false);
    expect(useController.getState().connected).toBe(false);
  });

  it("opens the stored plan and does not write it back untouched", async () => {
    planBytes = packLayout(emptyLayout(), lookupPiece);
    await connect();

    expect(editor().documentName).toBe("Yard A");
    expect(useController.getState().status).toBe("saved");

    await vi.advanceTimersByTimeAsync(60_000);
    expect(puts()).toHaveLength(0);
  });

  it("starts empty on 404 and never writes an untouched empty plan", async () => {
    await connect();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(puts()).toHaveLength(0);

    edit();
    await vi.advanceTimersByTimeAsync(2100);
    expect(puts()).toHaveLength(1);
    expect(puts()[0]?.headers["X-Stand"]).toBe("0");
    expect(puts()[0]?.headers["X-Ablage"]).toBe("eigen");
    expect(editor().dirty).toBe(false);
    expect(useController.getState().status).toBe("saved");
  });

  it("waits for two quiet seconds, but never longer than fifteen of continuous editing", async () => {
    await connect();

    edit();
    await vi.advanceTimersByTimeAsync(1500);
    edit();
    await vi.advanceTimersByTimeAsync(1500);
    expect(puts()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(600);
    expect(puts()).toHaveLength(1);

    // A change every second never leaves the two quiet seconds it asks for.
    for (let second = 0; second < 16; second++) {
      edit();
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(puts().length).toBeGreaterThanOrEqual(2);
  });

  it("keeps a change made during a save marked as unsaved, and sends it next", async () => {
    await connect();
    let release: (response: Response) => void = () => {};
    putHandler = () => new Promise((resolve) => (release = resolve));

    edit();
    await vi.advanceTimersByTimeAsync(2100);
    expect(puts()).toHaveLength(1);

    edit();
    putHandler = async () => json({ stand: 12 });
    release(json({ stand: 11 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(editor().dirty).toBe(true);

    await vi.advanceTimersByTimeAsync(2100);
    expect(puts()).toHaveLength(2);
    expect(puts()[1]?.headers["X-Stand"]).toBe("11");
    expect(editor().dirty).toBe(false);
  });

  it("stops on 409 and lets the user choose", async () => {
    planBytes = packLayout(emptyLayout(), lookupPiece);
    await connect();
    putHandler = async () => json({ fehler: "newer", stand: 9 }, 409);

    edit();
    await vi.advanceTimersByTimeAsync(2100);
    expect(useController.getState().status).toBe("conflict");

    edit();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(puts()).toHaveLength(1);

    putHandler = async () => json({ stand: 10 });
    await keepMine();
    expect(puts()).toHaveLength(2);
    expect(puts()[1]?.headers["X-Stand"]).toBeUndefined();
    expect(useController.getState().status).toBe("saved");
  });

  it("loads the other version on request after a conflict", async () => {
    planBytes = packLayout(emptyLayout(), lookupPiece);
    await connect();
    putHandler = async () => json({ stand: 9 }, 409);

    edit();
    await vi.advanceTimersByTimeAsync(2100);
    expect(Object.keys(editor().layout.pieces)).toHaveLength(1);

    await loadTheirs();
    expect(Object.keys(editor().layout.pieces)).toHaveLength(0);
    expect(useController.getState().status).toBe("saved");
  });

  it("retries with a growing delay while offline", async () => {
    await connect();
    putHandler = async () => {
      throw new TypeError("offline");
    };

    edit();
    await vi.advanceTimersByTimeAsync(2100);
    expect(puts()).toHaveLength(1);
    expect(useController.getState().status).toBe("offline");

    await vi.advanceTimersByTimeAsync(2000);
    expect(puts()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(3000);
    expect(puts()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1100);
    expect(puts()).toHaveLength(3);

    putHandler = async () => json({ stand: 20 });
    await vi.advanceTimersByTimeAsync(8100);
    expect(useController.getState().status).toBe("saved");
    expect(editor().dirty).toBe(false);
  });

  it("warns before leaving only when the work would be lost", async () => {
    expect(unsavedWork()).toBe(false);
    edit();
    expect(unsavedWork()).toBe(true); // no server: only the file has it

    resetController();
    editor().newLayout();
    await connect();
    edit();
    await vi.advanceTimersByTimeAsync(0);
    expect(unsavedWork()).toBe(false); // on its way by itself
    putHandler = async () => json({ fehler: "newer" }, 409);
    await vi.advanceTimersByTimeAsync(2100);
    expect(unsavedWork()).toBe(true);
  });

  it("asks before replacing work done while the server could not be reached", async () => {
    planBytes = packLayout(emptyLayout(), lookupPiece);
    const fetched = globalThis.fetch;
    let down = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (down && url.endsWith("api/gleisplan")) return json({ fehler: "starting" }, 503);
        return fetched(url, init);
      }),
    );
    await connect();
    expect(useController.getState().status).toBe("offline");
    edit();
    down = false;
    await vi.advanceTimersByTimeAsync(2100);
    expect(useController.getState().status).toBe("conflict");
    expect(Object.keys(editor().layout.pieces)).toHaveLength(1);

    await keepMine();
    expect(puts()).toHaveLength(1);
    expect(useController.getState().status).toBe("saved");
  });

  it("writes straight away on flush", async () => {
    await connect();
    edit();
    await flush();
    expect(puts()).toHaveLength(1);
  });

  it("offers its own plan to an empty Stellwerk and copies it only when told to", async () => {
    ablage = "stellwerk";
    ownBytes = packLayout(emptyLayout(), lookupPiece);
    await connect();
    await vi.advanceTimersByTimeAsync(20000);
    expect(useController.getState().offer?.name).toBe("Old yard");
    expect(puts()).toHaveLength(0);

    await answerOffer(true);
    expect(useController.getState().offer).toBeNull();
    expect(editor().documentName).toBe("Old yard");
    expect(puts()).toHaveLength(1);
    expect(puts()[0]?.headers).toMatchObject({ "X-Stand": "0", "X-Ablage": "stellwerk" });
  });

  it("copies nothing when the offer is declined, and offers nothing without a plan", async () => {
    ablage = "stellwerk";
    ownBytes = packLayout(emptyLayout(), lookupPiece);
    await connect();
    await answerOffer(false);
    await vi.advanceTimersByTimeAsync(20000);
    expect(puts()).toHaveLength(0);

    resetController();
    ownBytes = null;
    await connect();
    expect(useController.getState().offer).toBeNull();
  });
});
