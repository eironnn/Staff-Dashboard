// Reminders — Phase K1: real (demo-recorded) reminder list wired to the
// vaccination "Send reminder" button on pet profiles. Phase K4 adds message
// templates (two-way SMS/push). Sending is simulated in the demo; the page
// carries the demo label. 2026-12-22: instant-send is global (Joanne's
// decision) — composer and pet-profile reminders land in Sent; the Pending
// list holds seeded reminders until sent or deleted.
'use client';

import { useState } from 'react';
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
  deleteReminder,
  deleteTemplate,
  reopenReminder,
  restoreReminder,
  restoreTemplate,
  sendReminder,
  updateTemplate,
} from '@/lib/actions';
import {
  Chip,
  DataRow,
  Icon,
  PrimaryButton,
  RowList,
  SecondaryButton,
  SectionHeader,
  PetPhoto,
} from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';
import { CARD_PAD, HERO_TITLE, REQUEST_CARD } from '@/components/ui/html';

const TYPES: { id: ReminderType; label: string; template: (pet: string) => string }[] = [
  { id: 'vaccine', label: 'Vaccination due', template: (pet) => `Hi! This is a friendly reminder that ${pet}'s vaccination is due. Reply here to book a slot.` },
  { id: 'checkup', label: 'Checkup due', template: (pet) => `Hi! ${pet} is due for a routine health checkup. Reply here and we'll find a time that suits you.` },
  { id: 'grooming', label: 'Grooming reminder', template: (pet) => `Hi! ${pet} is due for a grooming session — shall we book one in?` },
];

const fieldBox = { background: 'var(--field)', border: '1px solid var(--line)', borderRadius: 12 } as const;

function ReminderRow({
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
    <DataRow
      leading={<PetPhoto name={pet?.name ?? 'Pet'} photoUrl={pet?.photoUrl} decorative />}
      title={r.label}
      subtitle={`${pet?.name ?? 'Unknown pet'} · ${REMINDER_TYPE_LABEL[r.type]} · Due ${formatDate(r.dueAt)}${r.source ? ` · ${r.source}` : ''}`}
      label={`${r.label} for ${pet?.name}, due ${formatDate(r.dueAt)}`}
      trailing={
        <span className="flex shrink-0 flex-col items-end gap-1 min-[560px]:flex-row min-[560px]:items-center">
          {r.status === 'pending' ? (
            <SecondaryButton label="Send" icon="send" compact onClick={() => onSend(r)} />
          ) : (
            <span className="t-footnote-emph shrink-0" style={{ color: 'var(--green)' }}>
              Sent
            </span>
          )}
          <button
            type="button"
            aria-label={`Delete reminder ${r.label}`}
            onClick={() => onDelete(r)}
            className="pressable inline-flex min-h-[44px] min-w-[44px] items-center justify-center"
            style={{ color: 'var(--red)' }}
          >
            <Icon name="trash" size={18} />
          </button>
        </span>
      }
    />
  );
}

// HTML .reminder-card: pad 11, radius 12, pet tile 30, 11px title, 9px meta.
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
    <div className="rounded-[12px] border border-[var(--line)] bg-[var(--card)] p-[11px]">
      <div className="flex items-center gap-[9px]">
        <PetPhoto name={pet?.name ?? 'Pet'} photoUrl={pet?.photoUrl} size={30} radius={9} decorative />
        <strong className="min-w-0 flex-1 truncate text-[11px] text-[var(--title)]">
          {pet?.name ?? 'Unknown pet'}
        </strong>
      </div>
      <strong className="mt-2 block text-[11px] leading-[1.35] text-[var(--title)]">{r.label}</strong>
      <span className="mt-[3px] block text-[10px] text-[var(--muted)]">
        Due {formatDate(r.dueAt)}{r.source ? ` · ${r.source}` : ''}
      </span>
      <div className="mt-2 flex flex-wrap items-center gap-[7px]">
        <SecondaryButton label="Send" icon="send" compact onClick={() => onSend(r)} />
        <button
          type="button"
          aria-label={`Delete reminder ${r.label}`}
          onClick={() => onDelete(r)}
          className="pressable inline-flex min-h-[44px] min-w-[44px] items-center justify-center"
          style={{ color: 'var(--red)' }}
        >
          <Icon name="trash" size={18} />
        </button>
      </div>
    </div>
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
    <div className={`${REQUEST_CARD}`}>
      {editing ? (
        <div className="flex flex-col gap-3">
          <div>
            <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor={`tm-name-${t.id}`}>
              Name
            </label>
            <input
              id={`tm-name-${t.id}`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
              style={fieldBox}
            />
          </div>
          <div className="flex gap-3">
            <div className="min-w-0 flex-1">
              <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor={`tm-channel-${t.id}`}>
                Channel
              </label>
              <select
                id={`tm-channel-${t.id}`}
                value={channel}
                onChange={(e) => setChannel(e.target.value as TemplateChannel)}
                className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
                style={fieldBox}
              >
                {(['SMS', 'Push', 'Both'] as const).map((c) => (
                  <option key={c} value={c}>
                    {TEMPLATE_CHANNEL_LABEL[c]}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-0 flex-1">
              <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor={`tm-cat-${t.id}`}>
                Category
              </label>
              <select
                id={`tm-cat-${t.id}`}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
                style={fieldBox}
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
            <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor={`tm-body-${t.id}`}>
              Message — use {'{{petName}}'}, {'{{ownerName}}'}, {'{{date}}'}
            </label>
            <textarea
              id={`tm-body-${t.id}`}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={3}
              className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
              style={fieldBox}
            />
          </div>
          {error ? (
            <p className="t-body" role="alert" style={{ color: 'var(--red)' }}>
              {error}
            </p>
          ) : null}
          <div className="flex gap-2">
            <PrimaryButton label="Save" compact disabled={busy} onClick={save} />
            <SecondaryButton label="Cancel" compact disabled={busy} onClick={() => setEditing(false)} />
          </div>
        </div>
      ) : (
        <>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="t-headline">{t.name}</p>
              <p className="t-footnote mt-0.5">{t.category}</p>
            </div>
            <Chip label={TEMPLATE_CHANNEL_LABEL[t.channel]} compact icon="send" />
          </div>
          <p className="mt-2 rounded-[16px] border border-[var(--line)] px-[15px] py-3 text-[12px] leading-[1.55] text-[var(--muted)]" style={{ background: 'linear-gradient(160deg, var(--field), color-mix(in srgb, var(--brand-soft) 60%, var(--field)))' }}>
            {filled ?? t.body}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <SecondaryButton label="Use template" compact onClick={() => onUse(t)} />
            <button
              type="button"
              aria-label={`Edit template ${t.name}`}
              onClick={() => setEditing(true)}
              className="pressable inline-flex min-h-[44px] min-w-[44px] items-center justify-center"
              style={{ color: 'var(--brand-strong)' }}
            >
              <Icon name="pencil" size={18} />
            </button>
            <button
              type="button"
              aria-label={`Delete template ${t.name}`}
              onClick={remove}
              className="pressable inline-flex min-h-[44px] min-w-[44px] items-center justify-center"
              style={{ color: 'var(--red)' }}
            >
              <Icon name="trash" size={18} />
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
      <SecondaryButton label="New template" icon="plus" compact onClick={() => setOpen(true)} />
    );
  }

  return (
    <div className={`${REQUEST_CARD}`}>
      <div className="flex flex-col gap-3">
        <div>
          <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor="nt-name">
            Name
          </label>
          <input
            id="nt-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
            style={fieldBox}
          />
        </div>
        <div className="flex gap-3">
          <div className="min-w-0 flex-1">
            <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor="nt-channel">
              Channel
            </label>
            <select
              id="nt-channel"
              value={channel}
              onChange={(e) => setChannel(e.target.value as TemplateChannel)}
              className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
              style={fieldBox}
            >
              {(['SMS', 'Push', 'Both'] as const).map((c) => (
                <option key={c} value={c}>
                  {TEMPLATE_CHANNEL_LABEL[c]}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-0 flex-1">
            <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor="nt-cat">
              Category
            </label>
            <select
              id="nt-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
              style={fieldBox}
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
          <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor="nt-body">
            Message — use {'{{petName}}'}, {'{{ownerName}}'}, {'{{date}}'}
          </label>
          <textarea
            id="nt-body"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={3}
            className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
            style={fieldBox}
          />
        </div>
        {error ? (
          <p className="t-body" role="alert" style={{ color: 'var(--red)' }}>
            {error}
          </p>
        ) : null}
        <div className="flex gap-2">
          <PrimaryButton label="Save template" compact disabled={busy} onClick={submit} />
          <SecondaryButton label="Cancel" compact disabled={busy} onClick={() => setOpen(false)} />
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; undo: () => Promise<void> } | null>(null);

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
      source: template ? `Template · ${template.name}` : 'Reminder composer',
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

  function useTemplate(t: MessageTemplate) {
    setTemplateId(t.id);
    document.getElementById('reminder-composer')?.scrollIntoView({ behavior: 'smooth' });
  }

  return (
    <>
      <h1 className={`${HERO_TITLE} pt-6`}>Reminders</h1>
      <p className="mb-6 mt-[9px] text-[15px] leading-[1.45] text-[var(--muted)]">
        What to do: check what is due — vaccines and checkups first — pick a
        message template, then send. Reminders send right away — from here
        or a pet&apos;s profile — and land in the Sent list. Reminders are
        recorded in the system.
      </p>

      {pending.length > 0 ? (
        <>
          <SectionHeader title={`Pending (${pending.length})`} />
          {/* HTML .reminder-board: category columns (live types only —
              no medication type exists in the data model). */}
          <div className="grid grid-cols-1 items-start gap-3 min-[621px]:grid-cols-2 min-[1100px]:grid-cols-3 min-[1500px]:grid-cols-4">
            {(['vaccine', 'checkup', 'grooming'] as ReminderType[]).map((type) => {
              const inColumn = pending.filter((r) => r.type === type);
              return (
                <section
                  key={type}
                  aria-label={`${REMINDER_TYPE_LABEL[type]} reminders`}
                  className="rounded-[16px] border border-[var(--line)] p-[14px] shadow-[var(--glass-sheen)] [backdrop-filter:var(--glass-blur)]"
                  style={{ background: 'color-mix(in srgb, var(--card) 70%, var(--bg))' }}
                >
                  <h2 className="text-[14px] font-[750] leading-[1.2] tracking-[-.018em] text-[var(--title)]">
                    {REMINDER_TYPE_LABEL[type]}{' '}
                    <span className="text-[10px] font-[650] text-[var(--taupe)]">
                      {inColumn.length} due
                    </span>
                  </h2>
                  <div className="mt-3 grid gap-[10px]">
                    {inColumn.map((r) => (
                      <ReminderBoardCard key={r.id} r={r} onSend={doSend} onDelete={doDelete} />
                    ))}
                    {inColumn.length === 0 ? (
                      <p className="text-[11px] text-[var(--muted)]">Nothing due.</p>
                    ) : null}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      ) : null}

      <SectionHeader title="Message templates" icon="chat" />
      <p className="t-footnote pb-2" style={{ color: 'var(--muted)' }}>
        Two-way SMS/push templates. Messages are recorded in the system. “Use
        template” prefills the composer below.
      </p>
      <div className="flex items-center gap-2 pb-2">
        <label className="t-footnote shrink-0" htmlFor="tm-sample-pet">
          Preview as
        </label>
        <select
          id="tm-sample-pet"
          value={samplePetId}
          onChange={(e) => setSamplePetId(e.target.value)}
          className="t-body min-h-[44px] min-w-0 flex-1 px-3 py-2 outline-none"
          style={fieldBox}
        >
          {pets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {p.petCode}
            </option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-1 items-start gap-[17px] min-[900px]:grid-cols-2">
        {templates.map((t) => (
          <TemplateCard
            key={t.id}
            t={t}
            samplePetId={samplePetId}
            samplePetName={pets.find((p) => p.id === samplePetId)?.name}
            onUse={useTemplate}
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

      <div id="reminder-composer" className="scroll-mt-24">
        <SectionHeader title="New reminder" />
      </div>
      <div className={`${CARD_PAD}`}>
        <div className="flex flex-col gap-3">
          {template ? (
            <div className="flex flex-wrap items-center gap-2">
              <Chip label={`Template: ${template.name}`} compact icon="chat" />
              <button
                type="button"
                onClick={() => setTemplateId(null)}
                className="pressable t-footnote min-h-[44px] min-w-[44px] px-1 font-semibold underline"
                style={{ color: 'var(--brand-strong)' }}
              >
                Clear
              </button>
            </div>
          ) : null}
          <div className="flex items-center gap-2">
            <label className="t-footnote w-16 shrink-0 min-[480px]:w-20" htmlFor="rem-pet">
              Pet
            </label>
            <select
              id="rem-pet"
              value={petId}
              onChange={(e) => setPetId(e.target.value)}
              className="t-body min-h-[44px] min-w-0 flex-1 px-3 py-2 outline-none"
              style={fieldBox}
            >
              {pets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.petCode}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <label className="t-footnote w-16 shrink-0 min-[480px]:w-20" htmlFor="rem-type">
              Type
            </label>
            <select
              id="rem-type"
              value={typeId}
              onChange={(e) => setTypeId(e.target.value as ReminderType)}
              className="t-body min-h-[44px] min-w-0 flex-1 px-3 py-2 outline-none"
              style={fieldBox}
            >
              {TYPES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <label className="t-footnote w-16 shrink-0 min-[480px]:w-20" htmlFor="rem-due">
              Due date
            </label>
            <input
              id="rem-due"
              type="date"
              value={dueAt}
              onChange={(e) => setDueAt(e.target.value)}
              className="t-body min-h-[44px] min-w-0 flex-1 px-3 py-2 outline-none"
              style={fieldBox}
            />
          </div>
          <div>
            <p className="t-footnote pb-1">Preview</p>
            <p className="rounded-[16px] border border-[var(--line)] px-[15px] py-3 text-[12px] leading-[1.55] text-[var(--muted)]" style={{ background: 'linear-gradient(160deg, var(--field), color-mix(in srgb, var(--brand-soft) 60%, var(--field)))' }}>
              {preview}
            </p>
          </div>
          {error ? (
            <p className="t-body" role="alert" style={{ color: 'var(--red)' }}>
              {error}
            </p>
          ) : null}
          <PrimaryButton label="Send reminder" icon="send" compact onClick={doSet} disabled={busy || !pet} />
        </div>
      </div>

      {sent.length > 0 ? (
        <>
          <SectionHeader title={`Sent (${sent.length})`} />
          <RowList>
            {sent.map((r) => (
              <ReminderRow key={r.id} r={r} onSend={doSend} onDelete={doDelete} />
            ))}
          </RowList>
        </>
      ) : null}

      {toast ? (
        <UndoToast
          message={toast.message}
          onUndo={() => {
            toast.undo();
            setToast(null);
          }}
          onDone={() => setToast(null)}
        />
      ) : null}
    </>
  );
}
