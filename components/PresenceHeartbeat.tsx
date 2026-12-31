'use client';

import { useEffect } from 'react';
import { staffHeartbeat } from '@/lib/actions';

/**
 * Keeps StaffPresence fresh while the dashboard is open so the
 * mobile app's clinic_online() reflects real staff presence.
 * Heartbeats on mount and every 60s (online window is 2 minutes);
 * failures are silent — presence must never break the shell.
 */
export function PresenceHeartbeat() {
  useEffect(() => {
    let cancelled = false;
    const beat = () => {
      if (!cancelled && document.visibilityState === 'visible') {
        staffHeartbeat().catch(() => {});
      }
    };
    beat();
    const timer = setInterval(beat, 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);
  return null;
}
