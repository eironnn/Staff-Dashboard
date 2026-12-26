// MedicalRecords — exact-HTML patient records: "Visit history & SOAP
// notes" card, .records-grid (Vaccinations / Weight history / Lab
// results / Prescription history), then "Discharge & documents".
// Visit-note add/edit and vaccination reminders keep their actions.
'use client';

import { useState, type ChangeEvent } from 'react';
import Link from 'next/link';
import {
  SEED_TODAY,
  addDaysISO,
  formatDate,
  ROLE_LABEL,
  type AllergyFlag,
  type LabResult,
  type Prescription,
  type TimelineEntry,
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
import { PrimaryButton, SecondaryButton } from '@/components/ui';
import {
  ACTION_ROW,
  BADGE,
  BADGE_TONE,
  BTN_PRIMARY,
  BTN_SECONDARY,
  CARD_PAD,
  CONTROL,
  FIELD,
  MINI_ROW,
  MINI_SUB,
  MINI_TITLE,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
  type BadgeTone,
} from '@/components/ui/html';
import { UndoToast } from '@/components/UndoToast';
import {
  AddMedicalRecordForm,
  DeleteRecordButton,
} from './MedicalRecordForms';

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

const inputCls = CONTROL;

function Head({ title, sub }: { title: string; sub: string }) {
  return (
    <div className={SECTION_HEAD}>
      <div>
        <h2 className={SECTION_TITLE}>{title}</h2>
        <p className={SECTION_SUB}>{sub}</p>
      </div>
    </div>
  );
}

function Pill({ tone, label }: { tone: BadgeTone; label: string }) {
  return (
    <span className={`${BADGE} ${BADGE_TONE[tone]} shrink-0`}>
      <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
      <span className="min-w-0 truncate">{label}</span>
    </span>
  );
}

// ---------------------------------------------------------------- weight chart
// Exact-HTML weightChartSvg: 320x118, padding 30/30/16/20, pad 35%,
// brand polyline 2.5, r3 dots, 8px taupe month labels.

function WeightChart({ entries }: { entries: WeightEntry[] }) {
  if (entries.length === 0) {
    return <p className={SECTION_SUB}>No weight entries yet.</p>;
  }
  const w = 320;
  const h = 118;
  const pl = 30;
  const pr = 30;
  const pt = 16;
  const pb = 20;
  const vals = entries.map((e) => e.kg);
  let min = Math.min(...vals);
  let max = Math.max(...vals);
  const pad = (max - min) * 0.35 || 0.5;
  min -= pad;
  max += pad;
  const iw = w - pl - pr;
  const ih = h - pt - pb;
  const pts = entries.map((e, i) => {
    const px = pl + iw * (entries.length === 1 ? 0.5 : i / (entries.length - 1));
    const py = pt + ih * (1 - (e.kg - min) / (max - min));
    return [Math.round(px * 10) / 10, Math.round(py * 10) / 10] as const;
  });
  const first = entries[0];
  const last = entries[entries.length - 1];
  const delta = last.kg - first.kg;
  const month = (iso: string) =>
    new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('en-US', { month: 'short' });
  return (
    <>
      <div className="mt-1.5">
        <svg
          viewBox={`0 0 ${w} ${h}`}
          className="block h-auto w-full"
          role="img"
          aria-label={`Weight trend from ${first.kg} kg to ${last.kg} kg`}
        >
          <polyline
            points={pts.map((p) => p.join(',')).join(' ')}
            fill="none"
            stroke="var(--brand)"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {pts.map((p, i) => (
            <g key={entries[i].date}>
              <circle cx={p[0]} cy={p[1]} r="3" fill="var(--brand)" />
              <text x={p[0]} y={h - 6} textAnchor="middle" fontSize="8" fill="var(--taupe)">
                {month(entries[i].date)}
              </text>
            </g>
          ))}
        </svg>
      </div>
      <p className={`${SECTION_SUB} mt-2`}>
        Latest {last.kg.toFixed(1)} kg ·{' '}
        {delta === 0
          ? 'unchanged'
          : `${delta > 0 ? 'up' : 'down'} ${Math.abs(delta).toFixed(1)} kg`}{' '}
        since {formatDate(first.date)}.
      </p>
    </>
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
    <label className={FIELD} htmlFor={`vn-${k}`}>
      {label}
      <textarea
        id={`vn-${k}`}
        value={f[k]}
        onChange={set(k)}
        rows={2}
        className={`${inputCls} min-h-[70px] resize-y`}
      />
    </label>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3">
        <label className={`${FIELD} min-w-[160px] flex-1`} htmlFor="vn-date">
          Visit date
          <input id="vn-date" type="date" value={f.date} onChange={set('date')} className={inputCls} />
        </label>
        <label className={`${FIELD} min-w-[160px] flex-1`} htmlFor="vn-vet">
          Staff member
          <input
            id="vn-vet"
            type="text"
            value={f.vet}
            onChange={set('vet')}
            placeholder="e.g. Dr. Rafael Alvarez"
            aria-label="Staff member who recorded the visit"
            className={inputCls}
          />
        </label>
      </div>
      {textRow('subjective', 'Subjective — owner report')}
      {textRow('objective', 'Objective — exam findings')}
      {textRow('assessment', 'Assessment')}
      {textRow('plan', 'Plan')}
      <label className={FIELD} htmlFor="vn-discharge">
        Discharge instructions
        <textarea
          id="vn-discharge"
          value={f.dischargeInstructions}
          onChange={set('dischargeInstructions')}
          rows={2}
          className={`${inputCls} min-h-[70px] resize-y`}
        />
      </label>
      <label className="flex min-h-[44px] cursor-pointer items-center gap-[7px] text-[11px] font-[800] text-[var(--text)]">
        <input
          type="checkbox"
          checked={f.consentSigned}
          onChange={set('consentSigned')}
          className="h-5 w-5 accent-[var(--green)]"
        />
        Consent form signed
      </label>
      {error ? (
        <p className="m-0 text-[10px] font-[700] text-[var(--red)]" role="alert">
          {error}
        </p>
      ) : null}
      <div className={ACTION_ROW}>
        <PrimaryButton label={submitLabel} onClick={() => onSubmit(f)} disabled={busy} />
        <SecondaryButton label="Cancel" onClick={onCancel} disabled={busy} />
      </div>
    </div>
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
  allergyFlags,
  timeline,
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
  allergyFlags: AllergyFlag[];
  timeline: TimelineEntry[];
  initialRemindedVaccinationIds: string[];
}) {
  const [visitList, setVisitList] = useState<VisitNote[]>(visits);
  const [prevVisits, setPrevVisits] = useState(visits);
  if (prevVisits !== visits) {
    setPrevVisits(visits);
    setVisitList(visits);
  }
  const [vaccinationList, setVaccinationList] = useState(vaccinations);
  const [prevVaccinations, setPrevVaccinations] = useState(vaccinations);
  if (prevVaccinations !== vaccinations) {
    setPrevVaccinations(vaccinations);
    setVaccinationList(vaccinations);
  }
  const [labList, setLabList] = useState(labResults);
  const [prevLabs, setPrevLabs] = useState(labResults);
  if (prevLabs !== labResults) {
    setPrevLabs(labResults);
    setLabList(labResults);
  }
  const [prescriptionList, setPrescriptionList] = useState(prescriptions);
  const [prevPrescriptions, setPrevPrescriptions] = useState(prescriptions);
  if (prevPrescriptions !== prescriptions) {
    setPrevPrescriptions(prescriptions);
    setPrescriptionList(prescriptions);
  }
  const [weightList, setWeightList] = useState(weightHistory);
  const [prevWeights, setPrevWeights] = useState(weightHistory);
  if (prevWeights !== weightHistory) {
    setPrevWeights(weightHistory);
    setWeightList(weightHistory);
  }
  const [allergyList, setAllergyList] = useState(allergyFlags);
  const [prevAllergies, setPrevAllergies] = useState(allergyFlags);
  if (prevAllergies !== allergyFlags) {
    setPrevAllergies(allergyFlags);
    setAllergyList(allergyFlags);
  }
  const [timelineList, setTimelineList] = useState(timeline);
  const [prevTimeline, setPrevTimeline] = useState(timeline);
  if (prevTimeline !== timeline) {
    setPrevTimeline(timeline);
    setTimelineList(timeline);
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
    const r = await createReminder({
      petId,
      type: 'vaccine',
      label: `${v.name} due`,
      dueAt: v.dueDate,
      source: v.name,
      sendNow: true,
    });
    if (!r.ok) {
      showToast(r.error);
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

  const latest = visitList[0];
  const dueSoonUntil = addDaysISO(SEED_TODAY, 30);

  return (
    <>
      <article className={`${CARD_PAD} mt-[17px]`}>
        <Head
          title="Visit history & SOAP notes"
          sub="Clinical record for this patient, most recent first."
        />
        {visitList.length === 0 ? (
          <p className={SECTION_SUB}>No visit notes yet.</p>
        ) : (
          <div>
            {visitList.map((v) => (
              <div
                key={v.id}
                className="border-b border-[var(--line)] py-3 last:border-b-0 last:pb-0"
              >
                <div className="flex flex-wrap items-center gap-[7px]">
                  <strong className="min-w-0 flex-1 text-[12px] font-[700] leading-[1.35] text-[var(--title)] [overflow-wrap:anywhere]">
                    {formatDate(v.date)} · {v.vet}
                  </strong>
                  {canEdit ? (
                    <SecondaryButton
                      label="Edit"
                      onClick={() => {
                        setFormError(null);
                        setMode({ edit: v });
                      }}
                    />
                  ) : null}
                </div>
                <div className="mt-2 grid gap-[3px] text-[10.5px] leading-[1.45] text-[var(--muted)]">
                  {(
                    [
                      ['Subjective', v.subjective],
                      ['Objective', v.objective],
                      ['Assessment', v.assessment],
                      ['Plan', v.plan],
                    ] as const
                  )
                    .filter(([, text]) => text)
                    .map(([label, text]) => (
                      <span key={label} className="[overflow-wrap:anywhere]">
                        <b className="font-[800] text-[var(--title)]">{label}</b> — {text}
                      </span>
                    ))}
                </div>
              </div>
            ))}
          </div>
        )}
        {canEdit ? (
          mode === 'add' || mode !== 'idle' ? (
            <div className="mt-3">
              <VisitNoteForm
                initial={
                  mode === 'add'
                    ? EMPTY_FORM
                    : {
                        date: mode.edit.date,
                        vet: mode.edit.vet,
                        subjective: mode.edit.subjective,
                        objective: mode.edit.objective,
                        assessment: mode.edit.assessment,
                        plan: mode.edit.plan,
                        dischargeInstructions: mode.edit.dischargeInstructions,
                        consentSigned: mode.edit.consentSigned,
                      }
                }
                busy={busy}
                error={formError}
                submitLabel={mode === 'add' ? 'Save visit note' : 'Save changes'}
                onSubmit={mode === 'add' ? handleAdd : handleEdit}
                onCancel={() => setMode('idle')}
              />
            </div>
          ) : (
            <div className={ACTION_ROW}>
              <SecondaryButton label="Add visit note" onClick={() => setMode('add')} />
            </div>
          )
        ) : (
          <p className={`${SECTION_SUB} mt-2`}>
            Medical-note edits are limited to the vet and admin roles.
          </p>
        )}
      </article>

      <div className="mt-[17px] grid items-start gap-[17px] min-[861px]:grid-cols-2">
        <article className={CARD_PAD}>
          <Head title="Vaccinations" sub="Due dates drive automatic reminders." />
          {vaccinationList.length === 0 ? (
            <p className={SECTION_SUB}>No vaccination records.</p>
          ) : (
            <div>
              {vaccinationList.map((v) => {
                const overdue = v.dueDate < SEED_TODAY;
                const dueSoon = !overdue && v.dueDate <= dueSoonUntil;
                const isReminded = reminded.has(v.id);
                return (
                  <div
                    key={v.id}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-[10px] border-b border-[var(--line)] py-[11px] last:border-b-0 min-[621px]:grid-cols-[minmax(0,1fr)_auto_auto]"
                  >
                    <div className="min-w-0">
                      <strong className="block text-[11.5px] font-[700] leading-[1.35] text-[var(--title)]">
                        {v.name}
                      </strong>
                      <span className="mt-[2px] block text-[9.5px] leading-[1.4] text-[var(--muted)]">
                        Given {formatDate(v.dateGiven)} · Due {formatDate(v.dueDate)}
                      </span>
                    </div>
                    <Pill
                      tone={overdue ? 'red' : dueSoon ? 'amber' : 'green'}
                      label={overdue ? 'Overdue' : dueSoon ? 'Due soon' : 'Current'}
                    />
                    <span className="col-span-2 flex flex-wrap gap-1.5 min-[621px]:col-span-1">
                      {canEdit && v.id ? (
                        <DeleteRecordButton
                          petId={petId}
                          kind="vaccination"
                          recordId={v.id}
                          label="Vaccination"
                          onRemoved={(id) =>
                            setVaccinationList((prev) =>
                              prev.filter((x) => x.id !== id),
                            )
                          }
                          showToast={showToast}
                        />
                      ) : null}
                      {isReminded ? (
                        <Pill tone="green" label="Reminder sent" />
                      ) : (
                        <SecondaryButton
                          label="Send reminder"
                          onClick={() => handleSetReminder(v)}
                        />
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
          {canEdit ? (
            <AddMedicalRecordForm
              petId={petId}
              kind="vaccination"
              addLabel="Add vaccination"
              fields={[
                { key: 'name', label: 'Vaccine', type: 'text', placeholder: 'e.g. Rabies' },
                { key: 'dateGiven', label: 'Date given', type: 'date' },
                { key: 'dueDate', label: 'Due date', type: 'date' },
              ]}
              build={(v) => ({
                name: v.name, dateGiven: v.dateGiven, dueDate: v.dueDate,
              })}
              onAdded={(record) =>
                setVaccinationList((prev) =>
                  [...prev, record].sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
                )
              }
              onRemoved={(id) =>
                setVaccinationList((prev) => prev.filter((x) => x.id !== id))
              }
              showToast={showToast}
            />
          ) : null}
        </article>

        <article className={CARD_PAD}>
          <Head title="Weight history" sub="Recorded at check-in weigh-ins." />
          <WeightChart entries={weightList} />
          {canEdit && weightList.some((w) => w.id) ? (
            <div className="mt-2">
              {weightList
                .filter((w) => w.id)
                .map((w) => (
                  <div key={w.id} className={MINI_ROW}>
                    <div className="min-w-0">
                      <strong className={MINI_TITLE}>{w.kg} kg</strong>
                      <span className={MINI_SUB}>{formatDate(w.date)}</span>
                    </div>
                    <DeleteRecordButton
                      petId={petId}
                      kind="weightEntry"
                      recordId={w.id as string}
                      label="Weight entry"
                      onRemoved={(id) =>
                        setWeightList((prev) => prev.filter((x) => x.id !== id))
                      }
                      showToast={showToast}
                    />
                  </div>
                ))}
            </div>
          ) : null}
          {canEdit ? (
            <AddMedicalRecordForm
              petId={petId}
              kind="weightEntry"
              addLabel="Add weight entry"
              fields={[
                { key: 'date', label: 'Weigh-in date', type: 'date' },
                { key: 'kg', label: 'Weight (kg)', type: 'number', step: '0.01' },
              ]}
              build={(v) => ({ date: v.date, kg: Number(v.kg) })}
              onAdded={(record) =>
                setWeightList((prev) =>
                  [...prev, record].sort((a, b) => a.date.localeCompare(b.date)),
                )
              }
              onRemoved={(id) =>
                setWeightList((prev) => prev.filter((x) => x.id !== id))
              }
              showToast={showToast}
            />
          ) : null}
        </article>

        <article className={CARD_PAD}>
          <Head title="Lab results" sub="Tests run at CarePaws." />
          {labList.length === 0 ? (
            <p className={SECTION_SUB}>No lab results on file yet.</p>
          ) : (
            <div>
              {labList.map((l: LabResult) => (
                <div key={l.id} className={MINI_ROW}>
                  <div className="min-w-0">
                    <strong className={MINI_TITLE}>{l.name}</strong>
                    <span className={MINI_SUB}>
                      {l.result} · {formatDate(l.date)}
                    </span>
                  </div>
                  <span className="flex flex-wrap items-center justify-end gap-1.5">
                    <Pill
                      tone={l.flag === 'abnormal' ? 'amber' : 'green'}
                      label={l.flag === 'abnormal' ? 'Abnormal' : 'Within range'}
                    />
                    {canEdit && l.id ? (
                      <DeleteRecordButton
                        petId={petId}
                        kind="labResult"
                        recordId={l.id}
                        label="Lab result"
                        onRemoved={(id) =>
                          setLabList((prev) => prev.filter((x) => x.id !== id))
                        }
                        showToast={showToast}
                      />
                    ) : null}
                  </span>
                </div>
              ))}
            </div>
          )}
          {canEdit ? (
            <AddMedicalRecordForm
              petId={petId}
              kind="labResult"
              addLabel="Add lab result"
              fields={[
                { key: 'name', label: 'Test', type: 'text', placeholder: 'e.g. CBC' },
                { key: 'date', label: 'Date', type: 'date' },
                { key: 'result', label: 'Result', type: 'text' },
                {
                  key: 'flag', label: 'Flag', type: 'select',
                  options: [
                    { value: 'normal', label: 'Within range' },
                    { value: 'abnormal', label: 'Abnormal' },
                  ],
                },
              ]}
              build={(v) => ({
                name: v.name, date: v.date, result: v.result,
                flag: v.flag as LabResult['flag'],
              })}
              onAdded={(record) => setLabList((prev) => [record, ...prev])}
              onRemoved={(id) =>
                setLabList((prev) => prev.filter((x) => x.id !== id))
              }
              showToast={showToast}
            />
          ) : null}
        </article>

        <article className={CARD_PAD}>
          <Head title="Allergy flags" sub="Surfaced on the profile and triage rows." />
          {allergyList.length === 0 ? (
            <p className={SECTION_SUB}>No allergy flags on file.</p>
          ) : (
            <div>
              {allergyList.map((f) => (
                <div key={f.id ?? f.allergen} className={MINI_ROW}>
                  <div className="min-w-0">
                    <strong className={MINI_TITLE}>{f.allergen}</strong>
                    <span className={MINI_SUB}>{f.note || 'No note'}</span>
                  </div>
                  <span className="flex flex-wrap items-center justify-end gap-1.5">
                    <Pill
                      tone={f.severity === 'severe' ? 'red' : f.severity === 'moderate' ? 'amber' : 'blue'}
                      label={f.severity}
                    />
                    {canEdit && f.id ? (
                      <DeleteRecordButton
                        petId={petId}
                        kind="allergyFlag"
                        recordId={f.id}
                        label="Allergy flag"
                        onRemoved={(id) =>
                          setAllergyList((prev) => prev.filter((x) => x.id !== id))
                        }
                        showToast={showToast}
                      />
                    ) : null}
                  </span>
                </div>
              ))}
            </div>
          )}
          {canEdit ? (
            <AddMedicalRecordForm
              petId={petId}
              kind="allergyFlag"
              addLabel="Add allergy flag"
              fields={[
                { key: 'allergen', label: 'Allergen', type: 'text', placeholder: 'e.g. Chicken' },
                {
                  key: 'severity', label: 'Severity', type: 'select',
                  options: [
                    { value: 'mild', label: 'Mild' },
                    { value: 'moderate', label: 'Moderate' },
                    { value: 'severe', label: 'Severe' },
                  ],
                },
                { key: 'note', label: 'Note (optional)', type: 'text' },
              ]}
              build={(v) => ({
                allergen: v.allergen,
                severity: v.severity as AllergyFlag['severity'],
                note: v.note || undefined,
              })}
              onAdded={(record) => setAllergyList((prev) => [...prev, record])}
              onRemoved={(id) =>
                setAllergyList((prev) => prev.filter((x) => x.id !== id))
              }
              showToast={showToast}
            />
          ) : null}
        </article>

        <article className={CARD_PAD}>
          <Head title="Prescription history" sub="Current and past medication courses." />
          {prescriptionList.length === 0 ? (
            <p className={SECTION_SUB}>No prescriptions on file.</p>
          ) : (
            <div>
              {prescriptionList.map((p: Prescription) => (
                <div key={p.id} className={MINI_ROW}>
                  <div className="min-w-0">
                    <strong className={MINI_TITLE}>{p.medication}</strong>
                    <span className={MINI_SUB}>
                      {p.dosage} · {p.instructions}
                    </span>
                  </div>
                  <span className="flex flex-wrap items-center justify-end gap-1.5">
                    <Pill tone="blue" label={formatDate(p.date)} />
                    {canEdit && p.id ? (
                      <DeleteRecordButton
                        petId={petId}
                        kind="prescription"
                        recordId={p.id}
                        label="Prescription"
                        onRemoved={(id) =>
                          setPrescriptionList((prev) =>
                            prev.filter((x) => x.id !== id),
                          )
                        }
                        showToast={showToast}
                      />
                    ) : null}
                  </span>
                </div>
              ))}
            </div>
          )}
          {canEdit ? (
            <AddMedicalRecordForm
              petId={petId}
              kind="prescription"
              addLabel="Add prescription"
              fields={[
                { key: 'medication', label: 'Medication', type: 'text' },
                { key: 'dosage', label: 'Dosage', type: 'text', placeholder: 'e.g. 250mg' },
                { key: 'instructions', label: 'Instructions', type: 'text', placeholder: 'e.g. Twice daily for 7 days' },
                { key: 'date', label: 'Date', type: 'date' },
              ]}
              build={(v) => ({
                medication: v.medication, dosage: v.dosage,
                instructions: v.instructions, date: v.date,
              })}
              onAdded={(record) =>
                setPrescriptionList((prev) => [record, ...prev])
              }
              onRemoved={(id) =>
                setPrescriptionList((prev) => prev.filter((x) => x.id !== id))
              }
              showToast={showToast}
            />
          ) : null}
        </article>
        <article className={CARD_PAD}>
          <Head title="Timeline" sub="Care milestones for this patient." />
          {timelineList.length === 0 ? (
            <p className={SECTION_SUB}>No timeline entries yet.</p>
          ) : (
            <div>
              {timelineList.map((t) => (
                <div key={t.id} className={MINI_ROW}>
                  <div className="min-w-0">
                    <strong className={MINI_TITLE}>{t.title}</strong>
                    <span className={MINI_SUB}>
                      {formatDate(t.date)} · {t.staffName} ({ROLE_LABEL[t.role]}) · {t.detail}
                    </span>
                  </div>
                  {canEdit && t.id ? (
                    <DeleteRecordButton
                      petId={petId}
                      kind="timelineEntry"
                      recordId={t.id}
                      label="Timeline entry"
                      onRemoved={(id) =>
                        setTimelineList((prev) => prev.filter((x) => x.id !== id))
                      }
                      showToast={showToast}
                    />
                  ) : null}
                </div>
              ))}
            </div>
          )}
          {canEdit ? (
            <AddMedicalRecordForm
              petId={petId}
              kind="timelineEntry"
              addLabel="Add timeline entry"
              fields={[
                { key: 'date', label: 'Date', type: 'date' },
                { key: 'title', label: 'Title', type: 'text' },
                { key: 'detail', label: 'Detail', type: 'textarea' },
              ]}
              build={(v) => ({ date: v.date, title: v.title, detail: v.detail })}
              onAdded={(record) => setTimelineList((prev) => [record, ...prev])}
              onRemoved={(id) =>
                setTimelineList((prev) => prev.filter((x) => x.id !== id))
              }
              showToast={showToast}
            />
          ) : null}
        </article>
      </div>

      <article className={`${CARD_PAD} mt-[17px]`}>
        <Head
          title="Discharge & documents"
          sub="Instructions and consent forms tied to the latest visit."
        />
        <div className="rounded-[11px] bg-[var(--field)] p-3 text-[11px] leading-[1.45]">
          <strong className="mb-[2px] block font-[700] text-[var(--title)]">
            Discharge instructions
          </strong>
          <span className="text-[var(--text)] [overflow-wrap:anywhere]">
            {latest?.dischargeInstructions || 'No discharge instructions on the latest visit.'}
          </span>
        </div>
        <div className="mt-1.5">
          <div className={MINI_ROW}>
            <div className="min-w-0">
              <strong className={MINI_TITLE}>Consent form</strong>
              <span className={MINI_SUB}>
                {latest
                  ? latest.consentSigned
                    ? `Signed · ${formatDate(latest.date)}`
                    : 'Awaiting signature'
                  : 'On file'}
              </span>
            </div>
            <Pill
              tone={latest && !latest.consentSigned ? 'amber' : 'green'}
              label={latest && !latest.consentSigned ? 'Awaiting signature' : 'Signed'}
            />
          </div>
        </div>
        <div className={ACTION_ROW}>
          <Link
            href="/inbox"
            className={BTN_PRIMARY}
            aria-label={`Send discharge instructions for ${petName}`}
          >
            Send discharge instructions
          </Link>
          <Link href="/inbox" className={BTN_SECONDARY} aria-label={`Resend consent form for ${petName}`}>
            Resend consent form
          </Link>
        </div>
      </article>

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
