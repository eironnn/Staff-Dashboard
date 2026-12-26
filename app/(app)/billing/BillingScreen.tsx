// Billing — client screen. Lists are seeded per request by page.tsx
// (server-wrapper pattern): invoices created on /checkin and refunds from
// /orders must be visible here after navigation and reload, which the
// client bundle's stale seed copy could never show. Own mutations still
// apply via action return values; the sync effects below re-apply fresh
// server props on navigation.
'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  PAYMENT_METHOD_LABEL,
  SEED_TODAY,
  collectedTotal,
  formatDate,
  formatDateTime,
  outstandingTotal,
  paymentSplit,
  peso,
  type DayClose,
  type Invoice,
  type Owner,
  type PaymentMethod,
  type PromoCode,
  type Refund,
} from '@/lib/data';
import {
  cancelOrder,
  closeDay,
  markInvoicePaid,
  reopenDay,
  undoCancelOrder,
  unmarkInvoicePaid,
} from '@/lib/actions';
import {
  InvoiceStatusBadge,
  PrimaryButton,
  SecondaryButton,
  StatStrip,
} from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';
import {
  ACTION_ROW,
  BADGE,
  BADGE_TONE,
  CARD_PAD,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  HOWTO,
  HOWTO_STEP,
  MINI_ROW,
  MINI_SUB,
  MINI_TITLE,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
  SNAPSHOT,
} from '@/components/ui/html';

// /billing — exact-HTML view-billing: hero, .howto steps, 4 .stat
// cards, .grid-main with Invoices (.invoice-row) beside a stack of
// Discounts & promo codes / Refund history / End-of-day
// reconciliation (.mini-row). Admin + doctor only.

interface Toast {
  message: string;
  undo: () => Promise<void>;
}

const METHODS: PaymentMethod[] = ['cash', 'card', 'gcash'];

function ownerName(owners: Owner[], ownerId: string): string {
  return owners.find((o) => o.id === ownerId)?.name ?? 'Client';
}

function InvoiceRow({
  invoice,
  owners,
  onPaid,
  onUnpaid,
}: {
  invoice: Invoice;
  owners: Owner[];
  onPaid: (i: Invoice) => void;
  onUnpaid: (i: Invoice) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const doMarkPaid = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await markInvoicePaid(invoice.id, method);
      // Validation failures come back as { ok: false, error } — server
      // action throws are redacted in production. Surface inline.
      if (!r.ok) {
        setError(r.error);
        return;
      }
      const updated = r.invoice;
      setConfirming(false);
      onPaid(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const open = invoice.status !== 'paid';
  return (
    <div className="border-b border-[var(--line)] last:border-b-0">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-[10px] py-3">
        <div className="min-w-0">
          <strong className="block text-[12px] font-[700] leading-[1.35] text-[var(--title)] [overflow-wrap:anywhere]">
            {invoice.id} · {invoice.petName} — {invoice.description}
          </strong>
          <span className="mt-[2px] block text-[10px] leading-[1.4] text-[var(--muted)]">
            {ownerName(owners, invoice.ownerId)} · Visit {formatDate(invoice.visitDate)}
            {open
              ? ` · due ${formatDate(invoice.dueAt)}`
              : invoice.paidAt
                ? ` · paid ${formatDateTime(invoice.paidAt)}`
                : ''}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-[7px]">
          <strong className="text-[12px] font-[700] text-[var(--title)]">{peso(invoice.amount)}</strong>
          <InvoiceStatusBadge status={invoice.status} />
          {open ? (
            <PrimaryButton
              label="Mark paid"
              disabled={busy}
              onClick={() => {
                setConfirming((c) => !c);
                setError(null);
              }}
            />
          ) : (
            <SecondaryButton
              label="Undo payment"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  const updated = await unmarkInvoicePaid(invoice.id);
                  onUnpaid(updated);
                } catch (e) {
                  setError(e instanceof Error ? e.message : 'Something went wrong.');
                } finally {
                  setBusy(false);
                }
              }}
            />
          )}
        </div>
      </div>
      {error && !confirming ? (
        <p role="alert" className="mb-3 mt-0 text-[10px] font-[700] text-[var(--red)]">
          {error}
        </p>
      ) : null}
      {open && confirming ? (
        <div
          className="mb-3 rounded-[11px] bg-[var(--field)] p-[13px]"
          role="alertdialog"
          aria-label={`Mark invoice ${invoice.id} paid`}
          style={{ border: '1px solid var(--line)' }}
        >
          <p className="m-0 text-[12px] font-[700] text-[var(--title)]">
            Mark {peso(invoice.amount)} as paid?
          </p>
          <div className="flex flex-wrap gap-[7px] pt-3" role="radiogroup" aria-label="Payment method">
            {METHODS.map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={method === m}
                onClick={() => setMethod(m)}
                className="inline-flex min-h-[44px] items-center rounded-full border border-[var(--line)] bg-[var(--chip-bg)] px-[10px] py-[7px] text-[10px] font-[760] text-[var(--chip-text)] transition-[border-color,transform] duration-150 hover:border-[var(--taupe)] active:scale-[.98]"
                style={
                  method === m
                    ? { background: 'var(--brand)', color: 'var(--on-brand)', borderColor: 'var(--brand)' }
                    : undefined
                }
              >
                {PAYMENT_METHOD_LABEL[m]}
              </button>
            ))}
          </div>
          {error ? (
            <p role="alert" className="mb-0 mt-2 text-[10px] font-[700] text-[var(--red)]">
              {error}
            </p>
          ) : null}
          <div className={ACTION_ROW}>
            <PrimaryButton label="Confirm paid" disabled={busy} onClick={doMarkPaid} />
            <SecondaryButton label="Cancel" onClick={() => setConfirming(false)} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function PromoRow({ promo }: { promo: PromoCode }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(promo.code);
    } catch {
      /* clipboard unavailable in this context — still confirm */
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className={MINI_ROW}>
      <div className="min-w-0">
        <strong className={MINI_TITLE}>{promo.code}</strong>
        <span className={MINI_SUB}>
          {promo.label} · {promo.detail}
        </span>
      </div>
      <SecondaryButton label={copied ? 'Copied' : 'Copy code'} onClick={copy} />
    </div>
  );
}

function RefundRow({ refund, onUndo }: { refund: Refund; onUndo: (r: Refund) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="border-b border-[var(--line)] last:border-b-0">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-[10px] py-[10px]">
        <div className="min-w-0">
          <strong className={MINI_TITLE}>
            {refund.orderId} · {refund.reason}
          </strong>
          <span className={MINI_SUB}>
            {formatDateTime(refund.at)} · {refund.by}
          </span>
        </div>
        <span className="flex flex-wrap items-center justify-end gap-[7px]">
          <strong className="text-[11.5px] font-[700] text-[var(--title)]">{peso(refund.amount)}</strong>
          <SecondaryButton
            label="Undo refund"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await onUndo(refund);
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Something went wrong.');
              } finally {
                setBusy(false);
              }
            }}
          />
        </span>
      </div>
      {error ? (
        <p role="alert" className="mb-[10px] mt-0 text-[10px] font-[700] text-[var(--red)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}

// Phase B focus landing (?focus=<invoiceId> from global search): the
// invoice row is highlighted and scrolled into view. The list is NOT
// filtered — the highlight alone lands the user on the invoice.
// useSearchParams needs a Suspense boundary (provided by page.tsx).
export default function BillingScreen({
  initialInvoices,
  initialPromos,
  initialRefunds,
  initialDayClose,
  owners,
}: {
  initialInvoices: Invoice[];
  initialPromos: PromoCode[];
  initialRefunds: Refund[];
  initialDayClose: DayClose | null;
  owners: Owner[];
}) {
  const [invoices, setInvoices] = useState<Invoice[]>(initialInvoices);
  const focusId = useSearchParams().get('focus');
  const promos = initialPromos;
  const [refunds, setRefunds] = useState<Refund[]>(initialRefunds);
  const [dayClose, setDayClose] = useState<DayClose | null>(initialDayClose);
  // Fresh server props on navigation / revalidation replace local state
  // (own mutations already match server truth via return values).
  // Render-phase adjustment (React's documented prop-change pattern):
  // an effect-based sync trips the set-state-in-effect lint rule.
  const [prevInvoices, setPrevInvoices] = useState(initialInvoices);
  if (prevInvoices !== initialInvoices) {
    setPrevInvoices(initialInvoices);
    setInvoices(initialInvoices);
  }
  const [prevRefunds, setPrevRefunds] = useState(initialRefunds);
  if (prevRefunds !== initialRefunds) {
    setPrevRefunds(initialRefunds);
    setRefunds(initialRefunds);
  }
  const [prevDayClose, setPrevDayClose] = useState(initialDayClose);
  if (prevDayClose !== initialDayClose) {
    setPrevDayClose(initialDayClose);
    setDayClose(initialDayClose);
  }
  const [toast, setToast] = useState<Toast | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const clearToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    if (!focusId) return;
    if (!invoices.some((i) => i.id === focusId)) return;
    document
      .getElementById(`invoice-${focusId}`)
      ?.scrollIntoView({ block: 'center' });
  }, [focusId, invoices]);

  function resort(next: Invoice[]) {
    const open = next
      .filter((i) => i.status !== 'paid')
      .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
    const paid = next
      .filter((i) => i.status === 'paid')
      .sort((a, b) => (b.paidAt ?? '').localeCompare(a.paidAt ?? ''));
    return [...open, ...paid];
  }

  const updateInvoice = (inv: Invoice) =>
    setInvoices((prev) => resort(prev.map((i) => (i.id === inv.id ? inv : i))));

  const handlePaid = (inv: Invoice) => {
    updateInvoice(inv);
    setToast({
      message: `Invoice ${inv.id} marked paid.`,
      undo: () => unmarkInvoicePaid(inv.id).then(updateInvoice),
    });
  };

  const handleUnpaid = (inv: Invoice) => {
    const method = inv.method ?? 'cash';
    updateInvoice(inv);
    setToast({
      message: `Invoice ${inv.id} payment undone.`,
      undo: () =>
        markInvoicePaid(inv.id, method).then((r) => {
          if (r.ok) updateInvoice(r.invoice);
        }),
    });
  };

  const handleUndoRefund = async (r: Refund) => {
    const back = await undoCancelOrder(r.orderId);
    // Graceful failure (e.g. the seed refund, whose order was never
    // cancelled): throw a local Error so RefundRow's catch shows it inline
    // as a visible alert — never a server-action throw / minified error.
    if (!back.ok) throw new Error(back.error);
    if (back.refundId) setRefunds((prev) => prev.filter((x) => x.id !== back.refundId));
    else setRefunds((prev) => prev.filter((x) => x.orderId !== r.orderId));
    setToast({
      message: 'Refund undone — order restored.',
      undo: () => cancelOrderRefundAgain(r),
    });
  };

  // Re-applying a refund after its undo is just cancelling the order again
  // (the order is back in its pre-cancel status by then).
  const cancelOrderRefundAgain = async (r: Refund) => {
    const res = await cancelOrder(r.orderId);
    if (res.refund) setRefunds((prev) => [...prev, res.refund as Refund]);
  };

  const doCloseDay = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await closeDay();
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setDayClose(r.dayClose);
      setToast({
        message: 'Day closed.',
        undo: () => reopenDay().then(() => setDayClose(null)),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const doReopen = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await reopenDay();
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setDayClose(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const collected = collectedTotal(invoices);
  const collectedToday = invoices
    .filter((i) => i.status === 'paid' && i.paidAt?.slice(0, 10) === SEED_TODAY)
    .reduce((sum, i) => sum + i.amount, 0);
  const outstanding = outstandingTotal(invoices);
  const unpaidCount = invoices.filter((i) => i.status !== 'paid').length;
  const refundsToday = refunds.filter((r) => r.at.slice(0, 10) === SEED_TODAY);
  const refundedToday = refundsToday.reduce((sum, r) => sum + r.amount, 0);
  const split = paymentSplit(invoices);
  const splitTotal = METHODS.reduce((sum, m) => sum + split[m], 0);
  const todayLabel = new Date(`${SEED_TODAY}T00:00:00`).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  return (
    <div>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Billing</h1>
          <p className={HERO_SUB}>
            Invoices per visit, discounts and promo codes, refunds, and the end-of-day count.
          </p>
        </div>
        <span className={SNAPSHOT}>{todayLabel}</span>
      </div>

      <div className={HOWTO} aria-label="End of day steps">
        <span className={HOWTO_STEP}>
          <strong className="mb-[2px] block text-[12px] font-[700] text-[var(--title)]">
            During the day
          </strong>
          Mark each invoice paid as families settle up.
        </span>
        <span className={HOWTO_STEP}>
          <strong className="mb-[2px] block text-[12px] font-[700] text-[var(--title)]">
            Before closing
          </strong>
          Chase anything still outstanding — unpaid invoices are marked amber in the list below.
        </span>
        <span className={HOWTO_STEP}>
          <strong className="mb-[2px] block text-[12px] font-[700] text-[var(--title)]">
            At close
          </strong>
          Check the reconciliation below balances, then tap Close the day.
        </span>
      </div>

      {error ? (
        <p role="alert" className="mb-2 mt-0 text-[10px] font-[700] text-[var(--red)]">
          {error}
        </p>
      ) : null}

      <StatStrip
        stats={[
          { value: peso(collectedToday), label: 'Collected today', hint: 'Paid invoices today' },
          {
            value: peso(outstanding),
            label: 'Outstanding',
            hint: `${unpaidCount} unpaid invoice${unpaidCount === 1 ? '' : 's'}`,
          },
          {
            value: peso(refundedToday),
            label: 'Refunds today',
            hint: `${refundsToday.length} order refund${refundsToday.length === 1 ? '' : 's'}`,
          },
          // No promo-redemption amounts exist in the data, so the
          // HTML "Discounts given" peso total cannot be derived.
          { value: String(promos.length), label: 'Promo codes', hint: 'Active codes below' },
        ]}
      />

      <div className="grid items-start gap-[17px] min-[1121px]:grid-cols-[minmax(0,1.45fr)_minmax(300px,.78fr)]">
        <article className={CARD_PAD}>
          <div className={SECTION_HEAD}>
            <div>
              <h2 className={SECTION_TITLE}>Invoices</h2>
              <p className={SECTION_SUB}>One invoice per visit or order, with payment status.</p>
            </div>
          </div>
          <div>
            {invoices.map((inv) => (
              <div
                key={inv.id}
                id={`invoice-${inv.id}`}
                className={`scroll-mt-40 md:scroll-mt-24 ${inv.id === focusId ? 'search-focus' : ''}`}
              >
                <InvoiceRow invoice={inv} owners={owners} onPaid={handlePaid} onUnpaid={handleUnpaid} />
              </div>
            ))}
            {invoices.length === 0 ? (
              <p className={SECTION_SUB}>No invoices yet.</p>
            ) : null}
          </div>
        </article>

        <div className="grid gap-[17px]">
          <article className={CARD_PAD}>
            <div className={SECTION_HEAD}>
              <div>
                <h2 className={SECTION_TITLE}>Discounts &amp; promo codes</h2>
                <p className={SECTION_SUB}>Active codes for the shop and services.</p>
              </div>
            </div>
            <div>
              {promos.map((p) => (
                <PromoRow key={p.code} promo={p} />
              ))}
              {promos.length === 0 ? <p className={SECTION_SUB}>No active codes.</p> : null}
            </div>
          </article>

          <article className={CARD_PAD}>
            <div className={SECTION_HEAD}>
              <div>
                <h2 className={SECTION_TITLE}>Refund history</h2>
                <p className={SECTION_SUB}>Refunds across orders and visits.</p>
              </div>
            </div>
            <div>
              {refunds.map((r) => (
                <RefundRow key={r.id} refund={r} onUndo={handleUndoRefund} />
              ))}
              {refunds.length === 0 ? <p className={SECTION_SUB}>No refunds yet.</p> : null}
            </div>
          </article>

          <article className={CARD_PAD}>
            <div className={SECTION_HEAD}>
              <div>
                <h2 className={SECTION_TITLE}>End-of-day reconciliation</h2>
                <p className={SECTION_SUB}>Counted takings versus expected totals.</p>
              </div>
              <span
                className={`${BADGE} ${splitTotal === collected ? BADGE_TONE.green : BADGE_TONE.amber} shrink-0`}
              >
                <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
                {splitTotal === collected ? 'Balanced' : 'Check totals'}
              </span>
            </div>
            <div>
              {(
                [
                  ['Cash counted', 'Drawer count at close', split.cash],
                  ['Card payments', 'Terminal settlement', split.card],
                  ['GCash', 'QR payments', split.gcash],
                ] as [string, string, number][]
              ).map(([label, sub, value]) => (
                <div key={label} className={MINI_ROW}>
                  <div className="min-w-0">
                    <strong className={MINI_TITLE}>{label}</strong>
                    <span className={MINI_SUB}>{sub}</span>
                  </div>
                  <strong className="text-[11.5px] font-[700] text-[var(--title)]">{peso(value)}</strong>
                </div>
              ))}
              <div className={MINI_ROW}>
                <div className="min-w-0">
                  <strong className={MINI_TITLE}>Total</strong>
                  <span className={MINI_SUB}>
                    Expected {peso(collected)} · variance {peso(splitTotal - collected)}
                  </span>
                </div>
                <strong className="text-[11.5px] font-[700] text-[var(--title)]">{peso(splitTotal)}</strong>
              </div>
            </div>
            {dayClose ? (
              <>
                <p className="mb-0 mt-3 text-[11px] leading-[1.45] text-[var(--muted)]">
                  Day closed {formatDateTime(dayClose.at)} by {dayClose.by}.
                </p>
                <div className={ACTION_ROW}>
                  <SecondaryButton label="Reopen day" disabled={busy} onClick={doReopen} />
                </div>
              </>
            ) : (
              <div className={ACTION_ROW}>
                <PrimaryButton label="Close the day" disabled={busy} onClick={doCloseDay} />
              </div>
            )}
          </article>
        </div>
      </div>

      {toast ? (
        <UndoToast
          message={toast.message}
          onUndo={() => {
            const undo = toast.undo;
            setToast(null);
            void undo();
          }}
          onDone={clearToast}
        />
      ) : null}
    </div>
  );
}
