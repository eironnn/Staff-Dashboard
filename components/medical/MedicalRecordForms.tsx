// Add-record forms for the patient medical cards (vaccinations, labs,
// prescriptions, weight, allergy flags, timeline). One config-driven
// form in the exact-HTML field/control language; submission goes
// through addMedicalRecord (patientsMedicalEdit server-side) and the
// caller updates its list + offers Undo (deleteMedicalRecord).
'use client';

import { useState } from 'react';
import type {
  MedicalRecordInputs,
  MedicalRecordKind,
  MedicalRecords,
} from '@/lib/data';
import { addMedicalRecord, deleteMedicalRecord } from '@/lib/actions';
import { PrimaryButton, SecondaryButton } from '@/components/ui';
import { ACTION_ROW, CONTROL, FIELD } from '@/components/ui/html';

export interface RecordField {
  key: string;
  label: string;
  type: 'text' | 'date' | 'number' | 'textarea' | 'select';
  options?: { value: string; label: string }[];
  step?: string;
  placeholder?: string;
}

export function AddMedicalRecordForm<K extends MedicalRecordKind>({
  petId,
  kind,
  addLabel,
  fields,
  build,
  onAdded,
  onRemoved,
  showToast,
}: {
  petId: string;
  kind: K;
  addLabel: string;
  fields: RecordField[];
  build: (values: Record<string, string>) => MedicalRecordInputs[K];
  onAdded: (record: MedicalRecords[K]) => void;
  onRemoved: (id: string) => void;
  showToast: (message: string, undo?: () => void) => void;
}) {
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      fields.map((f) => [f.key, f.options?.[0]?.value ?? '']),
    ),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    const r = await addMedicalRecord(petId, kind, build(values));
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    onAdded(r.record as MedicalRecords[K]);
    setValues(
      Object.fromEntries(
        fields.map((f) => [f.key, f.options?.[0]?.value ?? '']),
      ),
    );
    setOpen(false);
    const id = (r.record as { id?: string }).id;
    showToast(
      `${addLabel.replace(/^Add /, '')} saved.`,
      id
        ? async () => {
            const del = await deleteMedicalRecord(petId, kind, id);
            if (del.ok) onRemoved(id);
          }
        : undefined,
    );
  }

  if (!open) {
    return (
      <div className={ACTION_ROW}>
        <SecondaryButton label={addLabel} onClick={() => setOpen(true)} />
      </div>
    );
  }
  return (
    <div className="mt-3 flex flex-col gap-3 border-t border-[var(--line)] pt-3">
      <div className="flex flex-wrap gap-3">
        {fields.map((f) => (
          <label
            key={f.key}
            className={`${FIELD} min-w-[150px] flex-1`}
            htmlFor={`mr-${kind}-${f.key}`}
          >
            {f.label}
            {f.type === 'select' ? (
              <select
                id={`mr-${kind}-${f.key}`}
                value={values[f.key]}
                onChange={(e) =>
                  setValues((prev) => ({ ...prev, [f.key]: e.target.value }))
                }
                className={CONTROL}
                aria-label={f.label}
              >
                {f.options?.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : f.type === 'textarea' ? (
              <textarea
                id={`mr-${kind}-${f.key}`}
                value={values[f.key]}
                onChange={(e) =>
                  setValues((prev) => ({ ...prev, [f.key]: e.target.value }))
                }
                placeholder={f.placeholder}
                className={`${CONTROL} min-h-[70px] resize-y`}
              />
            ) : (
              <input
                id={`mr-${kind}-${f.key}`}
                type={f.type}
                step={f.step}
                min={f.type === 'number' ? '0.01' : undefined}
                value={values[f.key]}
                onChange={(e) =>
                  setValues((prev) => ({ ...prev, [f.key]: e.target.value }))
                }
                placeholder={f.placeholder}
                className={CONTROL}
              />
            )}
          </label>
        ))}
      </div>
      {error ? (
        <p className="m-0 text-[10px] font-[700] text-[var(--red)]" role="alert">
          {error}
        </p>
      ) : null}
      <div className={ACTION_ROW}>
        <PrimaryButton label="Save record" onClick={submit} disabled={busy} />
        <SecondaryButton
          label="Cancel"
          onClick={() => setOpen(false)}
          disabled={busy}
        />
      </div>
    </div>
  );
}

/** Small delete affordance for a record row (canEdit + known id). */
export function DeleteRecordButton({
  petId,
  kind,
  recordId,
  label,
  onRemoved,
  showToast,
}: {
  petId: string;
  kind: MedicalRecordKind;
  recordId: string;
  label: string;
  onRemoved: (id: string) => void;
  showToast: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <SecondaryButton
      label="Delete"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const r = await deleteMedicalRecord(petId, kind, recordId);
        setBusy(false);
        if (!r.ok) {
          showToast(r.error);
          return;
        }
        onRemoved(recordId);
        showToast(`${label} deleted.`);
      }}
    />
  );
}
