import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * `src/core` must stay free of the DOM, React, and the layers above it.
 *
 * This is what keeps the geometry, checks and simulation testable in isolation
 * and publishable as a standalone library later, so it is worth a test rather
 * than a convention nobody enforces.
 */

const CORE_ROOT = join(process.cwd(), "src", "core");

const FORBIDDEN_IMPORTS = [/^react(-dom)?(\/|$)/, /(^|\/)(ui|render|app)\//];
const FORBIDDEN_GLOBALS = /\b(document|window|localStorage|navigator)\b/;

function coreFiles(): { path: string; source: string }[] {
  return readdirSync(CORE_ROOT, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return { path, source: readFileSync(path, "utf8") };
    });
}

function importsOf(source: string): string[] {
  return [...source.matchAll(/(?:from|import)\s+["']([^"']+)["']/g)].map((match) => match[1]!);
}

describe("core purity", () => {
  const files = coreFiles();

  it("finds core sources to check", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it("imports nothing from the DOM or the layers above", () => {
    for (const file of files) {
      for (const specifier of importsOf(file.source)) {
        for (const pattern of FORBIDDEN_IMPORTS) {
          expect(pattern.test(specifier), `${file.path} imports "${specifier}"`).toBe(false);
        }
      }
    }
  });

  it("touches no browser globals", () => {
    for (const file of files) {
      const withoutComments = file.source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*/g, "");
      const match = withoutComments.match(FORBIDDEN_GLOBALS);
      expect(match?.[0], `${file.path} uses "${match?.[0]}"`).toBeUndefined();
    }
  });
});
