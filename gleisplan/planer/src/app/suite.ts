/**
 * The planner as a module of the model railway suite: theme, "I am here" for
 * the hub window, and the one STOP. All of it comes from the suite's own
 * `/gemeinsam/suite.js` (loaded by index.html); served from anywhere else that
 * script is missing and nothing here does anything.
 */

interface SuiteApi {
  readonly eingebettet: boolean;
  stopp: (button: HTMLElement | null) => Promise<boolean>;
}

declare const Suite: SuiteApi | undefined;

export function suite(): SuiteApi | null {
  return typeof Suite === "undefined" ? null : Suite;
}

export function isEmbedded(): boolean {
  return typeof window !== "undefined" && window.parent !== window;
}

/** Ask the hub window to show another module. */
export function openModule(modul: string, pfad: string): void {
  window.parent.postMessage({ suite: 1, typ: "oeffnen", modul, pfad }, location.origin);
}

/**
 * Follow the suite's theme. suite.js keeps `data-thema` ("hell", "dunkel" or
 * absent for "as the device does") up to date, also from the hub's messages;
 * this turns that into `data-dark`, which the stylesheet reads.
 */
export function followSuite(): void {
  if (!suite()) return;
  const root = document.documentElement;
  root.dataset.suite = "";
  if (!isEmbedded()) root.dataset.alone = "";

  const system = window.matchMedia("(prefers-color-scheme: dark)");
  const apply = () => {
    const theme = root.dataset.thema;
    root.toggleAttribute("data-dark", theme === "dunkel" || (theme !== "hell" && system.matches));
  };
  new MutationObserver(apply).observe(root, { attributeFilter: ["data-thema"] });
  system.addEventListener("change", apply);
  apply();
}
