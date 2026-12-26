'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon } from './ui/icons';
import { Avatar } from './ui';
import { ThemeToggle } from './theme';
import SearchBar from './SearchBar';
import type { SearchEntry } from '@/lib/search';
import {
  ACCESS_ROLE_LABEL,
  type AccessRole,
  type NavItem,
} from '@/lib/access';
import type { DemoUser } from '@/lib/data';
import { signOut } from '@/lib/actions';
import { useUndo } from './UndoProvider';

function isActive(pathname: string, href: string) {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

/** Role color for the chip (text+color: the label carries the meaning). */
const ROLE_COLOR: Record<AccessRole, string> = {
  admin: 'var(--terracotta-deep)',
  vet: 'var(--espresso)',
  staffGroomer: 'var(--taupe)',
};

const ROLE_ICON = {
  admin: 'shield',
  vet: 'stethoscope',
  staffGroomer: 'scissors',
} as const;

function RoleChip({ user, compact = false }: { user: DemoUser; compact?: boolean }) {
  const label = `${ACCESS_ROLE_LABEL[user.role]} · ${user.name}`;
  return (
    <span
      className={compact ? 'chip chip-compact min-w-0 max-w-32' : 'chip'}
      style={{ color: ROLE_COLOR[user.role] }}
      aria-label={`Signed in as ${label}`}
      title={`Signed in as ${label}`}
    >
      <Icon name={ROLE_ICON[user.role]} size={14} className="shrink-0" />
      <span className="min-w-0 truncate">{label}</span>
    </span>
  );
}

function NavLink({ item, pathname, vertical = false }: { item: NavItem; pathname: string; vertical?: boolean }) {
  const active = isActive(pathname, item.href);
  if (vertical) {
    return (
      <Link
        key={item.href}
        href={item.href}
        aria-current={active ? 'page' : undefined}
        className="pressable flex min-h-[48px] shrink-0 items-center gap-3 rounded-[14px] px-3"
        style={
          active
            ? { background: 'var(--card)', color: 'var(--terracotta-deep)', boxShadow: '0 6px 18px var(--shadow)' }
            : { color: 'var(--text-secondary)' }
        }
      >
        <Icon name={item.icon} size={22} />
        <span className="text-[15px] font-semibold">{item.label}</span>
      </Link>
    );
  }
  return (
    <Link
      key={item.href}
      href={item.href}
      aria-current={active ? 'page' : undefined}
      className="pressable flex min-h-[56px] min-w-[64px] shrink-0 flex-col items-center justify-center gap-1 px-1"
      style={{ color: active ? 'var(--terracotta-deep)' : 'var(--taupe)' }}
    >
      <Icon name={item.icon} size={22} />
      <span className="whitespace-nowrap text-[10px] font-semibold leading-none">{item.label}</span>
    </Link>
  );
}

/** Notification bell with role-scoped unread count → /notifications. */
function BellLink({ unreadCount }: { unreadCount: number }) {
  return (
    <Link
      href="/notifications"
      aria-label={
        unreadCount > 0
          ? `Notifications, ${unreadCount} unread`
          : 'Notifications'
      }
      className="pressable relative flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[14px]"
      style={{ color: 'var(--text-secondary)' }}
    >
      <Icon name="bell" size={22} />
      {unreadCount > 0 ? (
        <span
          aria-hidden="true"
          className="bell-badge absolute right-0.5 top-0.5 flex min-h-[20px] min-w-[20px] items-center justify-center rounded-full px-1 text-[11px] font-bold"
        >
          {unreadCount > 9 ? '9+' : unreadCount}
        </span>
      ) : null}
    </Link>
  );
}

/** Phase C — persistent "Undo last change" shell control (layer 2).
 * Shows the latest toast-registered change and stays until it is used or
 * superseded. Desktop renders it always (disabled when there is nothing
 * to undo); mobile renders it only while a change is pending, to keep the
 * sticky header compact. */
export function UndoLastChangeButton({ compact = false }: { compact?: boolean }) {
  const { last, runLast } = useUndo();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!last && compact && !error) return null;
  return (
    <span className="flex min-w-0 flex-col">
      <button
        type="button"
        disabled={!last || busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const res = await runLast();
            // Stale descriptor (item changed again): say so instead of
            // failing silently; the offer is already consumed.
            if (!res.ok) setError(res.error);
          } finally {
            setBusy(false);
          }
        }}
        aria-label={last ? `Undo last change: ${last.label}` : 'Undo last change, nothing to undo'}
        title={last ? last.label : 'Nothing to undo yet'}
        className="pressable flex min-h-[44px] shrink-0 items-center gap-2 rounded-[14px] px-3 text-left"
        style={{
          color: last ? 'var(--terracotta-deep)' : 'var(--text-secondary)',
          opacity: last ? 1 : 0.6,
        }}
      >
        <Icon name="refresh" size={20} />
        <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">
          {last ? `Undo: ${last.label}` : 'Undo last change'}
        </span>
      </button>
      {error ? (
        <span role="alert" className="t-footnote px-3 pb-1" style={{ color: 'var(--destructive)' }}>
          {error}
        </span>
      ) : null}
    </span>
  );
}

function SignOutButton() {  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void signOut();
      }}
      aria-label="Sign out"
      className="pressable flex min-h-[48px] shrink-0 items-center gap-3 rounded-[14px] px-3"
      style={{ color: 'var(--text-secondary)' }}
    >
      <Icon name="logout" size={22} />
      <span className="text-[15px] font-semibold">Sign out</span>
    </button>
  );
}

/** SideNav section headings, in nav order. Ungrouped items render between
 *  "Plan & review" and "Admin" (their historical position). */
const NAV_SECTIONS = [
  { key: 'daily', heading: 'Daily flow — in order' },
  { key: 'clinic', heading: 'Clinic' },
  { key: 'plan', heading: 'Plan & review' },
] as const;

export function SideNav({ user, unreadCount, searchEntries, navItems }: { user: DemoUser; unreadCount: number; searchEntries: SearchEntry[]; navItems: NavItem[] }) {
  const pathname = usePathname();
  // Computed server-side in the shell layout: can() reads the roles-editor
  // overrides from the server store; the client bundle's seed copy would
  // never see them.
  const items = navItems;
  const main = items.filter((it) => !it.section);
  const adminItems = items.filter((it) => it.section === 'admin');
  return (
    <nav aria-label="Dashboard" className="hidden w-60 shrink-0 lg:block">
      <div className="glass-wash sticky top-0 flex h-dvh flex-col gap-1 overflow-y-auto px-4 py-6">
        <div className="flex items-center justify-between px-3 pb-4">
          <p className="t-title3">CarePaws Staff</p>
          <BellLink unreadCount={unreadCount} />
        </div>
        <div className="flex items-center gap-2.5 px-3 pb-3">
          <Avatar src={user.photoUrl} name={user.name} size={38} decorative />
          <span className="min-w-0 flex-1">
            <RoleChip user={user} compact />
          </span>
        </div>
        {/* Phase B: global search, desktop shell — below the user chip.
            key={pathname} remounts on navigation, closing the dropdown. */}
        <div className="px-3 pb-2">
          <SearchBar key={pathname} entries={searchEntries} instanceId="desktop" />
        </div>
        {NAV_SECTIONS.map(({ key, heading }) => {
          const sectionItems = items.filter((it) => it.section === key);
          if (sectionItems.length === 0) return null;
          return (
            <div key={key}>
              <p className="t-caption px-3 pb-1 pt-4 uppercase tracking-wide">{heading}</p>
              {sectionItems.map((it) => (
                <NavLink key={it.href} item={it} pathname={pathname} vertical />
              ))}
            </div>
          );
        })}
        {main.map((it) => (
          <NavLink key={it.href} item={it} pathname={pathname} vertical />
        ))}
        {adminItems.length > 0 ? (
          <>
            <p className="t-caption px-3 pb-1 pt-4 uppercase tracking-wide">Admin</p>
            {adminItems.map((it) => (
              <NavLink key={it.href} item={it} pathname={pathname} vertical />
            ))}
          </>
        ) : null}
        <div className="mt-auto flex flex-col gap-1 px-0 pt-4">
          <UndoLastChangeButton />
          <SignOutButton />
          <div className="flex items-center justify-between px-3 pt-2">
            <span className="t-footnote">Appearance</span>
            <ThemeToggle />
          </div>
        </div>
      </div>
    </nav>
  );
}

export function TopBar({ user, unreadCount, searchEntries }: { user: DemoUser; unreadCount: number; searchEntries: SearchEntry[] }) {
  const pathname = usePathname();
  // Phase L: no ThemeToggle here — theme control lives in Settings →
  // Appearance only (locked decision). No signed-in chip either.
  // Phase B: second row holds global search on mobile so the brand /
  // chip / bell row is untouched. key={pathname} remounts on navigation,
  // closing the dropdown.
  return (
    <header className="glass-bar sticky top-0 z-40 lg:hidden">
      <div className="flex min-h-[56px] items-center justify-between gap-2 px-4 min-[480px]:px-5">
        <p className="t-headline shrink-0">CarePaws Staff</p>
        <div className="flex min-w-0 items-center gap-2">
          <RoleChip user={user} compact />
          <BellLink unreadCount={unreadCount} />
        </div>
      </div>
      <div className="px-4 pb-3 min-[480px]:px-5">
        <SearchBar key={pathname} entries={searchEntries} instanceId="mobile" />
      </div>
      <div className="px-4 pb-3 min-[480px]:px-5">
        <UndoLastChangeButton compact />
      </div>
    </header>
  );
}

export function BottomNav({ navItems }: { navItems: NavItem[] }) {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Dashboard"
      className="glass-bar hairline-t fixed inset-x-0 bottom-0 z-40 lg:hidden"
    >
      <div className="flex overflow-x-auto px-2 pb-[env(safe-area-inset-bottom)] [scrollbar-width:none]">
        {navItems.map((it) => (
          <NavLink key={it.href} item={it} pathname={pathname} />
        ))}
      </div>
    </nav>
  );
}
