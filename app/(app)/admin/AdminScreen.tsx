'use client';

import { useState } from 'react';
import Link from 'next/link';
import { SectionHeader, SoftCard, StatStrip } from '@/components/ui';
import { Icon, type IconName } from '@/components/ui/icons';
import {
  type Announcement,
  type Branch,
  type LeaveRequest,
  type TeamMember,
} from '@/lib/data';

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
    <div className="pt-6">
      <h1 className="t-large-title pb-1">Admin</h1>
      <p className="t-footnote pb-3" style={{ color: 'var(--ink-soft)' }}>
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
      <div className="grid gap-3 sm:grid-cols-2">
        {SECTIONS.map((s) => (
          <Link
            key={s.href}
            href={s.href}
            aria-label={s.title}
            className="pressable block"
          >
            <SoftCard className="h-full">
              <div className="flex items-center gap-3">
                <span
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px]"
                  style={{
                    background: 'var(--chip-bg)',
                    color: 'var(--terracotta-deep)',
                  }}
                  aria-hidden="true"
                >
                  <Icon name={s.icon} size={22} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="t-headline block">{s.title}</span>
                  <span
                    className="t-footnote mt-0.5 block"
                    style={{ color: 'var(--ink-soft)' }}
                  >
                    {s.desc}
                  </span>
                  {counts[s.href] ? (
                    <span
                      className="t-caption mt-1 block font-semibold"
                      style={{ color: 'var(--terracotta-text)' }}
                    >
                      {counts[s.href]}
                    </span>
                  ) : null}
                </span>
                <span style={{ color: 'var(--taupe)' }} aria-hidden="true">
                  <Icon name="chevronRight" size={18} strokeWidth={2.2} />
                </span>
              </div>
            </SoftCard>
          </Link>
        ))}
      </div>
    </div>
  );
}
