// Reminders — exact-HTML view-reminders: hero, insight, 4-column
// .reminder-board (Medication / Vaccine / Appointment / Grooming),
// Message templates card (.template-btn row + .form-grid).
// Data-model note: ReminderType is vaccine/checkup/grooming only —
// checkup maps to the Appointment column and Medication has no
// backing type, so it renders honestly empty. Instant-send is
// global: composer sends land in Sent; pending holds seeded rows.
'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { AccessRole } from '@/lib/access';
import {
  REMINDER_TYPE_LABEL,
  SEED_TODAY,
  TEMPLATE_CATEGORIES,
  TEMPLATE_CHANNEL_LABEL,
  formatDate,
  getPet,
  fillTemplateBody,
  upsertIntoList,
  type ClinicSettings,
  type MessageTemplate,
  type Pet,
  type Reminder,
  type ReminderType,
  type TemplateChannel,
} from '@/lib/data';
import {
  createReminder,
  createTemplate,
  generateReminders,
  deleteReminder,
  deleteTemplate,
  reopenReminder,
  restoreReminder,
  restoreTemplate,
  sendReminder,
  updateTemplate,
} from '@/lib/actions';
import {
  Icon,
  PrimaryButton,
  SecondaryButton,
  PetPhoto,
} from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';
import {
  ACTION_ROW,
  BADGE,
  BADGE_TONE,
  BTN_SECONDARY,
  CARD_PAD,
  CONTROL,
  FIELD,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  INSIGHT,
  INSIGHT_P,
  MINI_ROW,
  MINI_SUB,
  MINI_TITLE,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
  SNAPSHOT,
  TEMPLATE_BTN,
  type BadgeTone,
} from '@/components/ui/html';

const TYPES: { id: ReminderType; label: string; template: (pet: string) => string }[] = [
  { id: 'vaccine', label: 'Vaccination due', template: (pet) => `Hi! This is a friendly reminder that ${pet}'s vaccination is due. Reply here to book a slot.` },
  { id: 'checkup', label: 'Checkup due', template: (pet) => `Hi! ${pet} is due for a routine health checkup. Reply here and we'll find a time that suits you.` },
  { id: 'grooming', label: 'Grooming reminder', template: (pet) => `Hi! ${pet} is due for a grooming session — shall we book one in?` },
];


// HTML .reminder-card: pad 11, radius 12, pet tile 30/radius 9,
// 11px title, 9px muted due line, .done-row checkbox "Mark done".
function dueLabel(r: Reminder): string {
  if (r.dueAt === SEED_TODAY) return 'Due today';
  const tomorrow = new Date(`${SEED_TODAY}T00:00:00`);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (r.dueAt === tomorrow.toISOString().slice(0, 10)) return 'Due tomorrow';
  return `Due ${formatDate(r.dueAt)}`;
}

function ReminderBoardCard({
  r,
  onSend,
  onDelete,
}: {
  r: Reminder;
  onSend: (r: Reminder) => void;
  onDelete: (r: Reminder) => void;
}) {
  const pet = getPet(r.petId) ?? (r.petName ? { name: r.petName, photoUrl: undefined } : undefined);
  return (
    <article className="rounded-[12px] border border-[var(--line)] bg-[var(--card)] p-[11px]">
      <div className="flex items-center gap-[9px]">
        <PetPhoto name={pet?.name ?? 'Pet'} photoUrl={pet?.photoUrl} size={30} radius={9} decorative />
        <strong className="min-w-0 flex-1 text-[11px] font-[700] leading-[1.35] text-[var(--title)] [overflow-wrap:anywhere]">
          {pet?.name ?? 'Unknown pet'} · {r.label}
        </strong>
      </div>
      <span className="mt-[3px] block text-[9px] leading-[1.4] text-[var(--muted)]">
        {dueLabel(r)}{r.source ? ` · ${r.source}` : ''}
      </span>
      <div className="flex items-center gap-[7px]">
        <label className="mt-[9px] flex min-h-[44px] cursor-pointer items-center gap-[7px] text-[9px] font-[800] text-[var(--green)]">
          <input
            type="checkbox"
            className="accent-[var(--green)]"
            onChange={() => onSend(r)}
            aria-label={`Mark done: ${r.label} for ${pet?.name ?? 'pet'}`}
          />
          Mark done
        </label>
        <button
          type="button"
          aria-label={`Delete reminder ${r.label}`}
          onClick={() => onDelete(r)}
          className="ml-auto inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-[var(--red)] transition-transform active:scale-[.98]"
        >
          <Icon name="trash" size={16} />
        </button>
      </div>
    </article>
  );
}

function TemplateCard({
  t,
  samplePetId,
  samplePetName,
  onUse,
  onUpdated,
  onDeleted,
  onRestored,
  toast,
}: {
  t: MessageTemplate;
  samplePetId: string;
  samplePetName?: string;
  onUse: (t: MessageTemplate) => void;
  onUpdated: (t: MessageTemplate) => void;
  onDeleted: (t: MessageTemplate) => void;
  onRestored: (t: MessageTemplate) => void;
  toast: (message: string, undo: () => Promise<void>) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(t.name);
  const [channel, setChannel] = useState<TemplateChannel>(t.channel);
  const [category, setCategory] = useState(t.category);
  const [body, setBody] = useState(t.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const filled = fillTemplateBody(t.body, samplePetId, { petName: samplePetName });

  async function save() {
    setBusy(true);
    setError(null);
    const res = await updateTemplate(t.id, { name, channel, category, body });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onUpdated(res.template);
    setEditing(false);
  }

  async function remove() {
    const res = await deleteTemplate(t.id);
    if (!res.ok) return;
    onDeleted(res.template);
    toast(`Template “${t.name}” deleted.`, async () => {
      const back = await restoreTemplate(res.template);
      if (back.ok) onRestored(back.template);
    });
  }

  return (
    <div className={CARD_PAD}>
      {editing ? (
        <div className="flex flex-col gap-3">
          <div>
            <label className={FIELD} htmlFor={`tm-name-${t.id}`}>
              Name
            </label>
            <input
              id={`tm-name-${t.id}`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={CONTROL}
            />
          </div>
          <div className="flex gap-3">
            <div className="min-w-0 flex-1">
              <label className={FIELD} htmlFor={`tm-channel-${t.id}`}>
                Channel
              </label>
              <select
                id={`tm-channel-${t.id}`}
                value={channel}
                onChange={(e) => setChannel(e.target.value as TemplateChannel)}
                className={CONTROL}
              >
                {(['SMS', 'Push', 'Both'] as const).map((c) => (
                  <option key={c} value={c}>
                    {TEMPLATE_CHANNEL_LABEL[c]}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-0 flex-1">
              <label className={FIELD} htmlFor={`tm-cat-${t.id}`}>
                Category
              </label>
              <select
                id={`tm-cat-${t.id}`}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className={CONTROL}
              >
                {[...new Set([...TEMPLATE_CATEGORIES, t.category])].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className={FIELD} htmlFor={`tm-body-${t.id}`}>
              Message — use {'{{petName}}'}, {'{{ownerName}}'}, {'{{date}}'}
            </label>
            <textarea
              id={`tm-body-${t.id}`}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={3}
              className={CONTROL}
            />
          </div>
          {error ? (
            <p className="m-0 text-[10px] font-[700] text-[var(--red)]" role="alert" style={{ color: 'var(--red)' }}>
              {error}
            </p>
          ) : null}
          <div className="flex gap-2">
            <PrimaryButton label="Save" disabled={busy} onClick={save} />
            <SecondaryButton label="Cancel" disabled={busy} onClick={() => setEditing(false)} />
          </div>
        </div>
      ) : (
        <>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <strong className={MINI_TITLE}>{t.name}</strong>
              <span className={MINI_SUB}>{t.category}</span>
            </div>
            <span className={`${BADGE} ${BADGE_TONE.blue} shrink-0`}>
              <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
              {TEMPLATE_CHANNEL_LABEL[t.channel]}
            </span>
          </div>
          <p className="mb-0 mt-2 rounded-[11px] bg-[var(--field)] p-3 text-[11px] leading-[1.45] text-[var(--text)]">
            {filled ?? t.body}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <SecondaryButton label="Use template" onClick={() => onUse(t)} />
            <SecondaryButton label="Edit" onClick={() => setEditing(true)} />
            <button
              type="button"
              aria-label={`Delete template ${t.name}`}
              onClick={remove}
              className="inline-flex min-h-[44px] items-center rounded-[11px] border border-[color-mix(in_srgb,var(--red)_35%,var(--line))] bg-transparent px-[15px] text-[12px] font-[800] text-[var(--red)] transition-[background,transform] duration-150 hover:bg-[var(--red-bg)] active:scale-[.98]"
            >
              Delete
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function NewTemplateForm({ onCreated }: { onCreated: (t: MessageTemplate) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [channel, setChannel] = useState<TemplateChannel>('Both');
  const [category, setCategory] = useState<string>(TEMPLATE_CATEGORIES[0]);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    const res = await createTemplate({ name, channel, category, body });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onCreated(res.template);
    setName('');
    setBody('');
    setChannel('Both');
    setCategory(TEMPLATE_CATEGORIES[0]);
    setOpen(false);
  }

  if (!open) {
    return (
      <SecondaryButton label="New template" onClick={() => setOpen(true)} />
    );
  }

  return (
    <div className={CARD_PAD}>
      <div className="flex flex-col gap-3">
        <div>
          <label className={FIELD} htmlFor="nt-name">
            Name
          </label>
          <input
            id="nt-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={CONTROL}
          />
        </div>
        <div className="flex gap-3">
          <div className="min-w-0 flex-1">
            <label className={FIELD} htmlFor="nt-channel">
              Channel
            </label>
            <select
              id="nt-channel"
              value={channel}
              onChange={(e) => setChannel(e.target.value as TemplateChannel)}
              className={CONTROL}
            >
              {(['SMS', 'Push', 'Both'] as const).map((c) => (
                <option key={c} value={c}>
                  {TEMPLATE_CHANNEL_LABEL[c]}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-0 flex-1">
            <label className={FIELD} htmlFor="nt-cat">
              Category
            </label>
            <select
              id="nt-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className={CONTROL}
            >
              {TEMPLATE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label className={FIELD} htmlFor="nt-body">
            Message — use {'{{petName}}'}, {'{{ownerName}}'}, {'{{date}}'}
          </label>
          <textarea
            id="nt-body"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={3}
            className={CONTROL}
          />
        </div>
        {error ? (
          <p className="m-0 text-[10px] font-[700] text-[var(--red)]" role="alert" style={{ color: 'var(--red)' }}>
            {error}
          </p>
        ) : null}
        <div className="flex gap-2">
          <PrimaryButton label="Save template" disabled={busy} onClick={submit} />
          <SecondaryButton label="Cancel" disabled={busy} onClick={() => setOpen(false)} />
        </div>
      </div>
    </div>
  );
}

export interface RemindersScreenProps {
  role: AccessRole;
  initialReminders: Reminder[];
  initialTemplates: MessageTemplate[];
  pets: Pet[];
  clinic: ClinicSettings['clinic'];
}

// Client screen for /reminders. The list is seeded from the server per
// request (see page.tsx); the return-value pattern keeps it fresh for
// this page's own mutations (send / reopen / composer / templates).
export default function RemindersScreen({
  initialReminders,
  initialTemplates,
  pets,
  clinic,
}: RemindersScreenProps) {
  const [reminders, setReminders] = useState<Reminder[]>(initialReminders);
  const [templates, setTemplates] = useState<MessageTemplate[]>(initialTemplates);
  // Fresh server props on navigation / revalidation replace local state
  // (own mutations already match server truth via return values).
  // Render-phase adjustment (React's documented prop-change pattern):
  // an effect-based sync trips the set-state-in-effect lint rule.
  const [prevReminders, setPrevReminders] = useState(initialReminders);
  if (prevReminders !== initialReminders) {
    setPrevReminders(initialReminders);
    setReminders(initialReminders);
  }
  const [prevTemplates, setPrevTemplates] = useState(initialTemplates);
  if (prevTemplates !== initialTemplates) {
    setPrevTemplates(initialTemplates);
    setTemplates(initialTemplates);
  }
  const [petId, setPetId] = useState(pets[0]?.id ?? '');
  const [typeId, setTypeId] = useState<ReminderType>('vaccine');
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [dueAt, setDueAt] = useState(SEED_TODAY);
  const [samplePetId, setSamplePetId] = useState(pets[0]?.id ?? '');
  const [channel, setChannel] = useState<TemplateChannel>('Both');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [generateResult, setGenerateResult] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    undo?: () => Promise<void>;
  } | null>(null);

  const pending = reminders.filter((r) => r.status === 'pending');
  const sent = reminders.filter((r) => r.status === 'sent');

  const pet = pets.find((p) => p.id === petId) ?? getPet(petId);
  const type = TYPES.find((t) => t.id === typeId) ?? TYPES[0];
  const template = templateId ? templates.find((t) => t.id === templateId) : undefined;
  const preview = template
    ? fillTemplateBody(template.body, petId, { petName: pet?.name })
    : `${type.template(pet?.name ?? 'your pet')} — ${clinic.name}, ${clinic.phone}`;

  function showToast(message: string, undo: () => Promise<void>) {
    setToast({ message, undo });
  }

  function replace(updated: Reminder) {
    setReminders((prev) =>
      [...prev.filter((x) => x.id !== updated.id), updated].sort((a, b) => {
        if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
        return a.status === 'pending'
          ? a.dueAt.localeCompare(b.dueAt)
          : b.createdAt.localeCompare(a.createdAt);
      }),
    );
  }

  function replaceTemplate(updated: MessageTemplate) {
    setTemplates((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
  }

  /** Undo of delete: append the restored template when it is not in the list. */
  function restoreIntoList(restored: MessageTemplate) {
    setTemplates((prev) => upsertIntoList(prev, restored));
  }

  async function doSend(r: Reminder) {
    const res = await sendReminder(r.id);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    replace(res.reminder);
    showToast(`Reminder sent to ${r.petName ?? getPet(r.petId)?.name ?? 'owner'}.`, async () => {
      const back = await reopenReminder(r.id);
      if (back.ok) replace(back.reminder);
    });
  }

  async function doDelete(r: Reminder) {
    const snapshot = { ...r };
    const res = await deleteReminder(r.id);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setReminders((prev) => prev.filter((x) => x.id !== r.id));
    showToast('Reminder deleted.', async () => {
      const back = await restoreReminder(snapshot);
      if (back.ok) replace(back.reminder);
    });
  }

  async function doSet() {
    if (!pet) return;
    setBusy(true);
    setError(null);
    // Joanne 2026-12-22: composing sends instantly — no pending step.
    const r = await createReminder({
      petId: pet.id,
      type: typeId,
      label: template ? template.name : type.label,
      dueAt,
      source: template
        ? `Template · ${template.name} · ${TEMPLATE_CHANNEL_LABEL[channel]}`
        : `Reminder composer · ${TEMPLATE_CHANNEL_LABEL[channel]}`,
      sendNow: true,
    });
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    replace(r.reminder);
    showToast(`Reminder sent to ${pet.name} — due ${formatDate(dueAt)}.`, async () => {
      const back = await deleteReminder(r.reminder.id);
      if (back.ok) setReminders((prev) => prev.filter((x) => x.id !== r.reminder.id));
    });
  }

  /** Generate pending reminders from vaccination/appointment due
   *  dates (deduped server-side). In-app only — nothing is sent. */
  async function doGenerate() {
    setGenerating(true);
    setError(null);
    setGenerateResult(null);
    const r = await generateReminders();
    setGenerating(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    for (const created of r.created) replace(created);
    setGenerateResult(
      r.createdCount > 0
        ? `Created ${r.createdCount} pending reminder${r.createdCount === 1 ? '' : 's'} from due dates (${r.skippedCount} already covered). Review them below, then mark done to send — no SMS or email was sent.`
        : `Nothing new to generate — ${r.skippedCount} due item${r.skippedCount === 1 ? ' is' : 's are'} already covered by existing reminders.`,
    );
  }

  function pickTemplate(t: MessageTemplate) {
    setTemplateId(t.id);
    setChannel(t.channel);
    document.getElementById('reminder-composer')?.scrollIntoView({ behavior: 'smooth' });
  }

  const dueToday = pending.filter((r) => r.dueAt <= SEED_TODAY);
  const columns: {
    title: string;
    tone: BadgeTone;
    badge: (n: number) => string;
    rows: Reminder[];
  }[] = [
    { title: 'Medication', tone: 'red', badge: (n) => `${n} due`, rows: [] },
    {
      title: 'Vaccine',
      tone: 'amber',
      badge: (n) => `${n} upcoming`,
      rows: pending.filter((r) => r.type === 'vaccine'),
    },
    {
      title: 'Appointment',
      tone: 'blue',
      badge: (n) => `${n} upcoming`,
      rows: pending.filter((r) => r.type === 'checkup'),
    },
    {
      title: 'Grooming',
      tone: 'green',
      badge: (n) => `${n} planned`,
      rows: pending.filter((r) => r.type === 'grooming'),
    },
  ];

  return (
    <>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Reminders</h1>
          <p className={HERO_SUB}>
            Work top-down: what is due today comes first. Tick Mark done as you finish each one.
          </p>
        </div>
        <span className={SNAPSHOT}>Due dates shown in clinic time</span>
      </div>

      <div className={INSIGHT}>
        <p className={INSIGHT_P}>
          <strong className="text-[var(--title)]">Due today:</strong>{' '}
          {dueToday.length > 0
            ? `${dueToday
                .map((r) => `${r.petName ?? getPet(r.petId)?.name ?? 'Pet'} — ${r.label}`)
                .join('; ')}. Everything else is tomorrow or later.`
            : 'nothing is due today. Everything below is tomorrow or later.'}
        </p>
        <span className="flex flex-wrap gap-2">
          <button
            type="button"
            className={BTN_SECONDARY}
            onClick={doGenerate}
            disabled={generating}
            aria-label="Generate reminders from vaccination and appointment due dates"
          >
            {generating ? 'Generating…' : 'Generate reminders'}
          </button>
          <Link href="/" className={BTN_SECONDARY}>
            Back to Today
          </Link>
        </span>
      </div>
      {generateResult ? (
        <p className="mb-4 mt-0 text-[12px] font-[700] text-[var(--title)]" role="status">
          {generateResult}
        </p>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-3 min-[621px]:grid-cols-2 min-[1121px]:grid-cols-4">
        {columns.map((col) => (
          <section
            key={col.title}
            aria-label={`${col.title} reminders`}
            className="rounded-[16px] border border-[var(--line)] p-[14px] shadow-[var(--glass-sheen)] [backdrop-filter:var(--glass-blur)]"
            style={{ background: 'color-mix(in srgb, var(--card) 70%, var(--bg))' }}
          >
            <div className={SECTION_HEAD}>
              <h2 className="m-0 font-[family-name:var(--font-display)] text-[14px] font-[700] leading-[1.2] tracking-[-.018em] text-[var(--title)]">
                {col.title}
              </h2>
              <span className={`${BADGE} ${BADGE_TONE[col.tone]} shrink-0`}>
                <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
                {col.badge(col.rows.length)}
              </span>
            </div>
            <div className="grid gap-[10px]">
              {col.rows.map((r) => (
                <ReminderBoardCard key={r.id} r={r} onSend={doSend} onDelete={doDelete} />
              ))}
              {col.rows.length === 0 ? (
                <p className="m-0 text-[11px] text-[var(--muted)]">Nothing due.</p>
              ) : null}
            </div>
          </section>
        ))}
      </div>

      <article id="reminder-composer" className={`${CARD_PAD} mt-[17px] scroll-mt-24`}>
        <div className={SECTION_HEAD}>
          <div>
            <h2 className={SECTION_TITLE}>Message templates</h2>
            <p className={SECTION_SUB}>
              Two-way SMS and push templates beyond appointment reminders.
            </p>
          </div>
          <span className={`${BADGE} ${BADGE_TONE.blue} shrink-0`}>
            <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
            SMS · Push
          </span>
        </div>
        <div className="mt-[7px] flex flex-wrap gap-[7px]" aria-label="Message templates">
          {templates.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={templateId === t.id}
              onClick={() => pickTemplate(t)}
              className={TEMPLATE_BTN}
              style={
                templateId === t.id
                  ? { borderColor: 'var(--taupe)', background: 'var(--brand-soft)' }
                  : undefined
              }
            >
              {t.name}
            </button>
          ))}
        </div>
        <div className="mt-3 grid gap-3 min-[621px]:grid-cols-2">
          <label className={FIELD} htmlFor="rem-channel">
            Channel
            <select
              id="rem-channel"
              value={channel}
              onChange={(e) => setChannel(e.target.value as TemplateChannel)}
              className={CONTROL}
            >
              <option value="SMS">SMS</option>
              <option value="Push">Push notification</option>
              <option value="Both">SMS and push</option>
            </select>
          </label>
          <label className={FIELD} htmlFor="rem-pet">
            Send to
            <select
              id="rem-pet"
              value={petId}
              onChange={(e) => setPetId(e.target.value)}
              className={CONTROL}
            >
              {pets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.petCode}
                </option>
              ))}
            </select>
          </label>
          <label className={FIELD} htmlFor="rem-type">
            Type
            <select
              id="rem-type"
              value={typeId}
              onChange={(e) => setTypeId(e.target.value as ReminderType)}
              className={CONTROL}
            >
              {TYPES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label className={FIELD} htmlFor="rem-due">
            Due date
            <input
              id="rem-due"
              type="date"
              value={dueAt}
              onChange={(e) => setDueAt(e.target.value)}
              className={CONTROL}
            />
          </label>
          <label className={`${FIELD} min-[621px]:col-span-2`} htmlFor="rem-message">
            Message
            <textarea
              id="rem-message"
              value={preview}
              readOnly
              maxLength={320}
              rows={3}
              placeholder="Pick a template or write the message…"
              className={`${CONTROL} min-h-[70px] resize-y`}
            />
          </label>
        </div>
        {template ? (
          <p className="mb-0 mt-2 text-[10px] text-[var(--muted)]">
            Template: {template.name}.{' '}
            <button
              type="button"
              onClick={() => setTemplateId(null)}
              className="min-h-[44px] font-[800] text-[var(--accent-text,var(--brand))] underline underline-offset-[3px]"
            >
              Clear
            </button>
          </p>
        ) : null}
        {error ? (
          <p className="mb-0 mt-2 text-[10px] font-[700] text-[var(--red)]" role="alert">
            {error}
          </p>
        ) : null}
        <div className={ACTION_ROW}>
          <PrimaryButton label="Send message" onClick={doSet} disabled={busy || !pet} />
        </div>
      </article>

      <article className={`${CARD_PAD} mt-[17px]`}>
        <div className={SECTION_HEAD}>
          <div>
            <h2 className={SECTION_TITLE}>Templates</h2>
            <p className={SECTION_SUB}>Edit the saved SMS and push templates.</p>
          </div>
        </div>
        <div className="mb-3 flex items-center gap-2">
          <label className="shrink-0 text-[10px] font-[720] text-[var(--muted)]" htmlFor="tm-sample-pet">
            Preview as
          </label>
          <select
            id="tm-sample-pet"
            value={samplePetId}
            onChange={(e) => setSamplePetId(e.target.value)}
            className={CONTROL}
          >
            {pets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.petCode}
              </option>
            ))}
          </select>
        </div>
        <div className="grid items-start gap-[17px] min-[901px]:grid-cols-2">
          {templates.map((t) => (
            <TemplateCard
              key={t.id}
              t={t}
              samplePetId={samplePetId}
              samplePetName={pets.find((p) => p.id === samplePetId)?.name}
              onUse={pickTemplate}
              onUpdated={replaceTemplate}
              onDeleted={(gone) => setTemplates((prev) => prev.filter((x) => x.id !== gone.id))}
              onRestored={restoreIntoList}
              toast={showToast}
            />
          ))}
        </div>
        <div className="mt-4">
          <NewTemplateForm onCreated={(t) => setTemplates((prev) => [...prev, t])} />
        </div>
      </article>

      {sent.length > 0 ? (
        <article className={`${CARD_PAD} mt-[17px]`}>
          <div className={SECTION_HEAD}>
            <div>
              <h2 className={SECTION_TITLE}>Sent ({sent.length})</h2>
              <p className={SECTION_SUB}>Reminders already sent to families.</p>
            </div>
          </div>
          <div>
            {sent.map((r) => {
              const pet = getPet(r.petId) ?? (r.petName ? { name: r.petName } : undefined);
              return (
                <div key={r.id} className={MINI_ROW}>
                  <div className="min-w-0">
                    <strong className={MINI_TITLE}>
                      {pet?.name ?? 'Unknown pet'} · {r.label}
                    </strong>
                    <span className={MINI_SUB}>
                      {REMINDER_TYPE_LABEL[r.type]} · Due {formatDate(r.dueAt)}
                      {r.source ? ` · ${r.source}` : ''}
                    </span>
                  </div>
                  <span className="flex items-center gap-[7px]">
                    <span className={`${BADGE} ${BADGE_TONE.green}`}>
                      <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
                      Sent
                    </span>
                    <button
                      type="button"
                      aria-label={`Delete reminder ${r.label}`}
                      onClick={() => doDelete(r)}
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-[var(--red)] transition-transform active:scale-[.98]"
                    >
                      <Icon name="trash" size={16} />
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        </article>
      ) : null}

      {toast ? (
        <UndoToast
          message={toast.message}
          onUndo={
            toast.undo
              ? () => {
                  toast.undo?.();
                  setToast(null);
                }
              : undefined
          }
          onDone={() => setToast(null)}
        />
      ) : null}
    </>
  );
}
