/**
 * Lengths for people, not for the model.
 *
 * Everything is stored in millimetres, but a baseboard edge reads as "2.40 m"
 * and a siding as "68.5 cm" - which is how anyone actually talks about a layout.
 */
export function formatLength(mm: number): string {
  if (mm >= 1000) return `${(mm / 1000).toFixed(2)} m`;
  if (mm >= 10) return `${(mm / 10).toFixed(1)} cm`;
  return `${Math.round(mm)} mm`;
}

/** Square millimetres as square metres, for board area. */
export function formatArea(mm2: number): string {
  return `${(mm2 / 1_000_000).toFixed(2)} m²`;
}
