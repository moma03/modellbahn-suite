import { z } from "zod";
import { PortNameSchema } from "../library/schema.js";
import { SignalKindSchema } from "../library/signal.js";

/**
 * The track topology export, `*.topology.json`: the plan as a railway rather
 * than as a drawing.
 *
 * A layout file answers "where is every piece?"; an interlocking, a control
 * panel or a timetable asks "what is connected to what, and what can be thrown?"
 * This is the answer to the second question, in the way a netlist is the answer
 * a circuit board is laid out from: turnouts, crossings and track ends are
 * nodes, the plain track between them collapses into edges, and signals and
 * contact tracks sit at a distance along an edge.
 *
 * Three decisions shape it.
 *
 * Plain track disappears. Six straights and a curve between two turnouts are
 * one edge with a length, because nothing downstream can tell them apart and a
 * panel that drew every rail joint would be drawing the wrong thing. The piece
 * ids are kept on the edge, so a finding can still be traced back to the plan.
 *
 * Geometry stays, but only as a hint. Every port carries where it sits on the
 * board and which way it points, so a program drawing a track diagram can start
 * from an arrangement that resembles the room - left stays left - and every
 * route carries how far it turns. Nothing here is a constraint on the drawing:
 * a schematic is allowed to straighten what the baseboard bends.
 *
 * Ids are stable. Nodes, signals and features keep the plan's own ids, and an
 * edge is named after the two ports it joins, so a program that has laid the
 * diagram out once can take a second export of a changed plan and keep
 * everything that did not change where it put it.
 *
 * Shape only, as with the library schemas. Rules JSON Schema cannot state -
 * that an edge names a port its node has, that a signal stands within its edge -
 * are `topologyProblems` below, and a consumer in another language should
 * check the same things.
 */

export const TOPOLOGY_FORMAT = "omrp-topology";
export const TOPOLOGY_FORMAT_VERSION = 1;

const PoseSchema = z.strictObject({
  x: z.number(),
  y: z.number(),
  /** Degrees, positive clockwise, 0 along +x - the planner's own convention. */
  angle: z.number(),
});

const NodePortSchema = z.strictObject({
  name: PortNameSchema,
  /**
   * Where the port sits on the board and the direction it points out of the
   * piece, in millimetres with y running down the screen. Two joined ports
   * point 180 degrees apart.
   */
  at: PoseSchema.describe(
    "Board position of the port in mm (x right, y down) and its outward heading in degrees, clockwise. A layout hint, not a constraint.",
  ),
});

const RouteSchema = z.strictObject({
  from: PortNameSchema,
  to: PortNameSchema,
  /** The state in which this road conducts; `null` where it always does, as on a crossing. */
  state: z.string().min(1).nullable(),
  lengthMm: z.number().nonnegative(),
  /**
   * How far the road turns between its two ports, in degrees: positive to the
   * right, travelling from `from` to `to`, as the library's arcs are. This is
   * what tells a diagram which way a turnout branches without it having to
   * know the article.
   */
  turnDeg: z
    .number()
    .describe("Net change of heading from `from` to `to` in degrees; positive turns right."),
});

/**
 * What answers to a decoder, in the order it is wired. A list for the same
 * reason a signal's addresses are: a three-way turnout has two drives.
 */
const AddressesSchema = z
  .array(z.number().int().positive())
  .describe("Decoder addresses in wiring order; empty while not wired.");

const PieceFields = {
  /** The plan's id of the piece, e.g. `p12`. */
  id: z.string().min(1),
  /** Library id of the article, e.g. `maerklin-c/24611`. */
  piece: z.string().min(1),
  article: z.string().min(1),
  name: z.string().min(1),
  ports: z.array(NodePortSchema).min(2),
  routes: z.array(RouteSchema).min(1),
} as const;

const ThrowableFields = {
  ...PieceFields,
  /** Selectable states in library order, e.g. `["straight", "diverging"]`. */
  states: z.array(z.string().min(1)).min(2),
  defaultState: z.string().min(1),
  addresses: AddressesSchema,
} as const;

export const TopologyNodeSchema = z.discriminatedUnion("type", [
  /** A turnout of any number of roads, three-way included. */
  z.strictObject({ type: z.literal("turnout"), ...ThrowableFields }),
  /** A single or double slip. */
  z.strictObject({ type: z.literal("slip"), ...ThrowableFields }),
  /** Two roads crossing, neither of which can be thrown. */
  z.strictObject({ type: z.literal("crossing"), ...PieceFields }),
  /**
   * Where the track stops. A buffer stop is a piece; an open end is a port
   * nothing has been joined to yet, exported rather than hidden because a plan
   * still being drawn has them and a diagram should show where it runs out.
   */
  z.strictObject({
    type: z.literal("end"),
    id: z.string().min(1),
    end: z.enum(["buffer", "open"]),
    /** Library id of the buffer stop; `null` at an open end. */
    piece: z.string().min(1).nullable(),
    /** The one port the track arrives at. */
    ports: z.array(NodePortSchema).length(1),
  }),
]);

const EndRefSchema = z.strictObject({
  node: z.string().min(1),
  port: PortNameSchema,
});

export const TopologyEdgeSchema = z.strictObject({
  /**
   * `<node>.<port>~<node>.<port>`, the two ends in sorted order, so the same
   * joint has the same id in every export. `from` is always the end that sorts
   * first; that is the direction `atMm` and `forward` are measured in.
   */
  id: z
    .string()
    .min(1)
    .describe(
      "`<node>.<port>~<node>.<port>` with the ends in sorted order; `from` is the end that sorts first.",
    ),
  from: EndRefSchema,
  to: EndRefSchema,
  /** Length of rail between the two ports. Zero where two nodes are joined directly. */
  lengthMm: z.number().nonnegative(),
  /** The plan's plain pieces this edge is laid from, in order from `from` to `to`. */
  pieces: z.array(z.string().min(1)),
});

const EdgeLocationSchema = z.strictObject({
  edge: z.string().min(1),
  /** Distance from the edge's `from` end, in mm. */
  atMm: z.number().nonnegative().describe("Distance from the edge's `from` end, in mm."),
  /**
   * The direction it governs: `forward` for trains running from the edge's
   * `from` end towards its `to` end. A signal applies one way only, and which
   * way is not something a diagram can guess.
   */
  direction: z
    .enum(["forward", "backward"])
    .describe("`forward` governs trains running from the edge's `from` end towards its `to` end."),
  /** Which hand of the track it stands on, looking the way it applies. */
  side: z.enum(["left", "right"]),
});

export const TopologySignalSchema = z.strictObject({
  /** The plan's id, e.g. `s3`. */
  id: z.string().min(1),
  /** Library id, e.g. `db/hp-light`. */
  signal: z.string().min(1),
  name: z.string().min(1),
  kind: SignalKindSchema,
  form: z.enum(["light", "semaphore"]),
  /** Everything it can show, by signal-book id, most restrictive first. */
  aspects: z.array(z.string().min(1)).min(1),
  addresses: AddressesSchema,
  /**
   * `null` for a signal standing beside no track. Exported rather than dropped,
   * for the reason the plan keeps it: a signal waiting to be placed is work
   * still to do, and leaving it out would make the list look finished.
   */
  location: EdgeLocationSchema.nullable(),
});

/**
 * A plain piece that does something besides carry a train: a contact track, a
 * switch track or an uncoupler. It stays part of its edge and is listed here
 * as well, because it is the reason somebody runs a wire to that spot.
 */
export const TopologyFeatureSchema = z.strictObject({
  /** The plan's id of the piece. */
  id: z.string().min(1),
  kind: z.enum(["contact", "switch", "uncouple"]),
  piece: z.string().min(1),
  article: z.string().min(1),
  addresses: AddressesSchema,
  /** The stretch of its edge the piece covers, measured from the edge's `from` end. */
  location: z.strictObject({
    edge: z.string().min(1),
    fromMm: z.number().nonnegative(),
    toMm: z.number().nonnegative(),
  }),
});

export const TopologyExportSchema = z
  .strictObject({
    $schema: z.string().optional(),
    format: z.literal(TOPOLOGY_FORMAT),
    /**
     * Bumped for any change a consumer could misread, additions included: the
     * objects are strict, so a reader that meets a version it does not know
     * should say so rather than guess.
     */
    formatVersion: z.number().int().positive(),
    generator: z.string().optional(),
    exportedAt: z.string().optional(),
    /** The plan's name, as typed at the top left of the planner. */
    name: z.string().nullable().default(null),
    /**
     * The track systems the plan is laid in. Whether one is three-rail matters
     * downstream: a reversing loop is a wiring problem on two-rail track and
     * no problem at all on Märklin's.
     */
    systems: z
      .array(
        z.strictObject({
          id: z.string().min(1),
          currentSystem: z.enum(["ac-3-rail", "dc-2-rail"]).nullable(),
        }),
      )
      .default([]),
    nodes: z.array(TopologyNodeSchema),
    edges: z.array(TopologyEdgeSchema),
    signals: z.array(TopologySignalSchema).default([]),
    features: z.array(TopologyFeatureSchema).default([]),
  })
  .meta({
    title: "Open Model Railway Planner - track topology",
    description:
      "A layout as nodes (turnouts, slips, crossings, track ends), edges (the plain track between them) and the signals and contact tracks along those edges. Lengths in mm.",
  });

export type TopologyNode = z.infer<typeof TopologyNodeSchema>;
export type TopologyEdge = z.infer<typeof TopologyEdgeSchema>;
export type TopologySignal = z.infer<typeof TopologySignalSchema>;
export type TopologyFeature = z.infer<typeof TopologyFeatureSchema>;
export type TopologyExport = z.infer<typeof TopologyExportSchema>;

/** The id an edge between these two ports has, whichever way round they are given. */
export function topologyEdgeId(
  a: { node: string; port: string },
  b: { node: string; port: string },
): string {
  const [first, second] = [`${a.node}.${a.port}`, `${b.node}.${b.port}`].sort();
  return `${first}~${second}`;
}

/** Slack on lengths, so a signal placed at the very end of its edge is not a finding. */
const LENGTH_TOLERANCE_MM = 0.5;

/**
 * What a well-formed file must also satisfy, beyond its shape.
 *
 * Every reference resolves, no port is joined twice, everything stands within
 * the edge it names, and edge ids are the ones `topologyEdgeId` gives. An empty
 * list means a consumer can walk the graph without checking as it goes.
 */
export function topologyProblems(topology: TopologyExport): string[] {
  const problems: string[] = [];
  const ports = new Map<string, Set<string>>();

  for (const id of duplicates(topology.nodes.map((node) => node.id))) {
    problems.push(`node id ${id} is used more than once`);
  }
  for (const node of topology.nodes) {
    const names = new Set(node.ports.map((port) => port.name));
    ports.set(node.id, names);

    if ("routes" in node) {
      for (const route of node.routes) {
        for (const end of [route.from, route.to]) {
          if (!names.has(end))
            problems.push(`node ${node.id}: route names port ${end} it does not have`);
        }
        if ("states" in node) {
          if (route.state === null || !node.states.includes(route.state)) {
            problems.push(
              `node ${node.id}: route ${route.from}-${route.to} has no state of the node`,
            );
          }
        } else if (route.state !== null) {
          problems.push(`node ${node.id}: a crossing road cannot depend on a state`);
        }
      }
    }
    if ("states" in node && !node.states.includes(node.defaultState)) {
      problems.push(`node ${node.id}: default state ${node.defaultState} is not one of its states`);
    }
  }

  const edges = new Map<string, number>();
  const joined = new Set<string>();
  for (const id of duplicates(topology.edges.map((edge) => edge.id))) {
    problems.push(`edge id ${id} is used more than once`);
  }
  for (const edge of topology.edges) {
    edges.set(edge.id, edge.lengthMm);

    for (const end of [edge.from, edge.to]) {
      const key = `${end.node}.${end.port}`;
      if (!ports.get(end.node)?.has(end.port)) problems.push(`edge ${edge.id}: no port ${key}`);
      if (joined.has(key)) problems.push(`edge ${edge.id}: port ${key} is joined more than once`);
      joined.add(key);
    }
    const expected = topologyEdgeId(edge.from, edge.to);
    if (edge.id !== expected) problems.push(`edge ${edge.id}: should be named ${expected}`);
    if (`${edge.from.node}.${edge.from.port}` > `${edge.to.node}.${edge.to.port}`) {
      problems.push(`edge ${edge.id}: from and to are the wrong way round`);
    }
  }

  for (const id of duplicates(topology.signals.map((signal) => signal.id))) {
    problems.push(`signal id ${id} is used more than once`);
  }
  for (const signal of topology.signals) {
    if (!signal.location) continue;
    const length = edges.get(signal.location.edge);
    if (length === undefined) {
      problems.push(`signal ${signal.id}: no edge ${signal.location.edge}`);
    } else if (signal.location.atMm > length + LENGTH_TOLERANCE_MM) {
      problems.push(`signal ${signal.id}: stands beyond the end of its edge`);
    }
  }

  for (const id of duplicates(topology.features.map((feature) => feature.id))) {
    problems.push(`feature id ${id} is used more than once`);
  }
  for (const feature of topology.features) {
    const { edge, fromMm, toMm } = feature.location;
    const length = edges.get(edge);
    if (length === undefined) problems.push(`feature ${feature.id}: no edge ${edge}`);
    else if (fromMm > toMm || toMm > length + LENGTH_TOLERANCE_MM) {
      problems.push(`feature ${feature.id}: does not lie within its edge`);
    }
  }

  return problems;
}

function duplicates(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) repeated.add(id);
    seen.add(id);
  }
  return [...repeated];
}
