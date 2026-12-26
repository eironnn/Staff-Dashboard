// Orders — client screen. Lists are seeded per request by page.tsx
// (server-wrapper pattern): the server store is the source of truth, so
// navigating away and back re-reads it instead of the client bundle's
// stale seed copy. Own mutations still apply via action return values,
// and the sync effect below re-applies fresh server props on navigation.
'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  ORDER_STATUS_LABEL,
  PAYMENT_METHOD_LABEL,
  formatDateTime,
  orderTotal,
  peso,
  productPhoto,
  type Order,
  type OrderStatus,
  type Owner,
  type PaymentMethod,
  type Product,
} from '@/lib/data';
import {
  advanceOrder,
  cancelOrder,
  createOrder,
  deleteOrder,
  recordOrderPayment,
  stepBackOrder,
  undoCancelOrder,
  undoPickupOrder,
  unrecordOrderPayment,
  verifyPickupCode,
} from '@/lib/actions';
import {
  FadeIn,
  PrimaryButton,
  ProductPhoto,
  SecondaryButton,
} from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';
import {
  BADGE,
  BADGE_TONE,
  CARD_PAD,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  REQUEST_CARD,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
  SNAPSHOT,
} from '@/components/ui/html';

const NEXT_LABEL: Partial<Record<OrderStatus, string>> = {
  paid: 'Start preparing',
  preparing: 'Mark ready for pickup',
};

/** HTML .field (10px/720) + .control (15px inherit, 44px target floor). */
const FIELD10 = 'grid flex-1 gap-[5px] text-[10px] font-[720] text-[var(--muted)]';
const CONTROL15 =
  'min-h-[44px] w-full rounded-[12px] border border-[var(--line)] bg-[var(--field)] px-[10px] py-2 text-[15px] text-[var(--text)] outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-[var(--muted)] focus:border-[var(--brand)] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--brand)_15%,transparent)]';

/** HTML order badge tones: ready/picked up = green. */
const STATUS_TONE: Record<OrderStatus, keyof typeof BADGE_TONE> = {
  pendingPayment: 'amber',
  paid: 'green',
  preparing: 'blue',
  readyForPickup: 'green',
  pickedUp: 'green',
  cancelled: 'red',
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
  onRemoved,
  onToast,
}: {
  o: Order;
  products: Product[];
  /** Admin-only (ordersCancelRefund), computed server-side. */
  canCancelRefund: boolean;
  onChanged: (next: Order) => void;
  onRemoved: (id: string) => void;
  onToast: (message: string, undo: () => Promise<void>) => void;
}) {
  const [code, setCode] = useState('');
  const [panel, setPanel] = useState<'none' | 'verify' | 'refund' | 'pay'>('none');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('cash');
  const [refundReason, setRefundReason] = useState('');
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
  const cancellable =
    canCancelRefund && o.status !== 'cancelled' && o.status !== 'pickedUp';
  const verifiable = o.status === 'readyForPickup';
  const firstProduct = products.find((pr) => pr.id === o.lines[0]?.productId);

  return (
    <article
      className={`${REQUEST_CARD} ${o.status === 'pickedUp' ? 'opacity-65' : ''}`}
      aria-label={`Order ${o.id}, ${ORDER_STATUS_LABEL[o.status]}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-[11px]">
          <ProductPhoto
            photoUrl={firstProduct ? productPhoto(firstProduct) : undefined}
            size={36}
            radius={11}
            fallback={
              <span aria-hidden="true" className="text-[11px] font-[850] text-[var(--pet-icon)]">
                {o.id.slice(0, 2).toUpperCase()}
              </span>
            }
          />
          <div className="min-w-0">
            <h3 className="m-0 font-[family-name:var(--font-display)] text-[15px] font-[700] leading-[1.25] text-[var(--title)] [overflow-wrap:anywhere]">
              Order {o.id}
            </h3>
            <p className="mb-0 mt-[7px] text-[11px] text-[var(--muted)]">
              {o.method} order · {formatDateTime(o.placedAt)}
              {o.clientName ? ` · ${o.clientName}` : ''}
            </p>
          </div>
        </div>
        <span className={`${BADGE} ${BADGE_TONE[STATUS_TONE[o.status]]} shrink-0`}>
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
          {ORDER_STATUS_LABEL[o.status]}
        </span>
      </div>
      <div className="mt-[13px] rounded-[11px] bg-[var(--field)] p-[11px]">
        {o.lines.map((l) => {
          const name = products.find((pr) => pr.id === l.productId)?.name ?? 'Unknown product';
          return (
            <div
              key={l.productId}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 py-[3px] text-[10px]"
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {name} × {l.qty}
              </span>
              <strong className="whitespace-nowrap text-right">
                {peso(l.qty * l.unitPrice)}
              </strong>
            </div>
          );
        })}
      </div>
      {o.promoCode ? (
        <p className="mb-0 mt-2 text-[10px] font-[700] text-[var(--green)]">
          Promo {o.promoCode} applied · {peso(o.discount ?? 0)} off
        </p>
      ) : null}
      <div className="mt-[11px] grid grid-cols-2 gap-2 min-[621px]:grid-cols-3">
        <div className="rounded-[10px] border border-[var(--line)] bg-[var(--raised)] p-[9px]">
          <span className="block text-[9px] text-[var(--muted)]">Total</span>
          <strong className="mt-[2px] block text-[11px] text-[var(--title)]">
            {peso(orderTotal(o))}
          </strong>
        </div>
        <div className="rounded-[10px] border border-[var(--line)] bg-[var(--raised)] p-[9px]">
          <span className="block text-[9px] text-[var(--muted)]">Payment</span>
          <strong className="mt-[2px] block text-[11px] text-[var(--title)]">
            {o.method} ·{' '}
            {o.status === 'pendingPayment'
              ? 'unpaid'
              : o.status === 'cancelled'
                ? 'refunded'
                : 'paid'}
          </strong>
        </div>
        <div className="col-span-2 rounded-[10px] border border-[var(--line)] bg-[var(--raised)] p-[9px] min-[621px]:col-span-1">
          <span className="block text-[9px] text-[var(--muted)]">Pickup code</span>
          <strong className="mt-[2px] inline-flex rounded-full bg-[var(--brand-soft)] px-[9px] py-[6px] text-[10px] font-[850] tracking-[.12em] text-[var(--brand-strong)]">
            {o.pickupCode}
          </strong>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-[7px]">
        {o.status === 'pendingPayment' ? (
          <PrimaryButton
            label="Record payment"
            disabled={busy}
            onClick={() => setPanel(panel === 'pay' ? 'none' : 'pay')}
          />
        ) : null}
        {o.status === 'pendingPayment' ? (
          <SecondaryButton
            label="Delete unpaid order"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              const r = await deleteOrder(o.id);
              setBusy(false);
              if (!r.ok) {
                setError(r.error);
                return;
              }
              onRemoved(o.id);
            }}
          />
        ) : null}
        {advanceable ? (
          <PrimaryButton
            label={NEXT_LABEL[o.status]!}
            disabled={busy}
            onClick={async () => {
              await run(async () => {
                const r = await advanceOrder(o.id);
                onToast(`${NEXT_LABEL[o.status]!} — done.`, async () => {
                  const back = await stepBackOrder(o.id);
                  onChanged(back.order);
                });
                return r.order;
              }, `${NEXT_LABEL[o.status]!} — done.`);
            }}
          />
        ) : null}
        {verifiable ? (
          <PrimaryButton
            label="Verify pickup"
            disabled={busy}
            onClick={() => setPanel(panel === 'verify' ? 'none' : 'verify')}
          />
        ) : null}
        {cancellable ? (
          <PrimaryButton
            destructive
            label="Cancel / refund"
            disabled={busy}
            onClick={() => setPanel(panel === 'refund' ? 'none' : 'refund')}
          />
        ) : null}
        {o.status === 'pickedUp' ? (
          <SecondaryButton
            label="Undo this pickup"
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

      {o.status === 'pendingPayment' && panel === 'pay' ? (
        <div className="mt-3 flex flex-col gap-2 border-t border-[var(--line)] pt-3 min-[621px]:flex-row min-[621px]:items-end">
          <label className={FIELD10} htmlFor={`pay-${o.id}`} style={{ flex: '0 1 220px' }}>
            Payment method · {peso(orderTotal(o))}
            <select
              id={`pay-${o.id}`}
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
              className={CONTROL15}
              aria-label="Payment method"
            >
              {(Object.keys(PAYMENT_METHOD_LABEL) as PaymentMethod[]).map((m) => (
                <option key={m} value={m}>
                  {PAYMENT_METHOD_LABEL[m]}
                </option>
              ))}
            </select>
          </label>
          <PrimaryButton
            label="Confirm payment"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const r = await recordOrderPayment(o.id, payMethod);
                if (!r.ok) throw new Error(r.error);
                onToast(`Payment recorded for order ${o.pickupCode}.`, async () => {
                  const back = await unrecordOrderPayment(o.id);
                  if (back.ok) onChanged(back.order);
                });
                setPanel('none');
                return r.order;
              }, 'Payment recorded — order is paid.')
            }
          />
        </div>
      ) : null}
      {verifiable && panel === 'verify' ? (
        <div className="mt-3 flex flex-col gap-2 border-t border-[var(--line)] pt-3 min-[621px]:flex-row min-[621px]:items-end">
          <label className={FIELD10} htmlFor={`pickup-${o.id}`}>
            Customer code
            <input
              id={`pickup-${o.id}`}
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="e.g. PC-4820"
              autoComplete="off"
              className={`${CONTROL15} uppercase placeholder:normal-case`}
            />
          </label>
          <PrimaryButton
            label="Mark picked up"
            disabled={busy || !code.trim()}
            onClick={() =>
              run(async () => {
                const r = await verifyPickupCode(o.id, code);
                onToast(`Pickup verified. ${stockMessage(r.deducted, r.skipped)}`, async () => {
                  const back = await undoPickupOrder(o.id);
                  onChanged(back.order);
                });
                return r.order;
              }, 'Pickup verified — order complete.').then(() => {
                setCode('');
                setPanel('none');
              })
            }
          />
        </div>
      ) : null}
      {cancellable && panel === 'refund' ? (
        <div className="mt-3 flex flex-col gap-2 border-t border-[var(--line)] pt-3 min-[621px]:flex-row min-[621px]:items-end">
          <label className={FIELD10} htmlFor={`refund-${o.id}`}>
            Refund reason
            <input
              id={`refund-${o.id}`}
              type="text"
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
              placeholder="Reason required"
              autoComplete="off"
              className={CONTROL15}
            />
          </label>
          <PrimaryButton
            destructive
            label="Confirm refund"
            disabled={busy}
            onClick={() => {
              if (!refundReason.trim()) {
                setError('Add a refund reason first.');
                return;
              }
              void run(async () => {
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
              }, 'Order cancelled and refunded.').then(() => {
                setRefundReason('');
                setPanel('none');
              });
            }}
          />
        </div>
      ) : null}
      {error ? (
        <p className="mb-0 mt-2 text-[10px] text-[var(--red)]" role="alert">
          {error}
        </p>
      ) : null}
      {done ? (
        <p className="mb-0 mt-2 text-[10px] text-[var(--green)]" role="status">
          {done}
        </p>
      ) : null}
    </article>
  );
}

// Phase B focus landing (?focus=<orderId> from global search): the row is
// highlighted and scrolled into view. The list is NOT filtered — it is
// short, and the highlight alone lands the user on the order.
interface DraftLine {
  productId: string;
  qty: number;
}

/** New-order form: client (optional) + product/qty lines. Prices shown
 *  are the catalog prices; the server locks them at creation. The order
 *  starts pending payment — record payment on its card. */
function NewOrderForm({
  products,
  owners,
  onCreated,
}: {
  products: Product[];
  owners: Owner[];
  onCreated: (o: Order) => void;
}) {
  const [open, setOpen] = useState(false);
  const [clientId, setClientId] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([{ productId: '', qty: 1 }]);
  const [promoCode, setPromoCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const total = lines.reduce((sum, l) => {
    const p = products.find((x) => x.id === l.productId);
    return sum + (p ? p.price * (l.qty || 0) : 0);
  }, 0);

  async function submit() {
    const chosen = lines.filter((l) => l.productId);
    if (chosen.length === 0) {
      setError('Add at least one product to the order.');
      return;
    }
    setBusy(true);
    setError(null);
    const r = await createOrder({
      clientId: clientId || undefined,
      lines: chosen,
      promoCode: promoCode.trim() || undefined,
    });
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    onCreated(r.order);
    setLines([{ productId: '', qty: 1 }]);
    setPromoCode('');
    setClientId('');
    setOpen(false);
  }

  if (!open) {
    return (
      <div className="mb-4">
        <PrimaryButton label="New order" onClick={() => setOpen(true)} />
      </div>
    );
  }
  return (
    <article className={`${CARD_PAD} mb-4`} aria-label="New order">
      <div className={SECTION_HEAD}>
        <div>
          <h2 className={SECTION_TITLE}>New order</h2>
          <p className={SECTION_SUB}>
            Prices lock from Inventory at creation. Stock drops at pickup,
            not now. Record payment on the order card next.
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-3">
        <label className={FIELD10} htmlFor="order-client">
          Client (optional)
          <select
            id="order-client"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            className={CONTROL15}
            aria-label="Client for the new order"
          >
            <option value="">Walk-in (no client)</option>
            {owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
        {lines.map((line, i) => (
          <div key={i} className="flex flex-col gap-2 min-[621px]:flex-row min-[621px]:items-end">
            <label className={FIELD10} htmlFor={`order-product-${i}`}>
              Product
              <select
                id={`order-product-${i}`}
                value={line.productId}
                onChange={(e) =>
                  setLines((prev) =>
                    prev.map((l, j) => (j === i ? { ...l, productId: e.target.value } : l)),
                  )
                }
                className={CONTROL15}
                aria-label={`Product ${i + 1}`}
              >
                <option value="">Choose a product…</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id} disabled={p.stock <= 0}>
                    {p.name} · {peso(p.price)} · {p.stock} in stock
                    {p.restricted && !p.signoff ? ' · needs vet sign-off' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className={FIELD10} style={{ flex: '0 1 120px' }} htmlFor={`order-qty-${i}`}>
              Qty
              <input
                id={`order-qty-${i}`}
                type="number"
                min={1}
                max={1000}
                value={line.qty}
                onChange={(e) =>
                  setLines((prev) =>
                    prev.map((l, j) =>
                      j === i ? { ...l, qty: Number(e.target.value) } : l,
                    ),
                  )
                }
                className={CONTROL15}
                aria-label={`Quantity ${i + 1}`}
              />
            </label>
            {lines.length > 1 ? (
              <SecondaryButton
                label="Remove line"
                onClick={() => setLines((prev) => prev.filter((_, j) => j !== i))}
              />
            ) : null}
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-[7px]">
          <SecondaryButton
            label="Add another product"
            onClick={() => setLines((prev) => [...prev, { productId: '', qty: 1 }])}
          />
          <span className="text-[11px] font-[800] text-[var(--title)]">
            Total {peso(total)}
            {promoCode.trim() ? ' before promo discount' : ''}
          </span>
        </div>
        <label className={FIELD10} htmlFor="order-promo">
          Promo code (optional)
          <input
            id="order-promo"
            type="text"
            value={promoCode}
            onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
            placeholder="Discount is computed on save; invalid codes stop the order"
            autoComplete="off"
            className={CONTROL15}
          />
        </label>
        {error ? (
          <p className="m-0 text-[11px] font-[700] text-[var(--red)]" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-[7px]">
          <PrimaryButton label="Create order" onClick={submit} disabled={busy} />
          <SecondaryButton label="Cancel" onClick={() => setOpen(false)} disabled={busy} />
        </div>
      </div>
    </article>
  );
}

export default function OrdersScreen({
  initialOrders,
  products,
  owners,
  canCancelRefund,
}: {
  initialOrders: Order[];
  products: Product[];
  owners: Owner[];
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

  const awaitingPickup = orders.filter((o) => o.status === 'readyForPickup').length;

  return (
    <>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Orders</h1>
          <p className={HERO_SUB}>Prepare, verify, and hand off clinic purchases.</p>
        </div>
        <span className={SNAPSHOT}>{awaitingPickup} awaiting pickup</span>
      </div>
      <div className="mb-[14px] flex flex-wrap gap-2" aria-label="Pickup handoff steps">
        {[
          ['1 · Ask for the code', 'The family gives you their pickup code.'],
          ['2 · Tap Verify pickup', 'Type the code in — it must match the order.'],
          [
            '3 · Mark picked up',
            "Hand over the items — stock in Inventory drops and Today's pickup count updates automatically.",
          ],
        ].map(([title, body]) => (
          <span
            key={title}
            className="flex-[1_1_150px] rounded-[12px] border border-[var(--line)] bg-[var(--field)] px-3 py-[10px] text-[11px] text-[var(--muted)]"
          >
            <strong className="mb-[2px] block text-[12px] text-[var(--title)]">
              {title}
            </strong>
            {body}
          </span>
        ))}
      </div>
      <NewOrderForm
        products={products}
        owners={owners}
        onCreated={(o) => {
          setOrders((prev) => [o, ...prev]);
          setToast({
            message: `Order ${o.pickupCode} created${
              o.promoCode
                ? ` — promo ${o.promoCode} applied: ${peso(o.discount ?? 0)} off, ${peso(orderTotal(o))} to pay`
                : ''
            }. Record payment to proceed.`,
            undo: async () => {
              const r = await deleteOrder(o.id);
              if (r.ok) setOrders((prev) => prev.filter((x) => x.id !== o.id));
            },
          });
        }}
      />
      <div className="grid gap-[10px]">
        {orders.map((o, i) => (
          <FadeIn key={o.id} index={i}>
            <div
              id={`order-${o.id}`}
              className={`scroll-mt-40 md:scroll-mt-24 ${o.id === focusId ? 'search-focus' : ''}`}
            >
              <OrderCard
                o={o}
                products={products}
                canCancelRefund={canCancelRefund}
                onChanged={updateOrder}
                onRemoved={(id) =>
                  setOrders((prev) => prev.filter((x) => x.id !== id))
                }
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

