import { pageGate } from '@/lib/page-gate';
import { getAnnouncements, getOrders, getOwners } from '@/lib/data';
import AnnouncementsScreen from './AnnouncementsScreen';

// Announcements are sent/scheduled/deleted here and drafted on /admin,
// so this segment reads the list per request instead of from the client
// bundle snapshot (established server-wrapper pattern, same as
// inventory): navigating away and back shows server truth, and SSR and
// hydration agree.
export const instant = false;

export default async function AnnouncementsPage() {
  const denied = await pageGate('announcements', 'Announcements are for clinic staff.');
  if (denied) return denied;
  const awaitingPickup = new Set(
    getOrders()
      .filter((o) => o.status === 'readyForPickup' && o.clientId)
      .map((o) => o.clientId),
  ).size;
  return (
    <AnnouncementsScreen
      initialItems={getAnnouncements()}
      audienceCounts={{ all: getOwners().length, awaitingPickup }}
    />
  );
}
