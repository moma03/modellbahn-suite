import { existsSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { runChecks } from "../src/core/checks/index.js";
import { IDENTITY_POSE } from "../src/core/geometry/pose.js";
import { distance, type Vec } from "../src/core/geometry/vec.js";
import { buildAddressList } from "../src/core/inventory/addresses.js";
import { buildBom } from "../src/core/inventory/bom.js";
import { parseLayoutFile, toFile } from "../src/core/io/serialise.js";
import { accessoryAt, accessoryPose } from "../src/core/layout/accessory.js";
import {
  emptyLayout,
  type Layout,
  type PlacedAccessory,
  type PlacedWire,
  type WireEnd,
} from "../src/core/layout/model.js";
import { placePiece } from "../src/core/layout/operations.js";
import type { PieceLookup } from "../src/core/layout/query.js";
import {
  atPin,
  catenaryIndex,
  chooseWire,
  drawnWires,
  endPoint,
  onWire,
  removeWiresOn,
  standingCatenary,
} from "../src/core/layout/wire.js";
import {
  carriesSpan,
  catenaryOffsetMm,
  catenaryPins,
  STANDARD_OFFSET_MM,
} from "../src/core/library/catenary.js";
import type { DerivedPiece } from "../src/core/library/derive.js";
import type { Library } from "../src/core/library/loader.js";
import type { Signal } from "../src/core/library/signal.js";
import { loadLibraryFromDisk } from "./helpers/load-library.js";

let library: Library;
let lookup: PieceLookup;

beforeAll(() => {
  library = loadLibraryFromDisk();
  lookup = (id) => library.pieces.get(id);
});

function definition(id: string): DerivedPiece {
  const found = library.pieces.get(id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
}

function part(id: string) {
  const found = library.catenary.get(id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
}

/** A mast standing beside a piece, the way the editor stands one. */
function mast(layout: Layout, on: string, definitionId: string, atMm: number): PlacedAccessory {
  const accessory: PlacedAccessory = {
    uid: "c1",
    def: definitionId,
    piece: on,
    atMm,
    at: null,
    side: "right",
    facing: true,
    addresses: [],
  };
  layout.accessories[accessory.uid] = accessory;
  return accessory;
}

describe("the catenary library", () => {
  it("loads masts and wire from every maker, with a source on each", () => {
    expect(library.catenary.size).toBeGreaterThanOrEqual(15);

    const vendors = new Set([...library.catenary.values()].map((entry) => entry.vendor));
    expect([...vendors].sort()).toEqual(["Märklin", "Sommerfeldt", "Viessmann"]);

    for (const entry of library.catenary.values()) {
      expect(entry.source.length, entry.id).toBeGreaterThan(20);
      // Catenary is bought by article, so an entry without one cannot be ordered.
      expect(entry.article.length, entry.id).toBeGreaterThan(0);
    }
  });

  it("draws every part from a file that is actually there", () => {
    for (const entry of library.catenary.values()) {
      expect(entry.icon, `${entry.id} names no icon`).not.toBeNull();
      expect(existsSync(join("library", "catenary", entry.icon ?? "")), entry.id).toBe(true);
    }
  });

  it("falls back to the standard distance from track centre where none is published", () => {
    // Both makers who publish it give 34 mm for a plain lineside mast.
    expect(catenaryOffsetMm(part("sommerfeldt/185"))).toBe(34);
    expect(catenaryOffsetMm(part("viessmann/4111"))).toBe(34);

    const withoutOffset = { ...part("sommerfeldt/185"), offsetMm: null };
    expect(catenaryOffsetMm(withoutOffset)).toBe(STANDARD_OFFSET_MM);
  });
});

describe("catenary on the plan", () => {
  it("stands a mast its published distance from the rail", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24188"), IDENTITY_POSE);

    const item = { offsetMm: catenaryOffsetMm(part("sommerfeldt/185")) };
    const standing = accessoryPose(
      layout,
      lookup,
      item,
      mast(layout, "p1", "sommerfeldt/185", 90),
    )!;

    expect(distance(standing.pose, standing.onTrack!)).toBeCloseTo(34, 6);
  });

  it("clicks against the track it is dropped beside, like a signal", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24188"), IDENTITY_POSE);

    const placed = mast(layout, "p1", "sommerfeldt/185", 10);
    const item = { offsetMm: catenaryOffsetMm(part("sommerfeldt/185")) };
    const dropped = accessoryAt(layout, lookup, item, placed, { x: 120, y: -30 });

    expect(dropped.piece).toBe("p1");
    expect(dropped.atMm).toBeCloseTo(120, 0);
    expect(dropped.side).toBe("left");
  });

  it("is counted in the parts list but never in the wiring list", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24188"), IDENTITY_POSE);
    mast(layout, "p1", "sommerfeldt/185", 90);

    const signals = (id: string): Signal | undefined => library.signals.get(id);
    const lineside = (id: string) => {
      const found = library.catenary.get(id);
      return found ? { article: found.article, name: found.name.en } : undefined;
    };

    // Buying a mast is the same sort of act as buying a curve.
    const bom = buildBom(layout, lookup, lineside);
    const line = bom.lines.find((entry) => entry.definitionId === "sommerfeldt/185");
    expect(line?.article).toBe("185");
    expect(line?.needed).toBe(1);

    // Nothing at the controller moves a mast, so it has no place in a list of
    // things with addresses.
    expect(buildAddressList(layout, lookup, signals)).toHaveLength(0);
  });
});

/** The catenary library, as the editor hands it to the layout operations. */
const catenary = (id: string) => library.catenary.get(id);

/** A mast standing on its own, where the test wants it rather than on track. */
function freeMast(layout: Layout, uid: string, definitionId: string, at: Vec): PlacedAccessory {
  const accessory: PlacedAccessory = {
    uid,
    def: definitionId,
    piece: null,
    atMm: 0,
    at: { x: at.x, y: at.y, angle: 0 },
    side: "right",
    facing: true,
    addresses: [],
  };
  layout.accessories[uid] = accessory;
  return accessory;
}

function string(layout: Layout, uid: string, from: WireEnd, to: WireEnd, def: string | null) {
  const wire: PlacedWire = { uid, def, from, to };
  layout.wires[uid] = wire;
  return wire;
}

describe("what a mast holds the wire at", () => {
  it("holds it over the middle of the road it stands beside", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24188"), IDENTITY_POSE);
    const accessory = mast(layout, "p1", "sommerfeldt/185", 90);

    const standing = standingCatenary(layout, lookup, catenary, accessory)!;

    // One bracket, reaching from the mast back across to the rail it serves.
    expect(standing.pins).toHaveLength(1);
    expect(distance(standing.pins[0]!, standing.onTrack!)).toBeCloseTo(0, 6);
    expect(distance(standing.pins[0]!, standing.pose)).toBeCloseTo(34, 6);
  });

  it("holds one over each road when it stands between two", () => {
    const pins = catenaryPins(part("sommerfeldt/116"));

    expect(pins).toHaveLength(2);
    // 68 mm track spacing, the mast midway: one road each side of it.
    expect(pins[0]?.acrossMm).toBeCloseTo(34, 6);
    expect(pins[1]?.acrossMm).toBeCloseTo(-34, 6);
  });

  it("gives a cross span a pin at each foot, with its own wire between them", () => {
    const span = part("sommerfeldt/131");
    const pins = catenaryPins(span);

    expect(carriesSpan(span)).toBe(true);
    expect(pins).toHaveLength(2);
    expect((pins[1]?.acrossMm ?? 0) - (pins[0]?.acrossMm ?? 0)).toBeCloseTo(360, 6);
  });

  it("offers a tower mast its wire at its own top, since it carries a span", () => {
    // Stated in the library rather than worked out: what hangs on a Turmmast is
    // a cross span from the top of it, not a bracket over the track beside it.
    expect(catenaryPins(part("sommerfeldt/125"))).toEqual([{ alongMm: 0, acrossMm: 0 }]);
  });
});

describe("stringing wire", () => {
  it("hangs from a pin on one mast to a pin on the next", () => {
    const layout = emptyLayout();
    freeMast(layout, "c1", "sommerfeldt/185", { x: 0, y: 0 });
    freeMast(layout, "c2", "sommerfeldt/185", { x: 300, y: 0 });
    string(layout, "w1", atPin("c1", 0), atPin("c2", 0), "maerklin/70360");

    const [drawn] = drawnWires(layout, catenaryIndex(layout, lookup, catenary));

    expect(drawn?.spanMm).toBeCloseTo(300, 6);
  });

  it("lets masts stand closer together than any piece of wire is long", () => {
    // The whole point: where a mast goes is decided by the track under it, not
    // by what is in the packet, so wire is cut down to fit the gap.
    const wires = [...library.catenary.values()];

    const short = chooseWire(wires, 120);
    expect(short?.lengthMm).toBeGreaterThanOrEqual(120);
    // The shortest that reaches, so the least is cut off and thrown away.
    for (const piece of wires) {
      if (piece.kind !== "wire" || piece.lengthMm === null) continue;
      if (piece.lengthMm >= 120)
        expect(piece.lengthMm).toBeGreaterThanOrEqual(short?.lengthMm ?? 0);
    }

    expect(chooseWire(wires, 250)?.lengthMm).toBe(360);
    // A 203 mm piece reaches a 180 mm span and wastes less than a 360 mm one -
    // but it is cut to R 515 mm, so it is no use on a straight.
    expect(chooseWire(wires, 180)?.id).toBe("maerklin/70360");
    // Beyond every catalogued length there is nothing honest to name.
    expect(chooseWire(wires, 5000)).toBeNull();
  });

  it("hangs wire from the wire of a cross span, anywhere along it", () => {
    const layout = emptyLayout();
    freeMast(layout, "c1", "sommerfeldt/131", { x: 0, y: 0 });
    const masts = catenaryIndex(layout, lookup, catenary);

    const [near, far] = masts.get("c1")?.pins ?? [];
    const middle = endPoint(layout, masts, atPin("c1", 0, 0.5))!;

    expect(middle.x).toBeCloseTo(((near?.x ?? 0) + (far?.x ?? 0)) / 2, 6);
    expect(middle.y).toBeCloseTo(((near?.y ?? 0) + (far?.y ?? 0)) / 2, 6);
  });

  it("hangs wire from another length of wire, as under a span between two masts", () => {
    const layout = emptyLayout();
    freeMast(layout, "c1", "sommerfeldt/125", { x: 0, y: 0 });
    freeMast(layout, "c2", "sommerfeldt/125", { x: 0, y: 400 });
    string(layout, "w1", atPin("c1", 0), atPin("c2", 0), "viessmann/4144");
    string(layout, "w2", onWire("w1", 0.25), atPin("c1", 0), null);

    const masts = catenaryIndex(layout, lookup, catenary);
    const hung = endPoint(layout, masts, onWire("w1", 0.25))!;

    expect(hung.y).toBeCloseTo(100, 6);
  });

  it("takes the wire down with the mast, and whatever hung on that wire", () => {
    const layout = emptyLayout();
    freeMast(layout, "c1", "sommerfeldt/125", { x: 0, y: 0 });
    freeMast(layout, "c2", "sommerfeldt/125", { x: 0, y: 400 });
    freeMast(layout, "c3", "sommerfeldt/185", { x: 200, y: 200 });
    string(layout, "w1", atPin("c1", 0), atPin("c2", 0), "viessmann/4144");
    string(layout, "w2", onWire("w1", 0.5), atPin("c3", 0), "viessmann/4137");

    removeWiresOn(layout, ["c1"]);

    // w2 hung on w1, which hung on c1: a plan that kept it would show wire in
    // mid-air and charge for it in the parts list.
    expect(Object.keys(layout.wires)).toEqual([]);
  });

  it("counts every length of wire in the parts list", () => {
    const layout = emptyLayout();
    freeMast(layout, "c1", "sommerfeldt/185", { x: 0, y: 0 });
    freeMast(layout, "c2", "sommerfeldt/185", { x: 300, y: 0 });
    freeMast(layout, "c3", "sommerfeldt/185", { x: 600, y: 0 });
    string(layout, "w1", atPin("c1", 0), atPin("c2", 0), "maerklin/70360");
    string(layout, "w2", atPin("c2", 0), atPin("c3", 0), "maerklin/70360");

    const lineside = (id: string) => {
      const found = library.catenary.get(id);
      return found ? { article: found.article, name: found.name.en } : undefined;
    };
    const bom = buildBom(layout, lookup, lineside);

    // Two spans of 300 mm out of a 360 mm packet is two pieces, not one: the
    // offcut of the first will not reach the second.
    expect(bom.lines.find((line) => line.definitionId === "maerklin/70360")?.needed).toBe(2);
    expect(bom.lines.find((line) => line.definitionId === "sommerfeldt/185")?.needed).toBe(3);
  });

  it("says so when the piece no longer reaches the gap it was strung across", () => {
    const layout = emptyLayout();
    freeMast(layout, "c1", "sommerfeldt/185", { x: 0, y: 0 });
    freeMast(layout, "c2", "sommerfeldt/185", { x: 500, y: 0 });
    string(layout, "w1", atPin("c1", 0), atPin("c2", 0), "maerklin/70360");

    const findings = runChecks(layout, lookup, { catenary }).findings.filter(
      (finding) => finding.rule === "catenary-wire",
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]?.message).toContain("360 mm piece");
  });

  it("survives a trip through the file, and older files simply have none", () => {
    const layout = emptyLayout();
    freeMast(layout, "c1", "sommerfeldt/185", { x: 0, y: 0 });
    freeMast(layout, "c2", "sommerfeldt/185", { x: 300, y: 0 });
    string(layout, "w1", atPin("c1", 0), atPin("c2", 0), "maerklin/70360");

    const reopened = parseLayoutFile(JSON.parse(JSON.stringify(toFile(layout, lookup))));
    expect(reopened.layout.wires.w1?.def).toBe("maerklin/70360");
    expect(reopened.layout.wires.w1?.from).toEqual(atPin("c1", 0));

    // A plan written before there was any overhead line opens with none of it.
    const older = parseLayoutFile({ formatVersion: 4, pieces: [], accessories: [] });
    expect(older.layout.wires).toEqual({});
  });

  it("drops wire whose masts the file does not contain, and says so", () => {
    const orphaned = parseLayoutFile({
      formatVersion: 5,
      pieces: [],
      accessories: [],
      wires: [{ uid: "w1", def: null, from: { accessory: "c1" }, to: { accessory: "c2" } }],
    });

    expect(orphaned.layout.wires).toEqual({});
    expect(orphaned.warnings.join(" ")).toContain("w1");
  });
});
