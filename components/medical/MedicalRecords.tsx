// MedicalRecords — Phase K1: visit history (SOAP), vaccinations with
// "Send reminder", lab results, prescriptions, and a native-SVG weight chart.
// Demo: every clinical value here is simulated seed data (labeled below).
'use client';

import { useState, type ChangeEvent } from 'react';
import {
  SEED_TODAY,
  formatDate,
  type LabResult,
  type Prescription,
  type Vaccination,
  type VisitNote,
  type VisitNoteInput,
  type WeightEntry,
} from '@/lib/data';
import {
  addVisitNote,
  createReminder,
  deleteReminder,
  deleteVisitNote,
  updateVisitNote,
} from '@/lib/actions';
import {
  DataRow,
  Icon,
  PrimaryButton,
  RowList,
  SecondaryButton,
  SectionHeader,
  SoftCard,
} from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';

const EMPTY_FORM: VisitNoteInput = {
  date: SEED_TODAY,
  vet: '',
  subjective: '',
  objective: '',
  assessment: '',
  plan: '',
  dischargeInstructions: '',
  consentSigned: false,
};

const fieldBox = { background: 'var(--field-bg)', borderRadius: 14 } as const;
const inputCls =
  't-body w-full bg-transparent py-3 outline-none placeholder:text-[var(--taupe)]';

// ---------------------------------------------------------------- weight chart

function WeightChart({ entries }: { entries: WeightEntry[] }) {
  if (entries.length === 0) {
    return <p className="t-footnote">No weight entries yet.</p>;
  }
  const W = 340;
  const H = 150;
  const PL = 36;
  const PR = 12;
  const PT = 14;
  const PB = 26;
  const vals = entries.map((e) => e.kg);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const pad = Math.max((max - min) * 0.25, 0.4);
  const lo = min - pad;
  const hi = max + pad;
  const x = (i: number) => PL + (i / Math.max(entries.length - 1, 1)) * (W - PL - PR);
  const y = (v: number) => PT + (1 - (v - lo) / (hi - lo)) * (H - PT - PB);
  const pts = entries.map((e, i) => `${x(i).toFixed(1)},${y(e.kg).toFixed(1)}`).join(' ');
  const first = entries[0];
  const last = entries[entries.length - 1];
  const delta = last.kg - first.kg;
  const deltaText =
    delta === 0
      ? 'unchanged'
      : `${delta > 0 ? '+' : ''}${delta.toFixed(1)} kg`;
  return (
    <div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="mx-auto w-full max-w-[560px]"
        role="img"
        aria-label={`Weight trend: ${first.kg} kg on ${first.date} to ${last.kg} kg on ${last.date}`}
      >
        <line x1={PL} y1={H - PB} x2={W - PR} y2={H - PB} stroke="var(--taupe)" strokeWidth="1" opacity="0.5" />
        {[hi, lo].map((v) => (
          <text
            key={v}
            x={PL - 6}
            y={y(v) + 4}
            textAnchor="end"
            fontSize="10"
            fill="var(--taupe)"
          >
            {v.toFixed(1)}
          </text>
        ))}
        {[0, entries.length - 1].map((i) => (
          <text
            key={i}
            x={x(i)}
            y={H - 8}
            textAnchor={i === 0 ? 'start' : 'end'}
            fontSize="10"
            fill="var(--taupe)"
          >
            {formatDate(entries[i].date)}
          </text>
        ))}
        <polyline points={pts} fill="none" stroke="var(--terracotta)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
        {entries.map((e, i) => (
          <g key={e.date}>
            <circle cx={x(i)} cy={y(e.kg)} r="4" fill="var(--terracotta-deep)" />
            <text x={x(i)} y={y(e.kg) - 9} textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--ink-soft)">
              {e.kg.toFixed(1)}
            </text>
          </g>
        ))}
      </svg>
      <p className="t-footnote pt-1" style={{ color: 'var(--ink-soft)' }}>
        {last.kg.toFixed(1)} kg on {formatDate(last.date)} — {deltaText} since {formatDate(first.date)}.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------- visit-note form

function VisitNoteForm({
  initial,
  busy,
  error,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: VisitNoteInput;
  busy: boolean;
  error: string | null;
  submitLabel: string;
  onSubmit: (input: VisitNoteInput) => void;
  onCancel: () => void;
}) {
  const [f, setF] = useState<VisitNoteInput>(initial);
  const set = (k: keyof VisitNoteInput) => (
    e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) =>
    setF((p) => ({
      ...p,
      [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value,
    }));

  const textRow = (k: 'subjective' | 'objective' | 'assessment' | 'plan', label: string) => (
    <div>
      <label className="t-footnote pb-1 block" htmlFor={`vn-${k}`}>
        {label}
      </label>
      <div className="px-4" style={fieldBox}>
        <textarea
          id={`vn-${k}`}
          value={f[k]}
          onChange={set(k)}
          rows={2}
          className={`${inputCls} resize-y`}
        />
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3">
        <div className="min-w-[160px] flex-1">
          <label className="t-footnote pb-1 block" htmlFor="vn-date">
            Visit date
          </label>
          <div className="px-4" style={fieldBox}>
            <input id="vn-date" type="date" value={f.date} onChange={set('date')} className={inputCls} />
          </div>
        </div>
        <div className="min-w-[160px] flex-1">
          <label className="t-footnote pb-1 block" htmlFor="vn-vet">
            Staff member
          </label>
          <div className="px-4" style={fieldBox}>
            <input
              id="vn-vet"
              type="text"
              value={f.vet}
              onChange={set('vet')}
              placeholder="e.g. Dr. Rafael Alvarez"
              aria-label="Staff member who recorded the visit"
              className={inputCls}
            />
          </div>
        </div>
      </div>
      {textRow('subjective', 'Subjective — owner report')}
      {textRow('objective', 'Objective — exam findings')}
      {textRow('assessment', 'Assessment')}
      {textRow('plan', 'Plan')}
      <div>
        <label className="t-footnote pb-1 block" htmlFor="vn-discharge">
          Discharge instructions
        </label>
        <div className="px-4" style={fieldBox}>
          <textarea
            id="vn-discharge"
            value={f.dischargeInstructions}
            onChange={set('dischargeInstructions')}
            rows={2}
            className={`${inputCls} resize-y`}
          />
        </div>
      </div>
      <label className="t-body flex min-h-[44px] cursor-pointer items-center gap-3">
        <input
          type="checkbox"
          checked={f.consentSigned}
          onChange={set('consentSigned')}
          className="h-5 w-5 accent-[var(--terracotta-deep)]"
        />
        Consent form signed
      </label>
      {error ? (
        <p className="t-body" role="alert" style={{ color: 'var(--destructive)' }}>
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <PrimaryButton label={submitLabel} compact onClick={() => onSubmit(f)} disabled={busy} />
        <SecondaryButton label="Cancel" compact onClick={onCancel} disabled={busy} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- visits

function SoapRow({ letter, label, text }: { letter: string; label: string; text: string }) {
  if (!text) return null;
  return (
    <div className="flex gap-2 pt-1.5">
      <span
        aria-hidden="true"
        className="t-footnote-emph flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
        style={{ background: 'var(--chip-bg)', color: 'var(--chip-text)' }}
      >
        {letter}
      </span>
      <p className="t-body min-w-0 break-words [overflow-wrap:anywhere]">
        <span className="t-footnote-emph sr-only">{label}: </span>
        {text}
      </p>
    </div>
  );
}

function ConsentLine({ signed }: { signed: boolean }) {
  return (
    <p
      className="t-footnote-emph flex items-center gap-1.5 pt-2"
      style={{ color: signed ? 'var(--success)' : 'var(--warning)' }}
    >
      <Icon name={signed ? 'checkCircle' : 'alert'} size={16} strokeWidth={2.2} />
      Consent form — {signed ? 'Signed' : 'Awaiting signature'}
    </p>
  );
}

// ---------------------------------------------------------------- main section

export function MedicalRecords({
  petId,
  petName,
  canEdit,
  visits,
  vaccinations,
  labResults,
  prescriptions,
  weightHistory,
  initialRemindedVaccinationIds,
}: {
  petId: string;
  petName: string;
  canEdit: boolean;
  visits: VisitNote[];
  vaccinations: Vaccination[];
  labResults: LabResult[];
  prescriptions: Prescription[];
  weightHistory: WeightEntry[];
  /** Vaccination ids with a pending reminder, read per request on the
   * server — the client bundle's copy would go stale after reminder
   * mutations on /reminders and cause a hydration mismatch. */
  initialRemindedVaccinationIds: string[];
}) {
  const [visitList, setVisitList] = useState<VisitNote[]>(visits);
  // Fresh server props on navigation / revalidation replace local state
  // (own mutations already match server truth via return values), via
  // render-phase adjustment (an effect-based sync trips the lint rule).
  const [prevVisits, setPrevVisits] = useState(visits);
  if (prevVisits !== visits) {
    setPrevVisits(visits);
    setVisitList(visits);
  }
  const [mode, setMode] = useState<'idle' | 'add' | { edit: VisitNote }>('idle');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [reminded, setReminded] = useState<Set<string>>(
    () => new Set(initialRemindedVaccinationIds),
  );
  const [prevRemindedIds, setPrevRemindedIds] = useState(initialRemindedVaccinationIds);
  if (prevRemindedIds !== initialRemindedVaccinationIds) {
    setPrevRemindedIds(initialRemindedVaccinationIds);
    setReminded(new Set(initialRemindedVaccinationIds));
  }
  const [toast, setToast] = useState<{ message: string; undo?: () => void } | null>(null);

  function showToast(message: string, undo?: () => void) {
    setToast({ message, undo });
  }

  async function handleAdd(input: VisitNoteInput) {
    setBusy(true);
    setFormError(null);
    const r = await addVisitNote(petId, input);
    setBusy(false);
    if (!r.ok) {
      setFormError(r.error);
      return;
    }
    setVisitList((prev) => [r.note, ...prev]);
    setMode('idle');
    showToast('Visit note saved.', async () => {
      await deleteVisitNote(petId, r.note.id);
      setVisitList((prev) => prev.filter((v) => v.id !== r.note.id));
    });
  }

  async function handleEdit(input: VisitNoteInput) {
    if (mode === 'idle' || mode === 'add') return;
    const prev = mode.edit;
    setBusy(true);
    setFormError(null);
    const r = await updateVisitNote(petId, prev.id, input);
    setBusy(false);
    if (!r.ok) {
      setFormError(r.error);
      return;
    }
    setVisitList((list) => list.map((v) => (v.id === prev.id ? r.note : v)));
    setMode('idle');
    const prevInput: VisitNoteInput = {
      date: prev.date,
      vet: prev.vet,
      subjective: prev.subjective,
      objective: prev.objective,
      assessment: prev.assessment,
      plan: prev.plan,
      dischargeInstructions: prev.dischargeInstructions,
      consentSigned: prev.consentSigned,
    };
    showToast('Visit note updated.', async () => {
      const back = await updateVisitNote(petId, prev.id, prevInput);
      if (back.ok) setVisitList((list) => list.map((v) => (v.id === prev.id ? back.note : v)));
    });
  }

  async function handleSetReminder(v: Vaccination) {
    // Instant-send is global (Joanne, 2026-12-22): same as the Reminders
    // composer, this sends now instead of scheduling a pending reminder.
    const r = await createReminder({
      petId,
      type: 'vaccine',
      label: `${v.name} due`,
      dueAt: v.dueDate,
      source: v.name,
      sendNow: true,
    });
    if (!r.ok) {
      showToast(r.error); // error toast: no undo, never clobbers shell offer
      return;
    }
    setReminded((prev) => new Set(prev).add(v.id));
    showToast(`Reminder sent — ${v.name} due ${formatDate(v.dueDate)}. See Reminders.`, async () => {
      await deleteReminder(r.reminder.id);
      setReminded((prev) => {
        const next = new Set(prev);
        next.delete(v.id);
        return next;
      });
    });
  }

  return (
    <>
      <SectionHeader title="Medical records" icon="clipboard" />
      <p className="t-caption pb-2" style={{ color: 'var(--ink-soft)' }}>
        Clinical records below.
      </p>

      <h3 className="t-title3 pb-2 pt-1">Visit history</h3>
      {visitList.length === 0 ? (
        <p className="t-footnote pb-2">No visit notes yet.</p>
      ) : (
        <div className="flex flex-col gap-3">
          {visitList.map((v) => (
            <SoftCard key={v.id}>
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="t-headline flex-1">
                  {formatDate(v.date)} · {v.vet}
                </h4>
                {canEdit ? (
                  <SecondaryButton
                    label="Edit"
                    icon="pencil"
                    compact
                    onClick={() => {
                      setFormError(null);
                      setMode({ edit: v });
                    }}
                  />
                ) : null}
              </div>
              <SoapRow letter="S" label="Subjective" text={v.subjective} />
              <SoapRow letter="O" label="Objective" text={v.objective} />
              <SoapRow letter="A" label="Assessment" text={v.assessment} />
              <SoapRow letter="P" label="Plan" text={v.plan} />
              {v.dischargeInstructions ? (
                <p className="t-body pt-2" style={{ color: 'var(--ink-soft)' }}>
                  <span className="t-footnote-emph">Discharge: </span>
                  {v.dischargeInstructions}
                </p>
              ) : null}
              <ConsentLine signed={v.consentSigned} />
            </SoftCard>
          ))}
        </div>
      )}
      {canEdit ? (
        <div className="pt-3">
          {mode === 'add' ? (
            <SoftCard>
              <VisitNoteForm
                initial={EMPTY_FORM}
                busy={busy}
                error={formError}
                submitLabel="Save visit note"
                onSubmit={handleAdd}
                onCancel={() => setMode('idle')}
              />
            </SoftCard>
          ) : mode !== 'idle' ? (
            <SoftCard>
              <VisitNoteForm
                initial={{
                  date: mode.edit.date,
                  vet: mode.edit.vet,
                  subjective: mode.edit.subjective,
                  objective: mode.edit.objective,
                  assessment: mode.edit.assessment,
                  plan: mode.edit.plan,
                  dischargeInstructions: mode.edit.dischargeInstructions,
                  consentSigned: mode.edit.consentSigned,
                }}
                busy={busy}
                error={formError}
                submitLabel="Save changes"
                onSubmit={handleEdit}
                onCancel={() => setMode('idle')}
              />
            </SoftCard>
          ) : (
            <SecondaryButton label="Add visit note" icon="plus" compact onClick={() => setMode('add')} />
          )}
        </div>
      ) : (
        <p className="t-caption pt-2" style={{ color: 'var(--ink-soft)' }}>
          Medical-note edits are limited to the vet and admin roles.
        </p>
      )}

      <SectionHeader title="Vaccinations" icon="syringe" />
      {vaccinations.length === 0 ? (
        <p className="t-footnote">No vaccination records.</p>
      ) : (
        <RowList>
          {vaccinations.map((v) => {
            const overdue = v.dueDate < SEED_TODAY;
            const isReminded = reminded.has(v.id);
            return (
              <div key={v.id}>
              <DataRow
                icon="syringe"
                title={v.name}
                subtitle={`Given ${formatDate(v.dateGiven)} · Due ${formatDate(v.dueDate)}`}
                label={`${v.name} vaccination for ${petName}, due ${formatDate(v.dueDate)}`}
                trailing={
                  <span className="flex shrink-0 flex-col items-end gap-1.5">
                    {overdue ? (
                      <span
                        className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-semibold"
                        style={{
                          color: 'var(--destructive)',
                          border: '1.5px solid var(--destructive)',
                        }}
                      >
                        <Icon name="alert" size={11} strokeWidth={2.4} />
                        Overdue
                      </span>
                    ) : null}
                    {isReminded ? (
                      <span
                        className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-semibold"
                        style={{
                          color: 'var(--success)',
                          border: '1.5px solid var(--success)',
                        }}
                      >
                        <Icon name="check" size={11} strokeWidth={2.4} />
                        Reminder sent
                      </span>
                    ) : null}
                  </span>
                }
              />
              {!isReminded ? (
                <div className="px-4 pb-3 pl-12">
                  <SecondaryButton
                    label="Send reminder"
                    icon="bell"
                    compact
                    onClick={() => handleSetReminder(v)}
                  />
                </div>
              ) : null}
              </div>
            );
          })}
        </RowList>
      )}

      <SectionHeader title="Lab results" icon="doc" />
      {labResults.length === 0 ? (
        <p className="t-footnote">No lab results.</p>
      ) : (
        <RowList>
          {labResults.map((l: LabResult) => (
            <DataRow
              key={l.id}
              icon="doc"
              title={l.name}
              subtitle={`${l.result} · ${formatDate(l.date)}`}
              label={`${l.name} lab result for ${petName}: ${l.flag}`}
              trailing={
                <span
                  className="t-footnote-emph shrink-0"
                  style={{ color: l.flag === 'abnormal' ? 'var(--destructive)' : 'var(--success)' }}
                >
                  {l.flag === 'abnormal' ? 'Abnormal' : 'Normal'}
                </span>
              }
            />
          ))}
        </RowList>
      )}

      <SectionHeader title="Prescriptions" icon="pill" />
      {prescriptions.length === 0 ? (
        <p className="t-footnote">No prescriptions.</p>
      ) : (
        <RowList>
          {prescriptions.map((p: Prescription) => (
            <DataRow
              key={p.id}
              icon="pill"
              title={p.medication}
              subtitle={`${p.dosage} · ${p.instructions}`}
              detail={`Prescribed ${formatDate(p.date)}`}
              label={`${p.medication} prescription for ${petName}`}
            />
          ))}
        </RowList>
      )}

      <SectionHeader title="Weight trend" icon="scale" />
      <SoftCard>
        <WeightChart entries={weightHistory} />
      </SoftCard>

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
