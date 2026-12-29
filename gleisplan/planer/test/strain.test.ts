import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { lookupPiece } from "../src/app/library-source.js";
import { useEditor } from "../src/app/store.js";
import { runChecks } from "../src/core/checks/index.js";
import { pose } from "../src/core/geometry/pose.js";
import { parseLayoutFile, toFile } from "../src/core/io/serialise.js";
import { emptyLayout, type Layout } from "../src/core/layout/model.js";
import { linkPorts, placePiece } from "../src/core/layout/operations.js";
import { forcibleStrain, strainedJoints } from "../src/core/layout/strain.js";
import type { DerivedPiece } from "../src/core/library/derive.js";

const STRAIGHT = "maerklin-c/24188";
let straight: DerivedPiece;
let length: number;

beforeAll(() => {
  const found = lookupPiece(STRAIGHT);
  if (!found) throw new Error("missing straight");
  straight = found;
  length = found.ports.b?.x ?? 0;
});

const A = { piece: "p1", port: "b" };
const B = { piece: "p2", port: "a" };
const editor = () => useEditor.getState();

/** Two straights in a row, the second off by this much. */
function pair(along: number, across = 0, angle = 0): Layout {
  const layout = emptyLayout();
  placePiece(layout, lookupPiece, "p1", straight, pose(0, 0, 0));
  placePiece(layout, lookupPiece, "p2", straight, pose(length + along, across, angle));
  return layout;
}
const rules = (layout: Layout) => runChecks(layout, lookupPiece).findings.map((f) => f.rule);

describe("joints that do not line up", () => {
  it("measures a gap, an overlap and a kink", () => {
    expect(forcibleStrain(pair(6), lookupPiece, A, B)).toMatchObject({ overlapping: false });
    expect(forcibleStrain(pair(-6), lookupPiece, A, B)).toMatchObject({ overlapping: true });
    expect(forcibleStrain(pair(-6), lookupPiece, A, B)?.position).toBeCloseTo(6);
    expect(forcibleStrain(pair(3, 0, 5), lookupPiece, A, B)?.angle).toBeCloseTo(5);
  });

  it("refuses what is not a misfit but missing track, a bridge, or the same piece", () => {
    expect(forcibleStrain(pair(31), lookupPiece, A, B)).toBeNull();
    expect(forcibleStrain(pair(3, 0, 20), lookupPiece, A, B)).toBeNull();
    expect(forcibleStrain(pair(6), lookupPiece, A, { piece: "p1", port: "a" })).toBeNull();
    const bridge = pair(6);
    const upper = bridge.pieces.p2;
    if (upper) bridge.pieces.p2 = { ...upper, placement: { ...upper.placement, z: 80 } };
    expect(forcibleStrain(bridge, lookupPiece, A, B)).toBeNull();
  });

  it("offers overlapping ends in the checks, and warns for as long as they are forced", () => {
    const layout = pair(-6);
    expect(rules(layout)).toContain("closure");
    linkPorts(layout, A, B);
    expect(rules(layout)).toEqual(["strained-joint"]);
    const reopened = parseLayoutFile(
      JSON.parse(JSON.stringify(toFile(layout, lookupPiece))),
    ).layout;
    expect(strainedJoints(reopened, lookupPiece)).toHaveLength(1);
  });

  it("says nothing about joints that fit", () => {
    const layout = pair(0.3);
    expect(Object.keys(layout.links)).toHaveLength(2);
    expect(strainedJoints(layout, lookupPiece)).toEqual([]);
  });
});

describe("forcing a joint in the editor", () => {
  beforeEach(() => {
    useEditor.setState({
      layout: pair(-6),
      past: [],
      future: [],
      notice: null,
      activePort: null,
      selection: [],
    });
  });

  it("asks first, joins without moving anything, and can be undone or taken apart", () => {
    const before = editor().layout.pieces;
    editor().closeGap(A, B);
    expect(editor().notice?.message).toMatch(/6\.0 mm too long.*damage/);
    expect(editor().layout.links).toEqual({});

    const offer = editor().notice?.forceJoin;
    if (!offer) throw new Error("no offer");
    editor().forceJoin(...offer);
    expect(Object.keys(editor().layout.links)).toHaveLength(2);
    expect(editor().layout.pieces).toEqual(before);
    expect(editor().notice).toBeNull();

    editor().undo();
    expect(editor().layout.links).toEqual({});
    editor().redo();
    editor().separateJoint(A);
    expect(editor().layout.links).toEqual({});
  });

  it("does not offer it for ends far apart", () => {
    useEditor.setState({ layout: pair(45) });
    editor().closeGap(A, B);
    expect(editor().notice?.forceJoin).toBeUndefined();
  });
});
