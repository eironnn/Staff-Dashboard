// Phase A — weekly Analytics insight, computed from existing seed data.
//
// Pure and client-safe: no Date, no store reads. The caller passes
// getOwners(); this picks the client with the most no-shows. Returns null
// when nobody has missed a visit, so the page can omit the insight instead
// of inventing one.

import type { Owner } from './data';

/** The owner with the most recorded no-shows, or null when all are zero.
 *  Ties keep the first owner in the caller's order (getOwners is
 *  alphabetical, so ties resolve deterministically). */
export function mostNoShowsClient(owners: Owner[]): Owner | null {
  let best: Owner | null = null;
  for (const o of owners) {
    if (o.noShows > 0 && (best === null || o.noShows > best.noShows)) {
      best = o;
    }
  }
  return best;
}
