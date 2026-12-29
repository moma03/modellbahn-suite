import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Relative base so the built app also works from a subpath (GitHub Pages).
  base: "./",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    // Belt and braces against a second React instance sneaking in.
    dedupe: ["react", "react-dom"],
  },
  // Declared up front so the optimizer settles on one bundle in a single pass.
  // Discovering these mid-load makes Vite re-optimize and reload, which can leave
  // the page holding two React instances - the "invalid hook call" trap.
  optimizeDeps: {
    include: ["react", "react-dom", "react-dom/client", "zustand", "immer", "lucide-react", "zod"],
  },
  // Honour the port the environment asks for. Without this the dev server keeps
  // its own default and quietly steps to the next free one, so whoever launched
  // it is left looking at the wrong address.
  server: { port: Number(process.env.PORT) || 5173 },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
  },
});
