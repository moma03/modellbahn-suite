import { applyPatches, enablePatches, type Patch, produceWithPatches } from "immer";
import { applyImport as layImport } from "@/core/io/importers/apply";
import type { MatchResult } from "@/core/io/importers/match";
import { type Underlay, underlayBounds } from "@/core/layout/underlay";
import { create } from "zustand";
import type { Finding } from "@/core/checks/index";
import { cosDeg, normalizeSignedDeg, sinDeg } from "@/core/geometry/angle";
import { arcBow } from "@/core/geometry/bezier";
import type { Bounds } from "@/core/geometry/bounds";
import { relativePose } from "@/core/geometry/pose";
import { angleOf, distance, rotate, type Vec } from "@/core/geometry/vec";
import { addressListToCsv, buildAddressList } from "@/core/inventory/addresses";
import { bomToCsv, buildBom, indexByArticle, resolveInventory } from "@/core/inventory/bom";
import { packLayout, unpackLayout } from "@/core/io/serialise";
import {
  accessoryAt,
  addAccessory,
  removeAccessory,
  signallingLength,
  updateAccessory,
} from "@/core/layout/accessory";
import {
  type Board,
  type BoardPart,
  boardBounds,
  movePart,
  partOutline,
} from "@/core/layout/board";
import {
  defaultFlexShape,
  easeFlex,
  type FlexLimits,
  type FlexShape,
  flexFault,
  flexLengthMm,
  flexLimits,
  flexRadiusMm,
} from "@/core/layout/flex";
import {
  copyPieces,
  duplicatePieces,
  groupBounds,
  mirrorPieces,
  type PieceClipboard,
  pastePieces,
  piecesWithin,
  removePieces,
  rotatePieces,
  translatePieces,
} from "@/core/layout/group";
import { measureBetween } from "@/core/layout/measure";
import {
  emptyLayout,
  type GridSettings,
  type Layout,
  nextAccessoryId,
  nextPieceId,
  nextWireId,
  type PlacedAccessory,
  type PortRef,
  samePort,
  toPose,
  type WireEnd,
} from "@/core/layout/model";
import {
  addPiece,
  appendPiece,
  autoLink,
  flipPiece,
  linkPorts,
  placePiece,
  setPieceState,
  snapPieceToPort,
  unlinkPort,
} from "@/core/layout/operations";
import { describeRefusals, parallelRun } from "@/core/layout/parallel";
import { worldPortPose } from "@/core/layout/placement";
import {
  attachPortMatchingTurn,
  connectedComponent,
  isPathActive,
  isPortConnectable,
  isPortOpen,
  layoutBounds,
  openPorts,
  type PortAt,
  pieceAxis,
  pieceGeometry,
  turnLeavingBy,
} from "@/core/layout/query";
import { type DragSnap, findDragSnap, findSnapAmong } from "@/core/layout/snap";
import { describeStrain, forcibleStrain } from "@/core/layout/strain";
import {
  addWire,
  alongSegment,
  atPin,
  catenaryIndex,
  chooseWire,
  endPoint,
  onWire,
  removeWireRun,
  removeWiresOn,
  type StandingCatenary,
  sameEnd,
  wireFallsShort,
} from "@/core/layout/wire";
import type { DerivedPiece } from "@/core/library/derive";
import { applyConnector } from "@/core/solve/apply";
import { findConnector } from "@/core/solve/connector";
import { buildSteps, type ConnectorStep } from "@/core/solve/steps";
import {
  type Camera,
  centreOf,
  DEFAULT_CAMERA,
  fitBounds,
  type Insets,
  NO_INSETS,
  rotateAt,
  type Size,
  visibleCentre,
  zoomAt,
} from "@/render/camera";
import { exportDxf, exportEmbed, exportPdf, exportPng } from "./exports";
import {
  downloadText,
  type FileHandle,
  LAYOUT_EXTENSION,
  openLayoutFile,
  pickFileWithInput,
  saveLayoutFile,
} from "./files";
import { parseInventoryCsv } from "./inventory-csv";
import {
  library,
  lookupCatenary,
  lookupLineside,
  lookupPiece,
  lookupSignal,
  setDocumentDefinitions,
} from "./library-source";
import { useWorkspace } from "./workspace";

/**
 * Filled in by `controller.ts` when the planner is served by the layout
 * controller, so "Save" goes to it and opening a file asks first. Hooks rather
 * than an import because the controller itself needs this store.
 */
export const controllerHook: {
  save: (() => Promise<void>) | null;
  beforeReplace: (() => boolean) | null;
} = { save: null, beforeReplace: null };

enablePatches();

/**
 * Editor state and history.
 *
 * Undo is not a stack of snapshots but immer's inverse patches: every mutation
 * already produces the exact delta that reverses it, so history costs the size
 * of the change rather than the size of the layout. Because of that, every
 * mutation has to go through `commit` - that is the whole contract.
 *
 * Camera, selection and in-flight gestures stay outside history: nobody wants
 * ctrl+Z to undo a pan, and a drag fires hundreds of pointer moves that must not
 * each become an undo step.
 */

interface HistoryStep {
  readonly label: string;
  readonly patches: Patch[];
  readonly inverse: Patch[];
}

/** Where a duplicate or paste lands relative to its source, in mm. */
const PASTE_OFFSET: Vec = { x: 60, y: 60 };

interface EditorState {
  layout: Layout;
  camera: Camera;
  /** Canvas size in pixels, so the store can frame and centre things itself. */
  viewport: Size;
  /**
   * Edges of that canvas the floating chrome is sitting over. Framing works to
   * the clear part, so opening the library does not push the plan behind it.
   */
  insets: Insets;
  /** Open port the next piece attaches to. */
  activePort: PortRef | null;
  selection: string[];
  /** The signal being worked on, which is a different thing from a selected piece. */
  selectedSignal: string | null;
  /** The length of overhead wire being worked on, which is a third thing again. */
  selectedWire: string | null;
  /**
   * The fixing wire is being strung from, and where the pointer has got to.
   *
   * Outside history, like every other half-made thing: a wire with one end is
   * not yet a wire, and the run it belongs to is usually several clicks long.
   */
  wireFrom: WireEnd | null;
  wireTo: Vec | null;
  /**
   * The piece of wire to cut runs from, or `null` to take the shortest that
   * reaches. A preference about the packet on the workbench rather than
   * anything about the plan, which is why it lives here and is not saved.
   */
  wireArticle: string | null;
  /** Second end of a measurement; the first is the marked end. */
  measureTo: PortRef | null;
  clipboard: PieceClipboard | null;
  drag: { uids: string[]; grabbedAt: Vec; offset: Vec } | null;
  /** Joint the current drag would make on release, for the highlight. */
  dragSnap: DragSnap | null;
  /** Which shape of the baseboard is being worked on, by its place in the list. */
  selectedPart: number | null;
  /** A baseboard shape being dragged or pulled about; transient until release. */
  boardDrag: { index: number; handle: BoardHandle; from: Vec; preview: BoardPart } | null;
  /**
   * A shape being drawn by hand: the corners placed so far, and where the next
   * one would go. Outside history, since half a shape is not a baseboard.
   */
  boardDraft: { points: Vec[]; at: Vec | null } | null;
  /**
   * Signal being moved, as it would stand if let go now - snapped against the
   * nearest road, or free where the pointer is. Transient until release.
   */
  signalDrag: { uid: string; preview: PlacedAccessory } | null;
  /** A signal being dragged in from the library, before it has a uid. */
  accessoryDrag: { definitionId: string; preview: PlacedAccessory | null } | null;
  /**
   * A length of flex being bent, as it would be if let go now.
   *
   * Held outside history like every other drag, and refused rather than clamped
   * when it asks too much: a shape that uses more rail than the packet holds, or
   * bends it tighter than rail bends, simply does not happen, so the end stops
   * moving the way it would stop in your hands.
   */
  flexDrag: { uid: string; handle: FlexHandle; shape: FlexShape; snap: PortRef | null } | null;
  /** Turning the selection, transient until release. */
  rotateDrag: { uids: string[]; centre: Vec; startAngle: number; delta: number } | null;
  /** A piece being dragged in from the palette; `at` is null until it enters the board. */
  paletteDrag: { definitionId: string; at: Vec | null; snap: DragSnap | null } | null;
  /** Rubber-band rectangle in world coordinates. */
  marquee: { start: Vec; end: Vec } | null;
  shortcutsOpen: boolean;
  /** The piece last laid, so clicking the active end again repeats it. */
  lastDefinitionId: string | null;
  /** Name of the open document, and the handle to write back to if we have one. */
  documentName: string;
  fileHandle: FileHandle | null;
  /**
   * Extra files carried in the container that this build does not understand.
   * Held so a re-save puts them back rather than quietly dropping them.
   */
  documentAssets: ReadonlyMap<string, Uint8Array>;
  /** True once the layout has changed since it was last saved. */
  dirty: boolean;
  /** Anything worth telling the user about the last open or import. */
  notice: {
    tone: "info" | "warning";
    message: string;
    /** Two ends the message offers to join by force. */
    forceJoin?: readonly [PortRef, PortRef];
  } | null;
  past: HistoryStep[];
  future: HistoryStep[];
}

interface EditorActions {
  commit: (label: string, recipe: (draft: Layout) => void) => void;
  undo: () => void;
  redo: () => void;

  setCamera: (camera: Camera) => void;
  setViewport: (viewport: Size) => void;
  setInsets: (insets: Insets) => void;
  zoomBy: (factor: number) => void;
  rotateViewBy: (degrees: number) => void;
  resetViewRotation: () => void;
  fitToLayout: () => void;

  setGrid: (grid: Partial<GridSettings>) => void;
  /** Anchor the grid on the active end, matching its direction. */
  alignGridToActivePort: () => void;
  /** Turn the view so the grid sits square on screen. */
  alignViewToGrid: () => void;

  setActivePort: (ref: PortRef | null) => void;
  selectPiece: (uid: string | null, additive?: boolean) => void;
  selectSignal: (uid: string | null) => void;
  setSelection: (uids: string[]) => void;
  /** Select the whole run this piece belongs to. */
  selectConnected: (uid: string) => void;
  /** Turn the view so the selection lies horizontal. */
  levelSelection: () => void;
  /**
   * With a selection, sends it to that port; otherwise marks the active end.
   * `bridge` asks for a run of track to be worked out between it and the end
   * already marked; `measure` asks how the two stand relative to each other.
   */
  clickPort: (target: PortAt, options?: { bridge?: boolean; measure?: boolean }) => void;
  setMeasureTo: (ref: PortRef | null) => void;

  beginDrag: (uid: string, worldPoint: Vec) => void;
  updateDrag: (worldPoint: Vec) => void;
  endDrag: () => void;

  beginRotate: (uid: string, worldPoint: Vec) => void;
  updateRotate: (worldPoint: Vec) => void;
  endRotate: () => void;

  /**
   * Bend a length of flex: drag its far end where the track has to go, or pull
   * either handle to change how hard the curve leaves that end.
   */
  beginFlexDrag: (uid: string, handle: FlexHandle) => void;
  updateFlexDrag: (worldPoint: Vec) => void;
  endFlexDrag: () => void;
  /** Straighten it back out to the full length in the packet. */
  resetFlex: (uid: string) => void;

  beginPaletteDrag: (definitionId: string) => void;
  updatePaletteDrag: (worldPoint: Vec | null) => void;
  endPaletteDrag: () => void;

  beginMarquee: (worldPoint: Vec) => void;
  updateMarquee: (worldPoint: Vec) => void;
  endMarquee: () => void;

  setBoard: (board: Board | null) => void;
  /** Add a shape to the baseboard; the board is the union of its shapes. */
  addBoardPart: (part: BoardPart) => void;
  updateBoardPart: (index: number, part: BoardPart) => void;
  removeBoardPart: (index: number) => void;
  selectBoardPart: (index: number | null) => void;

  /** Drag a shape, a corner of one, or a radius. Committed once, on release. */
  beginBoardDrag: (index: number, handle: BoardHandle, worldPoint: Vec) => void;
  updateBoardDrag: (worldPoint: Vec, options?: { free?: boolean }) => void;
  endBoardDrag: () => void;

  /** Draw a shape by hand, corner by corner. */
  beginBoardDraft: () => void;
  updateBoardDraft: (worldPoint: Vec | null, options?: { free?: boolean }) => void;
  /** Place a corner: where the pointer is, or exactly where you say. */
  addBoardDraftPoint: (at?: Vec) => void;
  undoBoardDraftPoint: () => void;
  /** Close the shape and make it part of the board. */
  finishBoardDraft: () => void;
  cancelBoardDraft: () => void;
  toggleShortcuts: (open?: boolean) => void;
  dismissNotice: () => void;

  /** Take the view to a finding and select what it names. */
  showFinding: (finding: Finding) => void;
  /** Solve and lay a run of track between two open ends. */
  closeGap: (a: PortRef, b: PortRef) => void;
  /** Warn about what forcing two ends together does, and offer to do it. False if they are too far out. */
  offerForcedJoin: (a: PortRef, b: PortRef) => boolean;
  /** Join two ends that do not line up. Nothing moves; the misfit stays in the plan as a warning. */
  forceJoin: (a: PortRef, b: PortRef) => void;
  /** Take a joint apart, leaving both pieces where they are. */
  separateJoint: (ref: PortRef) => void;

  newLayout: () => void;
  /** Name the plan something of your own, from the bar at the top. */
  renameDocument: (name: string) => void;
  openLayout: () => Promise<void>;
  /** Make these bytes the open document. False (with a notice) if they will not open. */
  loadBytes: (bytes: Uint8Array, name: string, handle: FileHandle | null) => boolean;
  /** Drop any drag, marquee or bend in progress without committing it. */
  cancelGestures: () => void;
  saveLayout: (options?: { saveAs?: boolean }) => Promise<void>;
  importInventory: () => Promise<void>;
  /** Put an import from another program into the plan, as one step. */
  applyImport: (
    matches: MatchResult,
    underlay: Underlay | null,
    asset: readonly [string, Uint8Array] | null,
  ) => void;
  changeUnderlay: (
    uid: string,
    change: Partial<Pick<Underlay, "x" | "y" | "angle" | "scale" | "opacity" | "visible" | "locked">>,
  ) => void;
  removeUnderlay: (uid: string) => void;
  exportPartsList: () => void;
  setOwned: (definitionId: string, quantity: number) => void;

  /**
   * Stand something beside the selected piece, two thirds along it: a signal, a
   * catenary mast, anything the lineside libraries offer.
   */
  addLineside: (definitionId: string) => void;
  removeSignal: (uid: string) => void;
  /** Change one field of a signal: its side, which way it faces, where it stands. */
  updateSignal: (uid: string, change: Partial<Omit<PlacedAccessory, "uid">>) => void;
  /** Move a signal about the board. Committed once, on release. */
  beginSignalDrag: (uid: string) => void;
  updateSignalDrag: (worldPoint: Vec) => void;
  endSignalDrag: () => void;

  /** Drag a signal in from the library; `at` is null until it enters the board. */
  beginAccessoryDrag: (definitionId: string) => void;
  updateAccessoryDrag: (worldPoint: Vec | null) => void;
  endAccessoryDrag: () => void;
  /** Wire a signal to its decoder outputs; several, where it takes several. */
  setSignalAddresses: (uid: string, addresses: readonly number[]) => void;

  selectWire: (uid: string | null) => void;
  /**
   * Hook wire on here: the first pin arms it, the next strings a length between
   * the two and arms itself, so a run of catenary is a run of clicks.
   */
  clickWirePin: (end: WireEnd) => void;
  /** The same on a cross span's own wire, hooked wherever it was pointed at. */
  clickWireSpan: (accessory: string, pin: number, worldPoint: Vec) => void;
  /** A press on a wire: hangs from it while stringing, picks it otherwise. */
  clickWire: (uid: string, worldPoint: Vec) => void;
  updateWireTo: (worldPoint: Vec) => void;
  cancelWire: () => void;
  removeWire: (uid: string) => void;
  /** Which piece to cut from; `null` leaves it to whatever reaches. */
  setWireArticle: (definitionId: string | null) => void;
  /** Cut one run from a different piece, after the fact. */
  setWirePiece: (uid: string, definitionId: string) => void;
  /** Wire a turnout to a decoder address. */
  setAddress: (uid: string, address: number | null) => void;
  exportAddressList: () => void;

  /** The plan itself, taken elsewhere: a template, a picture, a cut file, a post. */
  exportDrawing: (as: "pdf" | "png" | "dxf" | "embed") => Promise<void>;

  /** Omit `state` to take the definition's default; pass one to copy a turnout's setting. */
  addPiece: (definitionId: string, state?: string | null) => void;
  deleteSelected: () => void;
  cyclePieceState: (uid: string) => void;
  flipPiece: (uid: string) => void;

  /**
   * Lay a second road beside the selected one, in flex, at the spacing you
   * measured - or at the system's own if you have measured nothing.
   */
  layParallel: (side: "left" | "right") => void;

  copySelection: () => void;
  paste: () => void;
  duplicateSelection: () => void;
  rotateSelection: (degrees: number) => void;
  mirrorSelection: () => void;
}

export const useEditor = create<EditorState & EditorActions>()((set, get) => ({
  layout: emptyLayout(),
  camera: DEFAULT_CAMERA,
  viewport: { width: 0, height: 0 },
  insets: NO_INSETS,
  activePort: null,
  selection: [],
  selectedSignal: null,
  selectedWire: null,
  wireFrom: null,
  wireTo: null,
  wireArticle: null,
  measureTo: null,
  clipboard: null,
  drag: null,
  dragSnap: null,
  selectedPart: null,
  boardDrag: null,
  boardDraft: null,
  signalDrag: null,
  accessoryDrag: null,
  flexDrag: null,
  rotateDrag: null,
  paletteDrag: null,
  marquee: null,
  shortcutsOpen: false,
  lastDefinitionId: null,
  documentName: "Untitled layout",
  fileHandle: null,
  documentAssets: new Map(),
  dirty: false,
  notice: null,
  past: [],
  future: [],

  commit: (label, recipe) =>
    set((state) => {
      // The recipe is wrapped rather than passed straight in: immer throws if a
      // producer both mutates the draft and returns something, and a `=> void`
      // callback type does not stop TypeScript accepting `(d) => mutatingFn(d)`
      // when that function happens to return a value. Swallowing the return here
      // makes the whole class of mistake impossible instead of a trap per call site.
      const [layout, patches, inverse] = produceWithPatches(state.layout, (draft) => {
        recipe(draft);
      });
      if (patches.length === 0) return {};

      return {
        layout,
        dirty: true,
        past: [...state.past, { label, patches, inverse }],
        future: [],
      };
    }),

  undo: () =>
    set((state) => {
      const step = state.past.at(-1);
      if (!step) return {};

      const layout = applyPatches(state.layout, step.inverse);
      return {
        layout,
        past: state.past.slice(0, -1),
        future: [step, ...state.future],
        ...prunedSelection(layout, state),
      };
    }),

  redo: () =>
    set((state) => {
      const [step, ...rest] = state.future;
      if (!step) return {};

      const layout = applyPatches(state.layout, step.patches);
      return {
        layout,
        past: [...state.past, step],
        future: rest,
        ...prunedSelection(layout, state),
      };
    }),

  setCamera: (camera) => set({ camera }),
  setViewport: (viewport) => set({ viewport }),
  setInsets: (insets) => set({ insets }),

  zoomBy: (factor) => {
    const { camera, viewport, insets } = get();
    set({ camera: zoomAt(camera, visibleCentre(viewport, insets), factor) });
  },

  rotateViewBy: (degrees) => {
    const { camera, viewport, insets } = get();
    set({ camera: rotateAt(camera, visibleCentre(viewport, insets), degrees) });
  },

  resetViewRotation: () => {
    const { camera, viewport, insets } = get();
    set({
      camera: rotateAt(camera, visibleCentre(viewport, insets), -camera.rotation),
    });
  },

  setGrid: (grid) =>
    get().commit("Grid", (draft) => {
      draft.grid = { ...draft.grid, ...grid };
    }),

  /**
   * Turn the view so the grid - and therefore whatever it was anchored to - sits
   * square on screen. Negative because the camera rotates the world: to bring
   * track lying at +30° up to horizontal, the board turns back by the same amount.
   */
  alignViewToGrid: () => {
    const { camera, viewport, insets, layout } = get();
    const wanted = -layout.grid.angle;
    set({
      camera: rotateAt(camera, visibleCentre(viewport, insets), wanted - camera.rotation),
    });
  },

  alignGridToActivePort: () => {
    const { layout, activePort, commit } = get();
    const port = activePort ? portAt(layout, activePort) : null;
    if (!port) return;

    // Take the direction too: a grid set out from a joint should run along the
    // track leaving it, which is the whole point of anchoring it there.
    commit("Align grid", (draft) => {
      draft.grid = {
        ...draft.grid,
        origin: { x: port.pose.x, y: port.pose.y },
        angle: squareGridAngle(port.pose.angle),
      };
    });
  },

  fitToLayout: () => {
    const { layout, viewport, insets } = get();
    // Frame the board too: once there is one, "fit" means "show me the plan",
    // and a plan that runs off its baseboard is exactly what you want to see.
    const bounds = unionBounds(
      layoutBounds(layout, lookupPiece),
      layout.board ? boardBounds(layout.board) : null,
    );
    const whole = layout.underlays
      .filter((underlay) => underlay.visible)
      .reduce((all, underlay) => unionBounds(all, underlayBounds(underlay)), bounds);
    if (!whole || viewport.width === 0) return;

    set({ camera: fitBounds(whole, viewport, { insets }) });
  },

  setActivePort: (activePort) => set({ activePort }),
  setSelection: (selection) => set({ selection }),

  selectPiece: (uid, additive = false) => {
    if (uid === null) {
      set({ selection: [] });
      return;
    }
    if (!additive) {
      set({ selection: [uid] });
      return;
    }

    const { selection } = get();
    set({
      selection: selection.includes(uid)
        ? selection.filter((other) => other !== uid)
        : [...selection, uid],
    });
  },

  selectConnected: (uid) => set({ selection: connectedComponent(get().layout, uid) }),

  // One card at a time: a signal and a length of wire both answer for themselves
  // where they are, and two cards over each other answer for neither.
  selectSignal: (selectedSignal) =>
    set(selectedSignal ? { selectedSignal, selectedWire: null } : { selectedSignal }),

  setMeasureTo: (measureTo) => set({ measureTo }),

  addLineside: (definitionId) => {
    const signal = lookupLineside(definitionId);
    const { layout, selection, activePort, commit } = get();

    // Beside whatever you were last pointing at: the selected piece, or the one
    // holding the marked end. Placing a signal is a thought about a spot on the
    // railway, and that spot is already on screen.
    const on = selection[0] ?? activePort?.piece;
    const derived = on ? lookupPiece(layout.pieces[on]?.def ?? "") : undefined;
    if (!signal || !on || !derived) return;

    const uid = nextAccessoryId(layout);
    const along = signallingLength(derived, layout.pieces[on]?.state ?? null);

    commit(`Add ${signal.name}`, (draft) => {
      addAccessory(draft, {
        uid,
        def: definitionId,
        piece: on,
        // Two thirds along, which is where a signal usually stands: near the end
        // of the section it protects, but not so close it is hard to grab.
        atMm: along * 0.67,
        at: null,
        side: "right",
        facing: true,
        addresses: [],
      });
    });
    set({ selectedSignal: uid, selectedWire: null });
  },

  removeSignal: (uid) => {
    get().commit("Remove signal", (draft) => {
      // Wire outlives neither of the masts holding it up.
      removeWiresOn(draft, [uid]);
      removeAccessory(draft, uid);
    });
    set({ selectedSignal: null, wireFrom: null, wireTo: null });
  },

  updateSignal: (uid, change) =>
    get().commit("Change signal", (draft) => updateAccessory(draft, uid, change)),

  /**
   * Drag a signal about the board, the way a piece of track is dragged.
   *
   * It follows the pointer and clicks against the nearest road when it comes
   * near one - the same bargain snapping makes for track: you place it roughly
   * and it lands exactly. Let go clear of everything and it stays where it was
   * put, standing beside nothing, which the checks then report rather than the
   * editor quietly pretending otherwise.
   *
   * Held outside history until release, or sliding one signal would fill the
   * undo stack with every millimetre it passed through.
   */
  beginSignalDrag: (uid) => {
    const accessory = get().layout.accessories[uid];
    if (accessory) set({ signalDrag: { uid, preview: accessory } });
  },

  updateSignalDrag: (worldPoint) => {
    const { layout, signalDrag } = get();
    const accessory = signalDrag ? layout.accessories[signalDrag.uid] : undefined;
    const signal = accessory ? lookupLineside(accessory.def) : undefined;
    if (!signalDrag || !accessory || !signal) return;

    set({
      signalDrag: {
        ...signalDrag,
        preview: accessoryAt(layout, lookupPiece, signal, accessory, worldPoint),
      },
    });
  },

  endSignalDrag: () => {
    const { signalDrag, layout, commit } = get();
    if (!signalDrag) return;

    set({ signalDrag: null });

    const accessory = layout.accessories[signalDrag.uid];
    const preview = signalDrag.preview;
    // A press that never moved is a selection, not a drag: nothing to record.
    if (!accessory || !moved(accessory, preview)) return;

    commit("Move signal", (draft) =>
      updateAccessory(draft, signalDrag.uid, {
        piece: preview.piece,
        atMm: preview.atMm,
        at: preview.at,
        side: preview.side,
      }),
    );
  },

  beginAccessoryDrag: (definitionId) => set({ accessoryDrag: { definitionId, preview: null } }),

  updateAccessoryDrag: (worldPoint) => {
    const { accessoryDrag, layout } = get();
    if (!accessoryDrag) return;

    const signal = lookupLineside(accessoryDrag.definitionId);
    if (!worldPoint || !signal) {
      set({ accessoryDrag: { ...accessoryDrag, preview: null } });
      return;
    }

    // A blank to land somewhere: the drop works out the rest, so the ghost under
    // the pointer is the signal exactly as it would stand.
    const blank: PlacedAccessory = {
      uid: "ghost",
      def: accessoryDrag.definitionId,
      piece: null,
      atMm: 0,
      at: { x: worldPoint.x, y: worldPoint.y, angle: 0 },
      side: "right",
      facing: true,
      addresses: [],
    };

    set({
      accessoryDrag: {
        ...accessoryDrag,
        preview: accessoryAt(layout, lookupPiece, signal, blank, worldPoint),
      },
    });
  },

  endAccessoryDrag: () => {
    const { accessoryDrag, layout, commit } = get();
    set({ accessoryDrag: null });

    const preview = accessoryDrag?.preview;
    const signal = preview ? lookupLineside(preview.def) : undefined;
    if (!preview || !signal) return;

    const uid = nextAccessoryId(layout);
    commit(`Add ${signal.name}`, (draft) => addAccessory(draft, { ...preview, uid }));
    set({ selectedSignal: uid, selectedWire: null });
  },

  setSignalAddresses: (uid, addresses) =>
    get().commit("Wire signal", (draft) => {
      const accessory = draft.accessories[uid];
      // Kept in the order they were typed: that is the order of the decoder's
      // own outputs, which is how anyone reading it back will be holding it.
      if (accessory) draft.accessories[uid] = { ...accessory, addresses: [...addresses] };
    }),

  selectWire: (selectedWire) =>
    set(selectedWire ? { selectedWire, selectedSignal: null } : { selectedWire }),

  /**
   * Strings wire from the armed fixing to this one.
   *
   * Two clicks make a length: one pin, then the next. The far end stays armed
   * afterwards because catenary is run mast to mast to mast, and having to
   * re-click every mast you just wired to would double the work of every yard.
   */
  clickWirePin: (end) => {
    const { wireFrom, layout, wireArticle, commit } = get();

    if (!wireFrom) {
      set({ wireFrom: end, wireTo: null, selectedWire: null });
      return;
    }
    // The same fixing twice is somebody changing their mind, not a wire of no
    // length: it disarms rather than making one.
    if (sameEnd(wireFrom, end)) {
      set({ wireFrom: null, wireTo: null });
      return;
    }

    const masts = catenaryIndex(layout, lookupPiece, lookupCatenary);
    const from = endPoint(layout, masts, wireFrom);
    const to = endPoint(layout, masts, end);
    if (!from || !to) {
      set({ wireFrom: null, wireTo: null });
      return;
    }

    // Your own choice of piece where it reaches, else the shortest that does.
    // Wire is cut to fit, so masts standing closer together than any catalogued
    // length is the ordinary case rather than a problem to solve - where a mast
    // goes is decided by the track under it, not by what is in the packet.
    const spanMm = distance(from, to);
    const chosen = wireArticle ? lookupCatenary(wireArticle) : undefined;
    const piece =
      chosen && !wireFallsShort(chosen, spanMm)
        ? chosen
        : chooseWire(library.catenary.values(), spanMm, vendorOf(masts, end));

    const uid = nextWireId(layout);
    commit("String wire", (draft) =>
      addWire(draft, { uid, def: piece?.id ?? null, from: wireFrom, to: end }),
    );
    set({ wireFrom: end, wireTo: null, selectedWire: uid, selectedSignal: null });
  },

  clickWireSpan: (accessory, pin, worldPoint) => {
    const masts = catenaryIndex(get().layout, lookupPiece, lookupCatenary);
    const mast = masts.get(accessory);
    const a = mast?.pins[pin];
    const b = mast?.pins[pin + 1];
    if (!a || !b) return;

    get().clickWirePin(atPin(accessory, pin, alongSegment(a, b, worldPoint)));
  },

  /**
   * A press on a length of wire: while stringing, it hangs the new wire there;
   * otherwise it is simply the wire you have picked.
   */
  clickWire: (uid, worldPoint) => {
    const { layout, wireFrom } = get();
    if (!wireFrom) {
      set({ selectedWire: uid, selectedSignal: null });
      return;
    }

    // Pressing the very wire the run is already hanging from ends it, the way
    // pressing the armed pin again does: a wire strung along its own carrier
    // would be a length of wire doing nothing at all.
    if (wireFrom.wire === uid) {
      set({ wireFrom: null, wireTo: null });
      return;
    }

    const carrier = layout.wires[uid];
    const masts = catenaryIndex(layout, lookupPiece, lookupCatenary);
    const from = carrier ? endPoint(layout, masts, carrier.from) : null;
    const to = carrier ? endPoint(layout, masts, carrier.to) : null;
    if (!from || !to) return;

    get().clickWirePin(onWire(uid, alongSegment(from, to, worldPoint)));
  },

  updateWireTo: (wireTo) => {
    if (get().wireFrom) set({ wireTo });
  },

  cancelWire: () => set({ wireFrom: null, wireTo: null }),

  removeWire: (uid) => {
    get().commit("Remove wire", (draft) => removeWireRun(draft, uid));
    set({ selectedWire: null });
  },

  setWireArticle: (wireArticle) => set({ wireArticle }),

  setWirePiece: (uid, definitionId) =>
    get().commit("Change wire", (draft) => {
      const wire = draft.wires[uid];
      if (wire) draft.wires[uid] = { ...wire, def: definitionId };
    }),

  setAddress: (uid, address) =>
    get().commit("Set address", (draft) => {
      const piece = draft.pieces[uid];
      if (piece) draft.pieces[uid] = { ...piece, address };
    }),

  exportAddressList: () => {
    const { layout, documentName } = get();
    const base = documentName.replace(/\.omrp(\.json)?$|\.json$/, "");
    downloadText(
      addressListToCsv(buildAddressList(layout, lookupPiece, lookupSignal)),
      `${base} addresses.csv`,
      "text/csv",
    );
  },

  exportDrawing: async (as) => {
    const { layout, documentName } = get();
    const name = documentName.replace(/\.omrp(\.json)?$|\.json$/, "");

    try {
      // Reported back rather than done silently: how many sheets a template runs
      // to, or that a plan with no baseboard sent a cut file with nothing to cut,
      // is the sort of thing you want to know before you walk to the printer.
      const { message } = await runExport(as, layout, name);
      set({ notice: { tone: "info", message } });
    } catch (error) {
      set({
        notice: { tone: "warning", message: `That export did not finish. ${describe(error)}` },
      });
    }
  },

  levelSelection: () => {
    const { layout, camera, viewport, insets, selection } = get();
    const axis = averageAxis(layout, selection);
    if (axis === null) return;

    set({
      camera: rotateAt(camera, visibleCentre(viewport, insets), -axis - camera.rotation),
    });
  },

  clickPort: (target, options) => {
    const { selection, activePort, commit } = get();
    const [only] = selection;

    // Two ends and "work out what goes between them". The marked end is already
    // the one you are building from, so the second click only has to say where
    // you want to get to - which is how you would describe the problem out loud.
    if (options?.bridge && activePort !== null && !samePort(activePort, target.ref)) {
      get().closeGap(activePort, target.ref);
      return;
    }

    // Measuring is a question, not a change: it lays nothing and edits nothing,
    // so it stays out of history and just pins the ends. With nothing marked yet
    // the first click marks - which it has to do here rather than falling
    // through, or asking a question about a piece you happen to have selected
    // would move that piece onto the end you were only pointing at.
    if (options?.measure) {
      if (activePort !== null && !samePort(activePort, target.ref)) {
        set({ measureTo: target.ref });
      } else {
        set({ activePort: target.ref, measureTo: null });
      }
      return;
    }

    // The marked end is the "build from here" handle, so clicking it again lays
    // another copy of whatever piece is current. Checked before anything else:
    // the end you are building from must never double as a target that drags
    // your selection onto it.
    if (activePort !== null && samePort(activePort, target.ref)) {
      const repeat = currentPiece(get());
      if (repeat) get().addPiece(repeat.definitionId, repeat.state);
      return;
    }

    // Nothing usefully selected: the click just marks where the next piece goes.
    // Clicking an end of the selected piece marks *that* end, so the next click
    // on another piece's end joins the two by exactly the ends you pointed at.
    if (selection.length !== 1 || only === undefined || only === target.ref.piece) {
      set({ activePort: target.ref });
      return;
    }

    const attachPort = activePort?.piece === only ? activePort.port : originPortOf(only);

    commit("Join pieces", (draft) => snapPieceToPort(draft, lookupPiece, only, target, attachPort));
    set({ activePort: nextActivePort(get().layout, only, attachPort) });
  },

  beginDrag: (uid, worldPoint) => {
    const { selection } = get();
    // Dragging one of several selected pieces moves the whole set.
    const uids = selection.includes(uid) ? selection : [uid];

    set({ drag: { uids, grabbedAt: worldPoint, offset: { x: 0, y: 0 } }, selection: uids });
  },

  updateDrag: (worldPoint) => {
    const { drag, layout } = get();
    if (!drag) return;

    const offset = { x: worldPoint.x - drag.grabbedAt.x, y: worldPoint.y - drag.grabbedAt.y };
    set({
      drag: { ...drag, offset },
      dragSnap: findDragSnap(layout, lookupPiece, drag.uids, offset),
    });
  },

  endDrag: () => {
    const { drag, dragSnap, commit } = get();
    if (!drag) return;
    set({ drag: null, dragSnap: null });

    const moved = drag.offset.x !== 0 || drag.offset.y !== 0;
    if (!moved && !dragSnap) return;

    // Land exactly on the joint when one was offered, so the drop is a real
    // connection rather than something that merely looks aligned.
    commit("Move pieces", (draft) => {
      translatePieces(draft, drag.uids, drag.offset);
      if (dragSnap) {
        rotatePieces(draft, drag.uids, dragSnap.pivot, dragSnap.rotation);
        translatePieces(draft, drag.uids, dragSnap.correction);
      }
      for (const uid of drag.uids) relink(draft, uid);
    });
  },

  beginRotate: (uid, worldPoint) => {
    const { layout, selection } = get();
    const uids = selection.includes(uid) ? selection : [uid];
    const bounds = groupBounds(layout, lookupPiece, uids);
    if (!bounds) return;

    const centre = { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 };
    set({
      selection: uids,
      rotateDrag: { uids, centre, startAngle: angleFrom(centre, worldPoint), delta: 0 },
    });
  },

  updateRotate: (worldPoint) => {
    const { rotateDrag } = get();
    if (!rotateDrag) return;

    const delta = angleFrom(rotateDrag.centre, worldPoint) - rotateDrag.startAngle;
    set({ rotateDrag: { ...rotateDrag, delta } });
  },

  endRotate: () => {
    const { rotateDrag, commit } = get();
    if (!rotateDrag) return;
    set({ rotateDrag: null });
    if (rotateDrag.delta === 0) return;

    commit("Rotate", (draft) => {
      rotatePieces(draft, rotateDrag.uids, rotateDrag.centre, rotateDrag.delta);
      for (const uid of rotateDrag.uids) relink(draft, uid);
    });
  },

  beginFlexDrag: (uid, handle) => {
    const placed = get().layout.pieces[uid];
    if (placed?.flex) set({ flexDrag: { uid, handle, shape: placed.flex, snap: null } });
  },

  updateFlexDrag: (worldPoint) => {
    const { layout, flexDrag } = get();
    const placed = flexDrag ? layout.pieces[flexDrag.uid] : undefined;
    const base = placed ? lookupPiece(placed.def) : undefined;
    const limits = base ? flexLimits(base.piece) : null;
    if (!flexDrag || !placed?.flex || !limits) return;

    const frame = toPose(placed.placement);
    const local = relativePose(frame, { x: worldPoint.x, y: worldPoint.y, angle: 0 });

    let wanted =
      flexDrag.handle.kind === "end"
        ? bendToEnd(flexDrag.shape, local)
        : bendHandle(flexDrag.shape, flexDrag.handle.at, local);

    // A free end let go against an open end is a joint, so it takes that end's
    // position and its direction exactly - which is what makes a run of flex
    // between two fixed ends come out right rather than nearly right.
    let snap: PortRef | null = null;
    if (flexDrag.handle.kind === "end") {
      const near = nearestOpenPort(layout, worldPoint, flexDrag.uid);
      const at = near ? relativePose(frame, near.pose) : null;

      // Both ends are now spoken for, so the curve between them is eased out
      // until it is one the rail will take. Offered only if such a shape exists:
      // a joint the piece cannot be bent into is not a joint.
      const joined = at
        ? easeFlex({ ...wanted, to: { x: at.x, y: at.y, angle: at.angle + 180 } }, limits)
        : null;

      if (near && joined) {
        wanted = joined;
        snap = near.ref;
      }
    }

    // As far as the rail will go and no further. Asking for more does not freeze
    // the end where it was - it takes it to the last shape that can be built,
    // which is what happens when you bend the real thing against its limit.
    const shape = asFarAsItBends(flexDrag.shape, wanted, limits);
    if (!shape) return;

    set({ flexDrag: { ...flexDrag, shape, snap: shape === wanted ? snap : null } });
  },

  endFlexDrag: () => {
    const { flexDrag, layout, commit } = get();
    if (!flexDrag) return;

    set({ flexDrag: null });

    const placed = layout.pieces[flexDrag.uid];
    if (!placed?.flex || sameShape(placed.flex, flexDrag.shape)) return;

    commit("Bend the flex track", (draft) => {
      const piece = draft.pieces[flexDrag.uid];
      if (!piece) return;

      draft.pieces[flexDrag.uid] = { ...piece, flex: flexDrag.shape };
      // Its far end may have come to rest on an open end; now that the shape
      // says so, the joint is made.
      autoLink(draft, lookupPiece, flexDrag.uid);
    });
  },

  resetFlex: (uid) => {
    const { layout, commit } = get();
    const placed = layout.pieces[uid];
    const base = placed ? lookupPiece(placed.def) : undefined;
    const straight = base ? defaultFlexShape(base.piece) : null;
    if (!placed || !straight) return;

    commit("Straighten the flex track", (draft) => {
      const piece = draft.pieces[uid];
      if (piece) draft.pieces[uid] = { ...piece, flex: straight };
    });
  },

  beginPaletteDrag: (definitionId) => set({ paletteDrag: { definitionId, at: null, snap: null } }),

  updatePaletteDrag: (worldPoint) => {
    const { paletteDrag, layout } = get();
    if (!paletteDrag) return;
    if (!worldPoint) {
      set({ paletteDrag: { ...paletteDrag, at: null, snap: null } });
      return;
    }

    const derived = lookupPiece(paletteDrag.definitionId);
    set({
      paletteDrag: {
        ...paletteDrag,
        at: worldPoint,
        snap: derived
          ? findSnapAmong(
              layout,
              lookupPiece,
              ghostPorts(derived, worldPoint),
              { x: 0, y: 0 },
              new Set(),
            )
          : null,
      },
    });
  },

  endPaletteDrag: () => {
    const { paletteDrag, layout, commit } = get();
    set({ paletteDrag: null });

    const derived = paletteDrag && lookupPiece(paletteDrag.definitionId);
    if (!paletteDrag?.at || !derived) return;

    const uid = nextPieceId(layout);
    const snap = paletteDrag.snap;
    const at = paletteDrag.at;

    commit(`Add ${derived.piece.name.en}`, (draft) => {
      placePiece(draft, lookupPiece, uid, derived, { ...at, angle: 0 });
      if (snap) {
        rotatePieces(draft, [uid], snap.pivot, snap.rotation);
        translatePieces(draft, [uid], snap.correction);
        relink(draft, uid);
      }
    });
    set({ selection: [uid], lastDefinitionId: paletteDrag.definitionId });
  },

  setBoard: (board) =>
    get().commit(board ? "Resize board" : "Remove board", (draft) => {
      draft.board = board;
    }),

  addBoardPart: (part) => {
    const { layout, commit } = get();
    const index = layout.board?.parts.length ?? 0;

    commit("Add a board shape", (draft) => {
      draft.board = { parts: [...(draft.board?.parts ?? []), part] };
    });
    set({ selectedPart: index });
  },

  updateBoardPart: (index, part) =>
    get().commit("Change the board", (draft) => {
      const parts = draft.board?.parts;
      if (!parts?.[index]) return;

      draft.board = { parts: parts.map((existing, at) => (at === index ? part : existing)) };
    }),

  removeBoardPart: (index) => {
    get().commit("Remove a board shape", (draft) => {
      const parts = draft.board?.parts.filter((_, at) => at !== index) ?? [];
      // The last shape gone is the board gone: an empty board would draw nothing
      // while still counting as a board everywhere else.
      draft.board = parts.length > 0 ? { parts } : null;
    });
    set({ selectedPart: null });
  },

  selectBoardPart: (selectedPart) => set({ selectedPart }),

  beginBoardDrag: (index, handle, worldPoint) => {
    const part = get().layout.board?.parts[index];
    if (part) {
      set({ boardDrag: { index, handle, from: worldPoint, preview: part }, selectedPart: index });
    }
  },

  updateBoardDrag: (worldPoint, options) => {
    const { boardDrag, layout } = get();
    const part = boardDrag ? layout.board?.parts[boardDrag.index] : undefined;
    if (!boardDrag || !part) return;

    set({
      boardDrag: {
        ...boardDrag,
        preview: dragged(part, boardDrag.handle, boardDrag.from, worldPoint, options?.free),
      },
    });
  },

  endBoardDrag: () => {
    const { boardDrag, updateBoardPart } = get();
    if (!boardDrag) return;

    set({ boardDrag: null });
    updateBoardPart(boardDrag.index, boardDrag.preview);
  },

  beginBoardDraft: () => set({ boardDraft: { points: [], at: null }, selectedPart: null }),

  updateBoardDraft: (worldPoint, options) => {
    const { boardDraft } = get();
    if (!boardDraft) return;

    const last = boardDraft.points.at(-1);
    const at =
      worldPoint === null
        ? null
        : options?.free
          ? worldPoint
          : last
            ? snapFromLast(last, worldPoint)
            : snapToStep(worldPoint, BOARD_STEP_MM);

    set({ boardDraft: { ...boardDraft, at } });
  },

  addBoardDraftPoint: (at) => {
    const { boardDraft } = get();
    const point = at ?? boardDraft?.at;
    if (!boardDraft || !point) return;

    set({ boardDraft: { points: [...boardDraft.points, point], at: point } });
  },

  undoBoardDraftPoint: () => {
    const { boardDraft } = get();
    if (!boardDraft) return;

    set({ boardDraft: { ...boardDraft, points: boardDraft.points.slice(0, -1) } });
  },

  finishBoardDraft: () => {
    const { boardDraft, addBoardPart } = get();
    set({ boardDraft: null });

    // Two corners are a line, and a line is not a board.
    if (boardDraft && boardDraft.points.length >= 3) {
      addBoardPart({ kind: "polygon", points: boardDraft.points });
    }
  },

  cancelBoardDraft: () => set({ boardDraft: null }),

  toggleShortcuts: (open) => set({ shortcutsOpen: open ?? !get().shortcutsOpen }),
  dismissNotice: () => set({ notice: null }),

  showFinding: (finding) => {
    const { camera, viewport, insets } = get();
    set({ selection: [...finding.pieces] });

    if (!finding.at || viewport.width === 0) return;
    // Centre on it without changing the zoom: the surroundings are the context
    // that makes a finding make sense.
    set({
      camera: {
        ...camera,
        ...toWorldOrigin(camera, viewport, insets, finding.at),
      },
    });
  },

  closeGap: (a, b) => {
    const { layout, commit } = get();
    const from = portAt(layout, a);
    const to = portAt(layout, b);
    if (!from || !to) return;

    const plan = findConnector(from.pose, to.pose, connectorSteps(), {
      inventory: layout.inventory,
    });
    if (!plan) {
      if (get().offerForcedJoin(a, b)) return;
      set({
        notice: {
          tone: "warning",
          message: "No run of six pieces or fewer closes that gap.",
        },
      });
      return;
    }

    let laid: string[] = [];
    commit(`Close gap with ${plan.steps.length} piece(s)`, (draft) => {
      laid = applyConnector(draft, lookupPiece, from, plan);
    });

    const spent = plan.toBuy === 0 ? "all from stock" : `${plan.toBuy} to buy`;
    set({
      selection: laid,
      // Both ends are joined now, so neither is an open end to build from any
      // more - leaving one marked would put the next piece laid on top of the
      // joint that was just made.
      activePort: null,
      measureTo: null,
      notice: {
        tone: "info",
        message: `Closed with ${plan.steps.length} piece(s), ${spent}. Gap now ${plan.gap.position.toFixed(2)} mm.`,
      },
    });
  },

  offerForcedJoin: (a, b) => {
    const strain = forcibleStrain(get().layout, lookupPiece, a, b);
    if (!strain) return false;

    set({
      notice: {
        tone: "warning",
        message:
          `These two ends do not line up: ${describeStrain(strain)}. Joining them anyway means ` +
          "bending the track into place. The force can damage the track and its connectors.",
        forceJoin: [a, b],
      },
    });
    return true;
  },

  forceJoin: (a, b) => {
    const { layout, commit } = get();
    // Asked again rather than trusted: the plan may have changed while the
    // question was on screen.
    if (!forcibleStrain(layout, lookupPiece, a, b)) {
      set({ notice: { tone: "warning", message: "Those two ends can no longer be joined." } });
      return;
    }
    commit("Join by force", (draft) => linkPorts(draft, a, b));
    set({ activePort: null, measureTo: null, notice: null });
  },

  separateJoint: (ref) => {
    get().commit("Separate joint", (draft) => unlinkPort(draft, ref));
  },

  renameDocument: (name) => {
    const trimmed = name.trim().replace(/\.omrp$/i, "");
    if (trimmed === "" || trimmed === get().documentName) return;

    // The handle goes with the old name. A browser cannot rename the file it was
    // given, so keeping it would mean the next save quietly wrote the plan back
    // to a file called something else; dropping it makes that save ask where the
    // newly named plan should go, which is what renaming a document means.
    set({ documentName: trimmed, fileHandle: null, dirty: true });
  },

  newLayout: () => {
    setDocumentDefinitions(new Map(), new Map());
    set({
      layout: emptyLayout(),
      past: [],
      future: [],
      selection: [],
      selectedSignal: null,
      selectedWire: null,
      wireFrom: null,
      wireTo: null,
      measureTo: null,
      activePort: null,
      clipboard: null,
      lastDefinitionId: null,
      documentName: "Untitled layout",
      fileHandle: null,
      documentAssets: new Map(),
      dirty: false,
      notice: null,
    });
  },

  openLayout: async () => {
    const opened = await openLayoutFile();
    if (!opened) return;
    if (controllerHook.beforeReplace && !controllerHook.beforeReplace()) return;

    get().loadBytes(opened.bytes, opened.name, opened.handle);
  },

  loadBytes: (bytes, name, handle) => {
    try {
      const { layout, definitions, signals, warnings, assets } = unpackLayout(bytes);

      // Before the layout, so the first render already resolves its pieces.
      setDocumentDefinitions(definitions, signals);
      set({
        layout,
        past: [],
        future: [],
        selection: [],
        selectedSignal: null,
        selectedWire: null,
        wireFrom: null,
        wireTo: null,
        measureTo: null,
        activePort: null,
        clipboard: null,
        lastDefinitionId: null,
        documentName: name,
        fileHandle: handle,
        documentAssets: assets,
        dirty: false,
        notice:
          warnings.length === 0
            ? null
            : {
                tone: "warning",
                message: `Opened with ${warnings.length} problem(s): ${warnings[0]}`,
              },
      });
      get().fitToLayout();
      return true;
    } catch (error) {
      set({ notice: { tone: "warning", message: `Could not open that file. ${describe(error)}` } });
      return false;
    }
  },

  cancelGestures: () =>
    set({
      drag: null,
      dragSnap: null,
      rotateDrag: null,
      marquee: null,
      flexDrag: null,
      signalDrag: null,
      boardDrag: null,
    }),

  saveLayout: async ({ saveAs = false } = {}) => {
    if (!saveAs && controllerHook.save) return controllerHook.save();
    const { layout, documentName, fileHandle, documentAssets } = get();
    const name = documentName.endsWith(LAYOUT_EXTENSION)
      ? documentName
      : `${documentName.replace(/\.omrp\.json$|\.json$/, "")}${LAYOUT_EXTENSION}`;

    try {
      const handle = await saveLayoutFile(
        packLayout(layout, lookupPiece, documentAssets, lookupSignal),
        name,
        saveAs ? null : fileHandle,
      );
      set({ fileHandle: handle, documentName: handle?.name ?? name, dirty: false });
    } catch (error) {
      set({ notice: { tone: "warning", message: `Could not save. ${describe(error)}` } });
    }
  },

  applyImport: (matches, underlay, asset) => {
    // The picture's bytes live beside the plan, not in its undo history.
    if (asset) set((state) => ({ documentAssets: new Map([...state.documentAssets, asset]) }));
    get().commit("Import a plan", (draft) =>
      layImport(draft, lookupPiece, matches, underlay),
    );
    get().fitToLayout();
  },

  changeUnderlay: (uid, change) =>
    get().commit("Change background drawing", (draft) => {
      const underlay = draft.underlays.find((each) => each.uid === uid);
      if (underlay) Object.assign(underlay, change);
    }),

  removeUnderlay: (uid) =>
    get().commit("Remove background drawing", (draft) => {
      draft.underlays = draft.underlays.filter((each) => each.uid !== uid);
    }),

  importInventory: async () => {
    const file = await pickFileWithInput(".csv,.txt");
    if (!file) return;

    const { rows, warnings: parseWarnings } = parseInventoryCsv(await file.text());
    const { inventory, warnings } = resolveInventory(rows, indexByArticle(library.pieces.values()));

    get().commit("Import inventory", (draft) => {
      draft.inventory = inventory;
    });

    const all = [...parseWarnings, ...warnings];
    set({
      notice: {
        tone: all.length === 0 ? "info" : "warning",
        message:
          all.length === 0
            ? `Imported stock for ${Object.keys(inventory).length} article(s).`
            : `Imported ${Object.keys(inventory).length} article(s); ${all.length} line(s) skipped: ${all[0]}`,
      },
    });
  },

  exportPartsList: () => {
    const { layout, documentName } = get();
    const base = documentName.replace(/\.omrp\.json$|\.json$/, "");
    // The same list the parts panel shows: track, signals, masts and wire. A CSV
    // you take to the shop that quietly left the catenary off would be worse
    // than no CSV at all.
    downloadText(
      bomToCsv(buildBom(layout, lookupPiece, lookupLineside)),
      `${base} parts.csv`,
      "text/csv",
    );
  },

  setOwned: (definitionId, quantity) =>
    get().commit("Set stock", (draft) => {
      if (quantity > 0) draft.inventory[definitionId] = Math.floor(quantity);
      else delete draft.inventory[definitionId];
    }),

  beginMarquee: (worldPoint) => set({ marquee: { start: worldPoint, end: worldPoint } }),

  updateMarquee: (worldPoint) => {
    const { marquee } = get();
    if (marquee) set({ marquee: { ...marquee, end: worldPoint } });
  },

  endMarquee: () => {
    const { marquee, layout } = get();
    if (!marquee) return;

    set({ marquee: null, selection: piecesWithin(layout, lookupPiece, marqueeBounds(marquee)) });
  },

  addPiece: (definitionId, state) => {
    const derived = lookupPiece(definitionId);
    if (!derived) return;

    const { layout, camera, viewport, activePort, commit } = get();
    const uid = nextPieceId(layout);
    const target = activePort ? portAt(layout, activePort) : null;

    // The port consumed on the *new* piece - not the one on the piece we join to.
    // Chosen so the piece carries on bending the way the track already is, which
    // is what keeps a circle closing rather than kinking into an S.
    const attachPort =
      target && activePort
        ? attachPortMatchingTurn(derived, turnLeavingBy(layout, lookupPiece, activePort))
        : derived.piece.origin;

    commit(`Add ${derived.piece.name.en}`, (draft) => {
      if (target) {
        appendPiece(draft, lookupPiece, uid, derived, target, attachPort);
      } else {
        const centre = centreOf(camera, viewport, get().insets);
        placePiece(draft, lookupPiece, uid, derived, { ...centre, angle: 0 });
      }
      if (state !== undefined) setPieceState(draft, uid, state);
    });

    // Deliberately left unselected. Selection means "subject of the next action",
    // and while building you want a port click to move the active end, not fling
    // the piece you just laid across the board.
    set({
      activePort: nextActivePort(get().layout, uid, attachPort),
      lastDefinitionId: definitionId,
    });
  },

  deleteSelected: () => {
    const { selection, commit } = get();
    if (selection.length === 0) return;

    commit("Delete pieces", (draft) => removePieces(draft, lookupPiece, selection));
    set({ selection: [], activePort: null });
  },

  cyclePieceState: (uid) => {
    const { layout, commit } = get();
    const placed = layout.pieces[uid];
    const states = placed && lookupPiece(placed.def)?.piece.states;
    if (!placed || !states || states.length === 0) return;

    const current = placed.state === null ? -1 : states.indexOf(placed.state);
    const next = states[(current + 1) % states.length];
    if (next === undefined) return;

    commit("Toggle turnout", (draft) => setPieceState(draft, uid, next));
  },

  flipPiece: (uid) => {
    get().commit("Flip piece", (draft) => flipPiece(draft, lookupPiece, uid));
    set({ activePort: nextActivePort(get().layout, uid, originPortOf(uid)) });
  },

  layParallel: (side) => {
    const state = get();
    const offer = parallelOffer(state);
    if (!offer) return;

    const limits = flexLimits(offer.flex.piece);
    if (!limits) return;

    const run = parallelRun(
      state.layout,
      lookupPiece,
      state.selection,
      offer.spacingMm,
      side,
      limits,
    );

    if (run.pieces.length === 0) {
      set({
        notice: {
          tone: "warning",
          message: `Nothing to lay beside that: ${describeRefusals(run.refused)}.`,
        },
      });
      return;
    }

    const laid: string[] = [];
    get().commit(`Lay a parallel road, ${offer.spacingMm.toFixed(2)} mm across`, (draft) => {
      for (const piece of run.pieces) {
        const uid = nextPieceId(draft);
        addPiece(draft, {
          uid,
          def: offer.flex.piece.id,
          placement: piece.placement,
          state: null,
          flex: piece.flex,
          address: null,
        });
        laid.push(uid);
      }
      // Joined after they are all down, so each one meets the one before it.
      for (const uid of laid) autoLink(draft, lookupPiece, uid);
    });

    set({
      selection: laid,
      activePort: null,
      measureTo: null,
      notice:
        run.refused.length > 0
          ? {
              tone: "warning",
              message: `Laid ${laid.length} of ${laid.length + run.refused.length}: ${describeRefusals(run.refused)}.`,
            }
          : null,
    });
  },

  copySelection: () => {
    const { layout, selection } = get();
    if (selection.length === 0) return;

    set({ clipboard: copyPieces(layout, selection) });
  },

  paste: () => {
    const { clipboard, commit } = get();
    if (!clipboard || clipboard.pieces.length === 0) return;

    let pasted: string[] = [];
    commit("Paste", (draft) => {
      pasted = pastePieces(draft, clipboard, PASTE_OFFSET);
    });
    set({ selection: pasted });
  },

  duplicateSelection: () => {
    const { selection, commit } = get();
    if (selection.length === 0) return;

    let copies: string[] = [];
    commit("Duplicate", (draft) => {
      copies = duplicatePieces(draft, selection, PASTE_OFFSET);
    });
    set({ selection: copies });
  },

  rotateSelection: (degrees) => {
    const { layout, selection, commit } = get();
    const bounds = groupBounds(layout, lookupPiece, selection);
    if (!bounds) return;

    const centre = { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 };
    commit("Rotate", (draft) => {
      rotatePieces(draft, selection, centre, degrees);
      for (const uid of selection) relink(draft, uid);
    });
  },

  mirrorSelection: () => {
    const { layout, selection, commit } = get();
    const bounds = groupBounds(layout, lookupPiece, selection);
    if (!bounds) return;

    commit("Mirror", (draft) => {
      mirrorPieces(draft, lookupPiece, selection, (bounds.minX + bounds.maxX) / 2);
    });
  },
}));

/** Rejoin a moved piece to anything it now touches. */
function relink(layout: Layout, uid: string): void {
  autoLink(layout, lookupPiece, uid);
}

function unionBounds(a: Bounds | null, b: Bounds | null): Bounds | null {
  if (!a || !b) return a ?? b;

  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

/**
 * A square grid repeats every 90 degrees, so reduce to the smallest equivalent
 * turn. Anchoring to an end that faces backwards should read as "0°", not
 * "180°" against a grid that plainly has not moved.
 */
function squareGridAngle(degrees: number): number {
  return (((degrees % 90) + 135) % 90) - 45;
}

/**
 * The direction a set of pieces runs in.
 *
 * Averaged as axes rather than headings - track running east and track running
 * west lie along the same line, and treating them as opposites would cancel a
 * loop's two sides to nothing. Doubling the angles before averaging folds that
 * 180-degree ambiguity away, and halving afterwards brings it back.
 */
function averageAxis(layout: Layout, uids: readonly string[]): number | null {
  let x = 0;
  let y = 0;
  let counted = 0;

  for (const uid of uids) {
    const axis = pieceAxis(layout, lookupPiece, uid);
    if (axis === null) continue;

    x += cosDeg(axis * 2);
    y += sinDeg(axis * 2);
    counted += 1;
  }
  if (counted === 0 || (Math.abs(x) < 1e-9 && Math.abs(y) < 1e-9)) return null;

  // Halving [0,360) gives [0,180); folding the upper half down leaves (-90, 90],
  // the smallest turn that lays the track flat rather than flipping it end over end.
  const halved = angleOf({ x, y }) / 2;
  return halved > 90 ? halved - 180 : halved;
}

/**
 * The piece "repeat" means right now.
 *
 * A selected piece wins: selecting a straight and asking for another should give
 * a straight, whatever was laid before it. Only with nothing selected does it
 * fall back to the last piece laid, which is the plain building flow where
 * nothing is ever selected in the first place.
 *
 * Turnout state comes along too, so repeating a thrown turnout gives another
 * thrown the same way rather than one silently reset.
 */
function currentPiece(state: EditorState): { definitionId: string; state?: string | null } | null {
  const [only] = state.selection;

  if (state.selection.length === 1 && only !== undefined) {
    const placed = state.layout.pieces[only];
    if (placed) return { definitionId: placed.def, state: placed.state };
  }

  // No state given: let the new piece take its definition's default.
  const last = state.lastDefinitionId;
  return last === null ? null : { definitionId: last };
}

/** Camera origin that puts `focus` in the middle of the viewport. */
function toWorldOrigin(
  camera: Camera,
  viewport: Size,
  insets: Insets,
  focus: Vec,
): { x: number; y: number } {
  const middle = visibleCentre(viewport, insets);
  const offset = rotate(
    { x: middle.x / camera.scale, y: middle.y / camera.scale },
    -camera.rotation,
  );
  return { x: focus.x - offset.x, y: focus.y - offset.y };
}

/** Whether a drag actually put a signal anywhere new, to a tenth of a millimetre. */
function moved(before: PlacedAccessory, after: PlacedAccessory): boolean {
  if (before.piece !== after.piece || before.side !== after.side) return true;
  if (before.piece !== null) return Math.abs(before.atMm - after.atMm) >= 0.5;

  const from = before.at;
  const to = after.at;
  return !from || !to || Math.abs(from.x - to.x) >= 0.5 || Math.abs(from.y - to.y) >= 0.5;
}

/**
 * What a press on a baseboard shape takes hold of.
 *
 * A corner and a radius pull the shape about; anything else moves it whole.
 */
export type BoardHandle =
  | { readonly kind: "move" }
  | { readonly kind: "corner"; readonly index: number }
  | { readonly kind: "radius"; readonly axis: "x" | "y" }
  | { readonly kind: "vertex"; readonly index: number };

/**
 * What board editing snaps to, in mm and degrees.
 *
 * Baseboards are cut to round numbers - a sheet is 2440 by 1220, a batten comes
 * in metres - so five centimetres and five degrees are what somebody building
 * one actually works in. Holding alt turns it off for the times they do not.
 */
export const BOARD_STEP_MM = 50;
export const BOARD_STEP_DEG = 5;

function snapToStep(point: Vec, stepMm: number): Vec {
  return { x: Math.round(point.x / stepMm) * stepMm, y: Math.round(point.y / stepMm) * stepMm };
}

/**
 * The next corner, snapped the way a CAD sketch snaps: to a round angle from
 * the last corner and a round distance along it.
 *
 * Snapping the point itself to a grid would give neither - a 5° line to a grid
 * point is not 5° any more - so the angle is fixed first and the length second,
 * which is also the order the two numbers are read out in.
 */
function snapFromLast(last: Vec, point: Vec): Vec {
  const away = { x: point.x - last.x, y: point.y - last.y };
  const length = Math.hypot(away.x, away.y);
  if (length < 1e-6) return point;

  const angle = Math.round(angleOf(away) / BOARD_STEP_DEG) * BOARD_STEP_DEG;
  const snapped = Math.max(Math.round(length / BOARD_STEP_MM) * BOARD_STEP_MM, BOARD_STEP_MM);

  return {
    x: last.x + snapped * cosDeg(angle),
    y: last.y + snapped * sinDeg(angle),
  };
}

/** The shape as this drag would leave it. */
function dragged(
  part: BoardPart,
  handle: BoardHandle,
  from: Vec,
  to: Vec,
  free = false,
): BoardPart {
  const at = free ? to : snapToStep(to, BOARD_STEP_MM);

  if (handle.kind === "move") {
    const delta = free
      ? { x: to.x - from.x, y: to.y - from.y }
      : snapToStep({ x: to.x - from.x, y: to.y - from.y }, BOARD_STEP_MM);
    return movePart(part, delta);
  }

  if (handle.kind === "vertex" && part.kind === "polygon") {
    return {
      ...part,
      points: part.points.map((point, index) => (index === handle.index ? at : point)),
    };
  }

  if (handle.kind === "radius" && part.kind === "ellipse") {
    const away = Math.hypot(at.x - part.at.x, at.y - part.at.y);
    const radius = Math.max(free ? away : Math.round(away / BOARD_STEP_MM) * BOARD_STEP_MM, 50);

    return handle.axis === "x" ? { ...part, radiusXMm: radius } : { ...part, radiusYMm: radius };
  }

  if (handle.kind === "corner" && part.kind === "rect") {
    // Pull one corner and the one opposite stays put, which is what a hand
    // expects of a corner and what a rectangle needs to stay a rectangle.
    const corners = partOutline(part);
    const anchor = corners[(handle.index + 2) % 4];
    if (!anchor) return part;

    const local = turned({ x: at.x - anchor.x, y: at.y - anchor.y }, -part.angle);
    const widthMm = Math.max(Math.abs(local.x), 50);
    const heightMm = Math.max(Math.abs(local.y), 50);

    const middle = turned(
      {
        x: (Math.sign(local.x) || 1) * (widthMm / 2),
        y: (Math.sign(local.y) || 1) * (heightMm / 2),
      },
      part.angle,
    );
    return {
      ...part,
      at: { x: anchor.x + middle.x, y: anchor.y + middle.y },
      widthMm,
      heightMm,
    };
  }
  return part;
}

function turned(point: Vec, degrees: number): Vec {
  const cos = cosDeg(degrees);
  const sin = sinDeg(degrees);
  return { x: point.x * cos - point.y * sin, y: point.x * sin + point.y * cos };
}

/** The solver's move set, built once from whatever the library offers. */
let cachedSteps: ConnectorStep[] | null = null;
function connectorSteps(): ConnectorStep[] {
  cachedSteps ??= buildSteps(library.pieces.values());
  return cachedSteps;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function angleFrom(centre: Vec, point: Vec): number {
  return (Math.atan2(point.y - centre.y, point.x - centre.x) * 180) / Math.PI;
}

/** Ports of a definition as if it were placed, unrotated, at `at`. */
function ghostPorts(derived: DerivedPiece, at: Vec): PortAt[] {
  return Object.entries(derived.ports).map(([port, local]) => ({
    ref: { piece: GHOST_PIECE, port },
    pose: worldPortPose({ x: at.x, y: at.y, z: 0, angle: 0 }, local),
  }));
}

/** Stand-in uid for a piece being dragged in from the palette. */
export const GHOST_PIECE = "__ghost";

/** Selection and active port can outlive the pieces they name once history moves. */
function prunedSelection(layout: Layout, state: EditorState) {
  return {
    selection: state.selection.filter((uid) => layout.pieces[uid] !== undefined),
    activePort: state.activePort && layout.pieces[state.activePort.piece] ? state.activePort : null,
    measureTo: state.measureTo && layout.pieces[state.measureTo.piece] ? state.measureTo : null,
    selectedSignal:
      state.selectedSignal && layout.accessories[state.selectedSignal]
        ? state.selectedSignal
        : null,
    selectedWire:
      state.selectedWire && layout.wires[state.selectedWire] ? state.selectedWire : null,
    // An undo can take away the very mast wire was about to be strung from.
    wireFrom: state.wireFrom && wireEndStands(layout, state.wireFrom) ? state.wireFrom : null,
  };
}

export interface ParallelOffer {
  /** How far across the new road would go. */
  readonly spacingMm: number;
  /** True when that figure is the one you measured rather than the system's own. */
  readonly measured: boolean;
  /** The flexible track it would be built from. */
  readonly flex: DerivedPiece;
}

/**
 * What laying a parallel road would do right now, or `null` when it cannot.
 *
 * The spacing is the one you measured between two ends, when you have measured
 * one - which is how a road at platform spacing, or at whatever a particular
 * yard uses, gets built without a settings box for it. Otherwise it is the
 * spacing the system itself is laid out on.
 *
 * It needs a flexible track to build from, because the parallel of a curve is
 * almost never a radius anybody sells.
 */
export function parallelOffer(state: EditorState): ParallelOffer | null {
  const [first] = state.selection;
  const placed = first === undefined ? undefined : state.layout.pieces[first];
  const system = placed ? lookupPiece(placed.def)?.piece.system : undefined;
  if (!system) return null;

  const flex = [...library.pieces.values()].find(
    (piece) => piece.piece.system === system && piece.piece.flex !== null,
  );
  if (!flex) return null;

  const measured = measuredSpacing(state);
  if (measured !== null) return { spacingMm: measured, measured: true, flex };

  const standard = library.systems.get(system)?.parallelSpacings[0];
  return standard === undefined ? null : { spacingMm: standard, measured: false, flex };
}

/** The spacing between the two ends being measured, when they are parallel. */
function measuredSpacing(state: EditorState): number | null {
  const { activePort, measureTo, layout } = state;
  if (!activePort || !measureTo) return null;

  const from = portAt(layout, activePort);
  const to = portAt(layout, measureTo);
  if (!from || !to) return null;

  const measurement = measureBetween(from.pose, to.pose);
  return measurement.parallel && Math.abs(measurement.acrossMm) > 1
    ? Math.abs(measurement.acrossMm)
    : null;
}

/** Which part of a length of flex is being pulled about. */
export type FlexHandle = { kind: "end" } | { kind: "bow"; at: "from" | "to" };

/** How close a dragged end has to come to an open end to be taken as joining it. */
const FLEX_SNAP_MM = 25;

/** A curve leaves each end along its tangent; it may not leave along nothing. */
const MIN_BOW = 0.05;

/**
 * The far end taken to `local`, bending the piece as an even curve.
 *
 * The end's direction follows the drag rather than staying put: an arc that
 * leaves the piece along its own axis and passes through the new end arrives
 * turned by twice the angle of the chord, and that even curve is what anyone
 * bending a length of rail by hand would produce. Point the end somewhere else
 * afterwards with its own handle.
 */
function bendToEnd(shape: FlexShape, local: Vec): FlexShape {
  const chord = normalizeSignedDeg(angleOf(local));
  const turn = 2 * chord;

  // Pulled to the length that makes the cubic a circle, so an even bend really
  // is one: bend a flex round R 360 and it measures R 360, and mates with the
  // R1 curves on either side of it. A fixed pull would draw something that only
  // looks like a curve and measures far tighter than it is.
  return {
    ...shape,
    to: { x: local.x, y: local.y, angle: turn },
    bowFrom: arcBow(turn),
    bowTo: arcBow(turn),
  };
}

/**
 * A control handle dragged: how hard the curve leaves that end, and at the far
 * end which way it leaves.
 *
 * The entry end has no direction to give - that is the piece's own axis, and
 * turning it is turning the piece - so its handle only slides in and out.
 */
function bendHandle(shape: FlexShape, at: "from" | "to", local: Vec): FlexShape {
  const chord = Math.max(Math.hypot(shape.to.x, shape.to.y), 1e-6);

  if (at === "from") {
    return { ...shape, bowFrom: Math.max(local.x / chord, MIN_BOW) };
  }

  const away = { x: shape.to.x - local.x, y: shape.to.y - local.y };
  const pull = Math.hypot(away.x, away.y);

  return {
    ...shape,
    to: { ...shape.to, angle: pull < 1e-6 ? shape.to.angle : angleOf(away) },
    bowTo: Math.max(pull / chord, MIN_BOW),
  };
}

/**
 * The furthest along the way to `wanted` that can be built.
 *
 * Halved and halved again rather than solved: the two limits are a length and a
 * curvature, neither of which inverts to "how far may the end move", and eight
 * bisections put the answer inside a hundredth of the way - far finer than the
 * pointer that asked the question.
 */
function asFarAsItBends(from: FlexShape, wanted: FlexShape, limits: FlexLimits): FlexShape | null {
  if (!flexFault(wanted, limits)) return wanted;

  let good = 0;
  let bad = 1;
  for (let i = 0; i < 8; i++) {
    const middle = (good + bad) / 2;
    if (flexFault(partWay(from, wanted, middle), limits)) bad = middle;
    else good = middle;
  }
  // Nowhere to go at all: leave the shape alone rather than jittering it.
  return good < 0.02 ? null : partWay(from, wanted, good);
}

function partWay(from: FlexShape, to: FlexShape, t: number): FlexShape {
  const mix = (a: number, b: number) => a + (b - a) * t;

  return {
    to: {
      x: mix(from.to.x, to.to.x),
      y: mix(from.to.y, to.to.y),
      angle: mix(from.to.angle, to.to.angle),
    },
    bowFrom: mix(from.bowFrom, to.bowFrom),
    bowTo: mix(from.bowTo, to.bowTo),
  };
}

function sameShape(a: FlexShape, b: FlexShape): boolean {
  return (
    Math.abs(a.to.x - b.to.x) < 1e-9 &&
    Math.abs(a.to.y - b.to.y) < 1e-9 &&
    Math.abs(a.to.angle - b.to.angle) < 1e-9 &&
    a.bowFrom === b.bowFrom &&
    a.bowTo === b.bowTo
  );
}

/** The nearest end that is free to be joined, ignoring the piece being bent. */
function nearestOpenPort(layout: Layout, at: Vec, ignore: string): PortAt | null {
  let best: PortAt | null = null;
  let closest = FLEX_SNAP_MM;

  for (const port of openPorts(layout, lookupPiece)) {
    if (port.ref.piece === ignore) continue;

    const away = distance(at, { x: port.pose.x, y: port.pose.y });
    if (away < closest) {
      closest = away;
      best = port;
    }
  }
  return best;
}

/** What a bend is measured by while it is being made: rail used, tightest curve. */
export function flexReadout(shape: FlexShape, limits: FlexLimits) {
  const lengthMm = flexLengthMm(shape);
  const radiusMm = flexRadiusMm(shape);

  return {
    lengthMm,
    radiusMm,
    /** What is left on the packet once this shape is cut from it. */
    offcutMm: Math.max(limits.maxLengthMm - lengthMm, 0),
    atLengthLimit: lengthMm > limits.maxLengthMm - 1,
    atRadiusLimit: radiusMm < limits.minRadiusMm * 1.05,
  };
}

/** True while there is still something at this end of a wire to hang it on. */
function wireEndStands(layout: Layout, end: WireEnd): boolean {
  return end.wire !== null
    ? layout.wires[end.wire] !== undefined
    : end.accessory !== null && layout.accessories[end.accessory] !== undefined;
}

/** Whose catenary this end belongs to, for choosing wire out of the same range. */
function vendorOf(masts: ReadonlyMap<string, StandingCatenary>, end: WireEnd): string | undefined {
  return end.accessory === null ? undefined : masts.get(end.accessory)?.part.vendor;
}

export function marqueeBounds(marquee: { start: Vec; end: Vec }): Bounds {
  return {
    minX: Math.min(marquee.start.x, marquee.end.x),
    minY: Math.min(marquee.start.y, marquee.end.y),
    maxX: Math.max(marquee.start.x, marquee.end.x),
    maxY: Math.max(marquee.start.y, marquee.end.y),
  };
}

function portAt(layout: Layout, ref: PortRef): PortAt | null {
  const placed = layout.pieces[ref.piece];
  const derived = placed ? pieceGeometry(placed, lookupPiece) : undefined;
  const port = derived?.ports[ref.port];
  if (!placed || !port) return null;

  return { ref, pose: worldPortPose(placed.placement, port) };
}

function originPortOf(uid: string): string {
  const placed = useEditor.getState().layout.pieces[uid];
  const derived = placed ? lookupPiece(placed.def) : undefined;
  return derived?.piece.origin ?? "a";
}

/**
 * Where the next piece should attach after this one, so a run of track can be
 * laid by clicking the palette repeatedly. Follows the piece's active route, so
 * a turnout continues along whichever way it is currently thrown.
 */
function nextActivePort(layout: Layout, uid: string, attachPort: string): PortRef | null {
  const placed = layout.pieces[uid];
  const derived = placed ? pieceGeometry(placed, lookupPiece) : undefined;
  if (!placed || !derived) return null;

  // A buffer stop has no onward end, so laying one ends the run rather than
  // leaving the next piece pointed at a blocked port.
  const free = Object.keys(derived.ports).filter(
    (name) =>
      name !== attachPort &&
      isPortConnectable(derived, name) &&
      isPortOpen(layout, { piece: uid, port: name }),
  );
  if (free.length === 0) return null;

  const route = derived.piece.paths.find(
    (path) =>
      isPathActive(path, placed) &&
      ((path.from === attachPort && free.includes(path.to)) ||
        (path.to === attachPort && free.includes(path.from))),
  );

  const port = route ? (route.from === attachPort ? route.to : route.from) : free[0];
  return port === undefined ? null : { piece: uid, port };
}

export const libraryPieces = [...library.pieces.values()];

// Handy from the browser console while developing; stripped from the build.
if (import.meta.env.DEV) {
  (globalThis as unknown as { editor?: typeof useEditor }).editor = useEditor;
}

/** Dispatch for `exportDrawing`, kept out of the action so it stays one line each. */
function runExport(
  as: "pdf" | "png" | "dxf" | "embed",
  layout: Layout,
  name: string,
): Promise<{ message: string }> | { message: string } {
  switch (as) {
    case "pdf":
      return exportPdf(layout, lookupPiece, name);
    case "dxf":
      return exportDxf(layout, lookupPiece, name);
    case "png":
      return exportPng(layout, lookupPiece, name, useWorkspace.getState().colourByArticle);
    case "embed":
      return exportEmbed(layout, lookupPiece, name);
  }
}
