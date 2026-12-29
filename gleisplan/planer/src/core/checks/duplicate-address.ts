import type { Vec } from "../geometry/vec.js";
import { accessoryPose } from "../layout/accessory.js";
import { pieceGeometry } from "../layout/query.js";
import type { CheckContext, Finding } from "./types.js";

/**
 * Two things wired to the same decoder address.
 *
 * Worth a rule of its own because of how it fails: nothing looks wrong, the
 * layout works, and then throwing one turnout throws another one somewhere else
 * as well. On the board that is an afternoon with a multimeter. On a plan it is
 * a number appearing twice, which is the sort of thing a computer should notice
 * for you.
 */
export function checkDuplicateAddresses({ layout, lookup, signals }: CheckContext): Finding[] {
  const byAddress = new Map<number, { label: string; pieces: string[]; at: Vec | undefined }[]>();

  for (const placed of Object.values(layout.pieces)) {
    if (placed.address === null) continue;

    const name = pieceGeometry(placed, lookup)?.piece.article ?? placed.def;
    add(byAddress, placed.address, {
      label: `${placed.uid} (turnout ${name})`,
      pieces: [placed.uid],
      at: { x: placed.placement.x, y: placed.placement.y },
    });
  }

  for (const accessory of Object.values(layout.accessories)) {
    if (accessory.addresses.length === 0) continue;

    const signal = signals(accessory.def);
    const standing = signal ? accessoryPose(layout, lookup, signal, accessory) : null;

    // Every output it answers to, since a signal wired to two of them clashes on
    // either - and a clash on the second is no less an afternoon with a
    // multimeter than a clash on the first.
    for (const address of accessory.addresses) {
      add(byAddress, address, {
        label: `${accessory.uid} (${signal?.name.en ?? accessory.def})`,
        pieces: [accessory.piece],
        at: standing ? { x: standing.pose.x, y: standing.pose.y } : undefined,
      });
    }
  }

  const findings: Finding[] = [];
  for (const [address, users] of byAddress) {
    if (users.length < 2) continue;

    findings.push({
      rule: "duplicate-address",
      severity: "warning",
      message: `Address ${address} is wired to ${users.length} things: ${users
        .map((user) => user.label)
        .join(", ")}. Moving one moves them all.`,
      pieces: users.flatMap((user) => user.pieces),
      at: users.find((user) => user.at)?.at,
    });
  }
  return findings;
}

function add<T>(index: Map<number, T[]>, key: number, value: T): void {
  const existing = index.get(key);
  if (existing) existing.push(value);
  else index.set(key, [value]);
}
