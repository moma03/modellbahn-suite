import type { Layout } from "../layout/model.js";
import type { PieceLookup } from "../layout/query.js";
import { pieceGeometry } from "../layout/query.js";
import type { TrackPiece } from "../library/schema.js";
import type { Signal } from "../library/signal.js";

/**
 * Everything on the layout a decoder can move, and the address it answers to.
 *
 * The list includes what is *not* wired yet, which is the point: the question
 * this answers is not "what did I set?" but "what still needs an address?",
 * and a list that quietly omitted the unwired half would answer neither.
 */

export interface AddressLine {
  /**
   * What it answers to, empty while nothing has been wired to it. More than one
   * where the thing needs more than one decoder output, as a signal with several
   * aspects does.
   */
  readonly addresses: readonly number[];
  readonly kind: "turnout" | "signal" | "contact" | "switch" | "uncouple";
  /** The layout's own id, so the row can be found on the plan. */
  readonly uid: string;
  readonly name: string;
  /** Current setting: a turnout's road, or a signal's aspect. */
  readonly setting: string;
}

export type SignalLookup = (definitionId: string) => Signal | undefined;

export function buildAddressList(
  layout: Layout,
  lookup: PieceLookup,
  signals: SignalLookup,
): AddressLine[] {
  const lines: AddressLine[] = [];

  for (const placed of Object.values(layout.pieces)) {
    const derived = pieceGeometry(placed, lookup);
    if (!derived) continue;

    // Anything with a wire to it: a road that can be thrown, or a piece that
    // does something besides carry a train. Plain track has nothing to address.
    const kind = wiredKind(derived.piece);
    if (!kind) continue;

    lines.push({
      addresses: placed.address === null ? [] : [placed.address],
      kind,
      uid: placed.uid,
      name: `${derived.piece.article} ${derived.piece.name.en}`,
      setting: kind === "turnout" ? (placed.state ?? "—") : "—",
    });
  }

  for (const accessory of Object.values(layout.accessories)) {
    const signal = signals(accessory.def);
    // Only signals are wired. Catenary masts stand beside the same track and are
    // held as the same kind of thing, but nothing at the controller moves one.
    if (!signal) continue;
    lines.push({
      addresses: accessory.addresses,
      kind: "signal",
      uid: accessory.uid,
      name: signal.name.en,
      // A plan does not set signals, so there is no setting to report - what the
      // column carries for a signal is what it is for, which is what you want
      // beside the address when you are wiring it.
      setting: `${signal.aspects.length} aspects`,
    });
  }

  // Wired first and in address order, because that is how the list is read when
  // you are sitting at the controller; unwired after, as the work still to do.
  // Something on two addresses sorts by the first, which is the one written on
  // the decoder.
  return lines.sort((a, b) => {
    const first = a.addresses[0] ?? null;
    const second = b.addresses[0] ?? null;
    if (first === null || second === null) {
      return Number(first === null) - Number(second === null);
    }
    return first - second || a.uid.localeCompare(b.uid);
  });
}

export function addressListToCsv(lines: readonly AddressLine[]): string {
  // Several addresses go in one cell, space separated: the row is one thing on
  // the layout, and splitting it into a row per output would make the list
  // disagree with the plan about how many signals there are.
  const rows = [
    ["addresses", "kind", "id", "name", "setting"],
    ...lines.map((line) => [
      line.addresses.join(" "),
      line.kind,
      line.uid,
      line.name,
      line.setting,
    ]),
  ];

  return `${rows.map((row) => row.map(escapeCsv).join(",")).join("\n")}\n`;
}

/**
 * What sort of wire a piece takes, or `null` for plain track.
 *
 * A buffer stop is left out even though it carries a `feature`: a lit one wants
 * power, not an address, and listing it among things you can operate would be
 * misleading in the one document meant to be read at the controller.
 */
function wiredKind(piece: TrackPiece): AddressLine["kind"] | null {
  if (piece.states?.length) return "turnout";
  if (piece.feature && piece.feature !== "buffer") return piece.feature;
  return null;
}

function escapeCsv(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}
