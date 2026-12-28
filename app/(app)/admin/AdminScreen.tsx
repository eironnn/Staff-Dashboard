'use client';

import Link from 'next/link';
import { Avatar, StatStrip } from '@/components/ui';
import { Icon, type IconName } from '@/components/ui/icons';
import { ACCESS_ROLE_LABEL, canManageTeamMember, type AccessRole } from '@/lib/access';
import {
  LEAVE_KIND_LABEL,
  ROLE_LABEL,
  formatDate,
  type AuditEntry,
  type Branch,
  type LeaveRequest,
  type TeamMember,
} from '@/lib/data';
import {
  BADGE,
  BADGE_TONE,
  BTN_PRIMARY,
  BTN_SECONDARY,
  CARD_PAD,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  LINK_BTN,
  MINI_ROW,
  MINI_SUB,
  MINI_TITLE,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
  SNAPSHOT,
  type BadgeTone,
} from '@/components/ui/html';

// Admin home — exact-HTML view-admin: hero, 4 .stat cards,
// .admin-overview (protected Super Admin/Admin accounts / Role policies /
// Team access beside Clinic controls shortcuts / Data export /
// Branches / Activity log / Leave & shift swaps). Editing lives
// on the subpages; rows here link to them.
function Head({
  title,
  sub,
  trailing,
}: {
  title: string;
  sub: string;
  trailing?: React.ReactNode;
}) {
  return (
    <div className={SECTION_HEAD}>
      <div>
        <h2 className={SECTION_TITLE}>{title}</h2>
        <p className={SECTION_SUB}>{sub}</p>
      </div>
      {trailing}
    </div>
  );
}

function Pill({ tone, label }: { tone: BadgeTone; label: string }) {
  return (
    <span className={`${BADGE} ${BADGE_TONE[tone]} shrink-0`}>
      <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
      {label}
    </span>
  );
}

const SHORTCUTS: { href: string; icon: IconName; title: string; sub: string }[] = [
  { href: '/announcements', icon: 'send', title: 'Announcements', sub: 'Prepare customer updates' },
  { href: '/settings', icon: 'settings', title: 'Clinic settings', sub: 'Update profile and defaults' },
  { href: '/availability', icon: 'clock', title: 'Availability', sub: 'Edit any team member’s hours' },
  { href: '/analytics', icon: 'sparkle', title: 'Analytics', sub: 'Review clinic performance' },
  { href: '/inventory', icon: 'cart', title: 'Inventory', sub: 'Manage products and stock' },
  { href: '/admin/services', icon: 'clipboard', title: 'Services', sub: 'Edit the bookable catalog and prices' },
  { href: '/orders', icon: 'bag', title: 'Orders', sub: 'Oversee pickups and refunds' },
];

const POLICIES: {
  title: string;
  tone: BadgeTone;
  badge: string;
  items: [boolean, string][];
}[] = [
  {
    title: 'Doctor',
    tone: 'green',
    badge: 'Clinical + operations',
    items: [
      [true, 'Confirm clinical bookings and review triage'],
      [true, 'Manage inbox, orders, inventory, and reminders'],
      [true, 'Use grooming booking and follow-up tools'],
      [true, 'Prepare customer announcements'],
      [true, 'View clinic analytics'],
      [true, 'Edit own availability directly'],
      [false, 'Edit another person’s hours'],
    ],
  },
  {
    title: 'Staff & Groomer',
    tone: 'blue',
    badge: 'Operations + service',
    items: [
      [true, 'Manage inbox, orders, inventory, and reminders'],
      [true, 'Confirm, decline, or reschedule own grooming bookings'],
      [true, 'Send grooming reminders'],
      [true, 'Prepare customer announcements'],
      [true, 'Edit own availability directly'],
      [false, 'Review clinical triage'],
      [false, 'View clinic analytics'],
    ],
  },
];

export default function AdminScreen({
  initialTeam,
  initialWeekCount,
  initialLeave,
  initialBranches,
  initialAudit,
  adminName,
  adminPhotoUrl,
  superAdminName,
  superAdminPhotoUrl,
  actorRole = 'admin',
}: {
  initialTeam: TeamMember[];
  initialAnnouncements?: unknown[];
  initialWeekCount: number;
  initialLeave: LeaveRequest[];
  initialBranches: Branch[];
  initialAudit?: AuditEntry[];
  adminName?: string;
  adminPhotoUrl?: string;
  superAdminName?: string;
  superAdminPhotoUrl?: string;
  actorRole?: AccessRole;
}) {
  const team = [...initialTeam].sort((a, b) => {
    const rank = (m: TeamMember) =>
      m.accessRole === 'superAdmin' ? 0 : m.accessRole === 'admin' ? 1 : 2;
    return rank(a) - rank(b);
  });
  // Clinical pool only — protected oversight rows are not team members
  // for counts/assignment purposes.
  const active = team.filter(
    (m) =>
      m.status === 'active' &&
      m.accessRole !== 'superAdmin' &&
      m.accessRole !== 'admin',
  );
  const doctors = active.filter((m) => m.role === 'vet').length;
  const staff = active.length - doctors;
  const pendingLeave = initialLeave.filter((r) => r.status === 'pending');
  const audit = (initialAudit ?? []).slice(0, 4);
  const name = adminName ?? 'Joanne';
  const superName = superAdminName ?? 'Super Admin';

  return (
    <div>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Admin</h1>
          <p className={HERO_SUB}>
            Manage clinic access, roles, and the controls that shape daily work.
          </p>
        </div>
        <span className={SNAPSHOT}>Super Admin + 1 protected admin</span>
      </div>

      <StatStrip
        stats={[
          {
            value: '2',
            label: 'Protected accounts',
            hint: `Super Admin · ${name} (Admin)`,
          },
          {
            value: String(active.length),
            label: 'Active team members',
            hint: `${doctors} doctor · ${staff} staff & groomer`,
          },
          { value: '2', label: 'Role policies', hint: 'Doctor and staff & groomer' },
          { value: String(initialWeekCount), label: 'Recent changes', hint: 'Most recent first' },
        ]}
      />

      <div className="grid items-start gap-[17px] min-[1121px]:grid-cols-[minmax(0,1.25fr)_minmax(300px,.75fr)]">
        <div className="grid gap-[17px]">
          <article className={CARD_PAD}>
            <Head
              title="Protected accounts"
              sub="The Super Admin sits above the single Admin."
              trailing={<Pill tone="green" label="Protected" />}
            />
            <div className="grid gap-[10px]">
              <div className="grid grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-[11px] rounded-[14px] bg-[image:var(--grad-tint)] p-[13px]">
                <Avatar src={superAdminPhotoUrl} name={superName} size={44} decorative />
                <div className="min-w-0">
                  <strong className="block text-[12px] font-[700] leading-[1.35] text-[var(--title)]">
                    {superName}
                  </strong>
                  <p className="mb-0 mt-[2px] text-[9px] leading-[1.4] text-[var(--muted)]">
                    Super Admin · full dashboard access
                  </p>
                </div>
                <Pill tone="blue" label="Cannot deactivate" />
              </div>
              <div className="grid grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-[11px] rounded-[14px] bg-[image:var(--grad-tint)] p-[13px]">
                <Avatar src={adminPhotoUrl} name={name} size={44} decorative />
                <div className="min-w-0">
                  <strong className="block text-[12px] font-[700] leading-[1.35] text-[var(--title)]">
                    {name}
                  </strong>
                  <p className="mb-0 mt-[2px] text-[9px] leading-[1.4] text-[var(--muted)]">
                    Admin · full dashboard access
                  </p>
                </div>
                {actorRole === 'superAdmin' ? (
                  <Link
                    href="/admin/team"
                    className={BTN_SECONDARY}
                    aria-label={`Manage access for ${name}`}
                  >
                    Manage
                  </Link>
                ) : (
                  <Pill tone="blue" label="Cannot deactivate" />
                )}
              </div>
            </div>
            <p className="mb-0 mt-3 rounded-[11px] bg-[var(--blue-bg)] px-3 py-[11px] text-[10px] leading-[1.45] text-[var(--blue)]">
              Neither role can be transferred or assigned to another team member. The Super Admin
              account is protected from everyone; the single Admin account can be deactivated or
              reactivated only by the Super Admin.
            </p>
          </article>

          <article className={CARD_PAD}>
            <Head
              title="Role policies"
              sub="Two team roles: doctors include every staff tool, while staff and grooming access are combined."
              trailing={
                <Link href="/admin/roles" className={LINK_BTN}>
                  Edit policies
                </Link>
              }
            />
            <div className="grid gap-[10px] min-[621px]:grid-cols-2">
              {POLICIES.map((policy) => (
                <section
                  key={policy.title}
                  className="rounded-[14px] border border-[var(--line)] bg-[var(--raised)] p-[15px]"
                >
                  <h3 className="m-0 flex items-center justify-between gap-2 text-[15px] font-[700] leading-[1.25] text-[var(--title)]">
                    {policy.title}
                    <Pill tone={policy.tone} label={policy.badge} />
                  </h3>
                  <div className="mt-3 grid gap-2">
                    {policy.items.map(([allowed, text]) => (
                      <div
                        key={text}
                        className={`grid grid-cols-[18px_minmax(0,1fr)] items-start gap-[7px] text-[10px] leading-[1.45] ${allowed ? 'text-[var(--text)]' : 'text-[var(--muted)]'}`}
                      >
                        <span
                          className="mt-px"
                          style={{ color: allowed ? 'var(--green)' : 'var(--taupe)' }}
                          aria-hidden="true"
                        >
                          <Icon name={allowed ? 'check' : 'close'} size={16} strokeWidth={2.2} />
                        </span>
                        <span>
                          <span className="sr-only">{allowed ? 'Allowed: ' : 'Not allowed: '}</span>
                          {text}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </article>

          <article className={CARD_PAD}>
            <Head
              title="Team access"
              sub="Add a team member, change a role, or pause access."
              trailing={
                <Link href="/admin/team" className={BTN_PRIMARY}>
                  Add team member
                </Link>
              }
            />
            <div>
              {team.map((m) => (
                <div
                  key={m.id}
                  className="grid grid-cols-[38px_minmax(0,1fr)_auto] items-center gap-3 border-b border-[var(--line)] py-[13px] last:border-b-0"
                >
                  <Avatar src={m.photoUrl} name={m.name} initials={m.initials} size={38} decorative />
                  <div className="min-w-0">
                    <strong className="block truncate text-[11px] font-[700] leading-[1.35] text-[var(--title)]">
                      {m.name}
                    </strong>
                    <span className="mt-[2px] block text-[9px] leading-[1.4] text-[var(--muted)]">
                      {m.status === 'active'
                        ? 'Active'
                        : m.status === 'invited'
                          ? 'Invited'
                          : 'Deactivated'}{' '}
                      ·{' '}
                      {m.accessRole === 'superAdmin' || m.accessRole === 'admin'
                        ? ACCESS_ROLE_LABEL[m.accessRole]
                        : ROLE_LABEL[m.role]}
                    </span>
                  </div>
                  {m.accessRole === 'superAdmin' ? (
                    <Pill tone="blue" label="Protected" />
                  ) : canManageTeamMember(actorRole, m.accessRole) ? (
                    <Link
                      href="/admin/team"
                      className={BTN_SECONDARY}
                      aria-label={`Manage access for ${m.name}`}
                    >
                      Manage
                    </Link>
                  ) : (
                    <Pill tone="blue" label="Super Admin only" />
                  )}
                </div>
              ))}
              {team.length === 0 ? (
                <p className={SECTION_SUB}>No team members yet.</p>
              ) : null}
            </div>
          </article>
        </div>

        <div className="grid gap-[17px]">
          <article className={CARD_PAD}>
            <Head title="Clinic controls" sub="Go straight to the areas reserved for oversight." />
            <div className="grid gap-[9px] min-[621px]:grid-cols-2">
              {SHORTCUTS.map((s) => (
                <Link
                  key={s.href}
                  href={s.href}
                  aria-label={s.title}
                  className="block min-h-[92px] rounded-[14px] border border-[var(--line)] bg-[var(--raised)] p-[14px] text-left transition-[border-color,transform] duration-150 hover:border-[var(--taupe)] active:scale-[.99]"
                >
                  <span className="text-[var(--brand)]" aria-hidden="true">
                    <Icon name={s.icon} size={18} />
                  </span>
                  <strong className="mt-3 block text-[11px] font-[700] leading-[1.35] text-[var(--title)]">
                    {s.title}
                  </strong>
                  <span className="mt-[3px] block text-[9px] leading-[1.4] text-[var(--muted)]">
                    {s.sub}
                  </span>
                </Link>
              ))}
            </div>
          </article>

          <article className={CARD_PAD}>
            <Head title="Data export" sub="Download CSV files for accounting and records." />
            <div className="flex flex-wrap gap-[7px]">
              {['Clients CSV', 'Revenue CSV', 'Inventory CSV'].map((label) => (
                <Link key={label} href="/admin/exports" className={BTN_SECONDARY}>
                  <Icon name="download" size={18} />
                  {label}
                </Link>
              ))}
            </div>
            <p className="mb-0 mt-3 text-[10px] leading-[1.45] text-[var(--muted)]">
              Exports use the latest clinic data, including today&apos;s stock changes.
            </p>
          </article>

          <article className={CARD_PAD}>
            <Head
              title="Branches"
              sub="CarePaws locations on this account."
              trailing={
                <Link href="/admin/branches" className={LINK_BTN}>
                  Edit branches
                </Link>
              }
            />
            <div>
              {initialBranches.map((b, i) => (
                <div key={b.id} className={MINI_ROW}>
                  <div className="min-w-0">
                    <strong className={MINI_TITLE}>
                      {b.name} · {b.address}
                    </strong>
                    <span className={MINI_SUB}>
                      {i === 0
                        ? 'Every workspace in this dashboard points here'
                        : `${b.phone} · ${b.hours}`}
                    </span>
                  </div>
                  <Pill tone={i === 0 ? 'green' : 'amber'} label={i === 0 ? 'Active branch' : 'Opening soon'} />
                </div>
              ))}
              {initialBranches.length === 0 ? (
                <p className={SECTION_SUB}>No branches on file.</p>
              ) : null}
            </div>
          </article>

          <article className={CARD_PAD}>
            <Head
              title="Activity log"
              sub="Recent access and policy changes."
              trailing={
                <Link href="/admin/activity" className={LINK_BTN}>
                  View all
                </Link>
              }
            />
            <div>
              {audit.map((e) => (
                <div
                  key={e.id}
                  className="grid grid-cols-[8px_minmax(0,1fr)] items-start gap-[10px] border-b border-[var(--line)] py-[11px] last:border-b-0 min-[621px]:grid-cols-[8px_minmax(0,1fr)_auto]"
                >
                  <i className="mt-[5px] h-2 w-2 rounded-full bg-[var(--brand)]" aria-hidden="true" />
                  <div className="min-w-0">
                    <strong className="block text-[10px] font-[700] leading-[1.35] text-[var(--title)] [overflow-wrap:anywhere]">
                      {e.action}
                    </strong>
                    <span className="mt-[2px] block text-[9px] leading-[1.4] text-[var(--muted)] [overflow-wrap:anywhere]">
                      {e.actor} · {e.target}
                      {e.detail ? ` — ${e.detail}` : ''}
                    </span>
                  </div>
                  <time className="col-start-2 whitespace-nowrap text-[9px] text-[var(--taupe)] min-[621px]:col-start-auto">
                    {formatDate(e.at)}
                  </time>
                </div>
              ))}
              {audit.length === 0 ? (
                <p className={SECTION_SUB}>No recent changes.</p>
              ) : null}
            </div>
          </article>

          <article className={CARD_PAD}>
            <Head title="Leave & shift swaps" sub="Requests waiting for your decision." />
            <div>
              {pendingLeave.map((r) => (
                <div key={r.id} className={MINI_ROW}>
                  <div className="min-w-0">
                    <strong className={MINI_TITLE}>
                      {r.memberName} · {LEAVE_KIND_LABEL[r.kind]}
                    </strong>
                    <span className={MINI_SUB}>
                      {formatDate(r.startDate)}
                      {r.endDate !== r.startDate ? ` – ${formatDate(r.endDate)}` : ''} · {r.reason}
                    </span>
                  </div>
                  <span className="flex items-center gap-1.5">
                    <Link href="/admin/leave" className={BTN_PRIMARY} aria-label={`Approve ${r.memberName}'s request`}>
                      Approve
                    </Link>
                    <Link
                      href="/admin/leave"
                      className="inline-flex min-h-[44px] items-center justify-center gap-[7px] rounded-[11px] border border-[color-mix(in_srgb,var(--red)_35%,var(--line))] bg-transparent px-[15px] text-[12px] font-[800] text-[var(--red)] transition-[background,transform] duration-150 hover:bg-[var(--red-bg)] active:scale-[.98]"
                      aria-label={`Deny ${r.memberName}'s request`}
                    >
                      Deny
                    </Link>
                  </span>
                </div>
              ))}
              {pendingLeave.length === 0 ? (
                <p className={SECTION_SUB}>No requests waiting.</p>
              ) : null}
            </div>
          </article>
        </div>
      </div>
    </div>
  );
}
