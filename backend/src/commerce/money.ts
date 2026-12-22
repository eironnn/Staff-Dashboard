/**
 * Money boundary for commerce (module 5).
 *
 * The frontend prices in Philippine pesos; commerce tables store integer
 * centavos. Requests carry peso amounts, validated centavo-exact (at most
 * 2 decimal places — a third decimal is rejected, never rounded silently);
 * responses carry the frontend peso field plus the explicit *Centavos
 * integer. All arithmetic (totals, refunds) happens on centavos.
 */

/** Pesos -> centavos, or null when not a finite, centavo-exact amount. */
export function pesosToCentavos(pesos: number): number | null {
  if (typeof pesos !== 'number' || !Number.isFinite(pesos)) return null;
  const centavos = Math.round(pesos * 100);
  // Reject anything that is not exact to the centavo (float drift guard).
  if (Math.abs(pesos * 100 - centavos) > 1e-6) return null;
  return centavos;
}

/** Centavos -> pesos for the frontend-shaped response field. */
export function centavosToPesos(centavos: number): number {
  return centavos / 100;
}

/** Whole-peso legacy fields (Invoice.amount) -> centavos. */
export function wholePesosToCentavos(pesos: number): number {
  return pesos * 100;
}
