'use client';

import { useState } from 'react';
import Link from 'next/link';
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
  updateAppearance,
  updateNotificationPref,
  updateOwnProfile,
} from '@/lib/actions';
import { useTheme } from '@/components/theme';
import { Avatar, Icon } from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';
import {
  ACTION_ROW,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
  SNAPSHOT,
} from '@/components/ui/html';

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
      className="pressable relative h-[44px] w-[51px] shrink-0"
    >
      <span
        aria-hidden="true"
        className="absolute left-[4px] top-1/2 h-[25px] w-[43px] -translate-y-1/2 rounded-full border"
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
          left: on ? 25 : 7,
          background: on ? 'var(--on-brand)' : 'var(--taupe)',
          transition: 'left 160ms ease-out',
        }}
      />
    </button>
  );
}

// HTML Notifications rows: title + description per kind (role filtering
// stays in notificationPrefKinds). Reminder keeps its role-specific
// label from access.ts, so it has no title override here.
const NOTIFICATION_COPY: Partial<
  Record<NotificationKind, { title?: string; sub: string }>
> = {
  booking: {
    title: 'Booking updates',
    sub: 'Alert when an assigned clinical appointment is requested or changed.',
  },
  triage: {
    title: 'Urgent triage alerts',
    sub: 'Alert when a submission needs urgent clinical review.',
  },
  inbox: {
    title: 'New inbox messages',
    sub: 'Alert when a customer conversation needs your role.',
  },
  order: {
    title: 'Orders ready for pickup',
    sub: 'Alert when an order reaches the pickup stage.',
  },
  inventory: {
    title: 'Low stock',
    sub: 'Alert when inventory drops below the attention threshold.',
  },
  reminder: { sub: 'Alert when a follow-up needs attention.' },
  announcement: {
    title: 'Announcements',
    sub: 'Alert when a clinic announcement is published.',
  },
  team: {
    title: 'Team updates',
    sub: 'Alert when team access changes.',
  },
};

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

  // Appearance persists to the account profile (Slice C) so it follows
  // the user across devices; localStorage is only the pre-paint cache.
  // Apply locally first, revert if the save fails.
  async function chooseAppearance(next: 'system' | 'light' | 'dark') {
    const prev = appearance;
    setAppearance(next);
    setError(null);
    try {
      await updateAppearance(next);
    } catch (e) {
      setAppearance(prev);
      setError(
        e instanceof Error
          ? `Appearance not saved: ${e.message}`
          : 'Appearance not saved.',
      );
    }
  }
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

  // Admin-tier (Super Admin + Admin) sees clinic-wide controls.
  const isAdmin = role === 'admin' || role === 'superAdmin';
  const roleLabel = ACCESS_ROLE_LABEL[role];

  const sectionHead = (title: string, sub: string, extra?: React.ReactNode) => (
    <div className={SECTION_HEAD}>
      <div>
        <h2 className={SECTION_TITLE}>{title}</h2>
        <p className={SECTION_SUB}>{sub}</p>
      </div>
      {extra}
    </div>
  );

  const field = (
    id: string,
    label: string,
    input: React.ReactNode,
    wide = false,
  ) => (
    <label className={`field${wide ? ' wide' : ''}`} htmlFor={id}>
      {label}
      {input}
    </label>
  );

  return (
    <>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Settings</h1>
          <p className={HERO_SUB}>
            Manage your account, workspace preferences, and clinic configuration.
          </p>
        </div>
        <span className={SNAPSHOT}>{roleLabel} settings</span>
      </div>

      <nav className="cp-jumpbar" aria-label="Jump to a settings section">
        <a href="#settings-appearance">Appearance</a>
        <a href="#settings-profile">Your profile</a>
        <a href="#settings-notifications">Notifications</a>
        <a href="#settings-security">Account &amp; security</a>
      </nav>

      <div className="cp-settings-grid">
        <article className="card pad" id="settings-appearance">
          {sectionHead(
            'Appearance',
            'Saved to your account — applies on every device you sign in on.',
          )}
          <div
            className="cp-appearance-options"
            role="radiogroup"
            aria-label="Appearance setting"
          >
            {APPEARANCES.map((a) => {
              const active = appearance === a.id;
              return (
                <button
                  key={a.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => void chooseAppearance(a.id)}
                  className={`cp-appearance-option pressable${active ? ' active' : ''}`}
                >
                  <Icon name={a.icon} size={20} />
                  <span>
                    <strong>{a.label}</strong>
                    <span>{a.hint}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </article>

        <article className="card pad">
          {sectionHead(
            'Session',
            'Your sign-in on this device. To switch accounts, sign out here, then sign in with a different account.',
          )}
          <p className="section-sub" style={{ fontSize: 11 }}>
            Signed in as{' '}
            <strong style={{ color: 'var(--title)' }}>
              {profile.name} · {roleLabel}
            </strong>
          </p>
          <div className={ACTION_ROW}>
            <button
              type="button"
              className="secondary pressable"
              onClick={() => void signOut()}
            >
              <Icon name="logout" size={15} />
              Sign out
            </button>
          </div>
        </article>
      </div>

      <div className="cp-settings-sections">
        <article className="card cp-settings-section">
          {sectionHead(
            'Your account',
            'The profile attached to your workspace.',
            <span className="badge green">{roleLabel}</span>,
          )}
          <div className="cp-settings-account">
            <Avatar name={profile.name} size={52} decorative />
            <div>
              <strong>{profile.name}</strong>
              <span>{profile.email}</span>
            </div>
          </div>
        </article>

        <article className="card cp-settings-section" id="settings-profile">
          {sectionHead(
            'Profile',
            'Keep your team contact details accurate for handoffs.',
            <Icon name="person" size={20} />,
          )}
          <div className="cp-profile-form">
            {field(
              'profile-name',
              'Display name',
              <input
                id="profile-name"
                type="text"
                autoComplete="name"
                value={profileDraft.name}
                onChange={(e) => {
                  setProfileDraft((d) => ({ ...d, name: e.target.value }));
                  setSaved(null);
                }}
                className="control"
              />,
            )}
            {field(
              'profile-email',
              'Work email',
              <input
                id="profile-email"
                type="email"
                autoComplete="email"
                value={profileDraft.email}
                onChange={(e) => {
                  setProfileDraft((d) => ({ ...d, email: e.target.value }));
                  setSaved(null);
                }}
                className="control"
              />,
            )}
            {field(
              'profile-phone',
              'Contact number',
              <input
                id="profile-phone"
                type="tel"
                autoComplete="tel"
                placeholder="Add a work contact number"
                value={profileDraft.phone}
                onChange={(e) => {
                  setProfileDraft((d) => ({ ...d, phone: e.target.value }));
                  setSaved(null);
                }}
                className="control"
              />,
            )}
          </div>
          <div className={ACTION_ROW}>
            <button type="button" className="primary pressable" onClick={saveProfile}>
              Update profile
            </button>
          </div>
        </article>

        <article className="card cp-settings-section">
          {sectionHead(
            'Your workspace',
            'Shortcuts to the tools available to your role.',
          )}
          <div className="cp-settings-tool-grid">
            {(
              [
                ['/', 'home', 'Today', 'Open today'],
                ['/appointments', 'calendar', 'Appointments', 'Open appointments'],
                ['/inbox', 'chat', 'Inbox', 'Open inbox'],
                ['/my-work', 'checkCircle', 'My work', 'Open my work'],
              ] as const
            ).map(([href, icon, label, sub]) => (
              <Link key={href} href={href} className="cp-settings-tool pressable">
                <Icon name={icon} size={17} />
                <span>
                  <strong>{label}</strong>
                  <span>{sub}</span>
                </span>
              </Link>
            ))}
          </div>
        </article>

        <article className="card cp-settings-section" id="settings-notifications">
          {sectionHead(
            'Notifications',
            'Choose which assigned events need immediate attention.',
          )}
          <div className="cp-setting-rows">
            {notificationPrefKinds(role).map(({ kind, label }) => {
              const copy = NOTIFICATION_COPY[kind];
              return (
                <div key={kind} className="cp-setting-row">
                  <div className="cp-setting-copy">
                    <strong>{copy?.title ?? label}</strong>
                    <span>{copy?.sub}</span>
                  </div>
                  <Toggle
                    on={prefs[kind]}
                    onFlip={() => flipPref(kind)}
                    label={label}
                  />
                </div>
              );
            })}
          </div>
          <div className={ACTION_ROW}>
            <button type="button" className="secondary pressable" onClick={resetPrefs}>
              Reset to defaults
            </button>
          </div>
        </article>

        {isAdmin ? (
          <>
            <article className="card cp-settings-section">
              {sectionHead(
                'Clinic profile',
                'Contact details shown in staff workflows.',
              )}
              <div className="cp-settings-form">
                {field(
                  'clinic-name',
                  'Clinic name',
                  <input
                    id="clinic-name"
                    type="text"
                    value={clinicDraft.name}
                    onChange={(e) => {
                      setClinicDraft((d) => ({ ...d, name: e.target.value }));
                      setSaved(null);
                    }}
                    className="control"
                  />,
                  true,
                )}
                {field(
                  'clinic-phone',
                  'Phone number',
                  <input
                    id="clinic-phone"
                    type="tel"
                    value={clinicDraft.phone}
                    onChange={(e) => {
                      setClinicDraft((d) => ({ ...d, phone: e.target.value }));
                      setSaved(null);
                    }}
                    className="control"
                  />,
                )}
                {field(
                  'clinic-hours',
                  'Opening hours',
                  <input
                    id="clinic-hours"
                    type="text"
                    value={clinicDraft.hours}
                    onChange={(e) => {
                      setClinicDraft((d) => ({ ...d, hours: e.target.value }));
                      setSaved(null);
                    }}
                    className="control"
                  />,
                )}
                {field(
                  'clinic-address',
                  'Address',
                  <input
                    id="clinic-address"
                    type="text"
                    value={clinicDraft.address}
                    onChange={(e) => {
                      setClinicDraft((d) => ({ ...d, address: e.target.value }));
                      setSaved(null);
                    }}
                    className="control"
                  />,
                  true,
                )}
              </div>
              <div className={ACTION_ROW}>
                <button type="button" className="primary pressable" onClick={saveClinic}>
                  Save clinic profile
                </button>
              </div>
            </article>

            <article className="card cp-settings-section">
              {sectionHead(
                'Access & roles',
                'Admin-tier controls for team access and clinical permissions.',
              )}
              <div className="cp-setting-note">
                {role === 'superAdmin' ? (
                  <>
                    <strong>Protected Super Admin</strong>
                    Your Super Admin account cannot be demoted or deactivated.
                    The single Admin account can be deactivated or reactivated
                    only by you.
                  </>
                ) : (
                  <>
                    <strong>One protected admin</strong>
                    {userName} is the only admin; only the Super Admin can
                    deactivate or reactivate this account.
                  </>
                )}
              </div>
              <div className={ACTION_ROW}>
                <Link href="/admin" className="primary pressable">
                  Manage access &amp; roles
                </Link>
                <Link href="/admin/team" className="secondary pressable">
                  Manage team
                </Link>
                <Link href="/admin/roles" className="secondary pressable">
                  Role editor
                </Link>
              </div>
              <div className="cp-setting-rows">
                {staff.map((s) => (
                  <div key={s.id} className="cp-setting-row">
                    <div className="cp-setting-copy">
                      <strong>{s.name}</strong>
                      <span>
                        {ROLE_LABEL[s.role]} · {s.contact}
                      </span>
                    </div>
                    <span className="badge">{ROLE_LABEL[s.role]}</span>
                  </div>
                ))}
              </div>
            </article>

            <article className="card cp-settings-section">
              {sectionHead(
                'Booking preferences',
                'Defaults used when staff create appointments.',
              )}
              <div className="cp-settings-form">
                {field(
                  'slot',
                  'Default slot length',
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
                    className="control"
                  >
                    {[15, 20, 30, 45, 60].map((m) => (
                      <option key={m} value={m}>
                        {m} minutes
                      </option>
                    ))}
                  </select>,
                )}
                {field(
                  'lead',
                  'Send reminders',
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
                    className="control"
                  >
                    {[12, 24, 48, 72].map((h) => (
                      <option key={h} value={h}>
                        {h} hours ahead
                      </option>
                    ))}
                  </select>,
                )}
              </div>
              <div className={ACTION_ROW}>
                <button type="button" className="primary pressable" onClick={saveBooking}>
                  Save preferences
                </button>
              </div>
            </article>
          </>
        ) : null}

        <article className="card cp-settings-section" id="settings-security">
          {sectionHead(
            'Account & security',
            'Review the access state for your account.',
            <Icon name="shield" size={20} />,
          )}
          <div className="cp-account-facts">
            <div className="cp-account-fact">
              <span>Role</span>
              <strong>{roleLabel}</strong>
            </div>
            <div className="cp-account-fact">
              <span>Access</span>
              <strong>Active</strong>
            </div>
            <div className="cp-account-fact">
              <span>Sign-in</span>
              <strong>Password sign-in</strong>
            </div>
            <div className="cp-account-fact">
              <span>Session</span>
              <strong>Signed in on this device</strong>
            </div>
          </div>
          <div className="cp-profile-form">
            {field(
              'pw-current',
              'Current password',
              <input
                id="pw-current"
                type="password"
                autoComplete="current-password"
                value={pwCurrent}
                onChange={(e) => setPwCurrent(e.target.value)}
                className="control"
              />,
              true,
            )}
            {field(
              'pw-new',
              'New password',
              <input
                id="pw-new"
                type="password"
                autoComplete="new-password"
                value={pw1}
                onChange={(e) => setPw1(e.target.value)}
                className="control"
              />,
            )}
            {field(
              'pw-confirm',
              'Confirm new password',
              <input
                id="pw-confirm"
                type="password"
                autoComplete="new-password"
                value={pw2}
                onChange={(e) => setPw2(e.target.value)}
                className="control"
              />,
            )}
          </div>
          {pwError ? (
            <p className="pt-2 text-[11px]" role="alert" style={{ color: 'var(--red)' }}>
              {pwError}
            </p>
          ) : null}
          {pwMsg ? (
            <p className="pt-2 text-[11px]" role="status" style={{ color: 'var(--muted)' }}>
              {pwMsg}
            </p>
          ) : null}
          <div className={ACTION_ROW}>
            <button
              type="button"
              className="primary pressable"
              onClick={() => void changePassword()}
            >
              Change password
            </button>
          </div>
          <p className="mt-3 text-[10px]" style={{ color: 'var(--muted)' }}>
            Changing your password signs out your other sessions. For password
            or sign-in help, contact your clinic admin.
          </p>
          <div className={ACTION_ROW}>
            <button
              type="button"
              className="secondary pressable"
              onClick={() => void signOut()}
            >
              Sign out of this session
            </button>
          </div>
        </article>

        <article className="card cp-settings-section wide">
          {sectionHead('About', 'CarePaws staff dashboard information.')}
          <div className="cp-about-row">
            <p>
              A shared workspace for managing appointments, triage reviews,
              customer conversations, clinic orders, inventory, reminders, and
              daily operations.
            </p>
            <span className="cp-version">Version 1.0.0</span>
          </div>
        </article>
      </div>

      {error ? (
        <p className="pt-3 text-[12px]" role="alert" style={{ color: 'var(--red)' }}>
          {error}
        </p>
      ) : null}
      {saved ? (
        <p
          className="flex items-center gap-2 pt-3 text-[12px]"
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
