// Triage — client screen. The queue is seeded per request by page.tsx
// (server-wrapper pattern): verdicts and urgency overrides must survive
// navigation and reload, which the client bundle's stale seed copy could
// never show. Own mutations still apply via action return values; the
// sync effect below re-applies fresh server props on navigation.
'use client';

import { useState } from 'react';
import {
  ROUTE_LABEL,
  URGENCY_LABEL,
  VERDICT_LABEL,
  formatDateTime,
  sortTriageQueue,
  type Pet,
  type StaffMember,
  type TriageCase,
  type Urgency,
  type Verdict,
} from '@/lib/data';
import { escalateTriage, overrideUrgency, recordVerdict, undoTriageVerdict } from '@/lib/actions';
import {
  Chip,
  DataRow,
  FadeIn,
  PrimaryButton,
  RowList,
  SecondaryButton,
  SectionHeader,
  SoftCard,
  UrgencyBadge,
  PetPhoto,
} from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';
import { PetAllergyFlag } from '@/components/PetAllergyFlag';

const URGENCIES: Urgency[] = ['low', 'moderate', 'high', 'urgent'];

function ReviewedRow({
  t,
  pets,
  staff,
  onReopen,
}: {
  t: TriageCase;
  pets: Pet[];
  staff: StaffMember[];
  onReopen: (id: string) => void;
}) {
  const pet = pets.find((x) => x.id === t.petId);
  const staffName = t.verdictBy ? (staff.find((x) => x.id === t.verdictBy)?.name ?? 'Staff') : 'Staff';
  return (
    <div>
      <DataRow
        leading={<PetPhoto name={pet?.name ?? 'Unknown pet'} photoUrl={pet?.photoUrl} decorative />}
        title={`${pet?.name ?? 'Unknown pet'} — ${t.verdict ? VERDICT_LABEL[t.verdict] : 'Reviewed'}`}
        subtitle={`${staffName}${t.verdictAt ? ` · ${formatDateTime(t.verdictAt)}` : ''}`}
        label={`Reviewed triage for ${pet?.name}: ${t.verdict ? VERDICT_LABEL[t.verdict] : ''}`}
        trailing={
          t.verdict ? <Chip label={VERDICT_LABEL[t.verdict]} compact /> : undefined
        }
      />
      {/* Allergy flag below the row, not in trailing: the long chip plus
          the verdict chip overflowed/clipped at 375px (audit item 8). */}
      <div className="px-4 min-[560px]:px-12 pb-1">
        <PetAllergyFlag petId={t.petId} />
      </div>
      {t.verdictNote ? (
        <p className="t-footnote px-4 min-[560px]:px-12 pb-2" style={{ color: 'var(--ink-soft)' }}>
          {t.verdictNote}
        </p>
      ) : null}
      <div className="px-4 min-[560px]:px-12 pb-2">
        <SecondaryButton compact label="Reopen this case" onClick={() => onReopen(t.id)} />
      </div>
    </div>
  );
}

function TriageCard({
  t,
  pets,
  staffId,
  onVerdict,
  notify,
}: {
  t: TriageCase;
  pets: Pet[];
  staffId: string;
  onVerdict: (id: string, patch: Partial<TriageCase>) => void;
  notify: (message: string, undoId: string) => void;
}) {
  const [mode, setMode] = useState<'idle' | 'adjust' | 'dismiss' | 'escalate'>('idle');
  const [note, setNote] = useState('');
  const [urgency, setUrgency] = useState<Urgency>(t.urgency);
  const [escKind, setEscKind] = useState<'booking' | 'callback'>('booking');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pet = pets.find((x) => x.id === t.petId);

  function reset() {
    setMode('idle');
    setNote('');
    setUrgency(t.urgency);
    setError(null);
  }

  async function submit(verdict: Verdict) {
    if (verdict !== 'confirmed' && !note.trim()) {
      setError('Add a note so the clinic team knows why.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (verdict === 'adjusted' && urgency !== t.urgency) {
        await overrideUrgency(t.id, urgency, note.trim(), staffId);
        onVerdict(t.id, {
          reviewStatus: 'reviewed',
          verdict: 'adjusted',
          verdictBy: staffId,
          verdictNote: note.trim(),
          verdictAt: new Date().toISOString(),
          urgency,
        });
      } else {
        await recordVerdict(t.id, verdict, note.trim(), staffId);
        onVerdict(t.id, {
          reviewStatus: 'reviewed',
          verdict,
          verdictBy: staffId,
          verdictNote: note.trim(),
          verdictAt: new Date().toISOString(),
        });
      }
      notify(`Verdict recorded for ${pet?.name ?? 'pet'}.`, t.id);
      reset();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not record the verdict.');
    } finally {
      setBusy(false);
    }
  }

  async function submitEscalate() {
    if (!note.trim()) {
      setError('Add a note describing the escalation.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await escalateTriage(t.id, escKind, note.trim(), staffId);
      onVerdict(t.id, {
        reviewStatus: 'reviewed',
        verdict: 'adjusted',
        verdictBy: staffId,
        verdictNote: `${escKind === 'booking' ? 'Escalated to booking' : 'Callback requested'}. ${note.trim()}`,
        verdictAt: new Date().toISOString(),
      });
      notify(
        escKind === 'booking'
          ? `Booking request created for ${pet?.name ?? 'pet'}.`
          : `Callback noted for ${pet?.name ?? 'pet'}.`,
        t.id,
      );
      reset();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not escalate this case.');
    } finally {
      setBusy(false);
    }
  }

  const fieldStyle = { background: 'var(--field-bg)', borderRadius: 14 } as const;

  return (
    <SoftCard>
      <div className="flex flex-wrap items-center gap-2">
        <UrgencyBadge urgency={t.urgency} />
        <Chip label={ROUTE_LABEL[t.route]} compact />
      </div>
      <div className="mt-3 flex items-center gap-3">
        <PetPhoto name={pet?.name ?? 'Pet'} photoUrl={pet?.photoUrl} decorative />
        <p className="t-headline">
          {pet?.name} <span className="t-footnote">· {pet?.petCode}</span>
        </p>
      </div>
      <div className="mt-1.5">
        <PetAllergyFlag petId={t.petId} />
      </div>
      <p className="t-body mt-1">{t.summary}</p>
      <p className="t-footnote-emph mt-2">{t.recommendation}</p>
      <p className="t-caption mt-2">Submitted {formatDateTime(t.createdAt)}</p>

      {error ? (
        <p className="t-body pt-2" role="alert" style={{ color: 'var(--destructive)' }}>
          {error}
        </p>
      ) : null}

      {mode === 'idle' ? (
        <div className="flex flex-wrap gap-2 pt-3">
          <PrimaryButton label="Confirm" compact onClick={() => submit('confirmed')} disabled={busy} />
          <SecondaryButton label="Adjust" compact onClick={() => setMode('adjust')} disabled={busy} />
          <SecondaryButton label="Escalate" compact onClick={() => setMode('escalate')} disabled={busy} />
          <SecondaryButton label="Dismiss" compact onClick={() => setMode('dismiss')} disabled={busy} />
        </div>
      ) : mode === 'escalate' ? (
        <div className="flex flex-col gap-2 pt-3">
          <div className="flex gap-2" role="group" aria-label="Escalation type">
            {(['booking', 'callback'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setEscKind(k)}
                aria-pressed={escKind === k}
                className="pressable t-subheadline min-h-[44px] px-4"
                style={{
                  borderRadius: 12,
                  background: escKind === k ? 'var(--terracotta-deep)' : 'var(--field-bg)',
                  color: escKind === k ? 'var(--card)' : 'var(--terracotta-text)',
                }}
              >
                {k === 'booking' ? 'To booking' : 'To callback'}
              </button>
            ))}
          </div>
          <div className="flex min-h-[48px] items-center px-4" style={fieldStyle}>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Escalation note (required)"
              aria-label="Escalation note"
              className="t-body w-full bg-transparent py-3 outline-none placeholder:text-[var(--taupe)]"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <PrimaryButton label="Escalate case" compact onClick={submitEscalate} disabled={busy} />
            <SecondaryButton label="Cancel" compact onClick={reset} disabled={busy} />
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2 pt-3">
          {mode === 'adjust' ? (
            <div className="flex items-center gap-2">
              <label className="t-footnote" htmlFor={`urg-${t.id}`}>
                Urgency
              </label>
              <select
                id={`urg-${t.id}`}
                value={urgency}
                onChange={(e) => setUrgency(e.target.value as Urgency)}
                className="t-body min-h-[44px] px-3 py-2 outline-none"
                style={{ background: 'var(--field-bg)', borderRadius: 12 }}
                aria-label="Override urgency level"
              >
                {URGENCIES.map((u) => (
                  <option key={u} value={u}>
                    {URGENCY_LABEL[u]}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <div className="flex min-h-[48px] items-center px-4" style={fieldStyle}>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={mode === 'adjust' ? 'What should change? (required)' : 'Why is this dismissed? (required)'}
              aria-label="Verdict note"
              className="t-body w-full bg-transparent py-3 outline-none placeholder:text-[var(--taupe)]"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {mode === 'dismiss' ? (
              <PrimaryButton destructive label="Dismiss case" compact onClick={() => submit('dismissed')} disabled={busy} />
            ) : (
              <PrimaryButton label="Save adjustment" compact onClick={() => submit('adjusted')} disabled={busy} />
            )}
            <SecondaryButton label="Cancel" compact onClick={reset} disabled={busy} />
          </div>
        </div>
      )}
    </SoftCard>
  );
}

export default function TriageScreen({
  initialQueue,
  pets,
  staff,
}: {
  initialQueue: TriageCase[];
  pets: Pet[];
  staff: StaffMember[];
}) {
  const [queue, setQueue] = useState<TriageCase[]>(initialQueue);
  // Fresh server props on navigation / revalidation replace local state
  // (own mutations already match server truth via return values).
  // Render-phase adjustment (React's documented prop-change pattern):
  // an effect-based sync trips the set-state-in-effect lint rule.
  const [prevQueue, setPrevQueue] = useState(initialQueue);
  if (prevQueue !== initialQueue) {
    setPrevQueue(initialQueue);
    setQueue(initialQueue);
  }
  const [reviewerId, setReviewerId] = useState('s1');
  const [toast, setToast] = useState<{ message: string; undoId: string } | null>(null);
  const awaiting = queue.filter((t) => t.reviewStatus === 'new').length;

  function handleVerdict(id: string, patch: Partial<TriageCase>) {
    setQueue((prev) => sortTriageQueue(prev.map((t) => (t.id === id ? { ...t, ...patch } : t))));
  }

  // Reopen/undo applies the RESTORED case returned by the action, so the
  // displayed urgency is the pre-verdict one (F3: patching only
  // reviewStatus/verdict fields left the overridden urgency on screen).
  // If the action throws (already reopened elsewhere), fall back to the
  // old field patch without touching urgency.
  async function undo() {
    if (!toast) return;
    let restored: TriageCase | null = null;
    try {
      restored = await undoTriageVerdict(toast.undoId);
    } catch {
      /* already handled */
    }
    setToast(null);
    setQueue((prev) =>
      sortTriageQueue(
        prev.map((t) =>
          t.id === toast.undoId
            ? restored ?? { ...t, reviewStatus: 'new' as const, verdict: undefined, verdictBy: undefined, verdictNote: undefined, verdictAt: undefined }
            : t,
        ),
      ),
    );
  }

  // Layer 3: reviewed cases carry their own Reopen button (same action
  // as the toast/shell undo), so reopening never expires.
  async function reopen(id: string) {
    let restored: TriageCase | null = null;
    try {
      restored = await undoTriageVerdict(id);
    } catch {
      /* already reviewed state changed elsewhere */
    }
    setQueue((prev) =>
      sortTriageQueue(
        prev.map((t) =>
          t.id === id
            ? restored ?? { ...t, reviewStatus: 'new' as const, verdict: undefined, verdictBy: undefined, verdictNote: undefined, verdictAt: undefined }
            : t,
        ),
      ),
    );
  }

  return (
    <>
      <h1 className="t-large-title pb-2 pt-6">Triage queue</h1>
      <p className="t-body pb-2">
        What to do: work the queue highest urgency first. For each case,
        confirm the assessment, override the urgency if you disagree, or
        escalate it to a booking or callback. Urgency is always shown as
        text, never color alone.
      </p>
      <div className="flex flex-wrap items-center gap-2 pb-2">
        <label className="t-footnote shrink-0" htmlFor="reviewer" style={{ color: 'var(--ink-soft)' }}>
          Reviewing as
        </label>
        <select
          id="reviewer"
          value={reviewerId}
          onChange={(e) => setReviewerId(e.target.value)}
          className="t-body min-h-[44px] min-w-0 flex-1 px-3 py-2 outline-none min-[560px]:flex-none"
          style={{ background: 'var(--field-bg)', borderRadius: 12 }}
          aria-label="Staff member recording verdicts"
        >
          {staff.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
      <SectionHeader title={`${awaiting} awaiting review`} />
      <div className="flex flex-col gap-3">
        {queue
          .filter((t) => t.reviewStatus === 'new')
          .map((t, i) => (
            <FadeIn key={t.id} index={Math.min(i, 4)}>
              <TriageCard
                t={t}
                pets={pets}
                staffId={reviewerId}
                onVerdict={handleVerdict}
                notify={(message, undoId) => setToast({ message, undoId })}
              />
            </FadeIn>
          ))}
      </div>
      {awaiting === 0 ? (
        <p className="t-body pt-2" style={{ color: 'var(--ink-soft)' }}>
          Queue clear — every case has a verdict.
        </p>
      ) : null}
      {awaiting < queue.length ? (
        <>
          <SectionHeader title="Reviewed" />
          <FadeIn index={5}>
            <RowList>
              {queue
                .filter((t) => t.reviewStatus === 'reviewed')
                .map((t) => (
                  <ReviewedRow key={t.id} t={t} pets={pets} staff={staff} onReopen={(id) => void reopen(id)} />
                ))}
            </RowList>
          </FadeIn>
        </>
      ) : null}
      {toast ? <UndoToast message={toast.message} onUndo={undo} onDone={() => setToast(null)} /> : null}
    </>
  );
}
