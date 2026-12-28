'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon } from './ui/icons';
import { Avatar } from './ui';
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
  superAdmin: 'var(--title)',
  admin: 'var(--title)',
  vet: 'var(--title)',
  staffGroomer: 'var(--title)',
};

const ROLE_ICON = {
  superAdmin: 'shield',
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

export interface NavCounts {
  /** HTML #requestNavCount — unresolved booking requests visible to the role. */
  requests: number;
  /** HTML #triageNavCount — triage cases awaiting review. */
  triage: number;
  /** HTML #inboxNavCount — threads with a New badge. */
  inbox: number;
  /** HTML #taskNavCount — open My work items for the role. */
  tasks: number;
  /** HTML #noticeNavCount — unread notifications. */
  notifications: number;
}

const COUNT_BY_HREF: Record<string, { key: keyof NavCounts; label: (n: number) => string }> = {
  '/appointments': { key: 'requests', label: (n) => `${n} pending request${n === 1 ? '' : 's'}` },
  '/triage': { key: 'triage', label: (n) => `${n} awaiting review` },
  '/inbox': { key: 'inbox', label: (n) => `${n} unread` },
  '/my-work': { key: 'tasks', label: (n) => `${n} open` },
  '/notifications': { key: 'notifications', label: (n) => `${n} unread` },
};

/** HTML sidebar wording where the route label differs (mobile keeps the
 *  short HTML mobile-nav label, e.g. "Check-in"). */
const SIDEBAR_LABEL: Record<string, string> = {
  '/checkin': 'Check-in & waiting',
  '/my-work': 'My work',
};

function NavLink({
  item,
  pathname,
  vertical = false,
  count,
}: {
  item: NavItem;
  pathname: string;
  vertical?: boolean;
  count?: number;
}) {
  const active = isActive(pathname, item.href);
  if (vertical) {
    const countLabel =
      count !== undefined && count > 0
        ? (COUNT_BY_HREF[item.href]?.label(count) ?? `${count}`)
        : undefined;
    return (
      <Link
        href={item.href}
        aria-current={active ? 'page' : undefined}
        aria-label={
          countLabel ? `${SIDEBAR_LABEL[item.href] ?? item.label}, ${countLabel}` : undefined
        }
        title={SIDEBAR_LABEL[item.href] ?? item.label}
        className={`cp-nav-btn pressable${active ? ' active' : ''}`}
      >
        <Icon name={item.icon} size={20} />
        <span className="cp-nav-text min-w-0 truncate">
          {SIDEBAR_LABEL[item.href] ?? item.label}
        </span>
        {count !== undefined && count > 0 ? (
          <span className="cp-nav-count" aria-hidden="true">
            {count > 99 ? '99+' : count}
          </span>
        ) : null}
      </Link>
    );
  }
  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      className={`cp-mobile-btn pressable${active ? ' active' : ''}`}
    >
      <Icon name={item.icon} size={19} />
      <span>{item.label}</span>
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
      className="cp-icon-btn pressable"
    >
      <Icon name="bell" size={20} />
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
 * sticky header compact. Styled as the HTML topbar's .secondary
 * .global-undo button. */
export function UndoLastChangeButton({ compact = false }: { compact?: boolean }) {
  const { last, runLast } = useUndo();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!last && compact && !error) return null;
  return (
    <span className="cp-undo-wrap flex min-w-0 flex-col">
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
        className="secondary pressable min-w-0 shrink-0"
      >
        <Icon name="refresh" size={15} />
        <span className="min-w-0 truncate">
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

/** HTML .staff-mini sign-out: icon button at the sidebar foot. */
function SignOutButton() {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void signOut();
      }}
      aria-label="Sign out"
      title="Sign out"
      className="cp-signout pressable"
    >
      <Icon name="logout" size={17} />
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

export function SideNav({ user, counts, navItems }: { user: DemoUser; counts: NavCounts; navItems: NavItem[] }) {
  const pathname = usePathname();
  // Computed server-side in the shell layout: can() reads the roles-editor
  // overrides from the server store; the client bundle's seed copy would
  // never see them.
  const items = navItems;
  const main = items.filter((it) => !it.section);
  const adminItems = items.filter((it) => it.section === 'admin');
  const countFor = (it: NavItem) => {
    const entry = COUNT_BY_HREF[it.href];
    return entry ? counts[entry.key] : undefined;
  };
  return (
    <nav aria-label="Dashboard" className="hidden md:block">
      <div className="cp-sidebar">
        <div className="cp-clinic">
          <strong>CarePaws Veterinary Clinic</strong>
          <span>Mon–Sat · 9:00 AM–6:00 PM</span>
        </div>
        <div className="cp-side-nav">
          {NAV_SECTIONS.map(({ key, heading }) => {
            const sectionItems = items.filter((it) => it.section === key);
            if (sectionItems.length === 0) return null;
            return (
              <div key={key} className="cp-nav-group">
                <p className="cp-nav-label">{heading}</p>
                {sectionItems.map((it) => (
                  <NavLink key={it.href} item={it} pathname={pathname} vertical count={countFor(it)} />
                ))}
              </div>
            );
          })}
          {main.length > 0 ? (
            <div className="cp-nav-group">
              {main.map((it) => (
                <NavLink key={it.href} item={it} pathname={pathname} vertical count={countFor(it)} />
              ))}
            </div>
          ) : null}
          {adminItems.length > 0 ? (
            <div className="cp-nav-group">
              <p className="cp-nav-label">Administration</p>
              {adminItems.map((it) => (
                <NavLink key={it.href} item={it} pathname={pathname} vertical count={countFor(it)} />
              ))}
            </div>
          ) : null}
        </div>
        <div className="cp-staff-mini">
          <Avatar src={user.photoUrl} name={user.name} size={38} decorative />
          <span className="cp-staff-text min-w-0">
            <strong>{user.name}</strong>
            <span>{ACCESS_ROLE_LABEL[user.role]} · signed in</span>
          </span>
          <SignOutButton />
        </div>
      </div>
    </nav>
  );
}

/** Desktop topbar inside <main> — HTML .topbar: search (max 340px)
 *  + undo. The bell stays in .top-meta (no Notifications nav item in
 *  this build, so it is the only entry); theme lives in Settings.
 *  key={pathname} remounts search on navigation, closing the dropdown. */
export function DesktopTopBar({ unreadCount, searchEntries }: { unreadCount: number; searchEntries: SearchEntry[] }) {
  const pathname = usePathname();
  return (
    <header className="cp-topbar hidden md:flex">
      <div className="cp-search-wrap">
        <SearchBar key={pathname} entries={searchEntries} instanceId="desktop" />
      </div>
      <UndoLastChangeButton />
      <div className="cp-top-meta">
        <BellLink unreadCount={unreadCount} />
      </div>
    </header>
  );
}

export function TopBar({ user, unreadCount, searchEntries }: { user: DemoUser; unreadCount: number; searchEntries: SearchEntry[] }) {
  const pathname = usePathname();
  // Phase L: no ThemeToggle here — theme control lives in Settings →
  // Appearance only (locked decision).
  // Phase B: second row holds global search on mobile so the brand /
  // chip / bell row is untouched. key={pathname} remounts on navigation,
  // closing the dropdown.
  return (
    <header className="glass-bar sticky top-0 z-40 md:hidden">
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
    <nav aria-label="Dashboard" className="cp-mobile-nav md:hidden">
      <div className="cp-mobile-nav-row">
        {navItems.map((it) => (
          <NavLink key={it.href} item={it} pathname={pathname} />
        ))}
      </div>
    </nav>
  );
}
