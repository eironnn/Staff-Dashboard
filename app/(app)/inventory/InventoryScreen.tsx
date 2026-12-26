// Inventory — Phase K3: expiry watch, suppliers, purchase orders extend the
// existing product list (all three roles, §1.2). Server actions mutate the
// seed store; the list is seeded per request by page.tsx (server-wrapper
// pattern) and the return-value pattern keeps it fresh for this page's own
// mutations.
'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  EXPIRY_STATUS_LABEL,
  PURCHASE_ORDER_STATUS_LABEL,
  batchExpiryStatus,
  daysUntilExpiry,
  formatDate,
  peso,
  type Product,
  type ProductBatch,
  type PurchaseOrder,
  type StaffMember,
  type Supplier,
  type SupplierInput,
} from '@/lib/data';
import {
  addProduct,
  adjustStock,
  createPurchaseOrder,
  createSupplier,
  deleteSupplier,
  deleteProduct,
  deletePurchaseOrder,
  markPurchaseOrderReceived,
  sendPurchaseOrder,
  signOffProduct,
  undoSignOffProduct,
  unmarkPurchaseOrderReceived,
  unsendPurchaseOrder,
  updateProduct,
  updateSupplier,
} from '@/lib/actions';
import {
  FadeIn,
  Icon,
  PrimaryButton,
  ProductPhoto,
  SecondaryButton,
} from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';
import {
  CATEGORY_TO_NEED,
  PRODUCT_CATEGORIES,
  PRODUCT_CATEGORY_LABEL,
  productPhoto,
} from '@/lib/data';
import {
  BADGE,
  BADGE_TONE,
  CARD,
  CARD_PAD,
  EMPTY_STATE,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  REQUEST_CARD,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
  SEGMENTED,
  SEG_BTN,
  SEG_BTN_ACTIVE,
  SNAPSHOT,
} from '@/components/ui/html';

/** HTML .field (10px/720) + .control (15px inherit, 44px target floor). */
const FIELD10 = 'grid gap-[5px] text-[10px] font-[720] text-[var(--muted)]';
const CONTROL15 =
  'min-h-[44px] w-full rounded-[12px] border border-[var(--line)] bg-[var(--field)] px-[10px] py-2 text-[15px] text-[var(--text)] outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-[var(--muted)] focus:border-[var(--brand)] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--brand)_15%,transparent)]';

/** HTML inventory category labels. */
const CATEGORY_LABEL: Record<string, string> = {
  food: 'Food & nutrition',
  vaccines: 'Vaccines',
  'vitamins & supplements': 'Vitamins & supplements',
  'shampoo & grooming': 'Shampoo & grooming',
  'flea & tick': 'Flea & tick',
  'ear & eye care': 'Ear & eye care',
  dental: 'Dental care',
  toys: 'Toys & accessories',
};
function categoryLabel(c: string): string {
  return CATEGORY_LABEL[c] ?? PRODUCT_CATEGORY_LABEL[c] ?? c;
}

/** HTML .section-head without an icon tile. */
function Head({ title, sub, trailing }: { title: string; sub?: string; trailing?: ReactNode }) {
  return (
    <div className={SECTION_HEAD}>
      <div>
        <h2 className={SECTION_TITLE}>{title}</h2>
        {sub ? <p className={SECTION_SUB}>{sub}</p> : null}
      </div>
      {trailing}
    </div>
  );
}

function ProductCard({
  p,
  maySignOff,
  staff,
  onUpdated,
  toast,
}: {
  p: Product;
  maySignOff: boolean;
  staff: StaffMember[];
  onUpdated: (p: Product) => void;
  toast: (message: string, undo: () => Promise<void>) => void;
}) {
  const [signing, setSigning] = useState(false);
  const [staffId, setStaffId] = useState(staff.find((s) => s.role === 'vet')?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState(p.name);
  const [editCategory, setEditCategory] = useState(p.category);
  const [editPrice, setEditPrice] = useState(String(p.price));
  const [editStock, setEditStock] = useState(String(p.stock));
  const out = p.stock === 0;
  const low = !out && p.stock < 8;

  async function signOff() {
    setBusy(true);
    setError(null);
    try {
      const updated = await signOffProduct(p.id, staffId);
      setSigning(false);
      onUpdated(updated);
      toast(`${p.name} released.`, async () => {
        const back = await undoSignOffProduct(p.id);
        if (back.ok) onUpdated(back.product);
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not sign off.');
    } finally {
      setBusy(false);
    }
  }

  // Bring-back for a signed-off product: an accidental sign-off is never
  // final. The toast's Undo re-signs with the original signer.
  async function undoSignOff() {
    if (!p.signoff) return;
    const signerId = p.signoff.by;
    setBusy(true);
    setError(null);
    const res = await undoSignOffProduct(p.id);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onUpdated(res.product);
    toast(`Sign-off undone — ${p.name} is restricted again.`, async () => {
      try {
        onUpdated(await signOffProduct(p.id, signerId));
      } catch {
        /* role changed mid-undo; the restricted state stands */
      }
    });
  }

  function openEdit() {
    setEditName(p.name);
    setEditCategory(p.category);
    setEditPrice(String(p.price));
    setEditStock(String(p.stock));
    setError(null);
    setEditing(true);
  }

  // Product edit (same fields/patterns as Add product; all roles manage
  // inventory, §1.2). Undo re-calls updateProduct with the previous values.
  async function saveEdit() {
    const prev = {
      name: p.name,
      price: p.price,
      stock: p.stock,
      need: p.need,
      category: p.category,
    };
    setBusy(true);
    setError(null);
    const res = await updateProduct(p.id, {
      name: editName,
      category: editCategory,
      need: CATEGORY_TO_NEED[editCategory] ?? p.need,
      price: Number(editPrice),
      stock: Number(editStock),
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setEditing(false);
    onUpdated(res.product);
    toast(`Product “${res.product.name}” updated.`, async () => {
      const back = await updateProduct(p.id, prev);
      if (back.ok) onUpdated(back.product);
    });
  }

  // Phase C: direct stock +/− with toast Undo (opposite delta).
  async function bump(delta: number) {
    setBusy(true);
    setError(null);
    const res = await adjustStock(p.id, delta);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onUpdated(res.product);
    toast(`${p.name} stock ${delta > 0 ? 'increased' : 'decreased'} to ${res.product.stock}.`, async () => {
      const back = await adjustStock(p.id, -delta);
      if (back.ok) onUpdated(back.product);
    });
  }

  return (
    <div
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-[10px] border-b border-[var(--line)] px-[17px] py-[14px] last:border-b-0 min-[621px]:grid-cols-[minmax(190px,1.25fr)_minmax(120px,.55fr)_auto] min-[621px]:gap-4"
      aria-label={`${p.name}, ${p.stock} units, ${out ? 'out of stock' : low ? 'low stock' : 'in stock'}`}
    >
      <div className="flex min-w-0 items-center gap-[10px]">
        <ProductPhoto
          photoUrl={productPhoto(p)}
          fallback={
            <span style={{ color: 'var(--terracotta)' }} aria-hidden="true">
              <Icon name="bag" size={22} />
            </span>
          }
        />
        <div className="min-w-0">
          <strong className="block text-[12px] font-[700] text-[var(--title)] [overflow-wrap:anywhere]">
            {p.name}
          </strong>
          <p className="mb-0 mt-[2px] text-[9px] text-[var(--muted)]">
            {categoryLabel(p.category)}
          </p>
          <span className="mt-[3px] block text-[11px] font-[800] text-[var(--title)]">
            {peso(p.price)}
          </span>
        </div>
        {p.restricted && !p.signoff ? (
          <span className={`${BADGE} ${BADGE_TONE.red} shrink-0`}>Rx required</span>
        ) : null}
      </div>
      <div className="col-start-1 min-[621px]:col-start-auto">
        <strong className="block text-[12px] font-[700] text-[var(--title)]">
          {p.stock} units
        </strong>
        <span
          className={`${BADGE} ${out ? BADGE_TONE.red : low ? BADGE_TONE.amber : BADGE_TONE.green} mt-1`}
        >
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
          {out ? 'Out of stock' : low ? 'Low stock' : 'In stock'}
        </span>
      </div>
      <div className="col-start-2 row-span-2 flex flex-col items-center gap-[7px] self-center min-[621px]:col-start-auto min-[621px]:row-span-1 min-[621px]:flex-row">
        <div className="flex items-center overflow-hidden rounded-[10px] border border-[var(--line)] bg-[var(--field)]">
          <button
            type="button"
            aria-label={`Decrease ${p.name} stock`}
            disabled={busy || p.stock === 0}
            onClick={() => void bump(-1)}
            className="grid h-[44px] w-[44px] place-items-center text-[18px] disabled:opacity-40"
          >
            −
          </button>
          <output className="min-w-[35px] text-center text-[11px] font-[800]">
            {p.stock}
          </output>
          <button
            type="button"
            aria-label={`Increase ${p.name} stock`}
            disabled={busy}
            onClick={() => void bump(1)}
            className="grid h-[44px] w-[44px] place-items-center text-[18px] disabled:opacity-40"
          >
            +
          </button>
        </div>
        <button
          type="button"
          aria-label={`Edit ${p.name}`}
          aria-expanded={editing}
          disabled={busy}
          onClick={() => (editing ? setEditing(false) : openEdit())}
          className="grid h-[44px] w-[44px] place-items-center rounded-[11px] border border-[var(--line)] bg-[var(--card)] text-[var(--text)] transition-[border-color,transform] duration-150 hover:border-[var(--taupe)] active:scale-[.98] disabled:opacity-50"
        >
          <Icon name="pencil" size={16} />
        </button>
      </div>

      {editing ? (
        <div className="col-span-full -mx-[3px] -mb-[2px] rounded-[11px] bg-[var(--field)] p-[13px]">
          <div className="grid grid-cols-1 items-end gap-[9px] min-[621px]:grid-cols-[1.15fr_.95fr_.55fr_.55fr]">
            <label className={FIELD10} htmlFor={`editp-name-${p.id}`}>
              Product name
              <input
                id={`editp-name-${p.id}`}
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className={CONTROL15}
              />
            </label>
            <label className={FIELD10} htmlFor={`editp-cat-${p.id}`}>
              Category
              <select
                id={`editp-cat-${p.id}`}
                value={editCategory}
                onChange={(e) => setEditCategory(e.target.value)}
                className={CONTROL15}
              >
                {[...new Set([...PRODUCT_CATEGORIES, p.category])].map((c) => (
                  <option key={c} value={c}>
                    {categoryLabel(c)}
                  </option>
                ))}
              </select>
            </label>
            <label className={FIELD10} htmlFor={`editp-stock-${p.id}`}>
              Stock
              <input
                id={`editp-stock-${p.id}`}
                type="number"
                min="0"
                value={editStock}
                onChange={(e) => setEditStock(e.target.value)}
                className={CONTROL15}
              />
            </label>
            <label className={FIELD10} htmlFor={`editp-price-${p.id}`}>
              Price (₱)
              <input
                id={`editp-price-${p.id}`}
                type="number"
                min="0"
                value={editPrice}
                onChange={(e) => setEditPrice(e.target.value)}
                className={CONTROL15}
              />
            </label>
          </div>
          {error ? (
            <p className="mb-0 mt-3 text-[11px] font-[700] text-[var(--red)]" role="alert">
              {error}
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-[7px]">
            <PrimaryButton label="Save changes" disabled={busy} onClick={saveEdit} />
            <SecondaryButton label="Cancel" disabled={busy} onClick={() => setEditing(false)} />
          </div>
        </div>
      ) : error ? (
        <p className="col-span-full mb-0 text-[11px] font-[700] text-[var(--red)]" role="alert">
          {error}
        </p>
      ) : null}

      {p.restricted ? (
        <div className="col-span-full">
          {p.signoff ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="mb-0 flex items-center gap-2 text-[11px] text-[var(--green)]">
                <Icon name="checkCircle" size={16} />
                Released by {p.signoff.byName ?? staff.find((st) => st.id === p.signoff!.by)?.name ?? 'vet'}
              </p>
              {maySignOff ? (
                <button
                  type="button"
                  onClick={() => void undoSignOff()}
                  disabled={busy}
                  className="min-h-[44px] text-[11px] font-[800] text-[var(--accent-text)] underline"
                >
                  Undo sign-off
                </button>
              ) : null}
            </div>
          ) : signing ? (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-end gap-2">
                <label className={FIELD10} htmlFor={`sign-${p.id}`} style={{ flex: '1 1 220px' }}>
                  Vet sign-off
                  <select
                    id={`sign-${p.id}`}
                    value={staffId}
                    onChange={(e) => setStaffId(e.target.value)}
                    className={CONTROL15}
                  >
                    {staff
                      .filter((st) => st.role === 'vet')
                      .map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.name}
                        </option>
                      ))}
                  </select>
                </label>
                <PrimaryButton label="Sign off release" disabled={busy} onClick={signOff} />
                <SecondaryButton label="Cancel" disabled={busy} onClick={() => setSigning(false)} />
              </div>
            </div>
          ) : maySignOff ? (
            <button
              type="button"
              onClick={() => setSigning(true)}
              className="min-h-[44px] text-[11px] font-[800] text-[var(--accent-text)] underline"
            >
              Vet sign-off to release
            </button>
          ) : (
            <span className="text-[11px] text-[var(--muted)]">
              A vet or admin must sign off to release this.
            </span>
          )}
        </div>
      ) : null}
    </div>
  );
}

function AddProductForm({
  open,
  onClose,
  onAdded,
}: {
  open: boolean;
  onClose: () => void;
  onAdded: (p: Product, b?: ProductBatch) => void;
}) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<string>(PRODUCT_CATEGORIES[0]);
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('0');
  const [expiry, setExpiry] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    const res = await addProduct({
      name,
      need: CATEGORY_TO_NEED[category] ?? 'Food',
      category,
      price: Number(price),
      stock: Number(stock),
      expiry: expiry || undefined,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onAdded(res.product, res.batch);
    setName('');
    setPrice('');
    setStock('0');
    setExpiry('');
    onClose();
  }

  if (!open) return null;

  return (
    <section className={`${CARD} mb-[14px] p-[17px]`} aria-labelledby="add-product-title">
      <div className={SECTION_HEAD}>
        <div>
          <h2 id="add-product-title" className={SECTION_TITLE}>
            Add product
          </h2>
          <p className={SECTION_SUB}>Enter the product details and starting stock.</p>
        </div>
      </div>
      <div className="grid grid-cols-1 items-end gap-[10px] min-[621px]:grid-cols-[1.15fr_.95fr_.55fr_.55fr]">
        <label className={FIELD10} htmlFor="addp-name">
          Product name
          <input
            id="addp-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Dental chews"
            className={CONTROL15}
          />
        </label>
        <label className={FIELD10} htmlFor="addp-need">
          Category
          <select
            id="addp-need"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className={CONTROL15}
          >
            {PRODUCT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {categoryLabel(c)}
              </option>
            ))}
          </select>
        </label>
        <label className={FIELD10} htmlFor="addp-price">
          Price (₱)
          <input
            id="addp-price"
            type="number"
            min="0"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="e.g. 450"
            className={CONTROL15}
          />
        </label>
        <label className={FIELD10} htmlFor="addp-stock">
          Starting stock
          <input
            id="addp-stock"
            type="number"
            min="0"
            value={stock}
            onChange={(e) => setStock(e.target.value)}
            className={CONTROL15}
          />
        </label>
        <label className={FIELD10} htmlFor="addp-expiry">
          Expiry date · optional
          <input
            id="addp-expiry"
            type="date"
            value={expiry}
            onChange={(e) => setExpiry(e.target.value)}
            className={CONTROL15}
            style={{ colorScheme: 'light dark' }}
          />
        </label>
      </div>
      <div className="mt-[13px] flex flex-wrap items-center gap-3">
        <span
          aria-hidden="true"
          className="grid h-[54px] w-[54px] shrink-0 place-items-center rounded-[13px] border-[1.5px] border-dashed border-[var(--taupe)] bg-[var(--field)] text-[var(--taupe)]"
        >
          <Icon name="image" size={22} />
        </span>
        <span className="grid min-w-0 gap-[2px]">
          <strong className="text-[11px] text-[var(--title)]">
            Product photo · optional
          </strong>
          <span className="text-[9.5px] text-[var(--muted)]">
            No photo chosen — the product will show the standard box icon.
          </span>
        </span>
        <span className="ml-auto flex flex-wrap gap-[7px] max-[620px]:ml-0">
          <button
            type="button"
            disabled
            title="Product photo upload is not available yet — the standard box icon will show."
            className="inline-flex min-h-[44px] items-center justify-center gap-[7px] rounded-[11px] border border-[var(--line)] bg-[var(--card)] px-[15px] text-[12px] font-[800] text-[var(--text)] opacity-50"
          >
            <Icon name="upload" size={15} />
            Choose photo
          </button>
        </span>
      </div>
      {error ? (
        <p className="mb-0 mt-3 text-[11px] font-[700] text-[var(--red)]" role="alert">
          {error}
        </p>
      ) : null}
      <div className="mt-[13px] flex flex-wrap gap-[7px]">
        <PrimaryButton label="Add to inventory" disabled={busy} onClick={submit} />
        <SecondaryButton label="Cancel" disabled={busy} onClick={onClose} />
      </div>
    </section>
  );
}

function ExpiryRow({ batch, product }: { batch: ProductBatch; product?: Product }) {
  const status = batchExpiryStatus(batch.expiry);
  const days = daysUntilExpiry(batch.expiry);
  const tone = status === 'expired' ? 'red' : status === 'expiring' ? 'amber' : 'green';
  const badgeLabel =
    status === 'expired'
      ? `Expired ${formatDate(batch.expiry)}`
      : status === 'expiring'
        ? `Expires ${formatDate(batch.expiry)} · ${days} ${days === 1 ? 'day' : 'days'} left`
        : `Expires ${formatDate(batch.expiry)}`;
  return (
    <div
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-[10px] border-b border-[var(--line)] py-[10px] last:border-b-0"
      aria-label={`Batch ${batch.batchCode} of ${product?.name ?? 'unknown product'}: ${EXPIRY_STATUS_LABEL[status]}`}
    >
      <div className="min-w-0">
        <strong className="block text-[11.5px] font-[700] text-[var(--title)] [overflow-wrap:anywhere]">
          {product?.name ?? 'Unknown product'} · Batch {batch.batchCode}
        </strong>
        <span className="mt-[2px] block text-[9.5px] text-[var(--muted)]">
          {product ? categoryLabel(product.category) : 'Inventory'} · {batch.qty} units
        </span>
      </div>
      <span className={`${BADGE} ${BADGE_TONE[tone]} shrink-0`}>
        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
        {badgeLabel}
      </span>
    </div>
  );
}

interface LineDraft {
  key: number;
  productId: string;
  qty: string;
  unitPrice: string;
}

let lineKey = 0;

function PurchaseOrderCard({
  po,
  supplier,
  products,
  onChanged,
  onProducts,
  toast,
}: {
  po: PurchaseOrder;
  supplier?: Supplier;
  products: Product[];
  onChanged: (po: PurchaseOrder) => void;
  onProducts: (ps: Product[]) => void;
  toast: (message: string, undo: () => Promise<void>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const total = po.lines.reduce((s, l) => s + l.qty * l.unitPrice, 0);

  function productName(id: string): string {
    return products.find((p) => p.id === id)?.name ?? 'Unknown product';
  }

  async function doSend() {
    setBusy(true);
    setError(null);
    const res = await sendPurchaseOrder(po.id);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onChanged(res.po);
    toast(`PO ${po.id} sent to ${supplier?.name ?? 'supplier'}.`, async () => {
      const back = await unsendPurchaseOrder(po.id);
      if (back.ok) onChanged(back.po);
    });
  }

  async function doReceive() {
    setBusy(true);
    setError(null);
    const res = await markPurchaseOrderReceived(po.id);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onChanged(res.po);
    onProducts(res.products);
    toast(`PO ${po.id} received — stock updated.`, async () => {
      const back = await unmarkPurchaseOrderReceived(po.id);
      if (back.ok) {
        onChanged(back.po);
        onProducts(back.products);
      }
    });
  }

  return (
    <div className={`${REQUEST_CARD}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="m-0 font-[family-name:var(--font-display)] text-[15px] font-[700] leading-[1.25] text-[var(--title)]">
            PO {po.id}
          </h3>
          <p className="mb-0 mt-[7px] text-[11px] text-[var(--muted)]">
            {supplier?.name ?? 'Unknown supplier'} · {formatDate(po.createdAt)}
          </p>
        </div>
        <span
          className={`${BADGE} ${po.status === 'received' ? BADGE_TONE.green : po.status === 'sent' ? BADGE_TONE.blue : BADGE_TONE.amber} shrink-0`}
        >
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
          {PURCHASE_ORDER_STATUS_LABEL[po.status]}
        </span>
      </div>
      <div className="mt-[13px] rounded-[11px] bg-[var(--field)] p-[11px]">
        {po.lines.map((l, i) => (
          <div
            key={i}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 py-[3px] text-[10px]"
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {productName(l.productId)} × {l.qty}{' '}
              <span className="text-[var(--muted)]">@ {peso(l.unitPrice)}</span>
            </span>
            <strong className="whitespace-nowrap text-right">
              {peso(l.qty * l.unitPrice)}
            </strong>
          </div>
        ))}
      </div>
      <div className="mt-[11px] flex items-baseline justify-between">
        <span className="text-[11px] font-[700] text-[var(--title)]">Total</span>
        <strong className="text-[11px] text-[var(--title)]">{peso(total)}</strong>
      </div>
      {error ? (
        <p className="mb-0 mt-2 text-[11px] font-[700]" role="alert" style={{ color: 'var(--red)' }}>
          {error}
        </p>
      ) : null}
      {po.status === 'draft' ? (
        <div className="mt-3">
          <SecondaryButton label="Send to supplier" disabled={busy} onClick={doSend} />
        </div>
      ) : po.status === 'sent' ? (
        <div className="mt-3">
          <PrimaryButton label="Mark received" disabled={busy} onClick={doReceive} />
        </div>
      ) : null}
    </div>
  );
}

function NewPurchaseOrderForm({
  suppliers,
  products,
  onCreated,
}: {
  suppliers: Supplier[];
  products: Product[];
  onCreated: (po: PurchaseOrder) => void;
}) {
  const [open, setOpen] = useState(false);
  const activeSuppliers = suppliers.filter((x) => x.active !== false);
  const [supplierId, setSupplierId] = useState(activeSuppliers[0]?.id ?? '');
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function addLine() {
    setLines((prev) => [
      ...prev,
      { key: ++lineKey, productId: products[0]?.id ?? '', qty: '', unitPrice: '' },
    ]);
  }

  function patchLine(key: number, patch: Partial<LineDraft>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  async function submit() {
    setBusy(true);
    setError(null);
    const res = await createPurchaseOrder({
      supplierId,
      lines: lines.map((l) => ({
        productId: l.productId,
        qty: Number(l.qty),
        unitPrice: Number(l.unitPrice),
      })),
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onCreated(res.po);
    setLines([]);
    setOpen(false);
  }

  if (!open) {
    return (
      <SecondaryButton
        label="New purchase order"
        onClick={() => {
          setOpen(true);
          if (lines.length === 0) addLine();
        }}
      />
    );
  }

  return (
    <section className={`${CARD} p-[17px]`} aria-label="New purchase order">
      <Head title="New purchase order" sub="Draft an order to a supplier." />
      <div className="flex flex-col gap-3">
        <div>
          <label className="text-[10px] font-[720] text-[var(--muted)]" htmlFor="npo-supplier">
            Supplier
          </label>
          <select
            id="npo-supplier"
            value={supplierId}
            onChange={(e) => setSupplierId(e.target.value)}
            className={`${CONTROL15} mt-[5px]`}
          >
            {activeSuppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        {lines.map((l) => (
          <div key={l.key} className="flex flex-wrap items-end gap-2">
            <div className="min-w-[160px] flex-[2]">
              <label className="text-[10px] font-[720] text-[var(--muted)]" htmlFor={`npo-prod-${l.key}`}>
                Product
              </label>
              <select
                id={`npo-prod-${l.key}`}
                value={l.productId}
                onChange={(e) => patchLine(l.key, { productId: e.target.value })}
                className={`${CONTROL15} mt-[5px]`}
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-[72px] flex-1">
              <label className="text-[10px] font-[720] text-[var(--muted)]" htmlFor={`npo-qty-${l.key}`}>
                Qty
              </label>
              <input
                id={`npo-qty-${l.key}`}
                inputMode="numeric"
                value={l.qty}
                onChange={(e) => patchLine(l.key, { qty: e.target.value })}
                className={`${CONTROL15} mt-[5px]`}
              />
            </div>
            <div className="min-w-[72px] flex-1">
              <label className="text-[10px] font-[720] text-[var(--muted)]" htmlFor={`npo-price-${l.key}`}>
                Unit ₱
              </label>
              <input
                id={`npo-price-${l.key}`}
                inputMode="decimal"
                value={l.unitPrice}
                onChange={(e) => patchLine(l.key, { unitPrice: e.target.value })}
                className={`${CONTROL15} mt-[5px]`}
              />
            </div>
            <button
              type="button"
              aria-label="Remove line"
              onClick={() => setLines((prev) => prev.filter((x) => x.key !== l.key))}
              className="grid h-[44px] w-[44px] shrink-0 place-items-center rounded-[11px] border border-[var(--line)] bg-[var(--card)] text-[var(--muted)] transition-[border-color,color,transform] duration-150 hover:border-[color-mix(in_srgb,var(--red)_35%,var(--line))] hover:text-[var(--red)] active:scale-[.98]"
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        ))}
        <div>
          <SecondaryButton label="Add line" onClick={addLine} />
        </div>
        {error ? (
          <p className="mb-0 text-[11px] font-[700]" role="alert" style={{ color: 'var(--red)' }}>
            {error}
          </p>
        ) : null}
        <div className="flex gap-2">
          <PrimaryButton label="Create draft" disabled={busy} onClick={submit} />
          <SecondaryButton label="Cancel" disabled={busy} onClick={() => setOpen(false)} />
        </div>
      </div>
    </section>
  );
}

interface SupplierDraft {
  name: string;
  contact: string;
  phone: string;
  email: string;
  productIds: string[];
}

const EMPTY_SUPPLIER: SupplierDraft = {
  name: '',
  contact: '',
  phone: '',
  email: '',
  productIds: [],
};

function SupplierFields({
  idPrefix,
  draft,
  setDraft,
  products,
}: {
  idPrefix: string;
  draft: SupplierDraft;
  setDraft: (d: SupplierDraft) => void;
  products: Product[];
}) {
  return (
    <div className="grid grid-cols-1 gap-3 min-[621px]:grid-cols-2">
      <label className={FIELD10} htmlFor={`${idPrefix}-name`}>
        Supplier name
        <input
          id={`${idPrefix}-name`}
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          maxLength={120}
          className={CONTROL15}
        />
      </label>
      <label className={FIELD10} htmlFor={`${idPrefix}-contact`}>
        Contact person
        <input
          id={`${idPrefix}-contact`}
          value={draft.contact}
          onChange={(e) => setDraft({ ...draft, contact: e.target.value })}
          maxLength={120}
          className={CONTROL15}
        />
      </label>
      <label className={FIELD10} htmlFor={`${idPrefix}-phone`}>
        Phone
        <input
          id={`${idPrefix}-phone`}
          value={draft.phone}
          onChange={(e) => setDraft({ ...draft, phone: e.target.value })}
          maxLength={40}
          className={CONTROL15}
        />
      </label>
      <label className={FIELD10} htmlFor={`${idPrefix}-email`}>
        Email
        <input
          id={`${idPrefix}-email`}
          type="email"
          value={draft.email}
          onChange={(e) => setDraft({ ...draft, email: e.target.value })}
          maxLength={160}
          className={CONTROL15}
        />
      </label>
      <fieldset className="min-[621px]:col-span-2">
        <legend className="text-[10px] font-[720] text-[var(--muted)]">
          Products they supply (optional)
        </legend>
        <div className="mt-[5px] flex flex-wrap gap-1.5">
          {products.map((prod) => {
            const checked = draft.productIds.includes(prod.id);
            return (
              <label
                key={prod.id}
                className={`inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-full px-[10px] py-[6px] text-[10px] font-[760] ${
                  checked
                    ? 'bg-[var(--brand-soft)] text-[var(--brand-strong)]'
                    : 'bg-[var(--chip-bg)] text-[var(--chip-text)]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      productIds: e.target.checked
                        ? [...draft.productIds, prod.id]
                        : draft.productIds.filter((x) => x !== prod.id),
                    })
                  }
                  className="accent-[var(--brand)]"
                />
                {prod.name}
              </label>
            );
          })}
        </div>
      </fieldset>
    </div>
  );
}

function SupplierCard({
  sup,
  products,
  mayManage,
  onUpdated,
  toast,
}: {
  sup: Supplier;
  products: Product[];
  mayManage: boolean;
  onUpdated: (s: Supplier) => void;
  toast: (message: string, undo?: () => Promise<void>) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<SupplierDraft>(EMPTY_SUPPLIER);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = sup.active !== false;

  function startEdit() {
    setDraft({
      name: sup.name,
      contact: sup.contact,
      phone: sup.phone,
      email: sup.email,
      productIds: [...sup.productIds],
    });
    setError(null);
    setEditing(true);
  }

  async function save() {
    const prev: SupplierInput = {
      name: sup.name,
      contact: sup.contact,
      phone: sup.phone,
      email: sup.email,
      productIds: [...sup.productIds],
      active,
    };
    setBusy(true);
    setError(null);
    const res = await updateSupplier(sup.id, draft);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setEditing(false);
    onUpdated(res.supplier);
    toast(`Supplier ${res.supplier.name} updated.`, async () => {
      const back = await updateSupplier(sup.id, prev);
      if (back.ok) onUpdated(back.supplier);
    });
  }

  async function toggleActive() {
    setBusy(true);
    setError(null);
    const res = active
      ? await deleteSupplier(sup.id)
      : await updateSupplier(sup.id, { active: true });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onUpdated(res.supplier);
    toast(
      active
        ? `Supplier ${sup.name} deactivated.`
        : `Supplier ${sup.name} reactivated.`,
      async () => {
        const back = active
          ? await updateSupplier(sup.id, { active: true })
          : await deleteSupplier(sup.id);
        if (back.ok) onUpdated(back.supplier);
      },
    );
  }

  return (
    <div className={REQUEST_CARD}>
      <div className="flex items-start justify-between gap-[10px]">
        <strong className="block text-[12px] font-[700] text-[var(--title)]">
          {sup.name}
        </strong>
        <span className={`${BADGE} ${active ? BADGE_TONE.green : BADGE_TONE.amber} shrink-0`}>
          <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
          {active ? 'Active' : 'Inactive'}
        </span>
      </div>
      <p className="mb-0 mt-[2px] text-[9.5px] text-[var(--muted)]">
        {sup.contact} · {sup.phone}
      </p>
      <p className="mb-0 mt-[2px] break-all text-[9.5px] text-[var(--muted)]">
        {sup.email}
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {sup.productIds.map((pid) => {
          const prod = products.find((x) => x.id === pid);
          return (
            <a
              key={pid}
              href={`#product-${pid}`}
              className="inline-flex min-h-[44px] items-center rounded-full bg-[var(--brand-soft)] px-[9px] py-[6px] text-[10px] font-[850] text-[var(--brand-strong)]"
              aria-label={`Go to ${prod?.name ?? 'product'} in inventory`}
            >
              {prod?.name ?? pid}
            </a>
          );
        })}
      </div>
      {mayManage && !editing ? (
        <div className="mt-3 flex flex-wrap gap-[7px]">
          <SecondaryButton label="Edit supplier" disabled={busy} onClick={startEdit} />
          <SecondaryButton
            label={active ? 'Deactivate' : 'Reactivate'}
            disabled={busy}
            onClick={() => void toggleActive()}
          />
        </div>
      ) : null}
      {mayManage && editing ? (
        <div className="mt-3">
          <SupplierFields
            idPrefix={`sup-${sup.id}`}
            draft={draft}
            setDraft={setDraft}
            products={products}
          />
          <div className="mt-3 flex gap-2">
            <PrimaryButton label="Save supplier" disabled={busy} onClick={() => void save()} />
            <SecondaryButton
              label="Cancel"
              disabled={busy}
              onClick={() => {
                setError(null);
                setEditing(false);
              }}
            />
          </div>
        </div>
      ) : null}
      {error ? (
        <p className="mb-0 mt-3 text-[11px] font-[700] text-[var(--red)]" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function NewSupplierForm({
  products,
  onCreated,
  toast,
}: {
  products: Product[];
  onCreated: (s: Supplier) => void;
  toast: (message: string, undo?: () => Promise<void>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<SupplierDraft>(EMPTY_SUPPLIER);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    const res = await createSupplier(draft);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setDraft(EMPTY_SUPPLIER);
    setOpen(false);
    onCreated(res.supplier);
    toast(`Supplier ${res.supplier.name} added.`, async () => {
      const back = await deleteSupplier(res.supplier.id);
      if (back.ok) onCreated(back.supplier);
    });
  }

  if (!open) {
    return (
      <div className="mt-3">
        <SecondaryButton label="Add supplier" onClick={() => setOpen(true)} />
      </div>
    );
  }
  return (
    <section className={`${CARD} mt-3 p-[17px]`} aria-label="Add supplier">
      <Head title="Add supplier" sub="Admin only. Deactivated suppliers keep PO history." />
      <SupplierFields
        idPrefix="sup-new"
        draft={draft}
        setDraft={setDraft}
        products={products}
      />
      {error ? (
        <p className="mb-0 mt-3 text-[11px] font-[700] text-[var(--red)]" role="alert">
          {error}
        </p>
      ) : null}
      <div className="mt-3 flex gap-2">
        <PrimaryButton label="Add supplier" disabled={busy} onClick={() => void submit()} />
        <SecondaryButton label="Cancel" disabled={busy} onClick={() => setOpen(false)} />
      </div>
    </section>
  );
}


function sortPOs(pos: PurchaseOrder[]): PurchaseOrder[] {
  return [...pos].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export interface InventoryScreenProps {
  /** Server-computed (overrides included): client can() would read the
   *  seed store copy and never see roles-editor changes. */
  maySignOff: boolean;
  /** Admin catalog control (settingsClinic), server-computed. */
  mayManageSuppliers: boolean;
  initialProducts: Product[];
  initialBatches: ProductBatch[];
  suppliers: Supplier[];
  initialPOs: PurchaseOrder[];
  staff: StaffMember[];
  /** Phase B: ?focus=<productId> from global search — filter to that item. */
  focusId?: string;
}

// Client screen for /inventory. Lists are seeded per request by page.tsx
// (server-wrapper); the return-value pattern keeps them fresh for this
// page's own mutations (add product, PO send/receive).
export default function InventoryScreen({
  maySignOff,
  mayManageSuppliers,
  initialProducts,
  initialBatches,
  suppliers,
  initialPOs,
  staff,
  focusId,
}: InventoryScreenProps) {
  const [products, setProducts] = useState<Product[]>(initialProducts);
  const [supplierList, setSupplierList] = useState<Supplier[]>(suppliers);
  const [prevSuppliers, setPrevSuppliers] = useState(suppliers);
  if (prevSuppliers !== suppliers) {
    setPrevSuppliers(suppliers);
    setSupplierList(suppliers);
  }
  const [batches, setBatches] = useState<ProductBatch[]>(initialBatches);
  const [pos, setPOs] = useState<PurchaseOrder[]>(initialPOs);
  // Fresh server props on navigation / revalidation replace local state
  // (own mutations already match server truth via return values).
  // Render-phase adjustment (React's documented prop-change pattern):
  // an effect-based sync trips the set-state-in-effect lint rule.
  const [prevProducts, setPrevProducts] = useState(initialProducts);
  if (prevProducts !== initialProducts) {
    setPrevProducts(initialProducts);
    setProducts(initialProducts);
  }
  const [prevBatches, setPrevBatches] = useState(initialBatches);
  if (prevBatches !== initialBatches) {
    setPrevBatches(initialBatches);
    setBatches(initialBatches);
  }
  const [prevPOs, setPrevPOs] = useState(initialPOs);
  if (prevPOs !== initialPOs) {
    setPrevPOs(initialPOs);
    setPOs(initialPOs);
  }
  const [toast, setToast] = useState<{ message: string; undo?: () => Promise<void> } | null>(null);

  const [catFilter, setCatFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<
    'attention' | 'all' | 'instock'
  >('attention');
  const [addOpen, setAddOpen] = useState(false);

  // HTML summary/filter thresholds: needs attention = stock < 8.
  const attentionCount = products.filter((p) => p.stock < 8).length;
  const outCount = products.filter((p) => p.stock === 0).length;
  const expiredCount = batches.filter((b) => batchExpiryStatus(b.expiry) === 'expired').length;
  const expiringCount = batches.filter((b) => batchExpiryStatus(b.expiry) === 'expiring').length;

  // Category + search + stock filters, grouped headers. Products with an
  // unknown category land in "Other" (never dropped). Phase B focus
  // landing: a valid focus id narrows the list to that one product,
  // overriding the filters (invalid ids are ignored).
  const focusedProduct = focusId
    ? products.find((p) => p.id === focusId)
    : undefined;
  const query = search.trim().toLowerCase();
  const visibleProducts = focusedProduct
    ? [focusedProduct]
    : products.filter((p) => {
        const statusMatch =
          stockFilter === 'all' ||
          (stockFilter === 'attention' && p.stock < 8) ||
          (stockFilter === 'instock' && p.stock > 0);
        const categoryMatch = catFilter === 'all' || p.category === catFilter;
        const searchMatch =
          !query ||
          `${p.name} ${categoryLabel(p.category)}`.toLowerCase().includes(query);
        return statusMatch && categoryMatch && searchMatch;
      });

  useEffect(() => {
    if (!focusedProduct) return;
    document
      .getElementById(`product-${focusedProduct.id}`)
      ?.scrollIntoView({ block: 'center' });
  }, [focusedProduct]);
  const categoryGroups = [
    ...PRODUCT_CATEGORIES.map((c) => ({
      key: c,
      label: categoryLabel(c),
      items: visibleProducts.filter((p) => p.category === c),
    })),
    {
      key: 'other',
      label: 'Other',
      items: visibleProducts.filter(
        (p) => !(PRODUCT_CATEGORIES as readonly string[]).includes(p.category),
      ),
    },
  ].filter((g) => g.items.length > 0);

  function applyProducts(updated: Product[]) {
    const byId = new Map(updated.map((p) => [p.id, p]));
    setProducts((prev) => prev.map((p) => byId.get(p.id) ?? p));
  }

  function replacePO(updated: PurchaseOrder) {
    setPOs((prev) =>
      sortPOs([...prev.filter((x) => x.id !== updated.id), updated]),
    );
  }

  function showToast(message: string, undo?: () => Promise<void>) {
    setToast({ message, undo });
  }

  return (
    <>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Inventory</h1>
          <p className={HERO_SUB}>
            Start with items that need attention, then search the full catalog.
          </p>
        </div>
        <span className={SNAPSHOT}>Current stock levels</span>
      </div>

      {/* .inventory-summary */}
      <div
        className="mb-[14px] grid grid-cols-2 gap-[10px] min-[621px]:grid-cols-3"
        aria-label="Inventory summary"
      >
        {[
          ['Products tracked', products.length],
          ['Need attention', attentionCount],
          ['Out of stock', outCount],
        ].map(([label, value], i) => (
          <div
            key={label}
            className={`rounded-[14px] border border-[var(--line)] bg-[var(--card)] px-4 py-[14px] shadow-[var(--glass-sheen)] [backdrop-filter:var(--glass-blur)] ${i === 0 ? 'max-[620px]:col-span-2' : ''}`}
          >
            <span className="text-[9px] font-[760] text-[var(--muted)]">{label}</span>
            <strong className="mt-1 block font-[family-name:var(--font-display)] text-[21px] font-[700] leading-none text-[var(--title)]">
              {value}
            </strong>
          </div>
        ))}
      </div>

      <article className={`${CARD_PAD} mb-[14px]`}>
        <Head
          title="Expiry watch"
          sub="Batches are flagged before they pass their shelf date."
          trailing={
            <span
              className={`${BADGE} ${expiredCount > 0 ? BADGE_TONE.red : expiringCount > 0 ? BADGE_TONE.amber : BADGE_TONE.green} shrink-0`}
            >
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
              {expiredCount} expired · {expiringCount} expiring soon
            </span>
          }
        />
        <div>
          {batches.map((b) => (
            <ExpiryRow
              key={b.id}
              batch={b}
              product={products.find((p) => p.id === b.productId)}
            />
          ))}
        </div>
      </article>

      {/* .inventory-tools */}
      <div className="mb-[14px] flex flex-col gap-[10px] min-[621px]:flex-row min-[621px]:items-center min-[621px]:justify-between">
        <label className="relative flex-1 min-[621px]:max-w-[340px]">
          <span className="sr-only">Search inventory</span>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-[11px] top-1/2 -translate-y-1/2 text-[var(--taupe)]"
          >
            <Icon name="search" size={16} />
          </span>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search products or categories"
            autoComplete="off"
            className={`${CONTROL15} pl-[35px]`}
          />
        </label>
        <label className="min-[621px]:flex-[0_1_180px]">
          <span className="sr-only">Filter by category</span>
          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value)}
            className={CONTROL15}
          >
            <option value="all">All categories</option>
            {PRODUCT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {categoryLabel(c)}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-col gap-2 min-[621px]:flex-row min-[621px]:items-center">
          <div className={SEGMENTED} role="group" aria-label="Inventory filter">
            {(
              [
                ['attention', 'Needs attention'],
                ['all', 'All'],
                ['instock', 'In stock'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={stockFilter === value}
                onClick={() => setStockFilter(value)}
                className={`${SEG_BTN} ${stockFilter === value ? SEG_BTN_ACTIVE : ''}`}
              >
                {label}
              </button>
            ))}
          </div>
          <PrimaryButton label="Add product" onClick={() => setAddOpen(true)} />
        </div>
      </div>

      <AddProductForm
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onAdded={(p, b) => {
          setProducts((prev) => [...prev, p]);
          if (b) setBatches((prev) => [...prev, b].sort((a, x) => a.expiry.localeCompare(x.expiry)));
          showToast(`Product \u201C${p.name}\u201D added.`, async () => {
            await deleteProduct(p.id);
            setProducts((prev) => prev.filter((x) => x.id !== p.id));
            setBatches((prev) => prev.filter((x) => x.productId !== p.id));
          });
        }}
      />

      {focusedProduct ? (
        <p className="mb-2 mt-0 text-[11px] text-[var(--muted)]">
          Showing {focusedProduct.name} from search.{' '}
          <Link href="/inventory" className="font-[800] text-[var(--accent-text)]">
            Show all products
          </Link>
        </p>
      ) : null}
      <article className={`${CARD} overflow-hidden`}>
        {categoryGroups.map((g) => (
          <div key={g.key}>
            <div className="px-[17px] pb-[5px] pt-[13px] text-[10px] font-[800] text-[var(--taupe)]">
              {g.label}
            </div>
            {g.items.map((p, i) => (
              <div
                key={p.id}
                id={`product-${p.id}`}
                className={`scroll-mt-40 md:scroll-mt-24 ${focusedProduct?.id === p.id ? 'search-focus' : ''}`}
              >
                <FadeIn index={Math.min(i, 4)}>
                  <ProductCard
                    p={p}
                    maySignOff={maySignOff}
                    staff={staff}
                    onUpdated={(updated) => applyProducts([updated])}
                    toast={showToast}
                  />
                </FadeIn>
              </div>
            ))}
          </div>
        ))}
        {visibleProducts.length === 0 ? (
          <div className={`${EMPTY_STATE} m-4 border-0 text-[11px]`}>
            No products match this search and filter.
          </div>
        ) : null}
      </article>

      <div className="mt-[17px]">
        <Head title="Suppliers" sub="Who each product comes from." />
      </div>
      <div className="grid gap-[10px] min-[901px]:grid-cols-2">
        {supplierList.map((sup) => (
          <SupplierCard
            key={sup.id}
            sup={sup}
            products={products}
            mayManage={mayManageSuppliers}
            onUpdated={(next) =>
              setSupplierList((prev) =>
                prev.map((x) => (x.id === next.id ? next : x)),
              )
            }
            toast={showToast}
          />
        ))}
      </div>
      {mayManageSuppliers ? (
        <NewSupplierForm
          products={products}
          onCreated={(next) =>
            setSupplierList((prev) =>
              prev.some((x) => x.id === next.id)
                ? prev.map((x) => (x.id === next.id ? next : x))
                : [...prev, next],
            )
          }
          toast={showToast}
        />
      ) : null}

      <div className="mt-[17px]">
        <Head
          title="Purchase orders"
          sub="Marking an order received adds its quantities to product stock."
        />
      </div>
      <div className="grid gap-[10px]">
        {pos.map((po) => (
          <PurchaseOrderCard
            key={po.id}
            po={po}
            supplier={supplierList.find((sup) => sup.id === po.supplierId)}
            products={products}
            onChanged={replacePO}
            onProducts={applyProducts}
            toast={showToast}
          />
        ))}
      </div>

      <div className="mt-4 pb-2">
        <NewPurchaseOrderForm
          suppliers={supplierList}
          products={products}
          onCreated={(po) => {
            setPOs((prev) => sortPOs([...prev, po]));
            showToast(`PO ${po.id} created as a draft.`, async () => {
              const back = await deletePurchaseOrder(po.id);
              if (back.ok) {
                setPOs((prev) => prev.filter((x) => x.id !== po.id));
              } else {
                showToast(back.error);
              }
            });
          }}
        />
      </div>

      {toast ? (
        <UndoToast
          message={toast.message}
          onUndo={
            toast.undo
              ? () => {
                  void toast.undo?.();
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
