import { pageGate } from '@/lib/page-gate';
import { getAnnouncements } from '@/lib/data';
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
  return <AnnouncementsScreen initialItems={getAnnouncements()} />;
}
