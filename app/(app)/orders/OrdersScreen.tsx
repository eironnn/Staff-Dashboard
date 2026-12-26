// Orders — client screen. Lists are seeded per request by page.tsx
// (server-wrapper pattern): the server store is the source of truth, so
// navigating away and back re-reads it instead of the client bundle's
// stale seed copy. Own mutations still apply via action return values,
// and the sync effect below re-applies fresh server props on navigation.
'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  formatDateTime,
  orderTotal,
  peso,
  type Order,
  type OrderStatus,
  type Product,
} from '@/lib/data';
import {
  advanceOrder,
  cancelOrder,
  stepBackOrder,
  undoCancelOrder,
  undoPickupOrder,
  verifyPickupCode,
} from '@/lib/actions';
import {
  Chip,
  FadeIn,
  Icon,
  OrderStatusBadge,
  PrimaryButton,
  SecondaryButton,
  SectionHeader,
  SoftCard,
} from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';

const NEXT_LABEL: Partial<Record<OrderStatus, string>> = {
  paid: 'Start preparing',
  preparing: 'Mark ready for pickup',
  readyForPickup: 'Complete pickup',
};

function stockMessage(
  deducted: { name: string; qty: number }[],
  skipped: string[],
): string {
  const parts = deducted.map((d) => `${d.qty} × ${d.name}`);
  const base =
    parts.length > 0
      ? `Stock updated in Inventory: ${parts.join(', ')}.`
      : 'No stock lines to deduct.';
  return skipped.length > 0 ? `${base} ${skipped.length} line(s) skipped (unknown product).` : base;
}

function OrderCard({
  o,
  products,
  canCancelRefund,
  onChanged,
  onToast,
}: {
  o: Order;
  products: Product[];
  /** Admin-only (ordersCancelRefund), computed server-side. */
  canCancelRefund: boolean;
  onChanged: (next: Order) => void;
  onToast: (message: string, undo: () => Promise<void>) => void;
}) {
  const [code, setCode] = useState('');
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function run(fn: () => Promise<Order>, okMsg: string) {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const next = await fn();
      setDone(okMsg);
      onChanged(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  const advanceable = NEXT_LABEL[o.status] !== undefined;
  const cancellable = canCancelRefund && o.status !== 'cancelled';
  const verifiable = o.status !== 'pickedUp' && o.status !== 'cancelled';

  return (
    <SoftCard>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="t-headline">Order {o.id}</p>
          <p className="t-footnote mt-0.5">{formatDateTime(o.placedAt)}</p>
        </div>
        <OrderStatusBadge status={o.status} />
      </div>
      <div className="hairline-t mt-3 pt-3">
        {o.lines.map((l) => {
          const name = products.find((p) => p.id === l.productId)?.name ?? 'Unknown product';
          return (
            <div key={l.productId} className="flex items-center justify-between gap-2 py-1">
              <p className="t-subheadline min-w-0">
                {name} <span className="t-footnote">× {l.qty}</span>
              </p>
              <p className="t-subheadline shrink-0">{peso(l.qty * l.unitPrice)}</p>
            </div>
          );
        })}
      </div>
      <div className="flex items-center justify-between pt-2">
        <p className="t-headline">Total</p>
        <p className="t-headline">{peso(orderTotal(o))}</p>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Chip label={`Pickup code ${o.pickupCode}`} icon="qr" />
        <Chip label={o.method} compact icon="card2" />
      </div>

      {error ? (
        <p className="t-body pt-2" role="alert" style={{ color: 'var(--destructive)' }}>
          {error}
        </p>
      ) : null}
      {done ? (
        <p className="t-body flex items-center gap-2 pt-2" role="status" style={{ color: 'var(--success)' }}>
          <Icon name="checkCircle" size={18} />
          {done}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2 pt-3">
        {advanceable ? (
          <PrimaryButton
            label={NEXT_LABEL[o.status]!}
            compact
            disabled={busy}
            onClick={async () => {
              const isPickup = o.status === 'readyForPickup';
              await run(async () => {
                const r = await advanceOrder(o.id);
                if (isPickup) {
                  onToast(`Pickup complete. ${stockMessage(r.deducted, r.skipped)}`, async () => {
                    const back = await undoPickupOrder(o.id);
                    onChanged(back.order);
                  });
                } else {
                  onToast(`${NEXT_LABEL[o.status]!} — done.`, async () => {
                    const back = await stepBackOrder(o.id);
                    onChanged(back.order);
                  });
                }
                return r.order;
              }, isPickup ? 'Pickup complete.' : `${NEXT_LABEL[o.status]!} — done.`);
            }}
          />
        ) : null}
        {cancellable ? (
          confirmingCancel ? (
            <>
              <PrimaryButton
                destructive
                label="Confirm cancel & refund"
                compact
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const r = await cancelOrder(o.id);
                    onToast('Order cancelled and refunded — see Billing refund history.', async () => {
                      const back = await undoCancelOrder(o.id);
                      if (!back.ok) {
                        setError(back.error);
                        return;
                      }
                      onChanged(back.order);
                    });
                    return r.order;
                  }, 'Order cancelled and refunded.').then(() => setConfirmingCancel(false))
                }
              />
              <SecondaryButton label="Keep order" compact disabled={busy} onClick={() => setConfirmingCancel(false)} />
            </>
          ) : (
            <SecondaryButton label="Cancel / refund" compact disabled={busy} onClick={() => setConfirmingCancel(true)} />
          )
        ) : null}
        {o.status === 'pickedUp' ? (
          <SecondaryButton
            label="Undo this pickup"
            compact
            disabled={busy}
            onClick={() =>
              run(async () => {
                const back = await undoPickupOrder(o.id);
                return back.order;
              }, 'Pickup undone — stock restored.')
            }
          />
        ) : null}
        {canCancelRefund && o.status === 'cancelled' ? (
          <SecondaryButton
            label="Undo this refund"
            compact
            disabled={busy}
            onClick={() =>
              run(async () => {
                const back = await undoCancelOrder(o.id);
                if (!back.ok) throw new Error(back.error);
                return back.order;
              }, 'Refund undone — order restored.')
            }
          />
        ) : null}
      </div>

      {verifiable ? (
        <div className="flex flex-col gap-2 pt-3">
          <label className="t-footnote" htmlFor={`pickup-${o.id}`}>
            Verify pickup code at handoff
          </label>
          <div className="flex gap-2">
            <div
              className="flex min-h-[48px] min-w-0 flex-1 items-center px-4"
              style={{ background: 'var(--field-bg)', borderRadius: 14 }}
            >
              <input
                id={`pickup-${o.id}`}
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="e.g. PC-4820"
                autoComplete="off"
                className="t-body w-full bg-transparent py-3 uppercase outline-none placeholder:text-[var(--taupe)] placeholder:normal-case"
              />
            </div>
            <PrimaryButton
              label="Verify"
              compact
              disabled={busy || !code.trim()}
              onClick={() =>
                run(async () => {
                  const r = await verifyPickupCode(o.id, code);
                  onToast(`Pickup verified. ${stockMessage(r.deducted, r.skipped)}`, async () => {
                    const back = await undoPickupOrder(o.id);
                    onChanged(back.order);
                  });
                  return r.order;
                }, 'Pickup verified — order complete.').then(() => setCode(''))
              }
            />
          </div>
        </div>
      ) : null}
    </SoftCard>
  );
}

// Phase B focus landing (?focus=<orderId> from global search): the row is
// highlighted and scrolled into view. The list is NOT filtered — it is
// short, and the highlight alone lands the user on the order.
export default function OrdersScreen({
  initialOrders,
  products,
  canCancelRefund,
}: {
  initialOrders: Order[];
  products: Product[];
  canCancelRefund: boolean;
}) {
  const [orders, setOrders] = useState<Order[]>(initialOrders);
  // Fresh server props on navigation / revalidation replace local state
  // (own mutations already match server truth via return values).
  // Render-phase adjustment (React's documented prop-change pattern):
  // an effect-based sync trips the set-state-in-effect lint rule.
  const [prevOrders, setPrevOrders] = useState(initialOrders);
  if (prevOrders !== initialOrders) {
    setPrevOrders(initialOrders);
    setOrders(initialOrders);
  }
  const [toast, setToast] = useState<{ message: string; undo: () => Promise<void> } | null>(null);
  const focusId = useSearchParams().get('focus');
  const focused = focusId ? orders.some((o) => o.id === focusId) : false;

  useEffect(() => {
    if (!focused || !focusId) return;
    document
      .getElementById(`order-${focusId}`)
      ?.scrollIntoView({ block: 'center' });
  }, [focused, focusId]);

  const updateOrder = (next: Order) =>
    setOrders((prev) => prev.map((x) => (x.id === next.id ? next : x)));

  return (
    <>
      <h1 className="t-large-title pb-2 pt-6">Orders</h1>
      <p className="t-body pb-2" style={{ color: 'var(--ink-soft)' }}>
        What to do: work each order through Paid → Preparing → Ready, then
        verify the pickup code at handoff before handing anything over.
        Pickup deducts the ordered items from Inventory stock.
      </p>
      <SectionHeader title="Pickup and payment status" />
      <div className="flex flex-col gap-3">
        {orders.map((o, i) => (
          <FadeIn key={o.id} index={i}>
            <div
              id={`order-${o.id}`}
              className={`scroll-mt-40 lg:scroll-mt-24 ${o.id === focusId ? 'search-focus' : ''}`}
            >
              <OrderCard
                o={o}
                products={products}
                canCancelRefund={canCancelRefund}
                onChanged={updateOrder}
                onToast={(message, undo) => setToast({ message, undo })}
              />
            </div>
          </FadeIn>
        ))}
      </div>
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

