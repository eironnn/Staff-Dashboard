import { BottomNav, DesktopTopBar, SideNav, TopBar } from '@/components/nav';
import { UndoProvider } from '@/components/UndoProvider';
import { AppearanceSync } from '@/components/theme';
import { PresenceHeartbeat } from '@/components/PresenceHeartbeat';
import { getCurrentDemoUser } from '@/lib/session';
import { unreadNotificationCount, visibleNav } from '@/lib/access';
import { buildSearchEntries } from '@/lib/search';
import {
  getActiveAppointments,
  getLastChange,
  getServices,
  getThreads,
  getTriageQueue,
  getUserProfile,
} from '@/lib/data';
import { tasksFor } from './my-work/tasks';

// Dashboard shell (route group `(app)`): /login renders without this chrome.
// The role cookie is request-time data, so this segment is allowed to block
// on the server (`instant = false`) instead of prerendering — the
// Cache Components-era equivalent of the old `dynamic = 'force-dynamic'`.
// (Plain `await connection()` does not satisfy the build validation here;
// the auth-with-cache-components guide sanctions `instant = false` for
// session-reading segments.)
// Layout is the HTML .app grid: 248px glass sidebar + .main column with
// the sticky glass topbar inside it; 768-1023px (tablet) it is a 76px icon rail with the desktop topbar;
// below 768px (phone) it swaps for the mobile header bar + bottom nav.
export const instant = false;

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // getCurrentDemoUser hydrates the read store from the API first, so the
  // sync getters below serve live data (no lib/remote.ts change needed).
  const user = await getCurrentDemoUser();
  const unread = unreadNotificationCount(user.role, user.staffId);
  // HTML nav count pills, computed from the hydrated getters with the
  // HTML semantics: unresolved request cards visible to the role
  // (Staff & Groomer never sees clinical requests), open triage cards,
  // threads carrying a New badge, open My work items, unread notices.
  const servicesById = new Map(getServices().map((s) => [s.id, s]));
  const counts = {
    requests: getActiveAppointments().filter(
      (a) =>
        a.status === 'requestPending' &&
        (user.role !== 'staffGroomer' ||
          servicesById.get(a.serviceId)?.role === 'groomer'),
    ).length,
    triage: getTriageQueue().filter((t) => t.reviewStatus === 'new').length,
    inbox: getThreads().filter((t) => t.unread).length,
    tasks: tasksFor(user.role).length,
    notifications: unread,
  };
  // Phase B: role-filtered search index, built per request from seed
  // getters and passed as plain props to both client search bars.
  const searchEntries = buildSearchEntries(user.role);
  // Capability-driven nav (roles-editor overrides included), computed
  // server-side — the client store copy never sees overrides.
  const navItems = visibleNav(user.role);
  // Shell undo offer, seeded per request from the server-persisted
  // descriptor so "Undo last change" survives a hard refresh.
  const lastChange = getLastChange();
  return (
    <UndoProvider initialLast={lastChange ? { label: lastChange.label } : null}>
      <AppearanceSync appearance={getUserProfile(user.role).appearance} />
      <PresenceHeartbeat />
      <div className="min-h-dvh md:grid md:grid-cols-[76px_minmax(0,1fr)] lg:grid-cols-[248px_minmax(0,1fr)]">
        <SideNav user={user} counts={counts} navItems={navItems} />
        <div className="min-w-0">
          <TopBar user={user} unreadCount={unread} searchEntries={searchEntries} />
          <main className="cp-main">
            <DesktopTopBar unreadCount={unread} searchEntries={searchEntries} />
            {children}
          </main>
        </div>
      </div>
      <BottomNav navItems={navItems} />
    </UndoProvider>
  );
}
