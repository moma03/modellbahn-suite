import { useMemo } from "react";
import { library, lookupCatenary, lookupPiece, lookupSignal } from "@/app/library-source";
import { useEditor } from "@/app/store";
import { type CheckResult, runChecks } from "@/core/checks/index";
import type { Layout } from "@/core/layout/model";

/**
 * The findings for the plan as it stands, worked out once however many places ask.
 *
 * The badge in the corner and the log it opens want the same answer, and the
 * rules walk the whole layout - so the result is cached against the layout that
 * produced it. Every edit replaces the layout wholesale, which makes identity
 * exactly the right key: the cache can never be stale without being wrong.
 */
let cache: { layout: Layout; result: CheckResult } | null = null;

export function useChecks(): CheckResult {
  const layout = useEditor((state) => state.layout);

  return useMemo(() => {
    if (cache?.layout === layout) return cache.result;

    // The wiring rules need to know whether this is three-rail AC or two-rail DC,
    // which the pieces themselves say.
    const first = Object.values(layout.pieces)[0];
    const systemId = first ? lookupPiece(first.def)?.piece.system : undefined;
    const system = systemId ? (library.systems.get(systemId) ?? null) : null;

    const result = runChecks(layout, lookupPiece, {
      system,
      signals: lookupSignal,
      catenary: lookupCatenary,
    });
    cache = { layout, result };
    return result;
  }, [layout]);
}
