import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { TopologyExportSchema } from "../src/core/io/topology.js";
import { TrackPieceSchema, TrackSystemSchema } from "../src/core/library/schema.js";

/**
 * The emitted JSON Schema is what gives library contributors autocomplete and
 * inline errors. If it drifts from the Zod definitions their editor lies to them,
 * so treat a stale file as a failure rather than a chore someone might remember.
 */
describe("emitted JSON Schema", () => {
  const targets = [
    ["track-piece.schema.json", TrackPieceSchema],
    ["track-system.schema.json", TrackSystemSchema],
    // Read by other programs rather than by contributors, and just as wrong when stale.
    ["topology.schema.json", TopologyExportSchema],
  ] as const;

  for (const [filename, schema] of targets) {
    it(`${filename} matches the Zod definition`, () => {
      const onDisk = readFileSync(join(process.cwd(), "schema", filename), "utf8");
      const expected = `${JSON.stringify(z.toJSONSchema(schema, { io: "input" }), null, 2)}\n`;

      expect(onDisk, "run `npm run schema` to regenerate").toBe(expected);
    });
  }
});
