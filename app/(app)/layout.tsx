import { BottomNav, DesktopTopBar, SideNav, TopBar } from '@/components/nav';
import { UndoProvider } from '@/components/UndoProvider';
import { getCurrentDemoUser } from '@/lib/session';
import { unreadNotificationCount, visibleNav } from '@/lib/access';
import { buildSearchEntries } from '@/lib/search';
import { getLastChange } from '@/lib/data';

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
  const user = await getCurrentDemoUser();
  const unread = unreadNotificationCount(user.role, user.staffId);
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
      <div className="min-h-dvh md:grid md:grid-cols-[76px_minmax(0,1fr)] lg:grid-cols-[248px_minmax(0,1fr)]">
        <SideNav user={user} unreadCount={unread} navItems={navItems} />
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
