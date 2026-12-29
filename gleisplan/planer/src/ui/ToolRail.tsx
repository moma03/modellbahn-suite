import {
  ArrowLeftFromLine,
  ArrowRightFromLine,
  CopyPlus,
  FlipHorizontal2,
  Frame,
  GitFork,
  Hand,
  MousePointer2,
  Repeat,
  RotateCcw,
  RotateCw,
  Ruler,
  SquareDashedMousePointer,
  Trash2,
  Waypoints,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { ReactNode } from "react";
import { parallelOffer, useEditor } from "@/app/store";
import { useWorkspace } from "@/app/workspace";

/**
 * The rail: getting about the board, and acting on what is on it.
 *
 * Two cards rather than one long strip. The top card is always the same five
 * buttons, so their positions can be learnt; the lower one only appears when
 * there is something selected to act on, and so never sits there greyed out
 * asking to be tried.
 */
export function ToolRail() {
  return (
    <div className="chrome-rail absolute right-[max(1rem,env(safe-area-inset-right))] top-20 z-20 flex flex-col items-end gap-2">
      <Card>
        <NavigationTools />
      </Card>
      <Card>
        <MeasureTool />
        <ConnectTool />
      </Card>
      <SelectionTools />
    </div>
  );
}

function Card({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-2xl border border-slate-200 bg-white/95 p-1.5 shadow-lg backdrop-blur">
      {children}
    </div>
  );
}

function NavigationTools() {
  const tool = useWorkspace((state) => state.tool);
  const setTool = useWorkspace((state) => state.setTool);
  const zoomBy = useEditor((state) => state.zoomBy);
  const fitToLayout = useEditor((state) => state.fitToLayout);
  const multiSelect = useWorkspace((state) => state.multiSelect);
  const toggleMultiSelect = useWorkspace((state) => state.toggleMultiSelect);
  const pieceCount = useEditor((state) => Object.keys(state.layout.pieces).length);

  return (
    <>
      <RailButton
        label="Select and move (Esc)"
        active={tool === "select"}
        onClick={() => setTool("select")}
      >
        <MousePointer2 size={17} />
      </RailButton>
      <RailButton
        label="Pan the view (H)"
        active={tool === "pan"}
        onClick={() => setTool(tool === "pan" ? "select" : "pan")}
      >
        <Hand size={17} />
      </RailButton>

      <RailButton
        label="Select several: taps add or remove pieces, and dragging on the board draws a box"
        active={multiSelect}
        onClick={toggleMultiSelect}
      >
        <SquareDashedMousePointer size={17} />
      </RailButton>

      <Divider />

      <RailButton label="Zoom out" onClick={() => zoomBy(1 / 1.3)}>
        <ZoomOut size={17} />
      </RailButton>
      <RailButton label="Zoom in" onClick={() => zoomBy(1.3)}>
        <ZoomIn size={17} />
      </RailButton>
      <RailButton label="Fit the whole plan" onClick={fitToLayout} disabled={pieceCount === 0}>
        <Frame size={17} />
      </RailButton>
    </>
  );
}

/**
 * How two ends stand relative to one another: how far apart, how far across, and
 * whether they are actually parallel.
 *
 * A button rather than a modifier. Alt-clicking an end has always measured it,
 * and still does, but nobody finds a modifier key - and the answer it gives is
 * the one you want before laying anything beside an existing road.
 */
function MeasureTool() {
  const tool = useWorkspace((state) => state.tool);
  const setTool = useWorkspace((state) => state.setTool);
  const measuring = useEditor((state) => state.measureTo !== null);

  return (
    <RailButton
      label={
        measuring
          ? "Measured - click two more ends to measure again"
          : tool === "measure"
            ? "Now click one end, then another (Esc to stop)"
            : "Measure between two ends: how far apart, how far across, and whether they are parallel"
      }
      active={tool === "measure"}
      onClick={() => setTool(tool === "measure" ? "select" : "measure")}
    >
      <Ruler size={17} />
    </RailButton>
  );
}

/**
 * The gap solver, reachable by pointing rather than by knowing that shift-click
 * does it.
 *
 * Two ends already marked - from measuring one against another - are what the
 * search needs, so the button just runs it. Otherwise it arms itself and waits
 * for the two ends to be pointed at, which is the same gesture without the
 * modifier key nobody discovers.
 */
function ConnectTool() {
  const tool = useWorkspace((state) => state.tool);
  const setTool = useWorkspace((state) => state.setTool);
  const activePort = useEditor((state) => state.activePort);
  const measureTo = useEditor((state) => state.measureTo);
  const closeGap = useEditor((state) => state.closeGap);

  const pair = activePort && measureTo ? ([activePort, measureTo] as const) : null;

  return (
    <RailButton
      label={
        pair
          ? "Work out the track between the two marked ends, and lay it"
          : tool === "connect"
            ? "Now click the two ends to join (Esc to stop)"
            : "Join two ends: click this, then click an end and the end to reach"
      }
      active={tool === "connect"}
      onClick={() => {
        if (pair) {
          closeGap(pair[0], pair[1]);
          setTool("select");
          return;
        }
        setTool(tool === "connect" ? "select" : "connect");
      }}
    >
      <Waypoints size={17} />
    </RailButton>
  );
}

function SelectionTools() {
  const selectionCount = useEditor((state) => state.selection.length);
  const rotateSelection = useEditor((state) => state.rotateSelection);
  const mirrorSelection = useEditor((state) => state.mirrorSelection);
  const duplicateSelection = useEditor((state) => state.duplicateSelection);
  const deleteSelected = useEditor((state) => state.deleteSelected);
  const flipPiece = useEditor((state) => state.flipPiece);
  const cyclePieceState = useEditor((state) => state.cyclePieceState);
  const only = useEditor((state) =>
    state.selection.length === 1 ? state.selection[0] : undefined,
  );
  const canThrow = useEditor((state) => {
    const [uid] = state.selection;
    return state.selection.length === 1 && uid !== undefined
      ? (state.layout.pieces[uid]?.state ?? null) !== null
      : false;
  });

  if (selectionCount === 0) return null;

  return (
    <Card>
      <RailButton label="Turn it 15° (R)" onClick={() => rotateSelection(15)}>
        <RotateCw size={17} />
      </RailButton>
      <RailButton label="Turn it 15° the other way" onClick={() => rotateSelection(-15)}>
        <RotateCcw size={17} />
      </RailButton>
      <RailButton label="Mirror it (M)" onClick={mirrorSelection}>
        <FlipHorizontal2 size={17} />
      </RailButton>
      {only !== undefined && (
        <RailButton label="Turn this piece end for end (F)" onClick={() => flipPiece(only)}>
          <Repeat size={17} />
        </RailButton>
      )}
      {only !== undefined && canThrow && (
        <RailButton label="Throw this turnout (T)" onClick={() => cyclePieceState(only)}>
          <GitFork size={17} />
        </RailButton>
      )}

      <ParallelTools />

      <Divider />

      <RailButton label="Duplicate it (⌘D)" onClick={duplicateSelection}>
        <CopyPlus size={17} />
      </RailButton>
      <RailButton label="Delete it (Delete)" onClick={deleteSelected} tone="danger">
        <Trash2 size={17} />
      </RailButton>
    </Card>
  );
}

/**
 * A second road beside this one, in flex.
 *
 * At the spacing you measured, when you have measured one - which is how a road
 * at platform spacing or at whatever a particular yard uses gets laid without a
 * settings box for it - and otherwise at the spacing the system is laid out on.
 * Two buttons rather than one and a modifier: which side it goes is the whole
 * decision, and it should not be a thing to remember.
 */
function ParallelTools() {
  const layParallel = useEditor((state) => state.layParallel);
  const spacingMm = useEditor((state) => parallelOffer(state)?.spacingMm ?? null);
  const measured = useEditor((state) => parallelOffer(state)?.measured ?? false);

  if (spacingMm === null) return null;

  const how = `${spacingMm.toFixed(2).replace(/\.00$/, "")} mm across, ${
    measured ? "the spacing you measured" : "the spacing this system is laid out on"
  }`;

  return (
    <>
      <Divider />

      <RailButton
        label={`Lay a parallel road in flex, to the left — ${how}`}
        onClick={() => layParallel("left")}
      >
        <ArrowLeftFromLine size={17} />
      </RailButton>
      <RailButton
        label={`Lay a parallel road in flex, to the right — ${how}`}
        onClick={() => layParallel("right")}
      >
        <ArrowRightFromLine size={17} />
      </RailButton>
    </>
  );
}

function Divider() {
  return <span className="mx-auto my-0.5 h-px w-6 bg-slate-200" aria-hidden="true" />;
}

function RailButton({
  label,
  onClick,
  active,
  disabled,
  tone,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  tone?: "danger";
  children: ReactNode;
}) {
  const resting =
    tone === "danger"
      ? "text-slate-500 hover:bg-red-50 hover:text-red-600"
      : "text-slate-500 hover:bg-slate-100 hover:text-slate-900";

  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      disabled={disabled}
      className={`rounded-xl p-2 pointer-coarse:p-3 transition disabled:pointer-events-none disabled:opacity-30 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
        active ? "bg-sky-500 text-white shadow-sm" : resting
      }`}
    >
      {children}
    </button>
  );
}
