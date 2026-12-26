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
  SoftCard,
} from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';

const APPEARANCES = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'system', label: 'System' },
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
      className="pressable relative h-[44px] w-[72px] shrink-0"
      style={{
        borderRadius: 999,
        background: on ? 'var(--terracotta-deep)' : 'var(--field-bg)',
      }}
    >
      <span
        className="absolute top-[6px] h-[32px] w-[32px] rounded-full"
        style={{
          left: on ? 34 : 6,
          background: 'var(--card)',
          transition: 'left 200ms ease-out',
        }}
      />
    </button>
  );
}

const inputStyle = { background: 'var(--field-bg)', borderRadius: 12 } as const;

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
      <h1 className="t-large-title pb-2 pt-6">Settings</h1>

      <nav
        aria-label="Jump to a settings section"
        className="sticky top-[124px] z-30 -mx-4 flex flex-nowrap gap-2 overflow-x-auto px-4 py-2 [scrollbar-width:none] min-[480px]:-mx-5 min-[480px]:px-5 lg:top-0"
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
            className="pressable inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-full px-3 py-2 text-[13px] font-semibold"
            style={{ background: 'var(--card)', color: 'var(--terracotta-deep)' }}
          >
            {label}
          </a>
        ))}
      </nav>

      <SectionHeader title="Appearance" icon="sun" id="appearance" />
      <SoftCard>
        <div className="flex gap-2" role="radiogroup" aria-label="Appearance">
          {APPEARANCES.map((a) => {
            const active = appearance === a.id;
            return (
              <button
                key={a.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setAppearance(a.id)}
                className="pressable t-subheadline min-h-[48px] min-w-0 flex-1 px-2 font-semibold min-[480px]:px-3"
                style={{
                  borderRadius: 14,
                  background: active
                    ? 'var(--terracotta-deep)'
                    : 'var(--field-bg)',
                  color: active ? 'var(--card)' : 'var(--terracotta-text)',
                }}
              >
                {a.label}
              </button>
            );
          })}
        </div>
        <p className="t-footnote pt-2" style={{ color: 'var(--ink-soft)' }}>
          System follows your device&apos;s light/dark setting.
        </p>
      </SoftCard>

      <SectionHeader title="Profile & contact" icon="person" id="profile" />
      <SoftCard>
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
                className="t-footnote min-[560px]:w-24 min-[560px]:shrink-0"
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
        <p className="t-footnote pt-2" style={{ color: 'var(--ink-soft)' }}>
          Profile attached to your workspace.
        </p>
      </SoftCard>

      <SectionHeader title="Notifications" icon="bell" id="notifications" />
      <SoftCard>
        <div className="flex flex-col gap-3">
          {notificationPrefKinds(role).map(({ kind, label }) => (
            <div key={kind} className="flex items-center justify-between gap-2">
              <span className="t-body">{label}</span>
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
        <p className="t-footnote pt-2" style={{ color: 'var(--ink-soft)' }}>
          Scoped to your role — types you switch off are hidden in the
          notification center.
        </p>
      </SoftCard>

      <SectionHeader title="Account & security" icon="lock" id="security" />
      <SoftCard>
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
          <label className="t-footnote" htmlFor="pw-current">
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
          <label className="t-footnote" htmlFor="pw-new">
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
          <label className="t-footnote" htmlFor="pw-confirm">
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
            <p className="t-footnote" role="alert" style={{ color: 'var(--destructive)' }}>
              {pwError}
            </p>
          ) : null}
          {pwMsg ? (
            <p className="t-footnote" role="status" style={{ color: 'var(--ink-soft)' }}>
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
        <p className="t-footnote pt-2" style={{ color: 'var(--ink-soft)' }}>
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
      </SoftCard>

      {isAdmin ? (
        <>
          <SectionHeader title="Clinic profile" icon="pin" />
          <SoftCard>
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
                    className="t-footnote min-[560px]:w-24 min-[560px]:shrink-0"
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
          </SoftCard>

          <SectionHeader title="Booking preferences" icon="calendar" />
          <SoftCard>
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <label className="t-footnote min-[560px]:w-24 min-[560px]:shrink-0" htmlFor="slot">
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
                <label className="t-footnote min-[560px]:w-24 min-[560px]:shrink-0" htmlFor="lead">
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
          </SoftCard>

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
          <SoftCard>
            <p className="t-body">
              Admin: {userName} — this role cannot be transferred.
            </p>
            <p className="t-footnote pt-1" style={{ color: 'var(--ink-soft)' }}>
              There is exactly one admin account. The admin role can never be
              granted, demoted, or deactivated. Use the role editor to change
              what Doctor and Staff &amp; Groomer can do.
            </p>
          </SoftCard>
        </>
      ) : null}

      <SectionHeader title="About" icon="info" />
      <SoftCard>
        <p className="t-body">CarePaws Staff Dashboard</p>
        <p className="t-footnote pt-1" style={{ color: 'var(--ink-soft)' }}>
          Version 1.0.0
        </p>
      </SoftCard>

      {error ? (
        <p
          className="t-body pt-2"
          role="alert"
          style={{ color: 'var(--destructive)' }}
        >
          {error}
        </p>
      ) : null}
      {saved ? (
        <p
          className="t-body flex items-center gap-2 pt-2"
          role="status"
          style={{ color: 'var(--success)' }}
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
