/**
 * A colour per article, for telling one length of track from another.
 *
 * Derived from the id rather than assigned, so a library anyone can add to never
 * runs out of colours and never needs a table kept in step with it.
 */
export function articleColour(definitionId: string): string {
  const hash = mix(definitionId);

  // Straight off the hash, hue would put 24188 and 24230 - which differ by a
  // couple of characters - within a few degrees of each other, and the whole
  // point is telling them apart. The avalanche in `mix` is what buys the spread;
  // the second and third bytes then nudge lightness and saturation, so two
  // articles that do land on the same hue still separate.
  const hue = hash % 360;
  const lightness = 74 + ((hash >>> 9) % 3) * 5;
  const saturation = 55 + ((hash >>> 17) % 4) * 8;

  return `hsl(${hue} ${saturation}% ${lightness}%)`;
}

/** FNV-1a with a final avalanche, so one changed character moves every bit. */
function mix(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }

  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x7feb352d);
  hash ^= hash >>> 15;
  return hash >>> 0;
}
