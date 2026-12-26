// Analytics — exact-HTML view-analytics: hero, insight,
// .analytics-top metric cards, .analytics-grid rows (Per-staff
// utilization / Triage counts, Demand forecast / No-shows &
// cancellations, AI triage agreement / Client feedback).
// Per-staff utilization is derived: booked (non-cancelled)
// appointment minutes this week ÷ hydrated weekly availability
// minutes. Staff with no availability on file show "—".
import Link from 'next/link';
import {
  SEED_TODAY,
  URGENCY_LABEL,
  addDaysISO,
  demandForecast,
  feedbackSummary,
  getAppointments,
  getFeedbacks,
  getInvoices,
  getOrders,
  getOwner,
  getOwners,
  getPet,
  getService,
  getStaff,
  getTriageAgreement,
  getTriageQueue,
  getWeeklyHours,
  peso,
  type Urgency,
} from '@/lib/data';
import { mostNoShowsClient } from '@/lib/insights';
import { Icon } from '@/components/ui/icons';
import {
  BADGE,
  BADGE_TONE,
  BTN_SECONDARY,
  CARD,
  CARD_PAD,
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
  type BadgeTone,
} from '@/components/ui/html';

export const instant = false;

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

function UtilRow({ label, pct, output }: { label: string; pct: number | null; output: string }) {
  return (
    <div className="grid grid-cols-[110px_minmax(0,1fr)_42px] items-center gap-[10px] border-b border-[var(--line)] py-3 last:border-b-0 min-[621px]:grid-cols-[145px_minmax(0,1fr)_42px]">
      <strong className="min-w-0 text-[10px] font-[700] leading-[1.35] text-[var(--title)] [overflow-wrap:anywhere]">
        {label}
      </strong>
      <div
        className="h-2 overflow-hidden rounded-full bg-[var(--field)]"
        role="img"
        aria-label={`${label}: ${output}`}
      >
        <i
          className="block h-full rounded-full bg-[image:var(--grad-bar)]"
          style={{ width: `${pct === null ? 0 : Math.min(100, Math.max(0, pct))}%` }}
        />
      </div>
      <output className="text-right text-[10px] font-[820] text-[var(--title)]">{output}</output>
    </div>
  );
}

function CountRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-[11px] bg-[var(--field)] p-[11px]">
      <span className="text-[10px] leading-[1.4] text-[var(--text)]">{label}</span>
      <strong className="text-[18px] font-[700] leading-none text-[var(--title)]">{value}</strong>
    </div>
  );
}

function Pill({ tone, label }: { tone: BadgeTone; label: string }) {
  return (
    <span className={`${BADGE} ${BADGE_TONE[tone]} shrink-0`}>
      <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
      {label}
    </span>
  );
}

function Stars({ rating }: { rating: number }) {
  return (
    <span
      className="inline-flex shrink-0 gap-px text-[var(--amber)]"
      role="img"
      aria-label={`${rating} out of 5 stars`}
    >
      {[1, 2, 3, 4, 5].map((i) => (
        <Icon key={i} name="star" size={13} filled={i <= rating} strokeWidth={1.8} />
      ))}
    </span>
  );
}

function minutesOf(block: { start: string; end: string }): number {
  const [sh, sm] = block.start.split(':').map(Number);
  const [eh, em] = block.end.split(':').map(Number);
  return Math.max(0, eh * 60 + em - (sh * 60 + sm));
}

export default function AnalyticsPage() {
  const appointments = getAppointments();
  const triageAll = getTriageQueue();
  const awaiting = triageAll.filter((t) => t.reviewStatus === 'new');
  const reviewed = triageAll.filter((t) => t.reviewStatus === 'reviewed');
  const confirmed = reviewed.filter((t) => t.verdict === 'confirmed').length;
  const adjusted = reviewed.filter((t) => t.verdict === 'adjusted').length;
  const dismissed = reviewed.filter((t) => t.verdict === 'dismissed').length;
  const agreement = getTriageAgreement();

  const invoices = getInvoices();
  const paidToday = invoices.filter(
    (i) => i.status === 'paid' && i.paidAt?.slice(0, 10) === SEED_TODAY,
  );
  const revenueToday = paidToday.reduce((sum, i) => sum + i.amount, 0);
  const ordersToday = getOrders().filter(
    (o) => o.status !== 'cancelled' && o.placedAt.slice(0, 10) === SEED_TODAY,
  );

  // Week window (Monday–Sunday) containing today.
  const todayDow = (new Date(`${SEED_TODAY}T00:00:00`).getDay() + 6) % 7;
  const weekStart = addDaysISO(SEED_TODAY, -todayDow);
  const weekEnd = addDaysISO(weekStart, 6);
  const inWeek = (iso: string) => {
    const d = iso.slice(0, 10);
    return d >= weekStart && d <= weekEnd;
  };

  const staffUtil = getStaff().map((member) => {
    const booked = appointments
      .filter((a) => a.staffId === member.id && a.status !== 'cancelled' && inWeek(a.start))
      .reduce((sum, a) => sum + a.durationMinutes, 0);
    let available: number | null = null;
    try {
      available = getWeeklyHours(member.id)
        .filter((d) => d.enabled)
        .reduce((sum, d) => sum + d.blocks.reduce((s, b) => s + minutesOf(b), 0), 0);
    } catch {
      available = null;
    }
    const pct = available && available > 0 ? Math.round((booked / available) * 100) : null;
    return { member, booked, available, pct };
  });
  const totalBooked = staffUtil.reduce((sum, r) => sum + r.booked, 0);
  const totalAvailable = staffUtil.reduce((sum, r) => sum + (r.available ?? 0), 0);
  const overallUtil =
    totalAvailable > 0 ? Math.round((totalBooked / totalAvailable) * 100) : null;

  // Demand by weekday from appointment history (relative to busiest day).
  const weekdayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const byWeekday = weekdayNames.map((name, i) => ({
    name,
    count: appointments.filter(
      (a) =>
        a.status !== 'cancelled' &&
        (new Date(`${a.start.slice(0, 10)}T00:00:00`).getDay() + 6) % 7 === i,
    ).length,
  }));
  const maxWeekday = Math.max(...byWeekday.map((d) => d.count), 1);
  const demandRows = [...byWeekday]
    .sort((a, b) => b.count - a.count)
    .slice(0, 4)
    .map((d) => ({ ...d, pct: Math.round((d.count / maxWeekday) * 100) }));

  const cancelled = appointments.filter((a) => a.status === 'cancelled').length;
  const clinicRate =
    appointments.length > 0 ? Math.round((cancelled / appointments.length) * 100) : 0;
  const owners = getOwners();
  const noShowOwners = owners.filter((o) => o.noShows > 0).sort((a, b) => b.noShows - a.noShows);
  const reliableCount = owners.filter((o) => o.noShows === 0).length;
  const topNoShow = mostNoShowsClient(owners);

  const feedbacks = getFeedbacks();
  const summary = feedbackSummary(feedbacks);

  const byService = new Map<string, number>();
  for (const a of appointments) byService.set(a.serviceId, (byService.get(a.serviceId) ?? 0) + 1);
  const serviceRows = [...byService.entries()]
    .map(([id, count]) => ({ label: getService(id).name, count }))
    .sort((a, b) => b.count - a.count);
  const maxService = serviceRows[0]?.count ?? 1;
  const urgencies: Urgency[] = ['urgent', 'high', 'moderate', 'low'];
  const forecast = demandForecast();
  const maxForecast = Math.max(...forecast.map((r) => r.expected), 1);

  const todayLabel = new Date(`${SEED_TODAY}T00:00:00`).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  return (
    <>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Analytics</h1>
          <p className={HERO_SUB}>
            Clinic performance at a glance. A weekly review tool — you do not need this during a
            busy day.
          </p>
        </div>
        <span className={SNAPSHOT}>{todayLabel}</span>
      </div>

      {topNoShow ? (
        <div className={INSIGHT}>
          <p className={INSIGHT_P}>
            <strong className="text-[var(--title)]">One thing worth acting on:</strong>{' '}
            {topNoShow.name} has the most missed visits ({topNoShow.noShows} no-show
            {topNoShow.noShows === 1 ? '' : 's'}) — confirm their next booking in advance and send
            a reminder before the visit.
          </p>
          <Link href="/reminders" className={BTN_SECONDARY}>
            Open Reminders
          </Link>
        </div>
      ) : null}

      <div className="mb-[15px] grid gap-3 min-[621px]:grid-cols-[1.2fr_repeat(2,.8fr)]">
        {(
          [
            [
              'Revenue today',
              peso(revenueToday),
              `${paidToday.length} paid visit${paidToday.length === 1 ? '' : 's'} · ${ordersToday.length} pickup order${ordersToday.length === 1 ? '' : 's'}`,
            ],
            [
              'Appointment utilization',
              overallUtil === null ? '—' : `${overallUtil}%`,
              'Across scheduled team hours this week',
            ],
            [
              'Triage reviewed',
              String(reviewed.length),
              `${awaiting.length} still awaiting verdict`,
            ],
          ] as [string, string, string][]
        ).map(([label, value, sub]) => (
          <article key={label} className={`${CARD} p-[18px]`}>
            <span className="text-[10px] leading-[1.4] text-[var(--muted)]">{label}</span>
            <strong className="mt-2 block font-[family-name:var(--font-display)] text-[28px] font-[700] leading-none tracking-[-.04em] text-[var(--title)]">
              {value}
            </strong>
            <small className="mt-[5px] block text-[9px] leading-[1.4] text-[var(--green)]">{sub}</small>
          </article>
        ))}
      </div>

      <div className="grid items-start gap-[15px] min-[861px]:grid-cols-[1.2fr_.8fr]">
        <article className={CARD_PAD}>
          <Head title="Per-staff utilization" sub="Booked time versus available time this week" />
          <div>
            {staffUtil.map(({ member, pct }) => (
              <UtilRow
                key={member.id}
                label={member.name}
                pct={pct}
                output={pct === null ? '—' : `${pct}%`}
              />
            ))}
            {staffUtil.length === 0 ? (
              <p className={SECTION_SUB}>No team members on file.</p>
            ) : null}
          </div>
        </article>
        <article className={CARD_PAD}>
          <Head title="Triage counts" sub="By verdict state" />
          <div className="grid gap-[10px]">
            <CountRow label="Confirmed" value={String(confirmed)} />
            <CountRow label="Adjusted" value={String(adjusted)} />
            <CountRow label="Awaiting review" value={String(awaiting.length)} />
            <CountRow label="Dismissed" value={String(dismissed)} />
          </div>
        </article>
      </div>

      <div className="mt-[15px] grid items-start gap-[15px] min-[861px]:grid-cols-[1.2fr_.8fr]">
        <article className={CARD_PAD}>
          <Head
            title="Demand forecast"
            sub="Expected booking pressure by day, from appointment history"
          />
          <div>
            {demandRows.map((d) => (
              <UtilRow key={d.name} label={d.name} pct={d.pct} output={`${d.pct}%`} />
            ))}
          </div>
          <p className={`${SECTION_SUB} mt-3`}>
            Busiest day: {demandRows[0]?.name ?? '—'}. Expected bookings next 7 days by service:{' '}
            {forecast.map((r) => `${r.serviceName} ${r.expected}`).join(' · ') || 'none'}.
          </p>
        </article>
        <article className={CARD_PAD}>
          <Head
            title="No-shows & cancellations"
            sub={`By client · clinic rate ${clinicRate}%`}
          />
          <div>
            {noShowOwners.map((o) => {
              const pets = [
                ...o.petIds.map((id) => getPet(id)?.name ?? id),
                ...o.unlinkedPets,
              ].join(', ');
              return (
                <div key={o.id} className={MINI_ROW}>
                  <div className="min-w-0">
                    <strong className={MINI_TITLE}>
                      {o.name}
                      {pets ? ` · ${pets}` : ''}
                    </strong>
                    <span className={MINI_SUB}>
                      {o.noShows} no-show{o.noShows === 1 ? '' : 's'}
                    </span>
                  </div>
                  <Pill
                    tone={o.noShows >= 2 ? 'red' : 'amber'}
                    label={o.noShows >= 2 ? 'Watch' : '1 strike'}
                  />
                </div>
              );
            })}
            {reliableCount > 0 ? (
              <div className={MINI_ROW}>
                <div className="min-w-0">
                  <strong className={MINI_TITLE}>All other clients</strong>
                  <span className={MINI_SUB}>No missed appointments on record</span>
                </div>
                <Pill tone="green" label="Reliable" />
              </div>
            ) : null}
          </div>
        </article>
      </div>

      <div className="mt-[15px] grid items-start gap-[15px] min-[861px]:grid-cols-[1.2fr_.8fr]">
        <article className={CARD_PAD}>
          <Head
            title="AI triage agreement"
            sub="How often the app’s urgency matched the vet’s verdict"
          />
          <div className="grid gap-[10px]">
            <CountRow label="Matched the vet" value={String(confirmed)} />
            <CountRow label="Adjusted by the vet" value={String(adjusted)} />
            <CountRow label="Overturned" value={String(dismissed)} />
            <CountRow label="Agreement rate" value={`${agreement.rate}%`} />
          </div>
        </article>
        <article className={CARD_PAD}>
          <Head
            title="Client feedback"
            sub={`Ratings after visits · average ${summary.average.toFixed(1)} of 5`}
          />
          <div>
            {feedbacks.slice(0, 6).map((f) => (
              <div key={f.id} className={MINI_ROW}>
                <div className="min-w-0">
                  <strong className={MINI_TITLE}>{f.petName}’s family</strong>
                  <span className={MINI_SUB}>
                    “{f.comment}” — {getOwner(f.ownerId).name}
                  </span>
                </div>
                <Stars rating={f.rating} />
              </div>
            ))}
            {feedbacks.length === 0 ? <p className={SECTION_SUB}>No feedback yet.</p> : null}
          </div>
        </article>
      </div>

      <div className="mt-[15px] grid items-start gap-[15px] min-[861px]:grid-cols-[1.2fr_.8fr]">
        <article className={CARD_PAD}>
          <Head title="Bookings by service" sub="All appointments on record" />
          <div>
            {serviceRows.map((r) => (
              <UtilRow
                key={r.label}
                label={r.label}
                pct={Math.round((r.count / maxService) * 100)}
                output={String(r.count)}
              />
            ))}
          </div>
        </article>
        <article className={CARD_PAD}>
          <Head title="Triage by urgency" sub="Awaiting review" />
          <div>
            {urgencies.map((u) => {
              const count = awaiting.filter((t) => t.urgency === u).length;
              return (
                <UtilRow
                  key={u}
                  label={`${URGENCY_LABEL[u]} urgency`}
                  pct={awaiting.length > 0 ? Math.round((count / awaiting.length) * 100) : 0}
                  output={String(count)}
                />
              );
            })}
          </div>
          <p className={`${SECTION_SUB} mt-3`}>
            Forecast peak service demand: {maxForecast} expected bookings.
          </p>
        </article>
      </div>
    </>
  );
}
