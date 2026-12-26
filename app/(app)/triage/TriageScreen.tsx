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
  type Owner,
  type Pet,
  type StaffMember,
  type TriageCase,
  type TriageRoute,
  type Urgency,
  type Verdict,
} from '@/lib/data';
import {
  createTriageCase,
  deleteTriageCase,
  escalateTriage,
  overrideUrgency,
  recordVerdict,
  undoTriageVerdict,
} from '@/lib/actions';
import { FadeIn, PrimaryButton, SecondaryButton, PetPhoto } from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';
import {
  BADGE,
  BADGE_TONE,
  CARD_PAD,
  EMPTY_STATE,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  REQUEST_CARD,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
  SNAPSHOT,
} from '@/components/ui/html';

const URGENCIES: Urgency[] = ['low', 'moderate', 'high', 'urgent'];

/** HTML .field (10px/720) + .control (15px inherit, 44px target floor). */
const FIELD10 = 'grid flex-1 gap-[5px] text-[10px] font-[720] text-[var(--muted)]';
const CONTROL15 =
  'min-h-[44px] w-full rounded-[12px] border border-[var(--line)] bg-[var(--field)] px-[10px] py-2 text-[15px] text-[var(--text)] outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-[var(--muted)] focus:border-[var(--brand)] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--brand)_15%,transparent)]';

/** HTML urgency badge: "High urgency" / "Moderate", outline when urgent. */
function urgencyBadge(urgency: Urgency, urgent: boolean) {
  const tone =
    urgency === 'low' ? 'green' : urgency === 'moderate' ? 'amber' : 'red';
  const label =
    urgency === 'moderate' ? 'Moderate' : `${URGENCY_LABEL[urgency]} urgency`;
  return (
    <span
      className={`${BADGE} ${BADGE_TONE[tone]}`}
      style={
        urgent
          ? { border: '1px solid var(--red)', background: 'transparent' }
          : undefined
      }
    >
      <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
      {label}
    </span>
  );
}

/** HTML .rx allergy chips (red on red-bg, no icon). */
function allergyChips(pet: Pet | undefined) {
  if (!pet || pet.allergyFlags.length === 0) return null;
  return pet.allergyFlags.map((f) => (
    <span key={f.allergen} title={f.note} className={`${BADGE} ${BADGE_TONE.red}`}>
      Allergy: {f.allergen}
    </span>
  ));
}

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
  const tone =
    t.verdict === 'dismissed' ? 'red' : t.verdict === 'adjusted' ? 'amber' : 'green';
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-b border-[var(--line)] py-3 last:border-b-0">
      <div className="min-w-0">
        <strong className="block text-[12px] font-[700] text-[var(--title)] [overflow-wrap:anywhere]">
          {pet?.name ?? 'Unknown pet'} · {t.summary}
        </strong>
        <p className="mb-0 mt-[3px] text-[10px] text-[var(--muted)] [overflow-wrap:anywhere]">
          {staffName}
          {t.verdictNote ? ` · \u201C${t.verdictNote}\u201D` : ''}
          {t.verdictAt ? ` · ${formatDateTime(t.verdictAt)}` : ''}
        </p>
        {allergyChips(pet) ? (
          <span className="mt-2 flex flex-wrap gap-1.5">{allergyChips(pet)}</span>
        ) : null}
      </div>
      {t.verdict ? (
        <span className={`${BADGE} ${BADGE_TONE[tone]} self-start`}>
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
          {VERDICT_LABEL[t.verdict]}
        </span>
      ) : null}
      <span className="col-span-full justify-self-start">
        <SecondaryButton label="Reopen this case" onClick={() => onReopen(t.id)} />
      </span>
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

  const urgent = t.urgency === 'high' || t.urgency === 'urgent';

  return (
    <article
      className={REQUEST_CARD}
      aria-label={`Triage case: ${pet?.name}, ${URGENCY_LABEL[t.urgency]} urgency`}
      style={
        urgent
          ? {
              borderColor: 'color-mix(in srgb, var(--red) 72%, var(--line))',
              boxShadow:
                '0 0 0 1px color-mix(in srgb, var(--red) 18%, transparent), var(--shadow)',
            }
          : undefined
      }
    >
      <div className="grid grid-cols-1 items-start gap-3 min-[621px]:grid-cols-[minmax(0,1fr)_auto]">
        <div className="flex min-w-0 items-center gap-[11px]">
          <PetPhoto name={pet?.name ?? 'Pet'} photoUrl={pet?.photoUrl} size={36} radius={11} decorative />
          <div className="min-w-0">
            <h3 className="m-0 font-[family-name:var(--font-display)] text-[15px] font-[700] leading-[1.25] text-[var(--title)] [overflow-wrap:anywhere]">
              {pet?.name} · {pet?.petCode}
            </h3>
            <small className="mt-[2px] block text-[9px] text-[var(--taupe)]">
              {pet?.breed} · submitted {formatDateTime(t.createdAt)}
            </small>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5 min-[621px]:justify-end">
          {urgencyBadge(t.urgency, urgent)}
          {urgent ? (
            <span className="inline-flex items-center rounded-full bg-[var(--red)] px-[9px] py-[6px] text-[10px] font-[850] text-white">
              Emergency — call now
            </span>
          ) : null}
          {allergyChips(pet)}
          {t.route !== 'emergency' ? (
            <span className="inline-flex items-center rounded-full bg-[var(--blue-bg)] px-[9px] py-[6px] text-[10px] font-[850] text-[var(--blue)]">
              {ROUTE_LABEL[t.route]}
            </span>
          ) : null}
        </div>
      </div>
      <p className="mb-0 mt-[7px] text-[11px] text-[var(--muted)] [overflow-wrap:anywhere]">
        {t.summary}
      </p>
      <div
        className="mt-[11px] rounded-[11px] p-[11px] text-[11px]"
        style={
          urgent
            ? {
                background: 'var(--red-bg)',
                border:
                  '1px solid color-mix(in srgb, var(--red) 30%, var(--line))',
                color: 'var(--text)',
                fontWeight: 760,
              }
            : { background: 'var(--field)' }
        }
      >
        <strong
          className="mb-[2px] block"
          style={urgent ? { color: 'var(--red)' } : undefined}
        >
          {urgent ? 'Call the family now' : 'Recommendation'}
        </strong>
        {t.recommendation}
      </div>
      <div className="mt-[10px] text-[10px] text-[var(--taupe)]">
        Submitted {formatDateTime(t.createdAt)} · linked to {pet?.name}
        &rsquo;s record
      </div>

      {error ? (
        <p className="mb-0 mt-3 text-[11px] font-[700] text-[var(--red)]" role="alert">
          {error}
        </p>
      ) : null}

      <div
        className="mt-3 flex flex-wrap gap-[7px]"
        style={
          urgent
            ? {
                paddingTop: 12,
                borderTop:
                  '1px solid color-mix(in srgb, var(--red) 24%, var(--line))',
              }
            : undefined
        }
      >
        <PrimaryButton label="Confirm" onClick={() => submit('confirmed')} disabled={busy} />
        <SecondaryButton
          label="Adjust"
          disabled={busy}
          onClick={() => setMode(mode === 'adjust' ? 'idle' : 'adjust')}
        />
        <PrimaryButton
          destructive
          label="Dismiss"
          disabled={busy}
          onClick={() => setMode(mode === 'dismiss' ? 'idle' : 'dismiss')}
        />
        <SecondaryButton
          label="Escalate"
          disabled={busy}
          onClick={() => setMode(mode === 'escalate' ? 'idle' : 'escalate')}
        />
      </div>

      {mode === 'escalate' ? (
        <div className="mt-3 flex flex-col gap-2 border-t border-[var(--line)] pt-3">
          <div className="inline-flex max-w-full gap-[2px] self-start overflow-x-auto rounded-[12px] border border-[var(--line)] bg-[var(--field)] p-[3px]" role="group" aria-label="Escalation type">
            {(['booking', 'callback'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setEscKind(k)}
                aria-pressed={escKind === k}
                className="min-h-[44px] rounded-[9px] px-[14px] text-[12px] font-[780]"
                style={{
                  background: escKind === k ? 'var(--card)' : 'transparent',
                  color: escKind === k ? 'var(--text)' : 'var(--muted)',
                  boxShadow: escKind === k ? '0 1px 5px rgba(42,26,14,.09)' : undefined,
                }}
              >
                {k === 'booking' ? 'To booking' : 'To callback'}
              </button>
            ))}
          </div>
          <div className="flex flex-col gap-2 min-[621px]:flex-row min-[621px]:items-end">
            <label className={FIELD10}>
              Escalation note · required
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Note is required"
                aria-label="Escalation note"
                className={`${CONTROL15} min-h-[70px] resize-y`}
              />
            </label>
            <PrimaryButton label="Escalate case" onClick={submitEscalate} disabled={busy} />
          </div>
        </div>
      ) : mode !== 'idle' ? (
        <div className="mt-3 flex flex-col gap-2 border-t border-[var(--line)] pt-3 min-[621px]:flex-row min-[621px]:items-end">
          {mode === 'adjust' ? (
            <label className={FIELD10} style={{ flex: '0 1 180px' }}>
              Urgency
              <select
                value={urgency}
                onChange={(e) => setUrgency(e.target.value as Urgency)}
                className={CONTROL15}
                aria-label="Override urgency level"
              >
                {URGENCIES.map((u) => (
                  <option key={u} value={u}>
                    {URGENCY_LABEL[u]}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className={FIELD10}>
            {mode === 'adjust' ? 'Adjustment note · required' : 'Dismissal note · required'}
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Note is required"
              aria-label="Verdict note"
              className={`${CONTROL15} min-h-[70px] resize-y`}
            />
          </label>
          <PrimaryButton
            label="Record verdict"
            disabled={busy}
            onClick={() => submit(mode === 'dismiss' ? 'dismissed' : 'adjusted')}
          />
        </div>
      ) : null}
    </article>
  );
}

const ROUTES: TriageRoute[] = ['book', 'chat', 'homeCare', 'emergency'];

/** New-case form: staff-entered report (walk-in / phone / app submission).
 *  Suggestion fields are optional — blank uses the server default. */
function NewTriageCaseForm({
  pets,
  owners,
  onCreated,
}: {
  pets: Pet[];
  owners: Owner[];
  onCreated: (t: TriageCase) => void;
}) {
  const [open, setOpen] = useState(false);
  const [petId, setPetId] = useState('');
  const [summary, setSummary] = useState('');
  const [urgency, setUrgency] = useState<Urgency>('moderate');
  const [recommendation, setRecommendation] = useState('');
  const [route, setRoute] = useState<'' | TriageRoute>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ownerName = (pet: Pet) =>
    owners.find(
      (o) => o.petIds.includes(pet.id) || o.petSummaries?.some((x) => x.id === pet.id),
    )?.name;

  async function submit() {
    if (!petId) {
      setError('Choose the pet first.');
      return;
    }
    if (!summary.trim()) {
      setError('Describe the symptoms first.');
      return;
    }
    setBusy(true);
    setError(null);
    const r = await createTriageCase({
      petId,
      summary: summary.trim(),
      urgency,
      recommendation: recommendation.trim() || undefined,
      route: route || undefined,
    });
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    onCreated(r.triageCase);
    setSummary('');
    setRecommendation('');
    setRoute('');
    setOpen(false);
  }

  if (!open) {
    return (
      <div className="mb-4">
        <PrimaryButton label="New triage case" onClick={() => setOpen(true)} />
      </div>
    );
  }
  return (
    <article className={`${CARD_PAD} mb-4`} aria-label="New triage case">
      <div className={SECTION_HEAD}>
        <div>
          <h2 className={SECTION_TITLE}>New triage case</h2>
          <p className={SECTION_SUB}>
            For walk-in, phone, or app reports entered by staff. The
            recommendation is a suggestion only — the vet/admin verdict is
            the authority. Leave it blank for the default suggestion.
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-3 min-[861px]:flex-row">
          <label className={FIELD10} htmlFor="tc-pet">
            Pet (client)
            <select
              id="tc-pet"
              value={petId}
              onChange={(e) => setPetId(e.target.value)}
              className={CONTROL15}
              aria-label="Pet for the new triage case"
            >
              <option value="">Choose a pet…</option>
              {pets.map((pet) => (
                <option key={pet.id} value={pet.id}>
                  {pet.name} · {pet.petCode}
                  {ownerName(pet) ? ` · ${ownerName(pet)}` : ''}
                </option>
              ))}
            </select>
          </label>
          <label className={FIELD10} style={{ flex: '0 1 200px' }} htmlFor="tc-urgency">
            Suggested urgency
            <select
              id="tc-urgency"
              value={urgency}
              onChange={(e) => setUrgency(e.target.value as Urgency)}
              className={CONTROL15}
              aria-label="Suggested urgency"
            >
              {URGENCIES.map((u) => (
                <option key={u} value={u}>
                  {URGENCY_LABEL[u]}
                </option>
              ))}
            </select>
          </label>
          <label className={FIELD10} style={{ flex: '0 1 200px' }} htmlFor="tc-route">
            Suggested route
            <select
              id="tc-route"
              value={route}
              onChange={(e) => setRoute(e.target.value as '' | TriageRoute)}
              className={CONTROL15}
              aria-label="Suggested route"
            >
              <option value="">Default for urgency</option>
              {ROUTES.map((r) => (
                <option key={r} value={r}>
                  {ROUTE_LABEL[r]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className={FIELD10} htmlFor="tc-summary">
          Symptoms reported
          <textarea
            id="tc-summary"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="e.g. Vomiting since this morning, still drinking water"
            className={`${CONTROL15} min-h-[70px] resize-y`}
          />
        </label>
        <label className={FIELD10} htmlFor="tc-recommendation">
          Suggested recommendation (optional)
          <textarea
            id="tc-recommendation"
            value={recommendation}
            onChange={(e) => setRecommendation(e.target.value)}
            placeholder="From the app/AI check, or leave blank for the default"
            className={`${CONTROL15} min-h-[70px] resize-y`}
          />
        </label>
        {error ? (
          <p className="m-0 text-[11px] font-[700] text-[var(--red)]" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-[7px]">
          <PrimaryButton label="Add to queue" onClick={submit} disabled={busy} />
          <SecondaryButton label="Cancel" onClick={() => setOpen(false)} disabled={busy} />
        </div>
      </div>
    </article>
  );
}

export default function TriageScreen({
  initialQueue,
  pets,
  owners,
  staff,
}: {
  initialQueue: TriageCase[];
  pets: Pet[];
  owners: Owner[];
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
  const [toast, setToast] = useState<{ message: string; undoId: string; created?: boolean } | null>(null);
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
    if (toast.created) {
      const id = toast.undoId;
      setToast(null);
      const r = await deleteTriageCase(id);
      if (r.ok) setQueue((prev) => prev.filter((t) => t.id !== id));
      return;
    }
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
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Triage queue</h1>
          <p className={HERO_SUB}>
            Urgent cases sit at the top — start there. Confirm when you agree
            with the route, Adjust to change it, Dismiss when no visit is
            needed.
          </p>
        </div>
        <span className={SNAPSHOT}>{awaiting} awaiting review</span>
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <label className="shrink-0 text-[10px] font-[720] text-[var(--muted)]" htmlFor="reviewer">
          Reviewing as
        </label>
        <select
          id="reviewer"
          value={reviewerId}
          onChange={(e) => setReviewerId(e.target.value)}
          className="min-h-[44px] min-w-0 flex-1 rounded-[12px] border border-[var(--line)] bg-[var(--field)] px-[10px] py-2 text-[15px] text-[var(--text)] outline-none min-[621px]:flex-none"
          aria-label="Staff member recording verdicts"
        >
          {staff.map((st) => (
            <option key={st.id} value={st.id}>
              {st.name}
            </option>
          ))}
        </select>
      </div>
      <NewTriageCaseForm
        pets={pets}
        owners={owners}
        onCreated={(t) => {
          setQueue((prev) => sortTriageQueue([t, ...prev]));
          setToast({
            message: `Triage case added for ${pets.find((x) => x.id === t.petId)?.name ?? 'pet'}.`,
            undoId: t.id,
            created: true,
          });
        }}
      />
      {awaiting === 0 ? (
        <div className={`${EMPTY_STATE} text-[15px]`}>
          <strong className="text-[var(--title)]">
            All triage submissions are reviewed.
          </strong>
          <br />
          New app submissions will appear here for a clinic verdict.
        </div>
      ) : (
        <div className="grid gap-[10px]">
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
      )}
      {awaiting < queue.length ? (
        <FadeIn index={5}>
          <article className={`${CARD_PAD} mt-[17px]`}>
            <div className={SECTION_HEAD}>
              <div>
                <h2 className={SECTION_TITLE}>Reviewed</h2>
                <p className={SECTION_SUB}>Completed triage verdicts</p>
              </div>
            </div>
            <div>
              {queue
                .filter((t) => t.reviewStatus === 'reviewed')
                .map((t) => (
                  <ReviewedRow key={t.id} t={t} pets={pets} staff={staff} onReopen={(id) => void reopen(id)} />
                ))}
            </div>
          </article>
        </FadeIn>
      ) : null}
      {toast ? <UndoToast message={toast.message} onUndo={undo} onDone={() => setToast(null)} /> : null}
    </>
  );
}
