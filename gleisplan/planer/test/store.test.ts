import { beforeEach, describe, expect, it } from "vitest";
import { lookupPiece } from "../src/app/library-source.js";
import { useEditor } from "../src/app/store.js";
import { IDENTITY_POSE } from "../src/core/geometry/pose.js";
import { flexRadiusMm } from "../src/core/layout/flex.js";
import { emptyLayout } from "../src/core/layout/model.js";
import { placePiece } from "../src/core/layout/operations.js";
import { isPortOpen, openPorts, worldPorts } from "../src/core/layout/query.js";
import type { DerivedPiece } from "../src/core/library/derive.js";

const CURVE = "maerklin-c/24130";
const STRAIGHT = "maerklin-c/24188";
const TURNOUT = "maerklin-c/24611";
const FLEX = "maerklin-k/2205";
const K_STRAIGHT = "maerklin-k/2200";
const K_R1 = "maerklin-k/2221";
const PIKO_STRAIGHT = "piko-a/55200";
const PIKO_R1 = "piko-a/55211";

function reset() {
  useEditor.setState({
    layout: emptyLayout(),
    past: [],
    future: [],
    activePort: null,
    selection: [],
    clipboard: null,
    drag: null,
    marquee: null,
    lastDefinitionId: null,
    viewport: { width: 1000, height: 800 },
  });
}

const editor = () => useEditor.getState();

function definition(id: string): DerivedPiece {
  const found = lookupPiece(id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
}
const pieceCount = () => Object.keys(editor().layout.pieces).length;
const freeEnds = () => openPorts(editor().layout, lookupPiece).length;

describe("adding track", () => {
  beforeEach(reset);

  it("advances the active end so repeated clicks lay a chain", () => {
    // Regression: the active end was being computed from the port on the piece
    // being joined to, rather than the port consumed on the new piece, which
    // left it null after the first piece and dropped everything after it loose.
    editor().addPiece(CURVE);
    editor().addPiece(CURVE);
    editor().addPiece(CURVE);

    expect(pieceCount()).toBe(3);
    expect(freeEnds()).toBe(2);
    expect(editor().activePort).not.toBeNull();
  });

  it("closes a circle on the twelfth curve", () => {
    for (let i = 0; i < 12; i++) editor().addPiece(CURVE);

    expect(pieceCount()).toBe(12);
    expect(freeEnds()).toBe(0);
  });
});

describe("carrying on the same way", () => {
  beforeEach(reset);

  const CURVE_PORTS = () => openPorts(editor().layout, lookupPiece).length;

  it("still closes a circle from twelve curves", () => {
    for (let i = 0; i < 12; i++) editor().addPiece(CURVE);

    expect(CURVE_PORTS()).toBe(0);
  });

  it("follows a flipped curve's bend instead of kinking back", () => {
    editor().addPiece(CURVE);
    // Turning the first curve round reverses which way it bends.
    editor().flipPiece("p1");
    editor().addPiece(CURVE);

    const [first, second] = [editor().layout.pieces.p1, editor().layout.pieces.p2];
    expect(first).toBeDefined();
    expect(second).toBeDefined();

    // Both bend the same way, so the pair is a quarter of a circle rather than
    // an S. The chord of two same-way 30° curves turns a total of 60°.
    const turn = Math.abs(second!.placement.angle - first!.placement.angle);
    expect(turn % 360).toBeCloseTo(30, 6);
  });

  it("leaves handed pieces alone, since no end of them changes hand", () => {
    editor().addPiece(TURNOUT);
    editor().flipPiece("p1");
    editor().addPiece(TURNOUT);

    // A turnout is laid from its entry whatever the track before it did.
    expect(editor().layout.pieces.p2?.def).toBe(TURNOUT);
  });
});

describe("repeating the last piece", () => {
  beforeEach(reset);

  const activePortAt = () => {
    const ref = editor().activePort;
    if (!ref) throw new Error("no active end");
    const found = openPorts(editor().layout, lookupPiece).find(
      (port) => port.ref.piece === ref.piece && port.ref.port === ref.port,
    );
    if (!found) throw new Error("active end is not open");
    return found;
  };

  it("lays another of the same when the marked end is clicked again", () => {
    editor().addPiece(CURVE);
    expect(editor().lastDefinitionId).toBe(CURVE);

    editor().clickPort(activePortAt());
    editor().clickPort(activePortAt());

    expect(Object.keys(editor().layout.pieces)).toHaveLength(3);
  });

  it("repeats the selected piece, not whatever was laid last", () => {
    // Lay a curve, then select a straight elsewhere in the layout.
    editor().addPiece(CURVE);
    editor().addPiece(STRAIGHT);
    const port = activePortAt();
    editor().selectPiece("p1"); // the curve
    editor().setActivePort(port.ref);

    editor().clickPort(activePortAt());

    // The selection decides, so the new piece is a curve even though the last
    // piece laid was a straight.
    expect(editor().layout.pieces.p3?.def).toBe(CURVE);
  });

  it("repeats a straight when a straight is selected", () => {
    editor().addPiece(CURVE);
    editor().addPiece(STRAIGHT);
    editor().selectPiece("p2"); // the straight
    editor().setActivePort(activePortAt().ref);

    editor().clickPort(activePortAt());

    expect(editor().layout.pieces.p3?.def).toBe(STRAIGHT);
  });

  it("carries a thrown turnout's setting into the copy", () => {
    editor().addPiece(TURNOUT);
    editor().cyclePieceState("p1");
    expect(editor().layout.pieces.p1?.state).toBe("diverging");

    editor().selectPiece("p1");
    editor().setActivePort(activePortAt().ref);
    editor().clickPort(activePortAt());

    expect(editor().layout.pieces.p2?.state).toBe("diverging");
  });

  it("never drags the selection onto the end being built from", () => {
    // The bug: with a piece selected, clicking the marked end fell through to
    // the join branch and flung that piece across the board.
    editor().addPiece(STRAIGHT);
    editor().addPiece(STRAIGHT);
    editor().selectPiece("p1");
    editor().setActivePort(activePortAt().ref);
    const before = editor().layout.pieces.p1?.placement;

    editor().clickPort(activePortAt());

    expect(editor().layout.pieces.p1?.placement).toEqual(before);
    expect(Object.keys(editor().layout.pieces)).toHaveLength(3);
  });

  it("does nothing special before anything has been laid", () => {
    editor().addPiece(CURVE);
    const port = activePortAt();
    editor().setActivePort(null);
    useEditor.setState({ lastDefinitionId: null });

    editor().clickPort(port);

    // Just marks the end; there is nothing to repeat yet.
    expect(Object.keys(editor().layout.pieces)).toHaveLength(1);
    expect(editor().activePort).toEqual(port.ref);
  });

  it("marks a different end rather than repeating there", () => {
    editor().addPiece(CURVE);
    const elsewhere = openPorts(editor().layout, lookupPiece).find(
      (port) => port.ref.port !== editor().activePort?.port,
    );

    editor().clickPort(elsewhere!);

    expect(Object.keys(editor().layout.pieces)).toHaveLength(1);
    expect(editor().activePort).toEqual(elsewhere!.ref);
  });
});

describe("history", () => {
  beforeEach(reset);

  it("steps back and forward through added pieces", () => {
    for (let i = 0; i < 4; i++) editor().addPiece(CURVE);

    editor().undo();
    editor().undo();
    expect(pieceCount()).toBe(2);

    editor().redo();
    expect(pieceCount()).toBe(3);
  });

  it("restores connections, not just pieces", () => {
    for (let i = 0; i < 12; i++) editor().addPiece(CURVE);
    expect(freeEnds()).toBe(0);

    editor().undo();
    expect(freeEnds()).toBe(2);

    editor().redo();
    expect(freeEnds()).toBe(0);
  });

  it("drops the redo branch once a new change is made", () => {
    editor().addPiece(CURVE);
    editor().addPiece(CURVE);
    editor().undo();

    expect(editor().future).toHaveLength(1);
    editor().addPiece(CURVE);
    expect(editor().future).toHaveLength(0);
  });

  it("does nothing when there is no history", () => {
    editor().undo();
    editor().redo();
    expect(pieceCount()).toBe(0);
  });

  it("forgets a selection that history removed", () => {
    editor().addPiece(CURVE);
    editor().selectPiece("p1");

    editor().undo();
    expect(editor().selection).toEqual([]);
    expect(editor().activePort).toBeNull();
  });

  it("leaves a newly added piece unselected", () => {
    editor().addPiece(CURVE);

    // Selection means "subject of the next action". While laying track you want
    // a port click to move the active end, not fling the piece you just placed.
    expect(editor().selection).toEqual([]);
    expect(editor().activePort).not.toBeNull();
  });
});

describe("joining by chosen ends", () => {
  beforeEach(reset);

  /** Two loose turnouts, neither attached to anything. */
  function twoTurnouts() {
    editor().addPiece(TURNOUT);
    editor().setActivePort(null);
    editor().addPiece(TURNOUT);
  }

  const portOf = (piece: string, port: string) => {
    const found = openPorts(editor().layout, lookupPiece).find(
      (candidate) => candidate.ref.piece === piece && candidate.ref.port === port,
    );
    if (!found) throw new Error(`${piece}:${port} is not open`);
    return found;
  };

  it("joins two turnouts by their diverging exits", () => {
    twoTurnouts();

    // Point at p2's diverging exit, then at p1's: join exactly those two.
    editor().selectPiece("p2");
    editor().setActivePort({ piece: "p2", port: "c" });
    editor().clickPort(portOf("p1", "c"));

    const layout = editor().layout;
    expect(isPortOpen(layout, { piece: "p1", port: "c" })).toBe(false);
    expect(isPortOpen(layout, { piece: "p2", port: "c" })).toBe(false);
    // Both entries stay free - this was the bug: p2 joined by its entry instead.
    expect(isPortOpen(layout, { piece: "p1", port: "a" })).toBe(true);
    expect(isPortOpen(layout, { piece: "p2", port: "a" })).toBe(true);
  });

  it("uses the entry when no end of the selected piece was pointed at", () => {
    twoTurnouts();

    editor().selectPiece("p2");
    editor().setActivePort(null);
    editor().clickPort(portOf("p1", "c"));

    expect(isPortOpen(editor().layout, { piece: "p2", port: "a" })).toBe(false);
  });

  it("marks the end rather than moving anything when clicking the selected piece's own end", () => {
    twoTurnouts();
    const before = editor().layout.pieces.p2?.placement;

    editor().selectPiece("p2");
    editor().clickPort(portOf("p2", "c"));

    expect(editor().activePort).toEqual({ piece: "p2", port: "c" });
    expect(editor().layout.pieces.p2?.placement).toEqual(before);
  });
});

describe("turnouts", () => {
  beforeEach(reset);

  it("cycles through the declared states", () => {
    editor().addPiece(TURNOUT);
    expect(editor().layout.pieces.p1?.state).toBe("straight");

    editor().cyclePieceState("p1");
    expect(editor().layout.pieces.p1?.state).toBe("diverging");

    editor().cyclePieceState("p1");
    expect(editor().layout.pieces.p1?.state).toBe("straight");
  });

  it("leaves plain track alone", () => {
    editor().addPiece(CURVE);
    const before = editor().past.length;

    editor().cyclePieceState("p1");
    expect(editor().past).toHaveLength(before);
  });
});

describe("bending flex track", () => {
  beforeEach(reset);

  function laid() {
    const layout = emptyLayout();
    placePiece(layout, lookupPiece, "p1", definition(FLEX), IDENTITY_POSE);
    // A straight off to one side, lying the way a curve out of the flex would
    // naturally arrive at it.
    placePiece(layout, lookupPiece, "p2", definition(K_STRAIGHT), { x: 620, y: 380, angle: 60 });
    useEditor.setState({ layout, selection: ["p1"] });
    return worldPorts(layout, lookupPiece, "p2").a!;
  }

  it("takes the far end where it is dragged", () => {
    laid();
    editor().beginFlexDrag("p1", { kind: "end" });
    editor().updateFlexDrag({ x: 500, y: 200 });
    editor().endFlexDrag();

    const ports = worldPorts(editor().layout, lookupPiece, "p1");
    expect(ports.b?.x).toBeCloseTo(500, 0);
    expect(ports.b?.y).toBeCloseTo(200, 0);
  });

  it("joins the open end it is let go on", () => {
    const target = laid();

    editor().beginFlexDrag("p1", { kind: "end" });
    editor().updateFlexDrag({ x: target.x, y: target.y });
    editor().endFlexDrag();

    // Dropped on an open end, the two are one joint - and the flex arrives
    // pointing the way that end faces, which is what makes the joint buildable.
    expect(isPortOpen(editor().layout, { piece: "p1", port: "b" })).toBe(false);
    expect(isPortOpen(editor().layout, { piece: "p2", port: "a" })).toBe(false);
  });

  it("stops where the rail stops rather than bending past it", () => {
    laid();
    editor().beginFlexDrag("p1", { kind: "end" });
    // Far beyond what 900 mm of rail reaches.
    editor().updateFlexDrag({ x: 2000, y: 0 });
    editor().endFlexDrag();

    const shape = editor().layout.pieces.p1?.flex;
    expect(shape?.to.x).toBeLessThanOrEqual(901);
  });
});

describe("closing a loop with flex", () => {
  beforeEach(reset);

  it("bends round R1 to close the gap in an R1 circle", () => {
    // Eleven 30 degree curves leave a 30 degree hole in a 360 mm circle.
    for (let i = 0; i < 11; i++) editor().addPiece(K_R1);

    const ends = openPorts(editor().layout, lookupPiece);
    expect(ends).toHaveLength(2);

    // A length of flex laid on one end, then bent round to the other.
    editor().addPiece(FLEX);
    const gap = openPorts(editor().layout, lookupPiece).find(
      (port) => port.ref.piece !== editor().activePort?.piece,
    );
    const flexUid = editor().activePort?.piece;

    editor().beginFlexDrag(flexUid!, { kind: "end" });
    editor().updateFlexDrag({ x: gap!.pose.x, y: gap!.pose.y });
    editor().endFlexDrag();

    // It closes: the loop has no open ends left, and the flex is bent to the
    // radius of the curves either side of it rather than to something tighter.
    expect(openPorts(editor().layout, lookupPiece)).toHaveLength(0);
    expect(flexRadiusMm(editor().layout.pieces[flexUid!]?.flex!)).toBeCloseTo(360, 1);
  });
});

describe("laying a road beside another", () => {
  beforeEach(reset);

  it("lays flex at the spacing the system is laid out on, and joins it up", () => {
    editor().addPiece(PIKO_STRAIGHT);
    editor().addPiece(PIKO_R1);
    editor().addPiece(PIKO_STRAIGHT);
    const first = Object.keys(editor().layout.pieces);

    editor().setSelection(first);
    editor().layParallel("left");

    const laid = Object.keys(editor().layout.pieces).filter((uid) => !first.includes(uid));
    expect(laid).toHaveLength(3);
    // Flexible track, bent to the offset of what it runs beside.
    expect(laid.every((uid) => editor().layout.pieces[uid]?.flex)).toBe(true);
    // Joined to each other: a three piece road has two ends, not six.
    expect(
      openPorts(editor().layout, lookupPiece).filter((port) => laid.includes(port.ref.piece)),
    ).toHaveLength(2);
    // And it is what you have hold of afterwards, ready to be offset again.
    expect(editor().selection).toEqual(laid);
  });

  it("uses the spacing between the two ends you measured", () => {
    // Two roads exactly 100 mm apart - not a spacing any system publishes - with
    // their ends measured against each other.
    editor().commit("two roads", (draft) => {
      placePiece(draft, lookupPiece, "p1", definition(PIKO_STRAIGHT), IDENTITY_POSE);
      placePiece(draft, lookupPiece, "p9", definition(PIKO_STRAIGHT), { x: 0, y: 100, angle: 0 });
    });
    useEditor.setState({
      activePort: { piece: "p1", port: "b" },
      measureTo: { piece: "p9", port: "b" },
      selection: ["p1"],
    });

    editor().layParallel("right");

    const laid = Object.keys(editor().layout.pieces).find((uid) => uid !== "p1" && uid !== "p9");
    // 100 mm, because that is what was measured - not the system's 61,88.
    expect(editor().layout.pieces[laid!]?.placement.y).toBeCloseTo(100, 6);
  });
});
