import {
  Cable,
  Cpu,
  FolderOpen,
  type LucideIcon,
  RectangleHorizontal,
  Settings,
  Signpost,
  TrainFront,
  TrainTrack,
} from "lucide-react";
import type { Mode } from "@/app/workspace";

/**
 * The jobs a layout needs, in the order you meet them: set out the board, lay
 * the track, signal it, wire it, try a train on it, then take the plan away with
 * you.
 *
 * One list, read by both the mode bar and the panel, so an icon can never drift
 * from the panel it opens. A record rather than an array, so adding a mode is a
 * type error until it has a face and a key.
 */

export interface ModeSpec {
  readonly id: Mode;
  /** Under the icon in the mode bar. */
  readonly label: string;
  /** At the head of the panel, where there is room to be plainer. */
  readonly title: string;
  readonly icon: LucideIcon;
  /** Number key that switches to it. */
  readonly key: string;
}

const SPECS: Record<Mode, ModeSpec> = {
  board: {
    id: "board",
    label: "Board",
    title: "Baseboard",
    icon: RectangleHorizontal,
    key: "1",
  },
  track: { id: "track", label: "Track", title: "Track", icon: TrainTrack, key: "2" },
  signals: { id: "signals", label: "Signals", title: "Signals", icon: Signpost, key: "3" },
  catenary: {
    id: "catenary",
    label: "Catenary",
    title: "Overhead line",
    icon: Cable,
    key: "4",
  },
  digital: { id: "digital", label: "Digital", title: "Decoder addresses", icon: Cpu, key: "5" },
  test: { id: "test", label: "Test", title: "Test vehicle", icon: TrainFront, key: "6" },
  files: { id: "files", label: "Files", title: "File", icon: FolderOpen, key: "7" },
  settings: { id: "settings", label: "Settings", title: "Settings", icon: Settings, key: "8" },
};

export const MODES: readonly ModeSpec[] = [
  SPECS.board,
  SPECS.track,
  SPECS.signals,
  SPECS.catenary,
  SPECS.digital,
  SPECS.test,
  SPECS.files,
];

/**
 * Settings stand apart from the five jobs: you go there to change how the board
 * behaves, not to work on the plan, so it sits past a divider rather than
 * pretending to be a sixth thing you might be doing.
 */
export const SETTINGS_MODE: ModeSpec = SPECS.settings;

export function modeSpec(mode: Mode): ModeSpec {
  return SPECS[mode];
}
