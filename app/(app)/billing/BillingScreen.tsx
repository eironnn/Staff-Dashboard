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
  DataRow,
  InvoiceStatusBadge,
  PrimaryButton,
  RowList,
  SecondaryButton,
  SectionHeader,
  StatStrip,
} from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';
import { CARD_PAD, HERO_TITLE } from '@/components/ui/html';

// /billing — per-visit invoices (Mark paid with 8s Undo), promo codes with
// copy buttons, refund history, and end-of-day reconciliation with a
// demo-labeled Close the day. Admin + doctor only (plan §1.2): nav hiding in
// lib/access.ts plus a notice card in layout.tsx for deep-links.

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
    <div>
      <DataRow
        icon="doc"
        title={invoice.description}
        subtitle={`${ownerName(owners, invoice.ownerId)} · ${invoice.petName} · visit ${formatDate(invoice.visitDate)}${
          open ? ` · due ${formatDate(invoice.dueAt)}` : invoice.paidAt ? ` · paid ${formatDateTime(invoice.paidAt)}` : ''
        }`}
        wrapTitle
        label={`Invoice ${invoice.id}: ${invoice.description}, ${peso(invoice.amount)}, ${invoice.status}`}
        trailing={
          <span className="flex flex-col items-end gap-1">
            <span className="text-[12px] font-[800] text-[var(--title)]">{peso(invoice.amount)}</span>
            <InvoiceStatusBadge status={invoice.status} />
          </span>
        }
      />
      {open ? (
        <div className="px-4 pb-3 min-[560px]:px-5">
          <SecondaryButton
            compact
            label="Mark paid"
            disabled={busy}
            onClick={() => {
              setConfirming((c) => !c);
              setError(null);
            }}
          />
        </div>
      ) : null}
      {!open ? (
        <div className="px-4 pb-3 min-[560px]:px-5">
          <SecondaryButton
            compact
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
          {error ? (
            <p role="alert" className="t-footnote pt-2 font-semibold" style={{ color: 'var(--red)' }}>
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
      {open && confirming ? (
        <div
          className="mx-4 mb-3 rounded-[11px] p-[13px]"
          role="alertdialog"
          aria-label={`Mark invoice ${invoice.id} paid`}
          style={{ background: 'var(--field)', border: '1px solid var(--line)' }}
        >
          <p className="t-headline">
            Mark {peso(invoice.amount)} as paid?
          </p>
          <div className="flex flex-wrap gap-2 pt-3" role="radiogroup" aria-label="Payment method">
            {METHODS.map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={method === m}
                onClick={() => setMethod(m)}
                className="pressable chip min-h-[44px]"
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
            <p role="alert" className="t-footnote pt-2 font-semibold" style={{ color: 'var(--red)' }}>
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2 pt-3">
            <PrimaryButton compact label="Confirm paid" disabled={busy} onClick={doMarkPaid} />
            <SecondaryButton compact label="Cancel" onClick={() => setConfirming(false)} />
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
    <DataRow
      icon="gift"
      title={promo.code}
      subtitle={`${promo.label} · ${promo.detail}`}
      wrapTitle
      label={`Promo code ${promo.code}: ${promo.label}`}
      trailing={
        <SecondaryButton
          compact
          label={copied ? 'Copied' : 'Copy'}
          onClick={copy}
        />
      }
    />
  );
}

function RefundRow({ refund, onUndo }: { refund: Refund; onUndo: (r: Refund) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div>
      <DataRow
        icon="refresh"
        title={`${peso(refund.amount)} refunded`}
        subtitle={`${refund.reason} · ${refund.by}, ${formatDateTime(refund.at)}`}
        wrapTitle
        label={`Refund of ${peso(refund.amount)}: ${refund.reason}`}
      />
      <div className="px-4 pb-3 min-[560px]:px-5">
        <SecondaryButton
          compact
          label="Undo this refund"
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
        {error ? (
          <p role="alert" className="t-footnote pt-2 font-semibold" style={{ color: 'var(--red)' }}>
            {error}
          </p>
        ) : null}
      </div>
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
    setRefunds((prev) => [...prev, res.refund]);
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
  const outstanding = outstandingTotal(invoices);
  const refunded = refunds.reduce((sum, r) => sum + r.amount, 0);
  const split = paymentSplit(invoices);

  return (
    <div>
      <h1 className={`${HERO_TITLE} pt-6`}>Billing</h1>
      <p className="mb-6 mt-[9px] text-[15px] leading-[1.45] text-[var(--muted)]">
        What to do: review unpaid invoices first, mark each one paid when
        payment arrives, share promo codes from the list below, and close
        the day once everything is reconciled.
      </p>
      {error ? (
        <p role="alert" className="t-footnote pb-2 font-semibold" style={{ color: 'var(--red)' }}>
          {error}
        </p>
      ) : null}

      <StatStrip
        stats={[
          { icon: 'cash', value: peso(collected), label: 'Collected' },
          { icon: 'wallet', value: peso(outstanding), label: 'Outstanding' },
          { icon: 'refresh', value: peso(refunded), label: 'Refunded' },
        ]}
      />

      <SectionHeader title="Invoices" icon="doc" />
      <RowList>
        {invoices.map((inv) => (
          <div
            key={inv.id}
            id={`invoice-${inv.id}`}
            className={`scroll-mt-40 lg:scroll-mt-24 ${inv.id === focusId ? 'search-focus' : ''}`}
          >
            <InvoiceRow invoice={inv} owners={owners} onPaid={handlePaid} onUnpaid={handleUnpaid} />
          </div>
        ))}
      </RowList>
      <p className="t-caption pt-2" style={{ color: 'var(--muted)' }}>
        Payments are recorded here.
      </p>

      <SectionHeader title="Promo codes" icon="gift" />
      <RowList>
        {promos.map((p) => (
          <PromoRow key={p.code} promo={p} />
        ))}
      </RowList>

      <SectionHeader title="Refund history" icon="refresh" />
      <RowList>
        {refunds.map((r) => (
          <RefundRow key={r.id} refund={r} onUndo={handleUndoRefund} />
        ))}
      </RowList>

      <SectionHeader title="End of day" icon="clock" />
      <div className={`${CARD_PAD} flex flex-col gap-3`}>
        <div className="flex justify-between gap-2" aria-label="Reconciliation by payment method">
          {METHODS.map((m) => (
            <div key={m} className="flex min-w-0 flex-1 flex-col items-center gap-1 rounded-[10px] border border-[var(--line)] bg-[var(--raised)] p-[9px] text-center">
              <span className="t-caption" style={{ color: 'var(--muted)' }}>
                {PAYMENT_METHOD_LABEL[m]}
              </span>
              <span className="t-subheadline max-w-full font-bold [overflow-wrap:anywhere]">{peso(split[m])}</span>
            </div>
          ))}
        </div>
        {dayClose ? (
          <>
            <p className="t-body" style={{ color: 'var(--muted)' }}>
              Day closed {formatDateTime(dayClose.at)} by {dayClose.by}.
            </p>
            <SecondaryButton label="Reopen day" disabled={busy} onClick={doReopen} />
          </>
        ) : (
          <PrimaryButton label="Close the day" disabled={busy} onClick={doCloseDay} />
        )}
        <p className="t-caption" style={{ color: 'var(--muted)' }}>
          Closing the day is recorded here.
        </p>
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

