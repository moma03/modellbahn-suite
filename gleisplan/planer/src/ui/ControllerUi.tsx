import { ArrowLeft, Settings2 } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { answerOffer, flush, keepMine, leaveTo, loadTheirs, useController } from "@/app/controller";
import { isEmbedded, openModule, suite } from "@/app/suite";

/**
 * A link to a page of another module, after the plan is safely written. Inside
 * the hub the hub shows that module; on its own it is an ordinary link.
 */
export function ControllerLink({
  modul,
  pfad,
  className,
  children,
}: {
  modul: string;
  pfad: string;
  className?: string;
  children: ReactNode;
}) {
  const href = `../${modul}/${pfad}`;
  return (
    <a
      href={href}
      className={className}
      onClick={(event) => {
        event.preventDefault();
        if (isEmbedded()) void flush().then(() => openModule(modul, pfad));
        else void leaveTo(href);
      }}
    >
      {children}
    </a>
  );
}

/** The way back to the control panel. Inside the hub the hub has its own. */
export function BackToStellwerk() {
  const stellwerk = useController((state) => state.stellwerk);
  if (!stellwerk || isEmbedded()) return null;

  return (
    <ControllerLink
      modul="stellwerk"
      pfad=""
      className="flex shrink-0 flex-col items-center gap-0.5 self-stretch justify-center rounded-lg border-r border-slate-200 px-2 text-[10px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900"
    >
      <ArrowLeft size={16} />
      Stellwerk
    </ControllerLink>
  );
}

/**
 * On its own inside the suite a module shows STOP and the way to the hub's
 * settings; inside the hub window the hub has both.
 */
export function SuiteCorner() {
  const stop = useRef<HTMLButtonElement>(null);
  if (!suite() || isEmbedded()) return null;

  return (
    <div className="chrome-suite absolute z-30 flex items-center gap-1 rounded-2xl border border-slate-200 bg-white/95 px-2 py-1.5 shadow-lg backdrop-blur">
      <a
        href="/hub/#einstellungen"
        aria-label="Hub settings"
        title="Hub settings"
        className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
      >
        <Settings2 size={17} />
      </a>
      <button
        ref={stop}
        type="button"
        title="Cut the track power"
        onClick={() => void suite()?.stopp(stop.current)}
        className="stop-button h-11 rounded-lg px-4 text-sm font-extrabold"
      >
        STOP
      </button>
    </div>
  );
}

/** Asks which plan wins when it was changed on another device while this one was open. */
export function ConflictDialog() {
  const conflict = useController((state) => state.status === "conflict");
  if (!conflict) return null;

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-4">
      <div
        role="alertdialog"
        aria-labelledby="conflict-title"
        className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl"
      >
        <h2 id="conflict-title" className="text-sm font-semibold text-slate-900">
          Changed on another device
        </h2>
        <p className="mt-1.5 text-xs text-slate-500">
          The plan on the Pi was saved from somewhere else since you opened it. Load that version,
          or keep yours and replace it.
        </p>
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={() => void loadTheirs()}
            className="flex-1 rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Load that version
          </button>
          <button
            type="button"
            onClick={() => void keepMine()}
            className="flex-1 rounded-xl bg-sky-500 px-3 py-2.5 text-sm font-medium text-white hover:bg-sky-600"
          >
            Keep mine
          </button>
        </div>
      </div>
    </div>
  );
}

/** Offers the plan drawn before the Stellwerk was there, once it has none of its own. */
export function TakeOverDialog() {
  const offer = useController((state) => state.offer);
  if (!offer) return null;

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-4">
      <div
        role="alertdialog"
        aria-labelledby="takeover-title"
        className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl"
      >
        <h2 id="takeover-title" className="text-sm font-semibold text-slate-900">
          Take over your plan?
        </h2>
        <p className="mt-1.5 text-xs text-slate-500">
          The Stellwerk has no track plan yet. The planner stored "{offer.name}" before. Copy it to
          the Stellwerk? Your stored copy stays.
        </p>
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={() => void answerOffer(false)}
            className="min-h-11 flex-1 rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Not now
          </button>
          <button
            type="button"
            onClick={() => void answerOffer(true)}
            className="min-h-11 flex-1 rounded-xl bg-sky-500 px-3 py-2.5 text-sm font-medium text-white hover:bg-sky-600"
          >
            Take it over
          </button>
        </div>
      </div>
    </div>
  );
}
