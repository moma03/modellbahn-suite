import { type PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef } from "react";
import {
  beginUnderlayDrag,
  endUnderlayDrag,
  tapScalePoint,
  updateUnderlayDrag,
  useImport,
} from "@/app/import";
import { library, lookupPiece } from "@/app/library-source";
import { useSimulator } from "@/app/simulator";
import { type BoardHandle, marqueeBounds, useEditor } from "@/app/store";
import { type Tool, useWorkspace } from "@/app/workspace";
import type { Bounds } from "@/core/geometry/bounds";
import type { Vec } from "@/core/geometry/vec";
import { measureBetween } from "@/core/layout/measure";
import { portKey, samePort } from "@/core/layout/model";
import { openPorts, pieceGeometry } from "@/core/layout/query";
import { atPin } from "@/core/layout/wire";
import { type Camera, panBy, svgTransform, toWorld, zoomAt } from "@/render/camera";
import { placeLabels } from "@/render/labels";
import { isTap, pinchCamera } from "@/render/pinch";
import { useElementSize } from "@/ui/hooks/useElementSize";
import { useVehicleView } from "@/ui/hooks/useVehicleView";
import { BoardDraftReadout } from "./BoardDraftReadout";
import { BoardEditor } from "./BoardEditor";
import { BoardShape } from "./BoardShape";
import { CatenaryShapes } from "./CatenaryShapes";
import { FlexEditor, FlexReadout, parseFlexHandle } from "./FlexEditor";
import { GhostPiece } from "./GhostPiece";
import { Grid } from "./Grid";
import { MeasureOverlay } from "./MeasureOverlay";
import { MeasureReadout } from "./MeasureReadout";
import { PieceEdges, PieceHitArea, PieceLabels, PieceRails, PieceRoadbed } from "./PieceShape";
import { PortMarkers } from "./PortMarkers";
import { labelRequests, trackSamples } from "./piece-paths";
import { SignalPopup } from "./SignalPopup";
import { SignalShapes } from "./SignalShape";
import { StrainedJointMarkers } from "./StrainedJointMarkers";
import { SystemJointMarkers } from "./SystemJointMarkers";
import { ScaleMarks, UnderlayLayer } from "./UnderlayLayer";
import { VehicleShape } from "./VehicleShape";
import { WirePopup } from "./WirePopup";

/** `corner:2`, `radius:x`, `vertex:7` - or the whole shape, when it is no handle. */
function parseHandle(key: string | null | undefined): BoardHandle {
  const [kind, value] = key?.split(":") ?? [];

  if (kind === "corner") return { kind: "corner", index: Number(value) };
  if (kind === "vertex") return { kind: "vertex", index: Number(value) };
  if (kind === "radius") return { kind: "radius", axis: value === "y" ? "y" : "x" };
  return { kind: "move" };
}

/** What the pointer looks like, so the armed tool is never a surprise. */
const CURSORS: Record<Tool, string> = {
  select: "cursor-default",
  pan: "cursor-grab active:cursor-grabbing",
  connect: "cursor-crosshair",
  measure: "cursor-crosshair",
};

/** How close together two presses on the same piece count as a double-click. */
const DOUBLE_PRESS_MS = 350;
/** Below this zoom the article numbers would be unreadable clutter. */
const LABEL_MIN_SCALE = 0.32;

/**
 * All pointer handling lives on the root and dispatches on data attributes, so
 * hit priority - port, then piece, then background - is decided in one place
 * rather than emerging from which child happened to stop propagation.
 */
export function LayoutCanvas() {
  const svgRef = useRef<SVGSVGElement>(null);
  const size = useElementSize(svgRef);

  const layout = useEditor((state) => state.layout);
  const camera = useEditor((state) => state.camera);
  const activePort = useEditor((state) => state.activePort);
  const selection = useEditor((state) => state.selection);
  const drag = useEditor((state) => state.drag);
  const dragSnap = useEditor((state) => state.dragSnap);
  const rotateDrag = useEditor((state) => state.rotateDrag);
  const paletteDrag = useEditor((state) => state.paletteDrag);
  const accessoryDrag = useEditor((state) => state.accessoryDrag);
  const flexDrag = useEditor((state) => state.flexDrag);
  const marquee = useEditor((state) => state.marquee);
  const lastDefinitionId = useEditor((state) => state.lastDefinitionId);
  const setCamera = useEditor((state) => state.setCamera);
  const setViewport = useEditor((state) => state.setViewport);
  const selectedSignal = useEditor((state) => state.selectedSignal);
  const measureTo = useEditor((state) => state.measureTo);
  const tool = useWorkspace((state) => state.tool);
  const highlightSystemJoints = useWorkspace((state) => state.highlightSystemJoints);
  const colourByArticle = useWorkspace((state) => state.colourByArticle);
  const mode = useWorkspace((state) => state.mode);
  const boardLocked = useWorkspace((state) => state.boardLocked);
  const setMeasureTo = useEditor((state) => state.setMeasureTo);
  const onTrack = useVehicleView();

  useEffect(() => setViewport(size), [size, setViewport]);

  // Wheel has to be a non-passive listener to stop the browser page-zooming;
  // React's onWheel cannot opt out of passive.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      setCamera(zoomAt(useEditor.getState().camera, point, Math.exp(-event.deltaY * 0.0015)));
    };

    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [setCamera]);

  // A drag out of either library starts outside this element, so its moves
  // arrive on the window rather than on the board.
  useEffect(() => {
    if (!paletteDrag && !accessoryDrag) return;

    const point = (event: PointerEvent): Vec | null => {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return null;

      const inside =
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom;
      if (!inside) return null;

      return toWorld(useEditor.getState().camera, {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });
    };

    const onMove = (event: PointerEvent) => {
      const store = useEditor.getState();
      const at = point(event);
      if (store.paletteDrag) store.updatePaletteDrag(at);
      if (store.accessoryDrag) store.updateAccessoryDrag(at);
    };
    const onUp = () => {
      const store = useEditor.getState();
      if (store.paletteDrag) store.endPaletteDrag();
      if (store.accessoryDrag) store.endAccessoryDrag();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [paletteDrag, accessoryDrag]);

  const panFrom = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  /** Fingers currently down, in board pixels, so a second one can start a pinch. */
  const fingers = useRef(new Map<number, Vec>());
  /**
   * What a finger's press would do, held back until it lifts. Laying a piece or
   * marking an end commits at once, which a pinch starting on an end must not.
   */
  const pendingTap = useRef<{ pointerId: number; from: Vec; run: () => void } | null>(null);
  const pinch = useRef<{ camera: Camera; ids: [number, number]; from: [Vec, Vec] } | null>(null);
  /**
   * Double-click is detected from the presses rather than the browser's
   * `dblclick`, which never arrives: capturing the pointer on the root suppresses
   * the whole click sequence. The presses are ours either way, so this is both
   * more reliable and independent of how capture is set up.
   */
  const lastPress = useRef<{ uid: string; at: number } | null>(null);

  // A length of flex being bent is drawn as it would be if let go now, so the
  // curve follows the handle rather than appearing when the drag ends.
  const placed = Object.values(layout.pieces).flatMap((piece) => {
    const shown = flexDrag?.uid === piece.uid ? { ...piece, flex: flexDrag.shape } : piece;
    const derived = pieceGeometry(shown, lookupPiece);
    return derived ? [{ piece: shown, derived }] : [];
  });

  const selected = useMemo(() => new Set(selection), [selection]);
  const ports = openPorts(layout, lookupPiece);
  const portsByKey = useMemo(
    () => new Map(ports.map((port) => [portKey(port.ref), port])),
    [ports],
  );

  // Recomputed only when the layout or zoom changes, never on a pan: the pass is
  // cheap but not free, and label positions should not shuffle as you scroll.
  const labels = useMemo(
    () =>
      camera.scale < LABEL_MIN_SCALE
        ? []
        : placeLabels(labelRequests(layout, lookupPiece), {
            fontSizeMm: 11 / camera.scale,
            obstacles: trackSamples(layout, lookupPiece),
          }),
    [layout, camera.scale],
  );

  // Mirrors the store's "which piece does repeat mean" rule, so the tooltip
  // always names the piece the click will actually lay.
  const repeatHint = useMemo(() => {
    const [only] = selection;
    const definitionId =
      selection.length === 1 && only !== undefined
        ? layout.pieces[only]?.def
        : (lastDefinitionId ?? undefined);

    const name = definitionId ? lookupPiece(definitionId)?.piece.name.en : undefined;
    return name ? `Click again to add another ${name}` : undefined;
  }, [selection, lastDefinitionId, layout.pieces]);

  // Both ends and the numbers between them, or null when nothing is being
  // measured. Derived rather than stored: the ends move, and the answer has to
  // move with them or it is quietly wrong.
  const measuring = useMemo(() => {
    if (!activePort || !measureTo || samePort(activePort, measureTo)) return null;

    const from = portsByKey.get(portKey(activePort))?.pose;
    const to = portsByKey.get(portKey(measureTo))?.pose;
    if (!from || !to) return null;

    return { from, to, measurement: measureBetween(from, to) };
  }, [activePort, measureTo, portsByKey]);

  // Whether the offset just measured is one the system is actually laid out on.
  const standardSpacing = useMemo(() => {
    const across = measuring?.measurement;
    if (!across?.parallel || !activePort) return undefined;

    const placed = layout.pieces[activePort.piece];
    const system = placed ? lookupPiece(placed.def)?.piece.system : undefined;
    const spacings = system ? (library.systems.get(system)?.parallelSpacings ?? []) : [];

    return spacings.find((spacing) => Math.abs(Math.abs(across.acrossMm) - spacing) < 0.5);
  }, [measuring, activePort, layout.pieces]);

  const snapHighlight = useMemo(() => {
    const snap = dragSnap ?? paletteDrag?.snap ?? null;
    return new Set(snap ? [portKey(snap.moving), portKey(snap.target.ref)] : []);
  }, [dragSnap, paletteDrag]);

  const worldPointOf = (event: ReactPointerEvent): Vec => {
    const rect = event.currentTarget.getBoundingClientRect();
    return toWorld(useEditor.getState().camera, {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    });
  };

  const localPoint = (event: ReactPointerEvent): Vec => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  /** A second finger turns whatever the first one was doing into a pan and zoom. */
  const trackFinger = (event: ReactPointerEvent<SVGSVGElement>): boolean => {
    if (event.pointerType !== "touch") return false;
    fingers.current.set(event.pointerId, localPoint(event));
    if (fingers.current.size !== 2 || pinch.current) return fingers.current.size > 1;

    // Drop the first finger's drag, marquee or pan without committing it, so the
    // gesture leaves nothing behind in the undo history.
    pendingTap.current = null;
    useEditor.getState().cancelGestures();
    useSimulator.getState().endDrag();
    useImport.setState({ drag: null });
    panFrom.current = null;
    lastPress.current = null;
    capturePointer(event.currentTarget, event.pointerId);

    const [a, b] = [...fingers.current.entries()];
    if (!a || !b) return true;
    pinch.current = {
      camera: useEditor.getState().camera,
      ids: [a[0], b[0]],
      from: [a[1], b[1]],
    };
    return true;
  };

  /** Touch only: hold `run` until the finger lifts as a tap. Mouse and pen run it now. */
  const deferTap = (event: ReactPointerEvent, run: () => void): void => {
    if (event.pointerType !== "touch") {
      run();
      return;
    }
    pendingTap.current = {
      pointerId: event.pointerId,
      from: { x: event.clientX, y: event.clientY },
      run,
    };
  };

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    if (trackFinger(event)) return;
    const store = useEditor.getState();
    const tool = useWorkspace.getState().tool;
    const multi = useWorkspace.getState().multiSelect;
    const target = event.target as Element;
    capturePointer(event.currentTarget, event.pointerId);

    // Moving or measuring a background drawing has the board to itself.
    const underlayTool = useImport.getState().tool;
    if (underlayTool) {
      lastPress.current = null;
      const at = worldPointOf(event);
      if (underlayTool.kind === "move") return beginUnderlayDrag(at);
      // A tap sets a point; a drag still pans, to get at the other one.
      deferTap(event, () => tapScalePoint(at));
      panFrom.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      return;
    }

    // The hand pushes the view about whatever happens to be under it, so it is
    // answered before anything on the board gets a look at the press.
    if (tool === "pan") {
      lastPress.current = null;
      panFrom.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      return;
    }

    // Working on the baseboard means the board takes the press: the track is
    // still drawn, but it is not what you are pointing at. A locked board is
    // scenery again, and the press falls through to panning.
    if (useWorkspace.getState().mode === "board" && !useWorkspace.getState().boardLocked) {
      lastPress.current = null;

      if (store.boardDraft) {
        // Snap where the press landed rather than where the pointer last moved:
        // a click without a hover before it - a tap, or a click straight after
        // arming the tool - is still a corner somebody meant to place.
        store.updateBoardDraft(worldPointOf(event), { free: event.altKey });
        store.addBoardDraftPoint();
        return;
      }

      const part = target.closest("[data-board-part]")?.getAttribute("data-board-part");
      if (part !== null && part !== undefined) {
        const handle = target.closest("[data-board-handle]")?.getAttribute("data-board-handle");
        store.beginBoardDrag(Number(part), parseHandle(handle), worldPointOf(event));
        return;
      }

      store.selectBoardPart(null);
      panFrom.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      return;
    }

    // The handles on a length of flex sit over its own end, so they are answered
    // before the ports underneath them - they are only there at all while the
    // piece is selected, which is when bending it is what you are doing.
    const bend = target.closest("[data-flex-handle]")?.getAttribute("data-flex-handle");
    if (bend) {
      const uid = target.closest("[data-flex]")?.getAttribute("data-flex");
      lastPress.current = null;
      if (uid) store.beginFlexDrag(uid, parseFlexHandle(bend));
      return;
    }

    const port = target.closest("[data-port-key]")?.getAttribute("data-port-key");
    if (port) {
      lastPress.current = null;
      const hit = portsByKey.get(port);
      if (!hit) return;

      // Joining is not laying: with the connect tool armed, pressing the end you
      // already marked takes the mark off it, where the same press in ordinary
      // use runs out another piece.
      if (tool === "connect" && store.activePort && samePort(store.activePort, hit.ref)) {
        store.setActivePort(null);
        return;
      }

      // Shift fills the gap between this end and the marked one; alt just asks
      // how the two stand relative to each other. The connect tool is that same
      // bridging gesture without the modifier nobody discovers: the first end
      // marks, the second is joined to it.
      const bridge = event.shiftKey || (tool === "connect" && store.activePort !== null);
      deferTap(event, () =>
        store.clickPort(hit, { bridge, measure: event.altKey || tool === "measure" }),
      );
      return;
    }

    // Overhead line, before the mast that carries it: the pins sit on top of the
    // mast, and while wire is being strung they are what the press is aimed at.
    const pin = target.closest("[data-catenary-pin]")?.getAttribute("data-catenary-pin");
    if (pin) {
      lastPress.current = null;
      const [mast, index] = pin.split(":");
      if (mast) deferTap(event, () => store.clickWirePin(atPin(mast, Number(index))));
      return;
    }

    const crossSpan = target.closest("[data-catenary-span]")?.getAttribute("data-catenary-span");
    if (crossSpan) {
      lastPress.current = null;
      const [mast, index] = crossSpan.split(":");
      // Hung wherever it was pointed at: a span carries the roads under it
      // wherever those roads happen to run.
      if (mast) {
        const at = worldPointOf(event);
        deferTap(event, () => store.clickWireSpan(mast, Number(index), at));
      }
      return;
    }

    const wire = target.closest("[data-wire]")?.getAttribute("data-wire");
    if (wire) {
      lastPress.current = null;
      const at = worldPointOf(event);
      deferTap(event, () => store.clickWire(wire, at));
      return;
    }

    // A signal stands clear of the track, so it can take a press outright. The
    // press both picks it and takes hold of it: one that never moves is a
    // selection, and one that does slides the signal along its own piece.
    const signal = target.closest("[data-signal]")?.getAttribute("data-signal");
    if (signal) {
      lastPress.current = null;
      store.selectSignal(signal);
      store.beginSignalDrag(signal);
      return;
    }

    // The vehicle sits over the track it is on, so it takes the press before the
    // pieces do - but after the ports, which are small, precise, and on top.
    if (target.closest("[data-vehicle]")) {
      lastPress.current = null;
      useSimulator.getState().beginDrag(worldPointOf(event));
      return;
    }

    const uid = target.closest("[data-piece]")?.getAttribute("data-piece") ?? null;
    if (uid) {
      const previous = lastPress.current;
      if (previous?.uid === uid && event.timeStamp - previous.at < DOUBLE_PRESS_MS) {
        lastPress.current = null;
        // A whole run is the unit people think in - a branch, a yard, a loop -
        // so the second click promotes the selection to it. Everything that
        // works on a selection then works on the run: move, turn, snap, copy.
        store.selectConnected(uid);
        store.beginDrag(uid, worldPointOf(event));
        return;
      }
      lastPress.current = { uid, at: event.timeStamp };

      // Shift on an already-selected piece turns it; shift on any other adds it
      // to the selection. Both are "shift-click a piece", told apart by whether
      // the piece was already yours to act on.
      if (event.shiftKey && store.selection.includes(uid)) {
        store.beginRotate(uid, worldPointOf(event));
        return;
      }
      const additive = event.shiftKey || event.metaKey || event.ctrlKey || multi;
      if (additive || !store.selection.includes(uid)) store.selectPiece(uid, additive);
      if (!additive) store.beginDrag(uid, worldPointOf(event));
      return;
    }
    lastPress.current = null;

    // Background: shift-drag rubber-bands a selection, plain drag pans.
    if (event.shiftKey || multi) {
      store.beginMarquee(worldPointOf(event));
      return;
    }

    // Clearing the board clears the signal too, or its settings card would hang
    // about over a signal nothing is pointing at any more. A run of wire ends
    // here as well: pointing at nothing is how you say you have finished.
    store.selectPiece(null);
    store.selectSignal(null);
    store.selectWire(null);
    store.cancelWire();
    panFrom.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  };

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const waiting = pendingTap.current;
    if (
      waiting?.pointerId === event.pointerId &&
      !isTap(waiting.from, { x: event.clientX, y: event.clientY }, false)
    ) {
      pendingTap.current = null;
    }
    if (event.pointerType === "touch" && fingers.current.has(event.pointerId)) {
      fingers.current.set(event.pointerId, localPoint(event));
      const gesture = pinch.current;
      if (gesture) {
        const [a, b] = gesture.ids.map((id) => fingers.current.get(id));
        if (a && b) setCamera(pinchCamera(gesture.camera, gesture.from, [a, b]));
        return;
      }
    }

    const store = useEditor.getState();
    const simulator = useSimulator.getState();

    if (useImport.getState().drag) return updateUnderlayDrag(worldPointOf(event));

    // Board work first: a drawn shape follows the pointer with no button down,
    // which nothing else on the board does.
    if (store.boardDraft) {
      store.updateBoardDraft(worldPointOf(event), { free: event.altKey });
      return;
    }
    if (store.boardDrag) {
      store.updateBoardDrag(worldPointOf(event), { free: event.altKey });
      return;
    }

    // The wire in hand follows the pointer without taking it: everything else on
    // the board still answers a press while a run is part-made.
    if (store.wireFrom) store.updateWireTo(worldPointOf(event));

    if (store.flexDrag) return store.updateFlexDrag(worldPointOf(event));
    if (simulator.dragOffsetMm !== null) return simulator.dragTo(worldPointOf(event));
    if (store.signalDrag) return store.updateSignalDrag(worldPointOf(event));
    if (store.rotateDrag) return store.updateRotate(worldPointOf(event));
    if (store.drag) return store.updateDrag(worldPointOf(event));
    if (store.marquee) return store.updateMarquee(worldPointOf(event));

    const start = panFrom.current;
    if (!start || start.pointerId !== event.pointerId) return;

    setCamera(panBy(store.camera, { x: event.clientX - start.x, y: event.clientY - start.y }));
    panFrom.current = { ...start, x: event.clientX, y: event.clientY };
  };

  const onPointerUp = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (useImport.getState().drag) endUnderlayDrag();
    const waiting = pendingTap.current;
    if (waiting?.pointerId === event.pointerId) {
      pendingTap.current = null;
      const lifted = event.type === "pointerup";
      const there = { x: event.clientX, y: event.clientY };
      if (lifted && isTap(waiting.from, there, pinch.current !== null)) waiting.run();
    }
    fingers.current.delete(event.pointerId);
    if (pinch.current) {
      // The remaining finger does nothing until it lifts: it was not placed with
      // any intent to drag.
      if (fingers.current.size < 2) pinch.current = null;
      releasePointer(event.currentTarget, event.pointerId);
      return;
    }

    const store = useEditor.getState();
    useSimulator.getState().endDrag();
    store.endBoardDrag();
    store.endFlexDrag();
    store.endSignalDrag();
    store.endRotate();
    store.endDrag();
    store.endMarquee();
    panFrom.current = null;
    releasePointer(event.currentTarget, event.pointerId);
  };

  const transformFor = (uid: string): string | undefined => {
    if (rotateDrag?.uids.includes(uid)) {
      return `rotate(${rotateDrag.delta} ${rotateDrag.centre.x} ${rotateDrag.centre.y})`;
    }
    if (!drag?.uids.includes(uid)) return undefined;

    const move = `translate(${drag.offset.x} ${drag.offset.y})`;
    if (!dragSnap) return move;

    // Rightmost applies first: shift by the drag, swing onto the joint, close up.
    return (
      `translate(${dragSnap.correction.x} ${dragSnap.correction.y}) ` +
      `rotate(${dragSnap.rotation} ${dragSnap.pivot.x} ${dragSnap.pivot.y}) ${move}`
    );
  };

  return (
    // The readout is HTML over the canvas rather than inside it: it has to stay
    // the same size however far the plan is zoomed out.
    <div className="relative h-full w-full">
      <svg
        ref={svgRef}
        className={`sheet h-full w-full touch-none select-none bg-slate-50 ${CURSORS[tool]}`}
        role="application"
        aria-label="Track layout"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <g transform={svgTransform(camera)}>
          {layout.board && <BoardShape board={layout.board} scale={camera.scale} />}
          <UnderlayLayer underlays={layout.underlays} />
          <Grid camera={camera} size={size} settings={layout.grid} />

          <g>
            {placed.map(({ piece, derived }) => (
              <g key={piece.uid} transform={transformFor(piece.uid)}>
                <PieceRoadbed
                  placed={piece}
                  derived={derived}
                  selected={selected.has(piece.uid)}
                  byArticle={colourByArticle}
                />
              </g>
            ))}
          </g>
          {/* After every roadbed, so a joint line is never buried by the
              neighbour that butts up against it. */}
          <g>
            {placed.map(({ piece, derived }) => (
              <g key={piece.uid} transform={transformFor(piece.uid)}>
                <PieceEdges placed={piece} derived={derived} />
              </g>
            ))}
          </g>
          <g>
            {placed.map(({ piece, derived }) => (
              <g key={piece.uid} transform={transformFor(piece.uid)}>
                <PieceRails placed={piece} derived={derived} />
              </g>
            ))}
          </g>
          {camera.scale >= LABEL_MIN_SCALE && <PieceLabels labels={labels} scale={camera.scale} />}
          <g>
            {placed.map(({ piece, derived }) => (
              <g key={piece.uid} transform={transformFor(piece.uid)}>
                <PieceHitArea placed={piece} derived={derived} />
              </g>
            ))}
          </g>

          {highlightSystemJoints && <SystemJointMarkers layout={layout} scale={camera.scale} />}

          <StrainedJointMarkers layout={layout} scale={camera.scale} />

          <SignalShapes layout={layout} selected={selectedSignal} scale={camera.scale} />
          <CatenaryShapes layout={layout} selected={selectedSignal} scale={camera.scale} />

          {onTrack.vehicle && onTrack.route.lengthMm > 0 && (
            <VehicleShape
              route={onTrack.route}
              vehicle={onTrack.vehicle}
              carriage={onTrack.carriage}
              scale={camera.scale}
            />
          )}

          {paletteDrag?.at && (
            <GhostPiece
              definitionId={paletteDrag.definitionId}
              at={paletteDrag.at}
              snap={paletteDrag.snap}
            />
          )}

          {mode === "board" && !boardLocked && <BoardEditor scale={camera.scale} />}

          <PortMarkers
            ports={ports}
            active={activePort}
            scale={camera.scale}
            targeting={selection.length === 1}
            bridgeHint={
              activePort
                ? "Shift-click to lay track between here and the orange end; alt-click to measure"
                : undefined
            }
            transformFor={(ref) => transformFor(ref.piece)}
            highlighted={snapHighlight}
            repeatHint={repeatHint}
          />

          {mode === "track" && <FlexEditor scale={camera.scale} />}

          {marquee && <MarqueeRect bounds={marqueeBounds(marquee)} />}

          <ScaleMarks scale={camera.scale} />

          {measuring && (
            <MeasureOverlay
              from={measuring.from}
              to={measuring.to}
              measurement={measuring.measurement}
              scale={camera.scale}
            />
          )}
        </g>
      </svg>

      <SignalPopup camera={camera} />
      <WirePopup camera={camera} />
      <BoardDraftReadout camera={camera} />
      <FlexReadout camera={camera} />

      {measuring && activePort && measureTo && (
        <MeasureReadout
          measurement={measuring.measurement}
          from={portKey(activePort)}
          to={portKey(measureTo)}
          standard={standardSpacing}
          onClear={() => setMeasureTo(null)}
        />
      )}
    </div>
  );
}

function MarqueeRect({ bounds }: { bounds: Bounds }) {
  return (
    <rect
      x={bounds.minX}
      y={bounds.minY}
      width={bounds.maxX - bounds.minX}
      height={bounds.maxY - bounds.minY}
      fill="#0ea5e9"
      fillOpacity={0.1}
      stroke="#0ea5e9"
      strokeWidth={1}
      strokeDasharray="4 3"
      vectorEffect="non-scaling-stroke"
    />
  );
}

/**
 * Pointer capture throws if the id is not an active pointer, which a drag should
 * never fail over - it only affects whether moves outside the element still arrive.
 */
function capturePointer(element: Element, pointerId: number): void {
  try {
    element.setPointerCapture(pointerId);
  } catch {
    /* capture is an optimisation, not a requirement */
  }
}

function releasePointer(element: Element, pointerId: number): void {
  try {
    element.releasePointerCapture(pointerId);
  } catch {
    /* already released */
  }
}
