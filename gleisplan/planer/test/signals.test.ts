import { existsSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { runChecks } from "../src/core/checks/index.js";
import { IDENTITY_POSE } from "../src/core/geometry/pose.js";
import { distance } from "../src/core/geometry/vec.js";
import { addressListToCsv, buildAddressList } from "../src/core/inventory/addresses.js";
import { parseLayoutFile, toFile } from "../src/core/io/serialise.js";
import {
  accessoryAt,
  accessoryPose,
  addAccessory,
  signallingLength,
  snapAccessory,
  updateAccessory,
} from "../src/core/layout/accessory.js";
import { mirrorPieces, removePieces } from "../src/core/layout/group.js";
import {
  emptyLayout,
  type Layout,
  nextAccessoryId,
  nextPieceId,
  type PlacedAccessory,
} from "../src/core/layout/model.js";
import { appendPiece, placePiece } from "../src/core/layout/operations.js";
import { openPorts, type PieceLookup } from "../src/core/layout/query.js";
import type { DerivedPiece } from "../src/core/library/derive.js";
import type { Library } from "../src/core/library/loader.js";
import { lamps, type Signal } from "../src/core/library/signal.js";
import { loadLibraryFromDisk } from "./helpers/load-library.js";

let library: Library;
let lookup: PieceLookup;
let signals: (id: string) => Signal | undefined;

beforeAll(() => {
  library = loadLibraryFromDisk();
  lookup = (id) => library.pieces.get(id);
  signals = (id) => library.signals.get(id);
});

function definition(id: string): DerivedPiece {
  const found = library.pieces.get(id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
}

function signal(id: string): Signal {
  const found = library.signals.get(id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
}

function chain(layout: Layout, definitionId: string, count: number): string[] {
  const derived = definition(definitionId);
  const uids = [nextPieceId(layout)];
  placePiece(layout, lookup, uids[0]!, derived, IDENTITY_POSE);

  for (let i = 1; i < count; i++) {
    const target = openPorts(layout, lookup).at(-1);
    if (!target) throw new Error("no free end");
    const uid = nextPieceId(layout);
    appendPiece(layout, lookup, uid, derived, target);
    uids.push(uid);
  }
  return uids;
}

function stand(layout: Layout, on: string, definitionId: string, at = 100): PlacedAccessory {
  const accessory: PlacedAccessory = {
    uid: nextAccessoryId(layout),
    def: definitionId,
    piece: on,
    atMm: at,
    at: null,
    side: "right",
    facing: true,
    addresses: [],
  };
  addAccessory(layout, accessory);
  return accessory;
}

describe("the signal library", () => {
  it("loads every signal with enough aspects to be worth drawing", () => {
    expect(library.signals.size).toBeGreaterThanOrEqual(6);

    for (const entry of library.signals.values()) {
      // A signal with one aspect cannot say anything.
      expect(entry.aspects.length).toBeGreaterThanOrEqual(2);

      // The library icon is the head with every lamp it can light, so a signal
      // that reported no lamps would be drawn as an empty box.
      const shown = lamps(entry);
      expect(shown.length).toBeGreaterThan(0);
      expect(new Set(shown).size).toBe(shown.length);
    }
  });

  it("draws every signal from files that are actually there", () => {
    for (const entry of library.signals.values()) {
      // Both styles, because the setting switches between them and a missing
      // file would leave whoever flipped it looking at grey boxes.
      for (const name of [entry.icon.signal, entry.icon.schematic]) {
        expect(name, `${entry.id} names no icon`).not.toBeNull();
        expect(existsSync(join("library", "signals", name ?? "")), `${entry.id}: ${name}`).toBe(
          true,
        );
      }
    }
  });

  it("names the maker where there is one, so the library reads by manufacturer", () => {
    const byVendor = [...library.signals.values()].filter((entry) => entry.vendor !== null);
    expect(byVendor.length).toBeGreaterThanOrEqual(6);

    for (const entry of byVendor) {
      // A vendor without an article is a signal nobody can order.
      expect(entry.article, entry.id).not.toBeNull();
      expect(entry.source).toContain(entry.article ?? "");
    }
  });

  it("says where its numbers came from and admits they are unverified", () => {
    for (const entry of library.signals.values()) {
      expect(entry.source.length).toBeGreaterThan(20);
      expect(entry.verified).toBe(false);
    }
  });
});

describe("standing a signal beside the track", () => {
  it("puts the mast its stated offset from the rail, on the side asked for", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 2);
    const hp = signal("db/hp-light");

    const right = stand(layout, "p1", "db/hp-light", 90);
    const onRight = accessoryPose(layout, lookup, hp, right)!;
    expect(distance(onRight.pose, onRight.onTrack!)).toBeCloseTo(hp.offsetMm, 6);

    updateAccessory(layout, right.uid, { side: "left" });
    const onLeft = accessoryPose(layout, lookup, hp, layout.accessories[right.uid]!)!;

    // Same spot on the rail, opposite hands: the two masts are a full track's
    // width apart and the point they govern has not moved.
    expect(onLeft.onTrack!.x).toBeCloseTo(onRight.onTrack!.x, 6);
    expect(distance(onLeft.pose, onRight.pose)).toBeCloseTo(hp.offsetMm * 2, 6);
  });

  it("swaps hands when it is turned to face the other way", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 2);
    const hp = signal("db/hp-light");

    const facing = stand(layout, "p1", "db/hp-light", 90);
    const ahead = accessoryPose(layout, lookup, hp, facing)!;

    updateAccessory(layout, facing.uid, { facing: false });
    const behind = accessoryPose(layout, lookup, hp, layout.accessories[facing.uid]!)!;

    // Left is only ever left of somebody going somewhere. Turn the signal round
    // and its own right hand is where its left hand was.
    expect(distance(ahead.pose, behind.pose)).toBeCloseTo(hp.offsetMm * 2, 6);
  });

  it("moves with the track it belongs to", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 2);
    const hp = signal("db/hp-light");
    const placed = stand(layout, "p1", "db/hp-light", 90);

    const before = accessoryPose(layout, lookup, hp, placed)!;
    const piece = layout.pieces.p1!;
    layout.pieces.p1 = {
      ...piece,
      placement: { ...piece.placement, x: piece.placement.x + 500 },
    };
    const after = accessoryPose(layout, lookup, hp, layout.accessories[placed.uid]!)!;

    expect(after.pose.x - before.pose.x).toBeCloseTo(500, 6);
    expect(after.pose.y).toBeCloseTo(before.pose.y, 6);
  });

  it("follows a turnout onto the road it is set to", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24611"), IDENTITY_POSE);
    const hp = signal("db/hp-light");

    // Two thirds along, so the two roads have visibly parted by the time it stands.
    const straightLength = signallingLength(definition("maerklin-c/24611"), "straight");
    const placed = stand(layout, "p1", "db/hp-light", straightLength * 0.67);
    const onStraight = accessoryPose(layout, lookup, hp, placed)!;

    layout.pieces.p1 = { ...layout.pieces.p1!, state: "diverging" };
    const onDiverging = accessoryPose(layout, lookup, hp, placed)!;

    // A signal belongs to a route, not to a spot on the board. Throwing the
    // turnout moves it onto the road it now protects.
    expect(distance(onStraight.onTrack!, onDiverging.onTrack!)).toBeGreaterThan(5);
  });

  it("goes when the track it stands beside goes", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 2);
    stand(layout, "p1", "db/hp-light");
    stand(layout, "p2", "db/vr-light");

    removePieces(layout, lookup, ["p1"]);

    // A signal left behind would be drawn from a piece that no longer exists.
    expect(Object.values(layout.accessories).map((a) => a.piece)).toEqual(["p2"]);
  });

  it("changes hands when its track is mirrored", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 2);
    const placed = stand(layout, "p1", "db/hp-light");

    mirrorPieces(layout, lookup, ["p1", "p2"], 0);

    // Reflect the railway and a signal on the left stands on the right, or it
    // ends up between the rails.
    expect(layout.accessories[placed.uid]!.side).toBe("left");
  });
});

describe("checking the signalling", () => {
  it("warns about a signal standing in the next track", () => {
    // A hand-placed siding, closer than either standard spacing.
    const layout = parallelTracks(50);
    const placed = stand(layout, "p1", "db/hp-light", 90);

    // On the far side there is nothing to hit; between the tracks there is.
    updateAccessory(layout, placed.uid, { side: "left" });
    expect(rulesOf(layout)).not.toContain("signal-clearance");

    updateAccessory(layout, placed.uid, { side: "right" });
    expect(rulesOf(layout)).toContain("signal-clearance");
  });

  it("lets a signal stand between tracks at the spacing the system is built on", () => {
    const layout = parallelTracks(64.3);
    stand(layout, "p1", "db/hp-light", 90);

    // 64.3 mm centre to centre, a mast 34 mm out, and 30 mm of base and roadbed
    // to fit in the remainder: it clears by a third of a millimetre. Tight, and
    // genuinely clear - a check that cried wolf on the tighter of a system's own
    // two spacings would be one nobody read.
    expect(rulesOf(layout)).not.toContain("signal-clearance");
  });

  it("says nothing about a signal beside its own line", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 3);
    stand(layout, "p2", "db/hp-light", 90);

    // The signal is 34 mm from the track it belongs to and from its neighbours,
    // which is where a signal is supposed to be.
    expect(rulesOf(layout)).not.toContain("signal-clearance");
  });

  it("catches two things wired to one address", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24611"), IDENTITY_POSE);
    layout.pieces.p1 = { ...layout.pieces.p1!, address: 12 };

    const placed = stand(layout, "p1", "db/hp-light", 90);
    updateAccessory(layout, placed.uid, { addresses: [12] });

    const finding = runChecks(layout, lookup, { signals }).findings.find(
      (f) => f.rule === "duplicate-address",
    );
    expect(finding).toBeDefined();
    expect(finding!.message).toContain("12");

    updateAccessory(layout, placed.uid, { addresses: [13] });
    expect(rulesOf(layout)).not.toContain("duplicate-address");

    // A signal on two outputs clashes on either of them, and the second is the
    // one nobody writes down.
    updateAccessory(layout, placed.uid, { addresses: [13, 12] });
    expect(rulesOf(layout)).toContain("duplicate-address");
  });
});

describe("dropping a signal on the board", () => {
  it("clicks against the road it was let go beside, on the hand it landed", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 2);
    const hp = signal("db/hp-light");
    const placed = stand(layout, "p1", "db/hp-light", 10);

    // Let go 30 mm to one side of the second piece, a third of the way along it.
    const dropped = accessoryAt(layout, lookup, hp, placed, { x: 188.3 + 60, y: 30 });

    expect(dropped.piece).toBe("p2");
    expect(dropped.atMm).toBeCloseTo(60, 0);
    expect(dropped.side).toBe("right");
    expect(dropped.at).toBeNull();

    // And on the other hand of the same road.
    const other = accessoryAt(layout, lookup, hp, placed, { x: 188.3 + 60, y: -30 });
    expect(other.piece).toBe("p2");
    expect(other.side).toBe("left");
  });

  it("stays where it was let go when there is no track near enough", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 1);
    const hp = signal("db/hp-light");
    const placed = stand(layout, "p1", "db/hp-light", 90);

    const dropped = accessoryAt(layout, lookup, hp, placed, { x: 90, y: 400 });

    // Not snapped to the one piece there is, and not thrown away either: it
    // stands where it was put, and the checks are what say so.
    expect(dropped.piece).toBeNull();
    expect(dropped.at?.x).toBeCloseTo(90, 6);
    expect(dropped.at?.y).toBeCloseTo(400, 6);

    layout.accessories[placed.uid] = dropped;
    expect(rulesOf(layout)).toContain("unmounted-signal");

    // Dragged back onto the track, it mounts again and the warning goes.
    layout.accessories[placed.uid] = accessoryAt(layout, lookup, hp, dropped, { x: 90, y: 34 });
    expect(layout.accessories[placed.uid]?.piece).toBe("p1");
    expect(rulesOf(layout)).not.toContain("unmounted-signal");
  });

  it("takes the nearer of two parallel roads", () => {
    const layout = parallelTracks(64.3);

    const near = snapAccessory(layout, lookup, { x: 90, y: 20 });
    const far = snapAccessory(layout, lookup, { x: 90, y: 50 });

    expect(near?.piece).not.toBe(far?.piece);
    expect(near?.awayMm).toBeLessThan(30);
  });
});

describe("the decoder address list", () => {
  it("lists what still needs wiring, not only what is wired", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24611"), IDENTITY_POSE);
    placePiece(layout, lookup, "p2", definition("maerklin-c/24612"), {
      x: 0,
      y: 400,
      angle: 0,
    });
    layout.pieces.p2 = { ...layout.pieces.p2!, address: 5 };
    stand(layout, "p1", "db/hp-light", 90);

    const lines = buildAddressList(layout, lookup, signals);
    expect(lines).toHaveLength(3);

    // Wired first and in address order; the unwired follow as the work to do.
    expect(lines[0]!.addresses).toEqual([5]);
    expect(lines.slice(1).every((line) => line.addresses.length === 0)).toBe(true);

    const csv = addressListToCsv(lines);
    expect(csv.split("\n")[0]).toBe("addresses,kind,id,name,setting");
    expect(csv).toContain("turnout");
    expect(csv).toContain("signal");
  });

  it("leaves plain track out of it, having nothing to address", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 4);

    expect(buildAddressList(layout, lookup, signals)).toHaveLength(0);
  });
});

describe("buffer stops and wired track", () => {
  it("offers a buffer stop only its one connectable end", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 1);
    const ends = openPorts(layout, lookup);
    appendPiece(layout, lookup, "p2", definition("maerklin-c/24977"), ends[ends.length - 1]!);

    // The far end exists - the geometry has to say where the track stops - but
    // it is a buffer beam, not somewhere to attach.
    const free = openPorts(layout, lookup).map((port) => `${port.ref.piece}:${port.ref.port}`);
    expect(free).not.toContain("p2:b");
    expect(definition("maerklin-c/24977").ports.b).toBeDefined();
  });

  it("will not let a piece snap onto the blocked end", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24977"), IDENTITY_POSE);
    // Dropped exactly where the buffer beam is, which would mate on geometry alone.
    placePiece(layout, lookup, "p2", definition("maerklin-c/24188"), {
      x: 77.5,
      y: 0,
      angle: 0,
    });

    expect(Object.keys(layout.links)).toHaveLength(0);
  });

  it("lists the track that takes a wire, and leaves plain track out", () => {
    const layout = emptyLayout();
    for (const [uid, def] of [
      ["p1", "maerklin-c/24188"],
      ["p2", "maerklin-c/24994"],
      ["p3", "maerklin-c/24995"],
      ["p4", "maerklin-c/24997"],
      ["p5", "maerklin-c/24977"],
    ] as const) {
      placePiece(layout, lookup, uid, definition(def), { x: 0, y: 0, angle: 0 });
    }

    const lines = buildAddressList(layout, lookup, signals);
    expect(lines.map((line) => line.kind).sort()).toEqual(["contact", "switch", "uncouple"]);

    // The buffer stop carries a feature but takes power, not an address. Listing
    // it among things you can operate would mislead the one document that gets
    // read at the controller.
    expect(lines.map((line) => line.uid)).not.toContain("p5");
  });
});

describe("saving signals", () => {
  it("round-trips a signalled layout, definition and all", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 2);
    const placed = stand(layout, "p1", "db/hp-light", 120);
    // Two outputs, because that is the case a single field used to lose.
    updateAccessory(layout, placed.uid, { addresses: [21, 22], side: "left", facing: false });

    const file = toFile(layout, lookup, signals);
    expect(Object.keys(file.signalDefinitions)).toEqual(["db/hp-light"]);

    const reopened = parseLayoutFile(JSON.parse(JSON.stringify(file)));
    expect(reopened.warnings).toEqual([]);
    expect(Object.keys(reopened.layout.accessories)).toHaveLength(1);

    const back = reopened.layout.accessories[placed.uid]!;
    expect(back).toEqual(layout.accessories[placed.uid]);
    // The definition travels with the file, so the plan draws the same signal
    // years later even if the library entry has been corrected since.
    expect(reopened.signals.get("db/hp-light")?.name.en).toBe(signal("db/hp-light").name.en);
  });

  it("keeps a signal whose track did not survive the file, standing beside nothing", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 1);
    stand(layout, "p1", "db/hp-light");

    const file = toFile(layout, lookup, signals);
    const orphaned = { ...file, pieces: [] };

    const reopened = parseLayoutFile(JSON.parse(JSON.stringify(orphaned)));

    // Deleting somebody's signals on open is the ruder of the two ways to be
    // wrong. It is kept, unmounted, and the checks say so.
    expect(reopened.layout.accessories.s1?.piece).toBeNull();
    expect(reopened.warnings.join()).toContain("s1");
    expect(rulesOf(reopened.layout)).toContain("unmounted-signal");
  });
});

const rulesOf = (layout: Layout) =>
  runChecks(layout, lookup, { signals }).findings.map((finding) => finding.rule);

/** Two straight runs, the second `spacingMm` away. */
function parallelTracks(spacingMm: number): Layout {
  const layout = emptyLayout();
  chain(layout, "maerklin-c/24188", 3);

  for (let i = 0; i < 3; i++) {
    placePiece(layout, lookup, `q${i}`, definition("maerklin-c/24188"), {
      x: i * 188.3,
      y: spacingMm,
      angle: 0,
    });
  }
  return layout;
}
