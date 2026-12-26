'use client';

import { useState } from 'react';
import Link from 'next/link';
import { SectionHeader, StatStrip } from '@/components/ui';
import { Icon, type IconName } from '@/components/ui/icons';
import {
  type Announcement,
  type Branch,
  type LeaveRequest,
  type TeamMember,
} from '@/lib/data';
import { HERO_TITLE } from '@/components/ui/html';

// Admin home (Phase G): overview cards linking to each admin section with
// live counts. The counts derive from data mutated on other pages (team
// invites, announcements, audit log), so they are read per request on the
// server (see page.tsx). The admin layout already gates non-admin roles.

interface AdminSection {
  href: string;
  icon: IconName;
  title: string;
  desc: string;
  count?: string;
}

const SECTIONS: AdminSection[] = [
  {
    href: '/admin/team',
    icon: 'person',
    title: 'Team management',
    desc: 'Invite, deactivate, and change clinical roles.',
  },
  {
    href: '/admin/roles',
    icon: 'shield',
    title: 'Roles & permissions',
    desc: 'Edit what Doctor and Staff & Groomer can do.',
  },
  {
    href: '/admin/activity',
    icon: 'clock',
    title: 'Activity log',
    desc: 'Who did what, and when.',
  },
  {
    href: '/announcements',
    icon: 'send',
    title: 'Announcements',
    desc: 'Compose and send messages to app users.',
  },
  {
    href: '/admin/leave',
    icon: 'calendar',
    title: 'Leave & shift swaps',
    desc: 'Approve or decline time-off and shift-swap requests.',
  },
  {
    href: '/admin/exports',
    icon: 'download',
    title: 'Data exports',
    desc: 'Download clients, revenue, and inventory as CSV.',
  },
  {
    href: '/admin/branches',
    icon: 'pin',
    title: 'Branches',
    desc: 'Clinic locations — edit phone and hours.',
  },
  {
    href: '/settings',
    icon: 'settings',
    title: 'Clinic settings',
    desc: 'Clinic profile, booking prefs, access & roles.',
  },
];

export default function AdminScreen({
  initialTeam,
  initialAnnouncements,
  initialWeekCount,
  initialLeave,
  initialBranches,
}: {
  initialTeam: TeamMember[];
  initialAnnouncements: Announcement[];
  initialWeekCount: number;
  initialLeave: LeaveRequest[];
  initialBranches: Branch[];
}) {
  const [team] = useState<TeamMember[]>(initialTeam);
  const [announcements] = useState<Announcement[]>(initialAnnouncements);
  const [weekCount] = useState<number>(initialWeekCount);
  const [leave] = useState<LeaveRequest[]>(initialLeave);
  const [branches] = useState<Branch[]>(initialBranches);

  const pendingInvites = team.filter((m) => m.status === 'invited').length;
  const pendingLeave = leave.filter((r) => r.status === 'pending').length;

  const counts: Record<string, string> = {
    '/admin/team':
      pendingInvites > 0
        ? `${team.length} members · ${pendingInvites} invite pending`
        : `${team.length} members`,
    '/admin/activity': `${weekCount} this week`,
    '/announcements': `${announcements.length} total`,
    '/admin/leave':
      pendingLeave > 0
        ? `${pendingLeave} pending`
        : 'None pending',
    '/admin/branches': `${branches.length} branches`,
  };

  return (
    <div>
      <h1 className={`${HERO_TITLE} pt-6`}>Admin</h1>
      <p className="mb-6 mt-[9px] text-[15px] leading-[1.45] text-[var(--muted)]">
        Manage the website — team, permissions, and activity. Signed in as
        Joanne, the single admin.
      </p>

      <StatStrip
        stats={[
          { icon: 'person', value: String(team.length), label: 'Team members' },
          {
            icon: 'mail',
            value: String(pendingInvites),
            label: 'Pending invites',
          },
          {
            icon: 'send',
            value: String(announcements.length),
            label: 'Announcements',
          },
          {
            icon: 'clock',
            value: String(weekCount),
            label: 'Activity this week',
          },
        ]}
      />

      <SectionHeader title="Workspace" />
      <div className="grid gap-[9px] sm:grid-cols-2">
        {SECTIONS.map((s) => (
          <Link
            key={s.href}
            href={s.href}
            aria-label={s.title}
            className="pressable block"
          >
            <div className="h-full min-h-[92px] rounded-[14px] border border-[var(--line)] bg-[var(--raised)] p-[14px]">
              <div className="flex items-center gap-3">
                <span className="shrink-0" style={{ color: 'var(--brand)' }} aria-hidden="true">
                  <Icon name={s.icon} size={18} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="mt-1 block text-[12px] font-[800] text-[var(--title)]">{s.title}</span>
                  <span className="mt-[3px] block text-[10px] leading-[1.45] text-[var(--muted)]">
                    {s.desc}
                  </span>
                  {counts[s.href] ? (
                    <span className="mt-1 block text-[10px] font-[800] text-[var(--brand-strong)]">
                      {counts[s.href]}
                    </span>
                  ) : null}
                </span>
                <span style={{ color: 'var(--taupe)' }} aria-hidden="true">
                  <Icon name="chevronRight" size={18} strokeWidth={2.2} />
                </span>
              </div>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
