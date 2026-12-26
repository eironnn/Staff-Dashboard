// Analytics (K5): adds a demand forecast, per-client no-show tracking,
// AI-vs-vet triage agreement, and client feedback with star ratings on top
// of the existing bookings-by-service / triage-by-urgency sections. All
// figures derive from the seed store per request — triage reviews decided
// on /triage must be reflected here — so this segment opts out of
// prerendering (established server-wrapper pattern).
import {
  SEED_TODAY,
  URGENCY_LABEL,
  demandForecast,
  feedbackSummary,
  formatDate,
  getAppointments,
  getFeedbacks,
  getOrders,
  getOwner,
  getPet,
  getService,
  getTriageQueue,
  getTriageAgreement,
  getOwners,
  orderTotal,
  peso,
  type Feedback,
  type Urgency,
} from '@/lib/data';
import Link from 'next/link';
import { mostNoShowsClient } from '@/lib/insights';
import {
  DataRow,
  RowList,
  SectionHeader,
  SoftCard,
  StatStrip,
} from '@/components/ui';
import { Icon } from '@/components/ui/icons';

export const instant = false;

function Bar({ label, value, max, tone }: { label: string; value: number; max: number; tone: string }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  // Phase L: brand bars use the amber → terracotta gradient (dark variant
  // via the token); neutral bars (taupe) keep their flat tone.
  const fill = tone === 'var(--taupe)' ? tone : 'var(--bar-gradient)';
  return (
    <div className="py-1.5">
      <div className="flex items-baseline justify-between gap-2 pb-1">
        <p className="t-subheadline min-w-0 flex-1 truncate">{label}</p>
        <p className="t-subheadline shrink-0 font-bold">{value}</p>
      </div>
      <div
        className="h-2 w-full"
        role="img"
        aria-label={`${label}: ${value}`}
        style={{ background: 'var(--field-bg)', borderRadius: 999 }}
      >
        <div
          className="h-2"
          style={{ width: `${pct}%`, background: fill, borderRadius: 999, transition: 'width 240ms ease-out' }}
        />
      </div>
    </div>
  );
}

/** Five star icons, filled for the rating, outline style otherwise. */
function Stars({ rating, size = 16 }: { rating: number; size?: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" role="img" aria-label={`${rating} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span
          key={i}
          style={{ color: i <= rating ? 'var(--terracotta-deep)' : 'var(--taupe)' }}
          aria-hidden="true"
        >
          <Icon name="star" size={size} filled={i <= rating} strokeWidth={1.8} />
        </span>
      ))}
    </span>
  );
}

function NoShowRow({ ownerId }: { ownerId: string }) {
  const o = getOwner(ownerId);
  const pets = [...o.petIds.map((id) => getPet(id)?.name ?? id), ...o.unlinkedPets].join(', ');
  const repeat = o.noShows >= 2;
  return (
    <DataRow
      icon="person"
      title={o.name}
      subtitle={`${pets || 'No pets on record'} · ${o.visitCount} visits · ${peso(o.lifetimeSpend)} lifetime`}
      trailing={
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className="t-headline">
            {o.noShows} no-show{o.noShows === 1 ? '' : 's'}
          </span>
          {repeat ? (
            <span className="t-footnote-emph hidden min-[480px]:block" style={{ color: 'var(--terracotta-deep)' }}>
              Repeat no-show
            </span>
          ) : o.noShows > 0 ? (
            <span className="t-footnote" style={{ color: 'var(--ink-soft)' }}>
              One miss
            </span>
          ) : (
            <span className="t-footnote" style={{ color: 'var(--success)' }}>
              Never missed
            </span>
          )}
        </span>
      }
      label={`${o.name}: ${o.noShows} no-shows`}
    />
  );
}

function ReviewCard({ f }: { f: Feedback }) {
  return (
    <SoftCard>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="t-headline">{getOwner(f.ownerId).name}</p>
          <p className="t-footnote mt-0.5">
            {f.petName}
            {f.serviceId ? ` · ${getService(f.serviceId).name}` : ''} · {formatDate(f.createdAt)}
          </p>
        </div>
        <Stars rating={f.rating} />
      </div>
      <p className="t-body mt-2">{f.comment}</p>
    </SoftCard>
  );
}

export default function AnalyticsPage() {
  const appointments = getAppointments();
  // Open triage queue only — reviewed history lives in the agreement
  // section below. Matches the /triage awaiting-review count.
  const triage = getTriageQueue().filter((t) => t.reviewStatus === 'new');
  const orders = getOrders().filter((o) => o.status !== 'cancelled');

  const byService = new Map<string, number>();
  for (const a of appointments) byService.set(a.serviceId, (byService.get(a.serviceId) ?? 0) + 1);
  const serviceRows = [...byService.entries()]
    .map(([id, count]) => ({ label: getService(id).name, count }))
    .sort((a, b) => b.count - a.count);
  const maxService = serviceRows[0]?.count ?? 0;

  const urgencies: Urgency[] = ['urgent', 'high', 'moderate', 'low'];
  const triageRows = urgencies.map((u) => ({
    label: `${URGENCY_LABEL[u]} urgency`,
    count: triage.filter((t) => t.urgency === u).length,
  }));
  const maxTriage = Math.max(...triageRows.map((r) => r.count), 1);

  const revenue = orders.reduce((sum, o) => sum + orderTotal(o), 0);
  const cancelled = appointments.filter((a) => a.status === 'cancelled').length;
  const noShowRate = appointments.length > 0 ? Math.round((cancelled / appointments.length) * 100) : 0;

  // ---- K5 additions ----
  const forecast = demandForecast();
  const maxForecast = Math.max(...forecast.map((r) => r.expected), 0);

  const noShowOwners = [...getOwners()].sort((a, b) => b.noShows - a.noShows);

  const agreement = getTriageAgreement();
  const reviewedCases = getTriageQueue().filter((t) => t.reviewStatus === 'reviewed');
  const adjusted = reviewedCases.filter((t) => t.verdict === 'adjusted').length;
  const dismissed = reviewedCases.filter((t) => t.verdict === 'dismissed').length;

  const feedbacks = getFeedbacks();
  const summary = feedbackSummary(feedbacks);
  const maxStars = Math.max(...Object.values(summary.distribution), 1);

  // Phase A weekly insight: the client with the most no-shows, computed
  // from the existing owner records (no invented data).
  const topNoShow = mostNoShowsClient(getOwners());

  return (
    <>
      <h1 className="t-large-title pb-2 pt-6">Analytics</h1>
      <p className="t-body pb-2" style={{ color: 'var(--ink-soft)' }}>
        Check weekly: these figures come from the clinic&apos;s current data.
        Review them once a week to spot patterns — busy services, missed
        visits, and how triage reviews are going.
      </p>
      {topNoShow ? (
        <Link href="/reminders" aria-label={`Weekly insight: ${topNoShow.name} has the most no-shows. Send a reminder.`} className="pressable block">
          <SoftCard>
            <p className="t-footnote-emph uppercase tracking-wide" style={{ color: 'var(--terracotta-deep)' }}>
              This week&apos;s insight
            </p>
            <p className="t-headline mt-1">
              {topNoShow.name} has the most missed visits ({topNoShow.noShows} no-show
              {topNoShow.noShows === 1 ? '' : 's'}).
            </p>
            <p className="t-body mt-1" style={{ color: 'var(--ink-soft)' }}>
              Suggested action: confirm their next booking in advance and send
              a reminder before the visit.
            </p>
          </SoftCard>
        </Link>
      ) : null}

      <StatStrip
        stats={[
          { icon: 'calendar', value: String(appointments.length), label: 'Total bookings' },
          { icon: 'alert', value: String(triage.length), label: 'Triage cases' },
          { icon: 'wallet', value: peso(revenue), label: 'Shop revenue' },
          { icon: 'close', value: `${noShowRate}%`, label: 'Cancellation rate' },
        ]}
      />

      <SectionHeader title="Bookings by service" />
      <SoftCard>
        {serviceRows.map((r) => (
          <Bar key={r.label} label={r.label} value={r.count} max={maxService} tone="var(--terracotta)" />
        ))}
      </SoftCard>

      <SectionHeader title="Triage by urgency" />
      <SoftCard>
        {triageRows.map((r) => (
          <Bar key={r.label} label={r.label} value={r.count} max={maxTriage} tone="var(--terracotta-deep)" />
        ))}
      </SoftCard>

      <SectionHeader title="Demand forecast" icon="sparkle" />
      <p className="t-footnote pb-2" style={{ color: 'var(--ink-soft)' }}>
        Estimate: expected bookings per service over the 7 days from{' '}
        {formatDate(SEED_TODAY)}, based on the clinic&apos;s weekday patterns.
      </p>
      <SoftCard>
        {forecast.map((r) => (
          <Bar
            key={r.serviceId}
            label={r.serviceName}
            value={r.expected}
            max={Math.max(maxForecast, 1)}
            tone="var(--terracotta)"
          />
        ))}
      </SoftCard>

      <SectionHeader title="No-show tracking" icon="person" />
      <p className="t-footnote pb-2" style={{ color: 'var(--ink-soft)' }}>
        Owners with 2 or more no-shows are flagged for a reminder call.
      </p>
      <RowList>
        {noShowOwners.map((o) => (
          <NoShowRow key={o.id} ownerId={o.id} />
        ))}
      </RowList>

      <SectionHeader title="AI-vs-vet triage agreement" icon="sparkle" />
      <SoftCard>
        <div className="flex items-baseline gap-2">
          <p className="t-large-title" style={{ color: 'var(--terracotta-deep)' }}>
            {agreement.rate}%
          </p>
          <p className="t-body" style={{ color: 'var(--ink-soft)' }}>
            agreement
          </p>
        </div>
        <p className="t-body mt-1">
          {agreement.confirmed} of {agreement.reviewed} reviewed cases confirmed by the vet
          ({adjusted} adjusted, {dismissed} dismissed).
        </p>
        <div className="mt-3">
          <Bar label="Confirmed" value={agreement.confirmed} max={Math.max(agreement.reviewed, 1)} tone="var(--terracotta)" />
          <Bar label="Adjusted" value={adjusted} max={Math.max(agreement.reviewed, 1)} tone="var(--terracotta-deep)" />
          <Bar label="Dismissed" value={dismissed} max={Math.max(agreement.reviewed, 1)} tone="var(--taupe)" />
        </div>
      </SoftCard>

      <SectionHeader title="Client feedback" icon="star" />
      <SoftCard>
        <div className="flex flex-wrap items-center gap-3">
          <p className="t-large-title" style={{ color: 'var(--terracotta-deep)' }}>
            {summary.average.toFixed(1)}
          </p>
          <div>
            <Stars rating={Math.round(summary.average)} />
            <p className="t-footnote mt-0.5" style={{ color: 'var(--ink-soft)' }}>
              {summary.total} reviews
            </p>
          </div>
        </div>
        <div className="mt-2">
          {[5, 4, 3, 2, 1].map((s) => (
            <div key={s} className="flex items-center gap-2 py-1">
              <Stars rating={s} size={13} />
              <div
                className="h-2 flex-1"
                role="img"
                aria-label={`${summary.distribution[s as 1 | 2 | 3 | 4 | 5]} reviews at ${s} stars`}
                style={{ background: 'var(--field-bg)', borderRadius: 999 }}
              >
                <div
                  className="h-2"
                  style={{
                    width: `${maxStars > 0 ? Math.round((summary.distribution[s as 1 | 2 | 3 | 4 | 5] / maxStars) * 100) : 0}%`,
                    background: 'var(--terracotta)',
                    borderRadius: 999,
                  }}
                />
              </div>
              <p className="t-footnote-emph w-6 shrink-0 text-right">
                {summary.distribution[s as 1 | 2 | 3 | 4 | 5]}
              </p>
            </div>
          ))}
        </div>
      </SoftCard>

      <div className="mt-4 flex flex-col gap-3">
        {feedbacks.map((f) => (
          <ReviewCard key={f.id} f={f} />
        ))}
      </div>
    </>
  );
}
