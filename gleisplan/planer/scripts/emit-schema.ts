import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { TopologyExportSchema } from "../src/core/io/topology.js";
import { CatenarySchema } from "../src/core/library/catenary.js";
import {
  TrackPieceSchema,
  TrackSystemBundleSchema,
  TrackSystemSchema,
} from "../src/core/library/schema.js";
import { SignalSchema } from "../src/core/library/signal.js";
import { VehicleSchema } from "../src/core/sim/vehicle.js";

/**
 * Emits JSON Schema from the Zod definitions so contributors get autocomplete and
 * inline errors when hand-editing library files. Run with `npm run schema`.
 */

const OUTPUT_DIR = "schema";

const targets = [
  ["track-piece.schema.json", TrackPieceSchema],
  ["track-system.schema.json", TrackSystemSchema],
  ["track-system-bundle.schema.json", TrackSystemBundleSchema],
  ["vehicle.schema.json", VehicleSchema],
  ["signal.schema.json", SignalSchema],
  ["catenary.schema.json", CatenarySchema],
  // Not a library file: what the planner hands to an interlocking or control panel.
  ["topology.schema.json", TopologyExportSchema],
] as const;

mkdirSync(OUTPUT_DIR, { recursive: true });

for (const [filename, schema] of targets) {
  // "input" so fields with defaults stay optional - that is what an author writes.
  const jsonSchema = z.toJSONSchema(schema, { io: "input" });
  writeFileSync(join(OUTPUT_DIR, filename), `${JSON.stringify(jsonSchema, null, 2)}\n`);
  console.log(`wrote ${join(OUTPUT_DIR, filename)}`);
}
