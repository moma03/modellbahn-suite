import { beforeAll, describe, expect, it } from "vitest";
import { runChecks } from "../src/core/checks/index.js";
import { IDENTITY_POSE } from "../src/core/geometry/pose.js";
import { rectangleBoard } from "../src/core/layout/board.js";
import { emptyLayout, type Layout, nextPieceId } from "../src/core/layout/model.js";
import { appendPiece, flipPiece, placePiece } from "../src/core/layout/operations.js";
import { openPorts, type PieceLookup } from "../src/core/layout/query.js";
import type { DerivedPiece } from "../src/core/library/derive.js";
import type { Library } from "../src/core/library/loader.js";
import type { TrackSystem } from "../src/core/library/schema.js";
import { loadLibraryFromDisk } from "./helpers/load-library.js";

let library: Library;
let lookup: PieceLookup;
let cTrack: TrackSystem;

beforeAll(() => {
  library = loadLibraryFromDisk();
  lookup = (id) => library.pieces.get(id);
  const system = library.systems.get("maerklin-c");
  if (!system) throw new Error("missing system");
  cTrack = system;
});

function definition(id: string): DerivedPiece {
  const found = library.pieces.get(id);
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

const rules = (layout: Layout, system: TrackSystem | null = null) =>
  runChecks(layout, lookup, { system }).findings.map((finding) => finding.rule);

/** Turnout, main line carrying straight on, and one piece on the diverging road. */
function junction(layout: Layout, turnout: string, onBranch: string): void {
  placePiece(layout, lookup, "p1", definition(turnout), IDENTITY_POSE);
  const ports = openPorts(layout, lookup);
  const straight = ports.find((port) => port.ref.port === "b");
  const branch = ports.find((port) => port.ref.port === "c");
  if (!straight || !branch) throw new Error("turnout has no roads");

  appendPiece(layout, lookup, "p2", definition("maerklin-c/24188"), straight);
  appendPiece(layout, lookup, "p3", definition(onBranch), branch);
}

describe("track laid on a diverging road", () => {
  it("does not report the pieces built to be laid there", () => {
    // A slim turnout leaves its roads 24.8 mm apart at the frog - inside a 40 mm
    // roadbed, so on width alone every one of these is a collision. The ones
    // whose shoulder comes off are not, which is the whole point of them.
    for (const trimmed of ["maerklin-c/24071", "maerklin-c/24711", "maerklin-c/24712"]) {
      const layout = emptyLayout();
      junction(layout, "maerklin-c/24711", trimmed);

      expect(rules(layout, cTrack), trimmed).not.toContain("overlap");
    }
  });

  it("still reports a full roadbed laid where one will not fit", () => {
    // The complement, and the reason this cannot just be a blanket exemption on
    // slim turnouts: an ordinary straight really does foul the main line here,
    // and that is worth being told.
    const layout = emptyLayout();
    junction(layout, "maerklin-c/24711", "maerklin-c/24188");

    expect(rules(layout, cTrack)).toContain("overlap");
  });

  it("leaves the standard turnout alone either way", () => {
    // 38.8 mm at the frog clears a 40 mm roadbed by enough that nothing here
    // ever depended on the ballast rule. Worth pinning: it is the control.
    for (const onBranch of ["maerklin-c/24188", "maerklin-c/24071"]) {
      const layout = emptyLayout();
      junction(layout, "maerklin-c/24611", onBranch);

      expect(rules(layout, cTrack), onBranch).not.toContain("overlap");
    }
  });
});

describe("minimum radius", () => {
  it("flags curves tighter than the stock will take", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 3);

    // R1 is 360 mm; ask for stock that needs R2 and it should complain.
    const { findings } = runChecks(layout, lookup, {
      system: cTrack,
      options: { minRadiusMm: 437.5 },
    });
    const radius = findings.filter((finding) => finding.rule === "minimum-radius");

    expect(radius).toHaveLength(1);
    expect(radius[0]?.message).toMatch(/360 mm/);
    expect(radius[0]?.pieces).toHaveLength(3);
  });

  it("is quiet when the curves are wide enough", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 3);

    expect(rules(layout, cTrack)).not.toContain("minimum-radius");
  });
});

describe("reverse curves", () => {
  it("flags curves bending opposite ways with nothing between them", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 2);
    // Turning the second curve round makes the pair an S.
    flipPiece(layout, lookup, "p2");

    expect(rules(layout, cTrack)).toContain("reverse-curve");
  });

  it("is quiet when the curves carry on the same way", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 4);

    expect(rules(layout, cTrack)).not.toContain("reverse-curve");
  });

  it("is quiet when a straight separates them", () => {
    const layout = emptyLayout();
    const curve = definition("maerklin-c/24130");
    const straight = definition("maerklin-c/24188");

    placePiece(layout, lookup, "p1", curve, IDENTITY_POSE);
    appendPiece(layout, lookup, "p2", straight, openPorts(layout, lookup).at(-1)!);
    appendPiece(layout, lookup, "p3", curve, openPorts(layout, lookup).at(-1)!);
    flipPiece(layout, lookup, "p3");

    expect(rules(layout, cTrack)).not.toContain("reverse-curve");
  });
});

describe("overlapping track", () => {
  it("flags two pieces in the same place", () => {
    const layout = emptyLayout();
    const straight = definition("maerklin-c/24188");
    placePiece(layout, lookup, "p1", straight, IDENTITY_POSE);
    // Crossing the first at right angles, through its middle, unjoined.
    placePiece(layout, lookup, "p2", straight, { x: 94, y: -94, angle: 90 });

    const { findings } = runChecks(layout, lookup, { system: cTrack });
    expect(findings.filter((finding) => finding.rule === "overlap")).toHaveLength(1);
  });

  it("does not mistake joined neighbours for a clash", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 12);

    // A closed circle: every piece touches two others, none of them a problem.
    expect(rules(layout, cTrack)).not.toContain("overlap");
  });

  it("lets track pass over track at a different height", () => {
    const layout = emptyLayout();
    const straight = definition("maerklin-c/24188");
    placePiece(layout, lookup, "p1", straight, IDENTITY_POSE);
    placePiece(layout, lookup, "p2", straight, { x: 94, y: -94, angle: 90 });
    layout.pieces.p2 = {
      ...layout.pieces.p2!,
      placement: { ...layout.pieces.p2!.placement, z: 60 },
    };

    expect(rules(layout, cTrack)).not.toContain("overlap");
  });
});

describe("the baseboard", () => {
  it("flags track running off it", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24360", 3);
    layout.board = rectangleBoard(500, 500);

    const offBoard = runChecks(layout, lookup, { system: cTrack }).findings.find(
      (finding) => finding.rule === "off-board",
    );
    expect(offBoard).toBeDefined();
    expect(offBoard?.severity).toBe("error");
  });

  it("is quiet when everything fits", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 2);
    layout.board = rectangleBoard(2000, 2000, { x: -500, y: -500 });

    expect(rules(layout, cTrack)).not.toContain("off-board");
  });

  it("says nothing at all without a board", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24360", 3);

    expect(rules(layout, cTrack)).not.toContain("off-board");
  });
});

describe("gradients", () => {
  it("flags a climb steeper than a locomotive will pull", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 2);
    // 20 mm over one 188.3 mm straight is better than 10%.
    layout.pieces.p2 = {
      ...layout.pieces.p2!,
      placement: { ...layout.pieces.p2!.placement, z: 20 },
    };

    const gradient = runChecks(layout, lookup, { system: cTrack }).findings.find(
      (finding) => finding.rule === "gradient",
    );
    expect(gradient?.message).toMatch(/10\.6%/);
  });

  it("is quiet on the level", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 3);

    expect(rules(layout, cTrack)).not.toContain("gradient");
  });
});

describe("ends that nearly meet", () => {
  it("measures how far a loop is from closing", () => {
    const layout = emptyLayout();
    // Eleven of the twelve curves a circle needs: the ends face each other,
    // one piece apart.
    chain(layout, "maerklin-c/24130", 11);

    const closure = runChecks(layout, lookup, { system: cTrack }).findings.find(
      (finding) => finding.rule === "closure",
    );
    expect(closure).toBeDefined();
    expect(closure?.pieces).toHaveLength(2);
  });

  it("says nothing about a circle that is already closed", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 12);

    expect(rules(layout, cTrack)).not.toContain("closure");
  });
});

describe("reversing loops", () => {
  it("treats a plain circle as ordinary", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 12);

    // A circle is a loop, but a train comes round it the same way it went in.
    expect(rules(layout, cTrack)).not.toContain("reverse-loop");
  });

  it("says nothing on a straight run", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24188", 4);

    expect(rules(layout, cTrack)).not.toContain("reverse-loop");
  });
});

describe("two track systems meeting", () => {
  const rulesOf = (layout: Layout) =>
    runChecks(layout, lookup).findings.map((finding) => finding.rule);

  it("reports a joint between systems that nothing is made to join", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24188"), IDENTITY_POSE);

    const end = openPorts(layout, lookup).at(-1)!;
    appendPiece(layout, lookup, "p2", definition("maerklin-k/2200"), end);

    const finding = runChecks(layout, lookup).findings.find((f) => f.rule === "system-joint");

    // C-track does not mate with K-track: the plan draws track that cannot be built.
    expect(finding).toBeDefined();
    expect(finding!.severity).toBe("error");
    expect(finding!.message).toContain("24922");
    // Both sides of the joint, in whichever order the walk reached them.
    expect([...finding!.pieces].sort()).toEqual(["p1", "p2"]);
  });

  it("says nothing when the transition piece is doing the joining", () => {
    const layout = emptyLayout();
    placePiece(layout, lookup, "p1", definition("maerklin-c/24188"), IDENTITY_POSE);

    // 24922 is C-track that presents a K-track end, so it joins one to the other.
    const first = openPorts(layout, lookup).at(-1)!;
    appendPiece(layout, lookup, "p2", definition("maerklin-c/24922"), first);
    const second = openPorts(layout, lookup).at(-1)!;
    appendPiece(layout, lookup, "p3", definition("maerklin-k/2200"), second);

    expect(rulesOf(layout)).not.toContain("system-joint");
  });

  it("says nothing about a plan built from one system", () => {
    const layout = emptyLayout();
    chain(layout, "roco-geoline/61110", 3);

    expect(rulesOf(layout)).not.toContain("system-joint");
  });
});

describe("a clean layout", () => {
  it("has nothing to report", () => {
    const layout = emptyLayout();
    chain(layout, "maerklin-c/24130", 12);
    layout.board = rectangleBoard(1400, 1400, { x: -700, y: -350 });

    const { errors, warnings } = runChecks(layout, lookup, { system: cTrack });
    expect(errors).toBe(0);
    expect(warnings).toBe(0);
  });
});
