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
  resendInvite,
  revokeInvite,
  updateStaffClinicalRole,
} from '@/lib/actions';
import {
  ACCESS_ROLE_LABEL,
  canManageTeamMember,
  type AccessRole,
} from '@/lib/access';
import type { ClinicalRole } from '@/lib/data';
import {
  PrimaryButton,
  SecondaryButton,
  Avatar,
} from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';
import {
  ACTION_ROW,
  CARD_PAD,
  CONTROL,
  FIELD,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
  SNAPSHOT,
} from '@/components/ui/html';

// /admin/team — invite, deactivate/reactivate, change clinical role.
// The protected Super Admin row and the single Admin (Joanne) row appear
// at the top: Super Admin is untouchable by anyone; the Admin row's
// actions are enabled only for a Super Admin actor.
//
// Client screen: the roster is read per request on the server (see page.tsx)
// so invites/deactivations stay visible across reloads and in other pages;
// this page's own mutations still apply via the actions' return values.
export interface TeamScreenProps {
  initialMembers: TeamMember[];
  /** Signed-in actor's access role — drives protected-row controls. */
  actorRole: AccessRole;
}

/** Display order: Super Admin above Admin above clinical rows. */
const ACCESS_RANK: Record<AccessRole, number> = {
  superAdmin: 0,
  admin: 1,
  vet: 2,
  staffGroomer: 3,
};

function AccessBadge({ role }: { role: 'superAdmin' | 'admin' }) {
  const superAdmin = role === 'superAdmin';
  return (
    <span
      className="inline-flex shrink-0 items-center gap-[5px] rounded-full px-[9px] py-[6px] text-[10px] font-[850]"
      style={{
        color: superAdmin ? 'var(--brand-strong)' : 'var(--blue)',
        background: superAdmin ? 'var(--brand-soft)' : 'var(--blue-bg)',
      }}
    >
      {ACCESS_ROLE_LABEL[role]}
    </span>
  );
}

const STATUS_STYLE: Record<
  TeamMember['status'],
  { label: string; color: string; bg: string }
> = {
  active: { label: 'Active', color: 'var(--green)', bg: 'var(--green-bg)' },
  invited: { label: 'Invited', color: 'var(--amber)', bg: 'var(--amber-bg)' },
  deactivated: { label: 'Deactivated', color: 'var(--muted)', bg: 'var(--field)' },
};

function StatusBadge({ status }: { status: TeamMember['status'] }) {
  const s = STATUS_STYLE[status];
  return (
    <span
      className="inline-flex shrink-0 items-center gap-[5px] rounded-full px-[9px] py-[6px] text-[10px] font-[850]"
      style={{ color: s.color, background: s.bg }}
    >
      <span aria-hidden="true" className="h-[6px] w-[6px] rounded-full bg-current" />
      {s.label}
    </span>
  );
}

const CLINICAL_ROLES: StaffRole[] = ['vet', 'vetAssistant', 'groomer'];

/** Invite choices: Doctor, Staff & Groomer (vet assistant), or a groomer
 *  invited directly (Staff & Groomer access + groomer clinical role).
 *  Admin and Super Admin are deliberately never offered. */
type InviteRoleChoice = ClinicalRole | 'groomer';
const INVITE_ROLES: Array<{ value: InviteRoleChoice; label: string }> = [
  { value: 'vet', label: ACCESS_ROLE_LABEL.vet },
  { value: 'staffGroomer', label: `${ACCESS_ROLE_LABEL.staffGroomer} (Vet Assistant)` },
  { value: 'groomer', label: 'Groomer' },
];

const inputStyle = { background: 'var(--field)', border: '1px solid var(--line)', borderRadius: 12 } as const;

interface Toast {
  message: string;
  undo?: () => Promise<void>;
}

/** A freshly minted accept link, shown once for the admin to copy and
 *  share manually — no email is sent, and it cannot be shown again
 *  (resending rotates it). */
interface InviteLink {
  memberId: string;
  memberName: string;
  link: string | null; // null in seed mode: no token is generated
  expiresAt?: string;
}

function InviteLinkPanel({
  invite,
  onDismiss,
}: {
  invite: InviteLink;
  onDismiss: () => void;
}) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    if (!invite.link) return;
    try {
      await navigator.clipboard.writeText(invite.link);
      setCopied(true);
    } catch {
      // Clipboard blocked (permissions/insecure context): the readonly
      // field below stays selectable for a manual copy.
      setCopied(false);
    }
  }
  return (
    <div
      className="mt-3 rounded-[11px] border border-[var(--line)] p-[13px]"
      style={{ background: 'var(--field)' }}
      role="status"
      aria-label={`Accept link for ${invite.memberName}`}
    >
      <p className="text-[12px] font-[700] leading-[1.35] text-[var(--title)] break-words">Accept link for {invite.memberName}</p>
      {invite.link ? (
        <>
          <p className="text-[10px] leading-[1.45] text-[var(--muted)] pt-1" style={{ color: 'var(--muted)' }}>
            No email is sent — share this link yourself; it won&rsquo;t be
            shown again. It works once
            {invite.expiresAt
              ? ` and expires ${new Date(invite.expiresAt).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })}`
              : ' and expires in 7 days'}
            . Resending creates a new link and kills this one.
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-3">
            <input
              readOnly
              value={invite.link}
              onFocus={(e) => e.target.select()}
              aria-label="Invite accept link"
              className="min-h-[44px] min-w-0 flex-1 basis-full rounded-[12px] border border-[var(--line)] bg-[var(--field)] px-[10px] py-2 outline-none min-[560px]:basis-auto"
              style={inputStyle}
            />
            <SecondaryButton
             
              label={copied ? 'Copied' : 'Copy link'}
              onClick={copy}
            />
            <SecondaryButton label="Done" onClick={onDismiss} />
          </div>
        </>
      ) : (
        <>
          <p className="text-[10px] leading-[1.45] text-[var(--muted)] pt-1" style={{ color: 'var(--muted)' }}>
            Seed mode: no accept link is generated and no email is sent.
            Invite links work against the live API.
          </p>
          <div className="flex gap-2 pt-3">
            <SecondaryButton label="Done" onClick={onDismiss} />
          </div>
        </>
      )}
    </div>
  );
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
      className="mt-3 rounded-[11px] border border-[var(--line)] p-[13px]"
      style={{ background: 'var(--field)' }}
      role="alertdialog"
      aria-label={`Deactivate ${member.name}?`}
    >
      <p className="text-[12px] font-[700] leading-[1.35] text-[var(--title)]">Deactivate {member.name}?</p>
      <p className="text-[10px] leading-[1.45] text-[var(--muted)] pt-1" style={{ color: 'var(--muted)' }}>
        They lose dashboard access and disappear from inbox assignees and
        availability. You can reactivate them later.
      </p>
      {loadingAssigned ? (
        <p className="text-[10px] leading-[1.45] text-[var(--muted)] pt-3" style={{ color: 'var(--muted)' }}>
          Checking assigned inbox threads…
        </p>
      ) : assigned.length > 0 ? (
        <div className="pt-3">
          <p className="text-[10px] font-[800] leading-[1.4] text-[var(--title)] pb-2">
            {assigned.length} inbox thread{assigned.length === 1 ? '' : 's'}{' '}
            still assigned — reassign first:
          </p>
          {noTarget ? (
            <p
              role="alert"
              className="text-[10px] leading-[1.45] text-[var(--muted)] pb-2"
              style={{ color: 'var(--red)' }}
            >
              No other active team members to reassign to. Reactivate someone
              first.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {assigned.map((t) => (
                <div key={t.id} className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] leading-[1.45] text-[var(--text)] min-w-0 flex-1 basis-full truncate min-[560px]:basis-auto">{t.title}</span>
                  <label className="text-[9px] leading-[1.4] text-[var(--muted)] shrink-0" htmlFor={`reassign-${t.id}`}>
                    Reassign to
                  </label>
                  <select
                    id={`reassign-${t.id}`}
                    value={reassign[t.id] ?? ''}
                    onChange={(e) =>
                      setReassign((r) => ({ ...r, [t.id]: e.target.value }))
                    }
                    className="min-h-[44px] min-w-0 max-w-full flex-1 rounded-[12px] border border-[var(--line)] bg-[var(--field)] px-[10px] py-2 outline-none min-[560px]:max-w-[160px] min-[560px]:flex-none"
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
         
          label={assigned.length > 0 ? 'Reassign & deactivate' : 'Deactivate'}
          disabled={busy || loadingAssigned || needsChoice || noTarget}
          onClick={() => onConfirm(assigned, reassign)}
        />
        <SecondaryButton label="Cancel" onClick={onCancel} />
      </div>
    </div>
  );
}

export default function TeamScreen({ initialMembers, actorRole }: TeamScreenProps) {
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
  const [inviteRole, setInviteRole] = useState<InviteRoleChoice>('staffGroomer');
  const [inviteLink, setInviteLink] = useState<InviteLink | null>(null);

  function fail(e: unknown) {
    setError(e instanceof Error ? e.message : 'Something went wrong.');
  }

  function showInviteLink(
    member: TeamMember,
    inviteToken?: string,
    inviteExpiresAt?: string,
    inviteLink?: string,
  ) {
    setInviteLink({
      memberId: member.id,
      memberName: member.name,
      // Prefer the one-time Supabase Auth link from invite-staff;
      // the token-built link is the legacy NestJS fallback.
      link: inviteLink ??
        (inviteToken
        ? `${window.location.origin}/accept-invite?token=${inviteToken}`
        : null),
      expiresAt: inviteExpiresAt,
    });
  }

  async function doInvite() {
    setBusy(true);
    setError(null);
    try {
      const created = await inviteStaffMember({
        name,
        email,
        accessRole: inviteRole === 'groomer' ? 'staffGroomer' : inviteRole,
        clinicalRole: inviteRole === 'groomer' ? 'groomer' : undefined,
      });
      const { inviteToken, inviteLink, inviteExpiresAt, ...member } = created;
      setMembers((ms) => [...ms, member]);
      setName('');
      setEmail('');
      showInviteLink(member, inviteToken, inviteExpiresAt, inviteLink);
      setToast({
        message: `${created.name} invited — share the accept link; no email was sent.`,
        undo: async () => {
          await revokeInvite(created.id);
          setMembers((ms) => ms.filter((m) => m.id !== created.id));
          setInviteLink((l) => (l?.memberId === created.id ? null : l));
        },
      });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function doResend(member: TeamMember) {
    setBusy(true);
    setError(null);
    try {
      const resent = await resendInvite(member.id);
      showInviteLink(member, resent.inviteToken, resent.inviteExpiresAt, resent.inviteLink);
      setToast({
        message: `New accept link for ${member.name} — the old link no longer works.`,
      });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function doRevoke(member: TeamMember) {
    setBusy(true);
    setError(null);
    try {
      await revokeInvite(member.id);
      setMembers((ms) => ms.filter((m) => m.id !== member.id));
      setInviteLink((l) => (l?.memberId === member.id ? null : l));
      setToast({ message: `Invite to ${member.name} revoked.` });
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
    if (!t?.undo) return;
    try {
      await t.undo();
    } catch (e) {
      fail(e);
    }
  }

  // Clinical actives only — protected oversight rows are not team pool.
  const activeCount = members.filter(
    (m) =>
      m.status === 'active' &&
      m.accessRole !== 'superAdmin' &&
      m.accessRole !== 'admin',
  ).length;
  const displayMembers = [...members].sort(
    (a, b) =>
      ACCESS_RANK[a.accessRole ?? 'staffGroomer'] -
      ACCESS_RANK[b.accessRole ?? 'staffGroomer'],
  );
  return (
    <>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Team access</h1>
          <p className={HERO_SUB}>Add a team member, change a role, or pause access.</p>
        </div>
        <span className={SNAPSHOT}>{activeCount} active team members</span>
      </div>

      <article className={CARD_PAD}>
        <div className={SECTION_HEAD}>
          <div>
            <h2 className={SECTION_TITLE}>New team account</h2>
            <p className={SECTION_SUB}>
              Joanne is the single Admin and the Super Admin sits above her —
              neither role can be granted or transferred here.
            </p>
          </div>
        </div>
        <div className="grid items-end gap-[10px] min-[621px]:grid-cols-[1.15fr_.95fr_.55fr]">
          <label className={FIELD} htmlFor="inv-name">
            Full name
            <input
              id="inv-name"
              type="text"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Team member name"
              className={CONTROL}
            />
          </label>
          <label className={FIELD} htmlFor="inv-email">
            Work email
            <input
              id="inv-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@carepaws.test"
              className={CONTROL}
            />
          </label>
          <label className={FIELD} htmlFor="inv-role">
            Role
            <select
              id="inv-role"
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as InviteRoleChoice)}
              className={CONTROL}
            >
              {INVITE_ROLES.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {error ? (
          <p role="alert" className="mb-0 mt-2 text-[10px] font-[700] text-[var(--red)]">
            {error}
          </p>
        ) : null}
        <div className={ACTION_ROW}>
          <PrimaryButton label="Add account" disabled={busy} onClick={doInvite} />
        </div>
        <p className="mb-0 mt-3 text-[10px] leading-[1.45] text-[var(--muted)]">
          No email is sent. You get a one-time accept link to share yourself; it expires in 7
          days. Invited members appear below as Invited until they join. Admin and Super Admin
          are never offered here.
        </p>
        {inviteLink ? (
          <InviteLinkPanel invite={inviteLink} onDismiss={() => setInviteLink(null)} />
        ) : null}
      </article>

      <article className={`${CARD_PAD} mt-[17px]`}>
        <div className={SECTION_HEAD}>
          <div>
            <h2 className={SECTION_TITLE}>Team access</h2>
            <p className={SECTION_SUB}>Change a role, or pause access.</p>
          </div>
        </div>
        <div>
          {displayMembers.map((m) => {
            const isSuperAdminRow = m.accessRole === 'superAdmin';
            const isAdminRow = m.accessRole === 'admin';
            const manageable = canManageTeamMember(actorRole, m.accessRole);
            const others = members.filter(
              (o) =>
                o.id !== m.id &&
                o.status === 'active' &&
                o.accessRole !== 'superAdmin' &&
                o.accessRole !== 'admin',
            );
            const assigned =
              confirmId === m.id && assignedFor?.id === m.id ? assignedFor.threads : [];
            return (
              <div key={m.id} className="border-b border-[var(--line)] last:border-b-0">
                <div className="grid grid-cols-[38px_minmax(0,1fr)_auto] items-center gap-3 py-[13px] min-[861px]:grid-cols-[40px_minmax(150px,1fr)_minmax(130px,.55fr)_auto]">
                  <Avatar src={m.photoUrl} name={m.name} initials={m.initials} size={38} decorative />
                  <div className="min-w-0">
                    <span className="flex min-w-0 items-center gap-2">
                      <strong className="block truncate text-[11px] font-[700] leading-[1.35] text-[var(--title)]">
                        {m.name}
                      </strong>
                      {isSuperAdminRow || isAdminRow ? (
                        <AccessBadge role={m.accessRole as 'superAdmin' | 'admin'} />
                      ) : null}
                    </span>
                    <span className="mt-[2px] block text-[9px] leading-[1.4] text-[var(--muted)]">
                      {m.status === 'active'
                        ? 'Active'
                        : m.status === 'invited'
                          ? 'Invited'
                          : 'Deactivated'}
                      {m.loginEmail ? ` · ${m.loginEmail}` : ''}
                    </span>
                  </div>
                  {isSuperAdminRow ? (
                    <span className="col-span-2 flex min-h-[44px] items-center text-[10px] font-[700] leading-[1.4] text-[var(--muted)] min-[861px]:col-span-1">
                      Super Admin — protected
                    </span>
                  ) : (
                    <label className={`${FIELD} col-span-2 min-[861px]:col-span-1`} htmlFor={`role-${m.id}`}>
                      <span className="sr-only">Role for {m.name}</span>
                      <select
                        id={`role-${m.id}`}
                        value={m.role}
                        disabled={!manageable}
                        onChange={(e) => doRoleChange(m, e.target.value as StaffRole)}
                        className={CONTROL}
                        aria-label={
                          isAdminRow && !manageable
                            ? `Clinical role for ${m.name} — only the Super Admin can change the Admin account`
                            : `Change clinical role for ${m.name}`
                        }
                        title={
                          isAdminRow && !manageable
                            ? 'Only the Super Admin can change the Admin account'
                            : undefined
                        }
                      >
                        {CLINICAL_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABEL[r]}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <span className="flex flex-wrap items-center gap-[7px]">
                    <StatusBadge status={m.status} />
                    {isSuperAdminRow ? (
                      <span className="inline-flex shrink-0 items-center rounded-full bg-[var(--field)] px-[9px] py-[6px] text-[10px] font-[850] text-[var(--muted)]">
                        Protected
                      </span>
                    ) : !manageable ? (
                      <span className="inline-flex shrink-0 items-center rounded-full bg-[var(--field)] px-[9px] py-[6px] text-[10px] font-[850] text-[var(--muted)]">
                        Super Admin only
                      </span>
                    ) : m.status === 'invited' ? (
                      <>
                        <SecondaryButton label="Resend link" disabled={busy} onClick={() => doResend(m)} />
                        <SecondaryButton label="Revoke invite" disabled={busy} onClick={() => doRevoke(m)} />
                      </>
                    ) : m.status === 'deactivated' ? (
                      <SecondaryButton label="Reactivate" disabled={busy} onClick={() => doReactivate(m)} />
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => openDeactivate(m)}
                        className="inline-flex min-h-[44px] items-center justify-center gap-[7px] rounded-[11px] border border-[color-mix(in_srgb,var(--red)_35%,var(--line))] bg-transparent px-[15px] text-[12px] font-[800] text-[var(--red)] transition-[background,transform] duration-150 hover:bg-[var(--red-bg)] active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-[.55]"
                      >
                        Deactivate
                      </button>
                    )}
                  </span>
                </div>
                {confirmId === m.id ? (
                  <div className="pb-[13px]">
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
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
        <p className="mb-0 mt-3 text-[10px] leading-[1.45] text-[var(--muted)]">
          Deactivated members are hidden from inbox assignees and availability. Deactivation is
          blocked while inbox threads are assigned to the member.
        </p>
      </article>

      {toast ? (
        <UndoToast
          message={toast.message}
          onUndo={toast.undo ? undoToast : undefined}
          onDone={() => setToast(null)}
        />
      ) : null}
    </>
  );
}
