'use client';

import { useState } from 'react';
import {
  ACCESS_ROLE_LABEL,
  CAPABILITY_LABEL,
  CRITICAL_CAPABILITIES,
  PERMISSION_MATRIX,
  isPermissionEditable,
  lockReason,
  type Capability,
} from '@/lib/access';
import type { ClinicalRole } from '@/lib/data';
import { savePermissions } from '@/lib/actions';
import {
  PrimaryButton,
  SecondaryButton,
  SectionHeader,
} from '@/components/ui';
import { Icon } from '@/components/ui/icons';
import { UndoToast } from '@/components/UndoToast';
import { CARD_PAD, HERO_TITLE } from '@/components/ui/html';

// /admin/roles — role & permission editor for clinical roles.
// Rows: capabilities (plan §1.2). Columns: Admin (locked), Doctor,
// Staff & Groomer (editable where allowed). The single admin is fixed.
// The draft is seeded per request by page.tsx from the server store:
// can() in the client bundle reads a seed copy and would never show
// saved overrides (2026-12-22 audit item 4).

const CAPS: Capability[] = [
  'overview',
  'myWork',
  'notifications',
  'bookings',
  'schedule',
  'checkin',
  'patients',
  'patientsMedicalEdit',
  'clients',
  'triageConfirm',
  'triageOverride',
  'inbox',
  'ordersAdvance',
  'ordersCancelRefund',
  'billing',
  'inventoryManage',
  'inventorySignoff',
  'availabilityOwn',
  'availabilityOthers',
  'reminders',
  'announcements',
  'analytics',
  'teamView',
  'teamManage',
  'rolesEditor',
  'auditLog',
  'settingsClinic',
  'settingsSelf',
];

const CLINICAL_ROLES: ClinicalRole[] = ['vet', 'staffGroomer'];

type Draft = Record<Capability, Record<ClinicalRole, boolean>>;

export type { Draft };

function toInput(d: Draft): Record<string, { vet?: boolean; staffGroomer?: boolean }> {
  const out: Record<string, { vet?: boolean; staffGroomer?: boolean }> = {};
  for (const cap of CAPS) {
    const cell: { vet?: boolean; staffGroomer?: boolean } = {};
    for (const role of CLINICAL_ROLES) {
      if (isPermissionEditable(cap, role)) cell[role] = d[cap][role];
    }
    if (cell.vet !== undefined || cell.staffGroomer !== undefined) out[cap] = cell;
  }
  return out;
}

export default function RolesScreen({ initialDraft }: { initialDraft: Draft }) {
  const [draft, setDraft] = useState<Draft>(initialDraft);
  const [saved, setSaved] = useState<Draft>(initialDraft);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    undo: () => Promise<void>;
  } | null>(null);

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  // Blocking warning: unchecking the last clinical holder of a critical
  // permission. Cannot save until at least one role holds it.
  const blocked = CRITICAL_CAPABILITIES.filter((cap) => {
    const before = CLINICAL_ROLES.filter((r) => saved[cap][r]);
    const after = CLINICAL_ROLES.filter((r) => draft[cap][r]);
    return before.length > 0 && after.length === 0;
  });

  function toggle(cap: Capability, role: ClinicalRole) {
    setDraft((d) => ({
      ...d,
      [cap]: { ...d[cap], [role]: !d[cap][role] },
    }));
  }

  async function doSave() {
    const prev = saved;
    setBusy(true);
    setError(null);
    try {
      await savePermissions(toInput(draft));
      setSaved(draft);
      setConfirming(false);
      setToast({
        message: 'Permissions updated — takes effect immediately.',
        undo: async () => {
          await savePermissions(toInput(prev), { undo: true });
          setSaved(prev);
          setDraft(prev);
        },
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save permissions.');
    } finally {
      setBusy(false);
    }
  }

  async function undoToast() {
    const t = toast;
    setToast(null);
    if (!t) return;
    try {
      await t.undo();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not undo.');
    }
  }

  return (
    <>
      <h1 className={`${HERO_TITLE} pt-6`}>Roles &amp; permissions</h1>
      <p className="mb-6 mt-[9px] text-[15px] leading-[1.45] text-[var(--muted)]">
        Edit what Doctor and Staff &amp; Groomer can do. The Admin column is
        fixed — Joanne is the single admin.
      </p>

      <SectionHeader title="Permission matrix" icon="shield" />
      <div className="overflow-x-auto rounded-[20px] border border-[var(--line)] bg-[var(--card)] shadow-[var(--glass-sheen),var(--shadow)] [backdrop-filter:var(--glass-blur)] [scrollbar-width:thin]">
        <table className="w-full min-w-[520px] border-collapse text-left min-[560px]:min-w-[600px]">
          <thead>
            <tr
              className="t-caption"
              style={{ color: 'var(--muted)' }}
            >
              <th scope="col" className="sticky left-0 z-10 bg-[var(--bg)] px-4 py-3 font-semibold shadow-[1px_0_0_var(--line)]">
                Capability
              </th>
              <th scope="col" className="px-3 py-3 text-center font-semibold">
                <span className="inline-flex items-center justify-center gap-1">
                  <Icon name="lock" size={13} aria-hidden="true" />
                  Admin
                </span>
                <span className="t-caption block pt-0.5 font-medium">
                  Single admin — fixed
                </span>
              </th>
              {CLINICAL_ROLES.map((r) => (
                <th
                  key={r}
                  scope="col"
                  className="px-3 py-3 text-center font-semibold"
                >
                  {ACCESS_ROLE_LABEL[r]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--line)]">
            {CAPS.map((cap) => {
              const critical = (
                CRITICAL_CAPABILITIES as readonly Capability[]
              ).includes(cap);
              return (
                <tr key={cap}>
                  <th
                    scope="row"
                    className="sticky left-0 z-10 bg-[var(--bg)] px-4 py-2 text-[12px] font-[650] text-[var(--text)] shadow-[1px_0_0_var(--line)]"
                  >
                    {CAPABILITY_LABEL[cap]}
                    {critical ? (
                      <span
                        className="t-caption block font-semibold"
                        style={{ color: 'var(--amber)' }}
                      >
                        Critical — needs a holder
                      </span>
                    ) : null}
                  </th>
                  <td className="px-3 py-2 text-center">
                    {PERMISSION_MATRIX[cap].admin ? (
                      <span
                        className="relative"
                        style={{ color: 'var(--brand-strong)' }}
                      >
                        <Icon name="check" size={17} strokeWidth={2.4} />
                        <span className="sr-only">Allowed</span>
                      </span>
                    ) : (
                      <span aria-hidden="true" style={{ color: 'var(--taupe)' }}>
                        —
                      </span>
                    )}
                  </td>
                  {CLINICAL_ROLES.map((role) => {
                    const reason = lockReason(cap, role);
                    return (
                      <td key={role} className="px-3 py-1 text-center">
                        {reason ? (
                          <span
                            className="inline-flex min-h-[44px] items-center justify-center"
                            style={{ color: 'var(--taupe)' }}
                            title={reason}
                            aria-label={`${CAPABILITY_LABEL[cap]} for ${ACCESS_ROLE_LABEL[role]}: locked — ${reason}`}
                          >
                            <Icon name="lock" size={15} aria-hidden="true" />
                          </span>
                        ) : (
                          <label className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center">
                            <input
                              type="checkbox"
                              checked={draft[cap][role]}
                              onChange={() => toggle(cap, role)}
                              className="h-5 w-5"
                              style={{ accentColor: 'var(--brand)' }}
                              aria-label={`${CAPABILITY_LABEL[cap]} for ${ACCESS_ROLE_LABEL[role]}`}
                            />
                          </label>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {blocked.length > 0 ? (
        <div
          role="alert"
          className="mt-3 rounded-[16px] bg-[var(--red-bg)] p-4"
          style={{ border: '1.5px solid var(--red)' }}
        >
          <p className="t-headline" style={{ color: 'var(--red)' }}>
            Cannot save yet
          </p>
          <p className="t-footnote pt-1">
            {blocked
              .map((cap) => `\u201C${CAPABILITY_LABEL[cap]}\u201D`)
              .join(', ')}{' '}
            would have no holder. At least one of Doctor or Staff &amp;
            Groomer must keep {blocked.length === 1 ? 'it' : 'them'}.
          </p>
        </div>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="t-footnote pt-3"
          style={{ color: 'var(--red)' }}
        >
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2 pt-4">
        <PrimaryButton
          label="Save permissions"
          icon="check"
          compact
          disabled={busy || !dirty || blocked.length > 0}
          onClick={() => setConfirming(true)}
        />
        {dirty ? (
          <SecondaryButton
            compact
            label="Discard changes"
            disabled={busy}
            onClick={() => {
              setDraft(saved);
              setConfirming(false);
            }}
          />
        ) : null}
      </div>

      {confirming ? (
        <div className={`${CARD_PAD} mt-3`}>
          <div role="alertdialog" aria-label="Save permission changes?">
            <p className="t-headline">Save permission changes?</p>
            <p className="t-footnote pt-1" style={{ color: 'var(--muted)' }}>
              The new permissions take effect immediately for Doctor and
              Staff &amp; Groomer. You can undo for 8 seconds after saving.
            </p>
            <div className="flex flex-wrap gap-2 pt-3">
              <PrimaryButton
                compact
                label="Confirm save"
                disabled={busy}
                onClick={doSave}
              />
              <SecondaryButton
                compact
                label="Keep editing"
                onClick={() => setConfirming(false)}
              />
            </div>
          </div>
        </div>
      ) : null}

      <SectionHeader title="Notes" icon="info" />
      <ul className="grid gap-[10px] rounded-[12px] bg-[var(--blue-bg)] px-3 py-[10px] text-[11px] leading-[1.55] text-[var(--blue)]">
        <li>Clinical authority: vet only — triage and medical decisions stay with the Doctor role.</li>
        <li>Admin only — team management, the roles editor, the audit log, and clinic settings are the single admin&apos;s.</li>
        <li>Critical permissions need at least one clinical-role holder; saving is blocked otherwise.</li>
      </ul>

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
