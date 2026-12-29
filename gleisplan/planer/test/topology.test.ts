import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  type TopologyExport,
  TopologyExportSchema,
  topologyEdgeId,
  topologyProblems,
} from "../src/core/io/topology.js";

/**
 * The example under `schema/examples/` is what somebody writing an importer
 * reads first, so it has to be a file the planner would accept: right shape,
 * and every reference in it resolving.
 */
function example(): TopologyExport {
  const path = join(process.cwd(), "schema", "examples", "oval-with-passing-loop.topology.json");
  return TopologyExportSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}

describe("topology export", () => {
  it("the example matches the schema and has nothing wrong with it", () => {
    const topology = example();

    expect(topology.nodes).toHaveLength(2);
    expect(topology.edges).toHaveLength(3);
    expect(topologyProblems(topology)).toEqual([]);
  });

  it("names an edge the same whichever end is given first", () => {
    const a = { node: "p6", port: "a" };
    const b = { node: "p1", port: "a" };

    expect(topologyEdgeId(a, b)).toBe("p1.a~p6.a");
    expect(topologyEdgeId(b, a)).toBe("p1.a~p6.a");
  });

  it("reports an edge running to a port its node does not have", () => {
    const topology = example();
    const edge = topology.edges[0]!;
    topology.edges[0] = { ...edge, to: { node: "p6", port: "z" }, id: "p1.a~p6.z" };

    expect(topologyProblems(topology)).toContain("edge p1.a~p6.z: no port p6.z");
  });

  it("reports a port joined twice", () => {
    const topology = example();
    const edge = topology.edges[1]!;
    topology.edges.push({ ...edge });

    expect(topologyProblems(topology)).toContain(
      "edge p1.b~p6.b: port p1.b is joined more than once",
    );
  });

  it("reports an edge whose id is not the one its ends give", () => {
    const topology = example();
    topology.edges[2] = { ...topology.edges[2]!, id: "gleis-2" };

    expect(topologyProblems(topology)).toContain("edge gleis-2: should be named p1.c~p6.c");
  });

  it("reports a signal standing beyond the end of its edge", () => {
    const topology = example();
    const signal = topology.signals[0]!;
    topology.signals[0] = { ...signal, location: { ...signal.location!, atMm: 900 } };

    expect(topologyProblems(topology)).toContain("signal s1: stands beyond the end of its edge");
  });

  it("keeps a signal that stands beside no track", () => {
    const unplaced = example().signals.find((signal) => signal.id === "s4");

    expect(unplaced?.location).toBeNull();
  });
});
