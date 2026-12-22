'use client';

import { useState } from 'react';
import {
  ROLE_LABEL,
  type StaffRole,
  type TeamMember,
  type Thread,
} from '@/lib/data';
import {
  assignThread,
  deactivateStaffMember,
  getAssignedThreads,
  inviteStaffMember,
  reactivateStaffMember,
  revokeInvite,
  updateStaffClinicalRole,
} from '@/lib/actions';
import { ACCESS_ROLE_LABEL } from '@/lib/access';
import type { ClinicalRole } from '@/lib/data';
import {
  DataRow,
  PrimaryButton,
  RowList,
  SecondaryButton,
  SectionHeader,
  SoftCard,
  Avatar,
} from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';

// /admin/team — invite, deactivate/reactivate, change clinical role.
// The single admin (Joanne) has no TeamMember row and never appears here.
//
// Client screen: the roster is read per request on the server (see page.tsx)
// so invites/deactivations stay visible across reloads and in other pages;
// this page's own mutations still apply via the actions' return values.
export interface TeamScreenProps {
  initialMembers: TeamMember[];
}

const STATUS_STYLE: Record<
  TeamMember['status'],
  { label: string; color: string }
> = {
  active: { label: 'Active', color: 'var(--success)' },
  invited: { label: 'Invited', color: 'var(--warning)' },
  deactivated: { label: 'Deactivated', color: 'var(--text-secondary)' },
};

function StatusBadge({ status }: { status: TeamMember['status'] }) {
  const s = STATUS_STYLE[status];
  return (
    <span
      className="inline-flex shrink-0 items-center rounded-full px-3 py-1 text-[13px] font-semibold"
      style={{ color: s.color, border: `1.5px solid ${s.color}` }}
    >
      {s.label}
    </span>
  );
}

const CLINICAL_ROLES: StaffRole[] = ['vet', 'vetAssistant', 'groomer'];
const INVITE_ROLES: ClinicalRole[] = ['vet', 'staffGroomer'];

const inputStyle = { background: 'var(--field-bg)', borderRadius: 12 } as const;

interface Toast {
  message: string;
  undo: () => Promise<void>;
}

function DeactivateConfirm({
  member,
  assigned,
  loadingAssigned,
  others,
  busy,
  onCancel,
  onConfirm,
}: {
  member: TeamMember;
  assigned: Thread[];
  loadingAssigned: boolean;
  others: TeamMember[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: (assigned: Thread[], reassign: Record<string, string>) => void;
}) {
  const [reassign, setReassign] = useState<Record<string, string>>({});
  const needsChoice = assigned.some((t) => !reassign[t.id]);
  const noTarget = assigned.length > 0 && others.length === 0;

  return (
    <div
      className="mx-4 mb-3 rounded-2xl p-4"
      style={{ background: 'var(--field-bg)' }}
      role="alertdialog"
      aria-label={`Deactivate ${member.name}?`}
    >
      <p className="t-headline">Deactivate {member.name}?</p>
      <p className="t-footnote pt-1" style={{ color: 'var(--ink-soft)' }}>
        They lose dashboard access and disappear from inbox assignees and
        availability. You can reactivate them later.
      </p>
      {loadingAssigned ? (
        <p className="t-footnote pt-3" style={{ color: 'var(--ink-soft)' }}>
          Checking assigned inbox threads…
        </p>
      ) : assigned.length > 0 ? (
        <div className="pt-3">
          <p className="t-footnote-emph pb-2">
            {assigned.length} inbox thread{assigned.length === 1 ? '' : 's'}{' '}
            still assigned — reassign first:
          </p>
          {noTarget ? (
            <p
              role="alert"
              className="t-footnote pb-2"
              style={{ color: 'var(--destructive)' }}
            >
              No other active team members to reassign to. Reactivate someone
              first.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {assigned.map((t) => (
                <div key={t.id} className="flex items-center gap-2">
                  <span className="t-body min-w-0 flex-1 truncate">{t.title}</span>
                  <label className="t-caption shrink-0" htmlFor={`reassign-${t.id}`}>
                    Reassign to
                  </label>
                  <select
                    id={`reassign-${t.id}`}
                    value={reassign[t.id] ?? ''}
                    onChange={(e) =>
                      setReassign((r) => ({ ...r, [t.id]: e.target.value }))
                    }
                    className="t-body min-h-[44px] max-w-[160px] px-2 outline-none"
                    style={inputStyle}
                  >
                    <option value="">Choose…</option>
                    {others.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2 pt-3">
        <PrimaryButton
          destructive
          compact
          label={assigned.length > 0 ? 'Reassign & deactivate' : 'Deactivate'}
          disabled={busy || loadingAssigned || needsChoice || noTarget}
          onClick={() => onConfirm(assigned, reassign)}
        />
        <SecondaryButton compact label="Cancel" onClick={onCancel} />
      </div>
    </div>
  );
}

export default function TeamScreen({ initialMembers }: TeamScreenProps) {
  const [members, setMembers] = useState<TeamMember[]>(initialMembers);
  // Fresh server props on navigation / revalidation replace local state
  // (own mutations already match server truth via return values).
  // Render-phase adjustment (React's documented prop-change pattern):
  // an effect-based sync trips the set-state-in-effect lint rule.
  const [prevMembers, setPrevMembers] = useState(initialMembers);
  if (prevMembers !== initialMembers) {
    setPrevMembers(initialMembers);
    setMembers(initialMembers);
  }
  const [toast, setToast] = useState<Toast | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [assignedFor, setAssignedFor] = useState<{
    id: string;
    threads: Thread[];
  } | null>(null);
  const [loadingAssigned, setLoadingAssigned] = useState(false);

  // Invite form state.
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<ClinicalRole>('staffGroomer');

  function fail(e: unknown) {
    setError(e instanceof Error ? e.message : 'Something went wrong.');
  }

  async function doInvite() {
    setBusy(true);
    setError(null);
    try {
      const created = await inviteStaffMember({
        name,
        email,
        accessRole: inviteRole,
      });
      setMembers((ms) => [...ms, created]);
      setName('');
      setEmail('');
      setToast({
        message: `Invite sent to ${created.name}.`,
        undo: async () => {
          await revokeInvite(created.id);
          setMembers((ms) => ms.filter((m) => m.id !== created.id));
        },
      });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function openDeactivate(member: TeamMember) {
    setError(null);
    setConfirmId(member.id);
    setAssignedFor(null);
    setLoadingAssigned(true);
    try {
      const threads = await getAssignedThreads(member.id);
      setAssignedFor({ id: member.id, threads });
    } catch (e) {
      fail(e);
    } finally {
      setLoadingAssigned(false);
    }
  }

  async function doDeactivate(
    member: TeamMember,
    assigned: Thread[],
    reassign: Record<string, string>,
  ) {
    setBusy(true);
    setError(null);
    try {
      for (const t of assigned) {
        const to = reassign[t.id];
        if (to) await assignThread(t.id, to);
      }
      await deactivateStaffMember(member.id);
      setMembers((ms) =>
        ms.map((m) =>
          m.id === member.id ? { ...m, status: 'deactivated' as const } : m,
        ),
      );
      setConfirmId(null);
      setAssignedFor(null);
      setToast({
        message: `${member.name} deactivated.`,
        undo: async () => {
          await reactivateStaffMember(member.id);
          setMembers((ms) =>
            ms.map((m) =>
              m.id === member.id ? { ...m, status: 'active' as const } : m,
            ),
          );
        },
      });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function doReactivate(member: TeamMember) {
    setBusy(true);
    setError(null);
    try {
      await reactivateStaffMember(member.id);
      setMembers((ms) =>
        ms.map((m) =>
          m.id === member.id ? { ...m, status: 'active' as const } : m,
        ),
      );
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function doRoleChange(member: TeamMember, role: StaffRole) {
    if (role === member.role) return;
    const prev = member.role;
    setError(null);
    try {
      await updateStaffClinicalRole(member.id, role);
      setMembers((ms) =>
        ms.map((m) => (m.id === member.id ? { ...m, role } : m)),
      );
      setToast({
        message: `${member.name} is now ${ROLE_LABEL[role]}.`,
        undo: async () => {
          await updateStaffClinicalRole(member.id, prev);
          setMembers((ms) =>
            ms.map((m) => (m.id === member.id ? { ...m, role: prev } : m)),
          );
        },
      });
    } catch (e) {
      fail(e);
    }
  }

  async function undoToast() {
    const t = toast;
    setToast(null);
    if (!t) return;
    try {
      await t.undo();
    } catch (e) {
      fail(e);
    }
  }

  return (
    <>
      <h1 className="t-large-title pb-1 pt-6">Team management</h1>
      <p className="t-footnote pb-2" style={{ color: 'var(--ink-soft)' }}>
        Invite, deactivate, and change clinical roles. Joanne is the single
        admin — the admin role cannot be granted or transferred.
      </p>

      <SectionHeader title="Invite a team member" icon="mail" />
      <SoftCard>
        <div className="flex flex-col gap-3">
          <div>
            <label className="t-footnote pb-1 block" htmlFor="inv-name">
              Full name
            </label>
            <input
              id="inv-name"
              type="text"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="t-body min-h-[48px] w-full px-3 outline-none"
              style={inputStyle}
            />
          </div>
          <div>
            <label className="t-footnote pb-1 block" htmlFor="inv-email">
              Email
            </label>
            <input
              id="inv-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="t-body min-h-[48px] w-full px-3 outline-none"
              style={inputStyle}
            />
          </div>
          <div>
            <label className="t-footnote pb-1 block" htmlFor="inv-role">
              Role
            </label>
            <select
              id="inv-role"
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as ClinicalRole)}
              className="t-body min-h-[48px] w-full px-3 outline-none"
              style={inputStyle}
            >
              {INVITE_ROLES.map((r) => (
                <option key={r} value={r}>
                  {ACCESS_ROLE_LABEL[r]}
                </option>
              ))}
            </select>
          </div>
          {error ? (
            <p role="alert" className="t-footnote" style={{ color: 'var(--destructive)' }}>
              {error}
            </p>
          ) : null}
          <div>
            <PrimaryButton
              label="Send invite"
              icon="send"
              compact
              disabled={busy}
              onClick={doInvite}
            />
          </div>
          <p className="t-caption">
            Invited members appear below as Invited until they join. The admin
            role is never offered here.
          </p>
        </div>
      </SoftCard>

      <SectionHeader
        title={`Team (${members.length})`}
        icon="person"
      />
      <RowList>
        {members.map((m) => {
          const others = members.filter(
            (o) => o.id !== m.id && o.status === 'active',
          );
          const assigned =
            confirmId === m.id && assignedFor?.id === m.id
              ? assignedFor.threads
              : [];
          return (
            <div key={m.id}>
              <DataRow
                leading={<Avatar src={m.photoUrl} name={m.name} initials={m.initials} size={40} decorative />}
                title={m.name}
                subtitle={`${ROLE_LABEL[m.role]}${m.loginEmail ? ` · ${m.loginEmail}` : ''}`}
                trailing={<StatusBadge status={m.status} />}
                wrapTitle
              />
              <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
                <label className="t-footnote" htmlFor={`role-${m.id}`}>
                  Clinical role
                </label>
                <select
                  id={`role-${m.id}`}
                  value={m.role}
                  onChange={(e) => doRoleChange(m, e.target.value as StaffRole)}
                  className="t-body min-h-[44px] px-3 outline-none"
                  style={inputStyle}
                  aria-label={`Change clinical role for ${m.name}`}
                >
                  {CLINICAL_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABEL[r]}
                    </option>
                  ))}
                </select>
                {m.status === 'deactivated' ? (
                  <SecondaryButton
                    compact
                    label="Reactivate"
                    icon="refresh"
                    disabled={busy}
                    onClick={() => doReactivate(m)}
                  />
                ) : (
                  <SecondaryButton
                    compact
                    label="Deactivate"
                    disabled={busy}
                    onClick={() => openDeactivate(m)}
                  />
                )}
              </div>
              {confirmId === m.id ? (
                <DeactivateConfirm
                  member={m}
                  assigned={assigned}
                  loadingAssigned={loadingAssigned}
                  others={others}
                  busy={busy}
                  onCancel={() => {
                    setConfirmId(null);
                    setAssignedFor(null);
                  }}
                  onConfirm={(assignedThreads, reassign) =>
                    doDeactivate(m, assignedThreads, reassign)
                  }
                />
              ) : null}
            </div>
          );
        })}
      </RowList>
      <p className="t-caption pt-4">
        Deactivated members are hidden from inbox assignees and availability.
        Deactivation is blocked while inbox threads are assigned to the member.
      </p>

      {toast ? (
        <UndoToast
          message={toast.message}
          onUndo={undoToast}
          onDone={() => setToast(null)}
        />
      ) : null}
    </>
  );
}
