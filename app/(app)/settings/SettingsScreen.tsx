'use client';

import { useState } from 'react';
import {
  ACCESS_ROLE_LABEL,
  notificationPrefKinds,
  type AccessRole,
} from '@/lib/access';
import {
  ROLE_LABEL,
  type ClinicSettings,
  type NotificationKind,
  type StaffMember,
  type UserProfile,
} from '@/lib/data';
import {
  changePassword as changePasswordAction,
  resetNotificationPrefs,
  restoreNotificationPrefs,
  signOut,
  updateBookingPrefs,
  updateClinicProfile,
  updateNotificationPref,
  updateOwnProfile,
} from '@/lib/actions';
import { useTheme } from '@/components/theme';
import {
  Chip,
  DataRow,
  Icon,
  PrimaryButton,
  RowList,
  SecondaryButton,
  SectionHeader,
} from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';
import { CARD_PAD, HERO_TITLE } from '@/components/ui/html';

const APPEARANCES = [
  { id: 'light', label: 'Light', icon: 'sun', hint: 'Warm cream surfaces with espresso text.' },
  { id: 'dark', label: 'Dark', icon: 'moon', hint: 'Deep espresso surfaces with warm cream text.' },
  { id: 'system', label: 'System', icon: 'monitor', hint: "Follow this device's appearance setting." },
] as const;

interface Toast {
  message: string;
  undo: () => Promise<void>;
}

function Toggle({
  on,
  onFlip,
  label,
}: {
  on: boolean;
  onFlip: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onFlip}
      className="pressable relative h-[44px] w-[52px] shrink-0"
    >
      <span
        aria-hidden="true"
        className="absolute left-[4px] right-[4px] top-1/2 h-[25px] -translate-y-1/2 rounded-full border"
        style={{
          background: on ? 'var(--brand)' : 'var(--field)',
          borderColor: on ? 'var(--brand)' : 'var(--line)',
          transition: 'background 160ms ease-out',
        }}
      />
      <span
        aria-hidden="true"
        className="absolute top-1/2 h-[17px] w-[17px] -translate-y-1/2 rounded-full"
        style={{
          left: on ? 28 : 7,
          background: on ? 'var(--on-brand)' : 'var(--taupe)',
          transition: 'left 160ms ease-out',
        }}
      />
    </button>
  );
}

const inputStyle = { background: 'var(--field)', border: '1px solid var(--line)', borderRadius: 12 } as const;

export default function SettingsScreen({
  role,
  userName,
  initialPrefs,
  initialProfile,
  initialSettings,
  staff,
}: {
  role: AccessRole;
  userName: string;
  initialPrefs: Record<NotificationKind, boolean>;
  initialProfile: UserProfile;
  initialSettings: ClinicSettings;
  staff: StaffMember[];
}) {
  const { appearance, setAppearance } = useTheme();
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);

  // --- Notifications (role-scoped)
  const [prefs, setPrefs] = useState(initialPrefs);

  async function flipPref(kind: NotificationKind) {
    const value = !prefs[kind];
    const prev = prefs[kind];
    setPrefs((p) => ({ ...p, [kind]: value }));
    setError(null);
    try {
      const next = await updateNotificationPref(kind, value);
      setPrefs(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
      setPrefs((p) => ({ ...p, [kind]: prev }));
    }
  }

  async function resetPrefs() {
    setError(null);
    const snapshot = { ...prefs };
    try {
      const next = await resetNotificationPrefs();
      setPrefs(next);
      setToast({
        message: 'Notification preferences reset.',
        undo: async () => {
          const restored = await restoreNotificationPrefs(snapshot);
          setPrefs(restored);
        },
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not reset.');
    }
  }

  // --- Profile (self only)
  const [profile, setProfile] = useState(initialProfile);
  const [profileDraft, setProfileDraft] = useState(initialProfile);

  async function saveProfile() {
    setError(null);
    const snapshot = { ...profile };
    try {
      const next = await updateOwnProfile(profileDraft);
      setProfile(next);
      setProfileDraft(next);
      setToast({
        message: 'Profile updated.',
        undo: async () => {
          const restored = await updateOwnProfile(snapshot);
          setProfile(restored);
          setProfileDraft(restored);
        },
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    }
  }

  // --- Password (Module 7: real change via the API)
  const [pwCurrent, setPwCurrent] = useState('');
  const [pw1, setPw1] = useState('');
  const [pw2, setPw2] = useState('');
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwMsg, setPwMsg] = useState<string | null>(null);

  async function changePassword() {
    setPwError(null);
    setPwMsg(null);
    if (pw1.length < 8) {
      setPwError('Use at least 8 characters.');
      return;
    }
    if (pw1 !== pw2) {
      setPwError('The two passwords do not match.');
      return;
    }
    const res = await changePasswordAction(pwCurrent, pw1);
    if (!res.ok) {
      setPwError(res.error);
      return;
    }
    setPwCurrent('');
    setPw1('');
    setPw2('');
    setPwMsg('Password changed. Other sessions were signed out.');
  }

  // --- Clinic profile + booking prefs (admin only)
  const [clinicDraft, setClinicDraft] = useState(initialSettings.clinic);
  const [savedClinic, setSavedClinic] = useState(initialSettings.clinic);
  const [bookingDraft, setBookingDraft] = useState(initialSettings.booking);
  const [savedBooking, setSavedBooking] = useState(initialSettings.booking);
  const [saved, setSaved] = useState<string | null>(null);

  async function saveClinic() {
    setError(null);
    const snapshot = { ...savedClinic };
    try {
      await updateClinicProfile(clinicDraft);
      setSavedClinic({ ...clinicDraft });
      setSaved('Clinic profile saved.');
      setToast({
        message: 'Clinic profile saved.',
        undo: async () => {
          await updateClinicProfile(snapshot);
          setSavedClinic(snapshot);
          setClinicDraft(snapshot);
        },
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    }
  }

  async function saveBooking() {
    setError(null);
    const snapshot = { ...savedBooking };
    try {
      await updateBookingPrefs(bookingDraft);
      setSavedBooking({ ...bookingDraft });
      setSaved('Booking preferences saved.');
      setToast({
        message: 'Booking preferences saved.',
        undo: async () => {
          await updateBookingPrefs(snapshot);
          setSavedBooking(snapshot);
          setBookingDraft(snapshot);
        },
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    }
  }

  async function undoToast() {
    const t = toast;
    setToast(null);
    if (!t) return;
    setError(null);
    try {
      await t.undo();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not undo.');
    }
  }

  const isAdmin = role === 'admin';

  return (
    <>
      <h1 className={`${HERO_TITLE} mb-6 pt-6`}>Settings</h1>

      <nav
        aria-label="Jump to a settings section"
        className="sticky top-[124px] z-30 -mx-4 flex flex-nowrap gap-2 overflow-x-auto px-4 py-2 [scrollbar-width:none] min-[480px]:-mx-5 min-[480px]:px-5 md:top-[72px]"
        style={{ background: 'var(--bg)' }}
      >
        {[
          ['appearance', 'Appearance'],
          ['profile', 'Profile'],
          ['notifications', 'Notifications'],
          ['security', 'Security'],
        ].map(([id, label]) => (
          <a
            key={id}
            href={`#${id}`}
            className="pressable inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-[9px] px-[14px] py-[10px] text-[12px] font-[780]"
            style={{ background: 'var(--field)', border: '1px solid var(--line)', color: 'var(--muted)' }}
          >
            {label}
          </a>
        ))}
      </nav>

      <SectionHeader title="Appearance" icon="sun" id="appearance" />
      <div className={`${CARD_PAD}`}>
        <div className="grid grid-cols-1 gap-[9px] min-[621px]:grid-cols-3" role="radiogroup" aria-label="Appearance">
          {APPEARANCES.map((a) => {
            const active = appearance === a.id;
            return (
              <button
                key={a.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setAppearance(a.id)}
                className="pressable flex min-h-[84px] min-w-0 flex-col items-start justify-between gap-3 rounded-[14px] border bg-[var(--raised)] p-[14px] text-left min-[621px]:min-h-[112px]"
                style={{
                  borderColor: active ? 'var(--brand)' : 'var(--line)',
                  boxShadow: active
                    ? '0 0 0 2px color-mix(in srgb, var(--brand) 16%, transparent)'
                    : undefined,
                }}
              >
                <span style={{ color: 'var(--brand)' }} aria-hidden="true">
                  <Icon name={a.icon} size={20} />
                </span>
                <span>
                  <strong className="block text-[12px] text-[var(--title)]">{a.label}</strong>
                  <span className="mt-[3px] block text-[10px] leading-[1.45] text-[var(--muted)]">
                    {a.hint}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
        <p className="t-footnote pt-2" style={{ color: 'var(--muted)' }}>
          System follows your device&apos;s light/dark setting.
        </p>
      </div>

      <SectionHeader title="Profile & contact" icon="person" id="profile" />
      <div className={`${CARD_PAD}`}>
        <div className="flex flex-col gap-2">
          {(
            [
              ['name', 'Full name', 'text', 'name'],
              ['email', 'Email', 'email', 'email'],
              ['phone', 'Phone', 'tel', 'tel'],
            ] as const
          ).map(([key, label, type, autoComplete]) => (
            <div key={key} className="flex flex-col gap-1 min-[560px]:flex-row min-[560px]:items-center min-[560px]:gap-2">
              <label
                className="text-[11px] font-[720] text-[var(--muted)] min-[560px]:w-24 min-[560px]:shrink-0"
                htmlFor={`profile-${key}`}
              >
                {label}
              </label>
              <input
                id={`profile-${key}`}
                type={type}
                autoComplete={autoComplete}
                value={profileDraft[key]}
                onChange={(e) => {
                  setProfileDraft((d) => ({ ...d, [key]: e.target.value }));
                  setSaved(null);
                }}
                className="t-body min-h-[48px] min-w-0 flex-1 px-3 outline-none"
                style={inputStyle}
              />
            </div>
          ))}
          <div className="pt-1">
            <PrimaryButton label="Save profile" compact onClick={saveProfile} />
          </div>
        </div>
        <p className="t-footnote pt-2" style={{ color: 'var(--muted)' }}>
          Profile attached to your workspace.
        </p>
      </div>

      <SectionHeader title="Notifications" icon="bell" id="notifications" />
      <div className={`${CARD_PAD}`}>
        <div className="grid">
          {notificationPrefKinds(role).map(({ kind, label }) => (
            <div
              key={kind}
              className="flex min-h-[64px] items-center justify-between gap-[18px] border-b border-[var(--line)] py-3 last:border-b-0 last:pb-0"
            >
              <span className="text-[12px] font-[700] text-[var(--title)]">{label}</span>
              <Toggle
                on={prefs[kind]}
                onFlip={() => flipPref(kind)}
                label={label}
              />
            </div>
          ))}
        </div>
        <div className="pt-3">
          <SecondaryButton
            label="Reset to defaults"
            compact
            onClick={resetPrefs}
          />
        </div>
        <p className="t-footnote pt-2" style={{ color: 'var(--muted)' }}>
          Scoped to your role — types you switch off are hidden in the
          notification center.
        </p>
      </div>

      <SectionHeader title="Account & security" icon="lock" id="security" />
      <div className={`${CARD_PAD}`}>
        <RowList>
          <DataRow
            icon="person"
            title={profile.name}
            subtitle={`${ACCESS_ROLE_LABEL[role]} · Signed in on this device`}
            label={`Signed in as ${profile.name}, ${ACCESS_ROLE_LABEL[role]}`}
            trailing={<span className="hidden min-[560px]:block"><Chip label={ACCESS_ROLE_LABEL[role]} compact /></span>}
            wrapTitle
          />
        </RowList>
        <div className="flex flex-col gap-2 pt-3">
          <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor="pw-current">
            Current password
          </label>
          <input
            id="pw-current"
            type="password"
            autoComplete="current-password"
            value={pwCurrent}
            onChange={(e) => setPwCurrent(e.target.value)}
            className="t-body min-h-[48px] px-3 outline-none"
            style={inputStyle}
          />
          <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor="pw-new">
            New password
          </label>
          <input
            id="pw-new"
            type="password"
            autoComplete="new-password"
            value={pw1}
            onChange={(e) => setPw1(e.target.value)}
            className="t-body min-h-[48px] px-3 outline-none"
            style={inputStyle}
          />
          <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor="pw-confirm">
            Confirm new password
          </label>
          <input
            id="pw-confirm"
            type="password"
            autoComplete="new-password"
            value={pw2}
            onChange={(e) => setPw2(e.target.value)}
            className="t-body min-h-[48px] px-3 outline-none"
            style={inputStyle}
          />
          {pwError ? (
            <p className="t-footnote" role="alert" style={{ color: 'var(--red)' }}>
              {pwError}
            </p>
          ) : null}
          {pwMsg ? (
            <p className="t-footnote" role="status" style={{ color: 'var(--muted)' }}>
              {pwMsg}
            </p>
          ) : null}
          <div className="pt-1">
            <PrimaryButton
              label="Change password"
              compact
              onClick={() => void changePassword()}
            />
          </div>
        </div>
        <p className="t-footnote pt-2" style={{ color: 'var(--muted)' }}>
          Changing your password signs out your other sessions.
        </p>
        <div className="pt-3">
          <SecondaryButton
            label="Sign out"
            icon="logout"
            compact
            onClick={() => void signOut()}
          />
        </div>
      </div>

      {isAdmin ? (
        <>
          <SectionHeader title="Clinic profile" icon="pin" />
          <div className={`${CARD_PAD}`}>
            <div className="flex flex-col gap-2">
              {(
                [
                  ['name', 'Clinic name'],
                  ['phone', 'Phone'],
                  ['address', 'Address'],
                  ['hours', 'Opening hours'],
                ] as const
              ).map(([key, label]) => (
                <div key={key} className="flex flex-col gap-1 min-[560px]:flex-row min-[560px]:items-center min-[560px]:gap-2">
                  <label
                    className="text-[11px] font-[720] text-[var(--muted)] min-[560px]:w-24 min-[560px]:shrink-0"
                    htmlFor={`clinic-${key}`}
                  >
                    {label}
                  </label>
                  <input
                    id={`clinic-${key}`}
                    type="text"
                    value={clinicDraft[key]}
                    onChange={(e) => {
                      setClinicDraft((d) => ({ ...d, [key]: e.target.value }));
                      setSaved(null);
                    }}
                    className="t-body min-h-[48px] min-w-0 flex-1 px-3 outline-none"
                    style={inputStyle}
                  />
                </div>
              ))}
              <div className="pt-1">
                <PrimaryButton
                  label="Save clinic profile"
                  compact
                  onClick={saveClinic}
                />
              </div>
            </div>
          </div>

          <SectionHeader title="Booking preferences" icon="calendar" />
          <div className={`${CARD_PAD}`}>
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <label className="text-[11px] font-[720] text-[var(--muted)] min-[560px]:w-24 min-[560px]:shrink-0" htmlFor="slot">
                  Slot length
                </label>
                <select
                  id="slot"
                  value={bookingDraft.slotMinutes}
                  onChange={(e) => {
                    setBookingDraft((d) => ({
                      ...d,
                      slotMinutes: Number(e.target.value),
                    }));
                    setSaved(null);
                  }}
                  className="t-body min-h-[48px] min-w-0 flex-1 px-3 outline-none"
                  style={inputStyle}
                >
                  {[15, 20, 30, 45, 60].map((m) => (
                    <option key={m} value={m}>
                      {m} minutes
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2">
                <label className="text-[11px] font-[720] text-[var(--muted)] min-[560px]:w-24 min-[560px]:shrink-0" htmlFor="lead">
                  Reminders
                </label>
                <select
                  id="lead"
                  value={bookingDraft.reminderLeadHours}
                  onChange={(e) => {
                    setBookingDraft((d) => ({
                      ...d,
                      reminderLeadHours: Number(e.target.value),
                    }));
                    setSaved(null);
                  }}
                  className="t-body min-h-[48px] min-w-0 flex-1 px-3 outline-none"
                  style={inputStyle}
                >
                  {[12, 24, 48].map((h) => (
                    <option key={h} value={h}>
                      {h} hours before
                    </option>
                  ))}
                </select>
              </div>
              <div className="pt-1">
                <PrimaryButton
                  label="Save preferences"
                  compact
                  onClick={saveBooking}
                />
              </div>
            </div>
          </div>

          <SectionHeader
            title="Team"
            icon="person"
            actionLabel="Manage team"
            actionHref="/admin/team"
          />
          <RowList>
            {staff.map((s) => (
              <DataRow
                key={s.id}
                icon="person"
                title={s.name}
                subtitle={`${ROLE_LABEL[s.role]} · ${s.contact}`}
                label={`${s.name}, ${ROLE_LABEL[s.role]}`}
                trailing={<span className="hidden min-[560px]:block"><Chip label={ROLE_LABEL[s.role]} compact /></span>}
              />
            ))}
          </RowList>

          <SectionHeader
            title="Access & roles"
            icon="shield"
            actionLabel="Role editor"
            actionHref="/admin/roles"
          />
          <div className={`${CARD_PAD}`}>
            <p className="t-body">
              Admin: {userName} — this role cannot be transferred.
            </p>
            <p className="t-footnote pt-1" style={{ color: 'var(--muted)' }}>
              There is exactly one admin account. The admin role can never be
              granted, demoted, or deactivated. Use the role editor to change
              what Doctor and Staff &amp; Groomer can do.
            </p>
          </div>
        </>
      ) : null}

      <SectionHeader title="About" icon="info" />
      <div className={`${CARD_PAD}`}>
        <p className="t-body">CarePaws Staff Dashboard</p>
        <p className="t-footnote pt-1" style={{ color: 'var(--muted)' }}>
          Version 1.0.0
        </p>
      </div>

      {error ? (
        <p
          className="t-body pt-2"
          role="alert"
          style={{ color: 'var(--red)' }}
        >
          {error}
        </p>
      ) : null}
      {saved ? (
        <p
          className="t-body flex items-center gap-2 pt-2"
          role="status"
          style={{ color: 'var(--green)' }}
        >
          <Icon name="checkCircle" size={18} />
          {saved}
        </p>
      ) : null}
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
