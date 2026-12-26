// Inventory — Phase K3: expiry watch, suppliers, purchase orders extend the
// existing product list (all three roles, §1.2). Server actions mutate the
// seed store; the list is seeded per request by page.tsx (server-wrapper
// pattern) and the return-value pattern keeps it fresh for this page's own
// mutations.
'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  EXPIRY_STATUS_LABEL,
  LOW_STOCK_AT,
  PURCHASE_ORDER_STATUS_LABEL,
  batchExpiryStatus,
  daysUntilExpiry,
  formatDate,
  peso,
  type Product,
  type ProductBatch,
  type PurchaseOrder,
  type PurchaseOrderStatus,
  type StaffMember,
  type Supplier,
} from '@/lib/data';
import {
  addProduct,
  adjustStock,
  createPurchaseOrder,
  deleteProduct,
  deletePurchaseOrder,
  markPurchaseOrderReceived,
  sendPurchaseOrder,
  signOffProduct,
  undoSignOffProduct,
  unmarkPurchaseOrderReceived,
  unsendPurchaseOrder,
  updateProduct,
} from '@/lib/actions';
import {
  Chip,
  DataRow,
  FadeIn,
  FilterPill,
  Icon,
  PrimaryButton,
  ProductPhoto,
  RowList,
  SecondaryButton,
  SectionHeader,
} from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';
import {
  CATEGORY_TO_NEED,
  PRODUCT_CATEGORIES,
  PRODUCT_CATEGORY_LABEL,
  productPhoto,
} from '@/lib/data';
import { CARD_PAD, HERO_TITLE, REQUEST_CARD } from '@/components/ui/html';

const fieldBox = { background: 'var(--field)', border: '1px solid var(--line)', borderRadius: 12 } as const;

const PO_TONE: Record<PurchaseOrderStatus, string> = {
  draft: 'var(--muted)',
  sent: 'var(--brand-strong)',
  received: 'var(--title)',
};

const EXPIRY_TONE = {
  expired: 'var(--red)',
  expiring: 'var(--brand-strong)',
  ok: 'var(--muted)',
} as const;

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
  const low = !out && p.stock <= LOW_STOCK_AT;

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
    <div className={`${REQUEST_CARD}`}>
      <div className="flex flex-wrap items-start gap-3">
        <ProductPhoto
          photoUrl={productPhoto(p)}
          fallback={
            <span style={{ color: 'var(--terracotta)' }} aria-hidden="true">
              <Icon name="bag" size={22} />
            </span>
          }
        />
        <div className="min-w-[140px] flex-1">
          <p className="break-words text-[12px] font-[800] text-[var(--title)]">{p.name}</p>
          <p className="mt-[2px] text-[10px] text-[var(--muted)]">
            {PRODUCT_CATEGORY_LABEL[p.category] ?? p.category} · {peso(p.price)}
          </p>
        </div>
        <div className="ml-auto flex shrink-0 flex-col items-end gap-1">
          <span className="text-[12px] font-[800] text-[var(--title)]">{out ? 'Out of stock' : `${p.stock} in stock`}</span>
          {out ? (
            <Chip label="Out of stock" compact />
          ) : low ? (
            <Chip label="Low stock" compact icon="alert" />
          ) : null}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <SecondaryButton label="−1" compact disabled={busy || p.stock === 0} onClick={() => void bump(-1)} />
        <SecondaryButton label="+1" compact disabled={busy} onClick={() => void bump(1)} />
        {!editing ? (
          <SecondaryButton label="Edit" icon="pencil" compact disabled={busy} onClick={openEdit} />
        ) : null}
        {error && !editing ? (
          <p className="t-body" role="alert" style={{ color: 'var(--red)' }}>
            {error}
          </p>
        ) : null}
      </div>

      {editing ? (
        <div className="mt-3 flex flex-col gap-3 rounded-[11px] bg-[var(--field)] p-[13px]">
          <div>
            <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor={`editp-name-${p.id}`}>
              Product name
            </label>
            <input
              id={`editp-name-${p.id}`}
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
              style={fieldBox}
            />
          </div>
          <div className="grid grid-cols-2 gap-3 min-[560px]:grid-cols-3">
            <div className="col-span-2 min-w-0 min-[560px]:col-span-1">
              <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor={`editp-cat-${p.id}`}>
                Category
              </label>
              <select
                id={`editp-cat-${p.id}`}
                value={editCategory}
                onChange={(e) => setEditCategory(e.target.value)}
                className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
                style={fieldBox}
              >
                {[...new Set([...PRODUCT_CATEGORIES, p.category])].map((c) => (
                  <option key={c} value={c}>
                    {PRODUCT_CATEGORY_LABEL[c] ?? c}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-0 flex-1">
              <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor={`editp-price-${p.id}`}>
                Price (₱)
              </label>
              <input
                id={`editp-price-${p.id}`}
                inputMode="decimal"
                value={editPrice}
                onChange={(e) => setEditPrice(e.target.value)}
                className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
                style={fieldBox}
              />
            </div>
            <div className="min-w-0 flex-1">
              <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor={`editp-stock-${p.id}`}>
                Stock
              </label>
              <input
                id={`editp-stock-${p.id}`}
                inputMode="numeric"
                value={editStock}
                onChange={(e) => setEditStock(e.target.value)}
                className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
                style={fieldBox}
              />
            </div>
          </div>
          {error ? (
            <p className="t-body" role="alert" style={{ color: 'var(--red)' }}>
              {error}
            </p>
          ) : null}
          <div className="flex gap-2">
            <PrimaryButton label="Save changes" compact disabled={busy} onClick={saveEdit} />
            <SecondaryButton label="Cancel" compact disabled={busy} onClick={() => setEditing(false)} />
          </div>
        </div>
      ) : null}

      {p.restricted ? (
        <div className="mt-3">
          {p.signoff ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="t-footnote flex items-center gap-2" style={{ color: 'var(--green)' }}>
                <Icon name="checkCircle" size={16} />
                Released by {p.signoff.byName ?? staff.find((s) => s.id === p.signoff!.by)?.name ?? 'vet'}
              </p>
              {maySignOff ? (
                <button
                  type="button"
                  onClick={() => void undoSignOff()}
                  disabled={busy}
                  className="pressable t-footnote min-h-[44px] font-semibold underline"
                  style={{ color: 'var(--brand-strong)' }}
                >
                  Undo sign-off
                </button>
              ) : null}
            </div>
          ) : signing ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor={`sign-${p.id}`}>
                  Vet sign-off
                </label>
                <select
                  id={`sign-${p.id}`}
                  value={staffId}
                  onChange={(e) => setStaffId(e.target.value)}
                  className="t-body min-h-[44px] min-w-0 flex-1 px-3 py-2 outline-none"
                  style={fieldBox}
                >
                  {staff
                    .filter((s) => s.role === 'vet')
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                </select>
              </div>
              {error ? (
                <p className="t-body" role="alert" style={{ color: 'var(--red)' }}>
                  {error}
                </p>
              ) : null}
              <div className="flex gap-2">
                <PrimaryButton label="Sign off release" compact disabled={busy} onClick={signOff} />
                <SecondaryButton label="Cancel" compact disabled={busy} onClick={() => setSigning(false)} />
              </div>
            </div>
          ) : maySignOff ? (
            <div className="flex flex-wrap items-center gap-2">
              <Chip label="Restricted" compact icon="lock" />
              <button
                type="button"
                onClick={() => setSigning(true)}
                className="pressable t-footnote min-h-[44px] font-semibold underline"
                style={{ color: 'var(--brand-strong)' }}
              >
                Vet sign-off to release
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Chip label="Restricted" compact icon="lock" />
              <span className="t-footnote" style={{ color: 'var(--muted)' }}>
                A vet or admin must sign off to release this.
              </span>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

function AddProductForm({ onAdded }: { onAdded: (p: Product, b?: ProductBatch) => void }) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<string>(PRODUCT_CATEGORIES[0]);
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('');
  const [expiry, setExpiry] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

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
    setStock('');
    setExpiry('');
    setOpen(false);
  }

  if (!open) {
    return (
      <SecondaryButton
        label="Add product"
        icon="plus"
        compact
        onClick={() => setOpen(true)}
      />
    );
  }

  return (
    <div className={`${CARD_PAD}`}>
      <div className="flex flex-col gap-3">
        <div>
          <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor="addp-name">
            Product name
          </label>
          <input
            id="addp-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
            style={fieldBox}
          />
        </div>
        <div className="grid grid-cols-2 gap-3 min-[560px]:grid-cols-3">
          <div className="col-span-2 min-w-0 min-[560px]:col-span-1">
            <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor="addp-need">
              Category
            </label>
            <select
              id="addp-need"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
              style={fieldBox}
            >
              {PRODUCT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {PRODUCT_CATEGORY_LABEL[c]}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-0 flex-1">
            <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor="addp-price">
              Price (₱)
            </label>
            <input
              id="addp-price"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
              style={fieldBox}
            />
          </div>
          <div className="min-w-0 flex-1">
            <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor="addp-stock">
              Stock
            </label>
            <input
              id="addp-stock"
              inputMode="numeric"
              value={stock}
              onChange={(e) => setStock(e.target.value)}
              className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
              style={fieldBox}
            />
          </div>
        </div>
        <div>
          <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor="addp-expiry">
            Expiry date (optional)
          </label>
          <input
            id="addp-expiry"
            type="date"
            value={expiry}
            onChange={(e) => setExpiry(e.target.value)}
            className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
            style={fieldBox}
          />
          <p className="t-footnote mt-1" style={{ color: 'var(--muted)' }}>
            Adds a batch to Expiry watch.
          </p>
        </div>
        {error ? (
          <p className="t-body" role="alert" style={{ color: 'var(--red)' }}>
            {error}
          </p>
        ) : null}
        <div className="flex gap-2">
          <PrimaryButton label="Add product" compact disabled={busy} onClick={submit} />
          <SecondaryButton label="Cancel" compact disabled={busy} onClick={() => setOpen(false)} />
        </div>
      </div>
    </div>
  );
}

function ExpiryRow({ batch, product }: { batch: ProductBatch; product?: Product }) {
  const status = batchExpiryStatus(batch.expiry);
  const days = daysUntilExpiry(batch.expiry);
  return (
    <DataRow
      icon="calendar"
      title={`${product?.name ?? 'Unknown product'} · Batch ${batch.batchCode}`}
      subtitle={`Expires ${formatDate(batch.expiry)} · ${batch.qty} units`}
      label={`Batch ${batch.batchCode} of ${product?.name ?? 'unknown product'}: ${EXPIRY_STATUS_LABEL[status]}`}
      trailing={
        <span className="t-footnote-emph shrink-0 text-right" style={{ color: EXPIRY_TONE[status] }}>
          {status === 'expiring'
            ? `${EXPIRY_STATUS_LABEL[status]} (${days}d)`
            : EXPIRY_STATUS_LABEL[status]}
        </span>
      }
    />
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
          <p className="t-headline">PO {po.id}</p>
          <p className="t-footnote mt-0.5">
            {supplier?.name ?? 'Unknown supplier'} · {formatDate(po.createdAt)}
          </p>
        </div>
        <span className="t-footnote-emph shrink-0" style={{ color: PO_TONE[po.status] }}>
          {PURCHASE_ORDER_STATUS_LABEL[po.status]}
        </span>
      </div>
      <div className="mt-[13px] flex flex-col gap-1.5 rounded-[11px] bg-[var(--field)] p-[11px]">
        {po.lines.map((l, i) => (
          <div key={i} className="flex items-baseline justify-between gap-2">
            <span className="t-body min-w-0">
              {productName(l.productId)} × {l.qty} <span style={{ color: 'var(--muted)' }}>@ {peso(l.unitPrice)}</span>
            </span>
            <span className="t-body shrink-0">{peso(l.qty * l.unitPrice)}</span>
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-baseline justify-between">
        <span className="t-footnote-emph">Total</span>
        <span className="t-headline">{peso(total)}</span>
      </div>
      {error ? (
        <p className="t-body mt-2" role="alert" style={{ color: 'var(--red)' }}>
          {error}
        </p>
      ) : null}
      {po.status === 'draft' ? (
        <div className="mt-3">
          <SecondaryButton label="Send to supplier" icon="send" compact disabled={busy} onClick={doSend} />
        </div>
      ) : po.status === 'sent' ? (
        <div className="mt-3">
          <PrimaryButton label="Mark received" icon="check" compact disabled={busy} onClick={doReceive} />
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
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? '');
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
        icon="plus"
        compact
        onClick={() => {
          setOpen(true);
          if (lines.length === 0) addLine();
        }}
      />
    );
  }

  return (
    <div className={`${CARD_PAD}`}>
      <div className="flex flex-col gap-3">
        <div>
          <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor="npo-supplier">
            Supplier
          </label>
          <select
            id="npo-supplier"
            value={supplierId}
            onChange={(e) => setSupplierId(e.target.value)}
            className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
            style={fieldBox}
          >
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        {lines.map((l) => (
          <div key={l.key} className="flex flex-wrap items-end gap-2">
            <div className="min-w-[160px] flex-[2]">
              <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor={`npo-prod-${l.key}`}>
                Product
              </label>
              <select
                id={`npo-prod-${l.key}`}
                value={l.productId}
                onChange={(e) => patchLine(l.key, { productId: e.target.value })}
                className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
                style={fieldBox}
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-[72px] flex-1">
              <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor={`npo-qty-${l.key}`}>
                Qty
              </label>
              <input
                id={`npo-qty-${l.key}`}
                inputMode="numeric"
                value={l.qty}
                onChange={(e) => patchLine(l.key, { qty: e.target.value })}
                className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
                style={fieldBox}
              />
            </div>
            <div className="min-w-[72px] flex-1">
              <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor={`npo-price-${l.key}`}>
                Unit ₱
              </label>
              <input
                id={`npo-price-${l.key}`}
                inputMode="decimal"
                value={l.unitPrice}
                onChange={(e) => patchLine(l.key, { unitPrice: e.target.value })}
                className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
                style={fieldBox}
              />
            </div>
            <button
              type="button"
              aria-label="Remove line"
              onClick={() => setLines((prev) => prev.filter((x) => x.key !== l.key))}
              className="pressable mb-0.5 inline-flex min-h-[44px] min-w-[44px] items-center justify-center"
              style={{ color: 'var(--red)' }}
            >
              <Icon name="trash" size={18} />
            </button>
          </div>
        ))}
        <div>
          <SecondaryButton label="Add line" icon="plus" compact onClick={addLine} />
        </div>
        {error ? (
          <p className="t-body" role="alert" style={{ color: 'var(--red)' }}>
            {error}
          </p>
        ) : null}
        <div className="flex gap-2">
          <PrimaryButton label="Create draft" compact disabled={busy} onClick={submit} />
          <SecondaryButton label="Cancel" compact disabled={busy} onClick={() => setOpen(false)} />
        </div>
      </div>
    </div>
  );
}

function sortPOs(pos: PurchaseOrder[]): PurchaseOrder[] {
  return [...pos].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export interface InventoryScreenProps {
  /** Server-computed (overrides included): client can() would read the
   *  seed store copy and never see roles-editor changes. */
  maySignOff: boolean;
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
  initialProducts,
  initialBatches,
  suppliers,
  initialPOs,
  staff,
  focusId,
}: InventoryScreenProps) {
  const [products, setProducts] = useState<Product[]>(initialProducts);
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

  const lowCount = products.filter((p) => p.stock > 0 && p.stock <= LOW_STOCK_AT).length;
  const outCount = products.filter((p) => p.stock === 0).length;
  const expiredCount = batches.filter((b) => batchExpiryStatus(b.expiry) === 'expired').length;
  const expiringCount = batches.filter((b) => batchExpiryStatus(b.expiry) === 'expiring').length;

  // Phase L: category filter + grouped headers. Counts stay computed from
  // data. Products with an unknown category land in "Other" (never dropped).
  // Phase B focus landing: a valid focus id narrows the list to that one
  // product, overriding the category filter (invalid ids are ignored).
  const focusedProduct = focusId
    ? products.find((p) => p.id === focusId)
    : undefined;
  const visibleProducts = focusedProduct
    ? [focusedProduct]
    : catFilter === 'all'
      ? products
      : products.filter((p) => p.category === catFilter);

  useEffect(() => {
    if (!focusedProduct) return;
    document
      .getElementById(`product-${focusedProduct.id}`)
      ?.scrollIntoView({ block: 'center' });
  }, [focusedProduct]);
  const categoryGroups = [
    ...PRODUCT_CATEGORIES.map((c) => ({
      key: c,
      label: PRODUCT_CATEGORY_LABEL[c],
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
      <h1 className={`${HERO_TITLE} pt-6`}>Inventory</h1>
      <p className="mb-6 mt-[9px] text-[15px] leading-[1.45] text-[var(--muted)]">
        {lowCount} low on stock · {outCount} out of stock · {expiredCount} expired batch{expiredCount === 1 ? '' : 'es'} ·{' '}
        {expiringCount} expiring soon. Restricted products need vet sign-off.
      </p>

      {/* HTML .inventory-summary: 3 stat tiles from live counts. */}
      <div className="mb-[14px] grid grid-cols-2 gap-[10px] min-[621px]:grid-cols-3">
        {[
          ['Products tracked', products.length],
          ['Need attention', lowCount + outCount + expiredCount],
          ['Out of stock', outCount],
        ].map(([label, value], i) => (
          <div
            key={label}
            className={`rounded-[14px] border border-[var(--line)] bg-[var(--card)] px-4 py-[14px] shadow-[var(--glass-sheen)] [backdrop-filter:var(--glass-blur)] ${i === 0 ? 'max-[620px]:col-span-2' : ''}`}
          >
            <span className="text-[10px] font-[760] text-[var(--muted)]">{label}</span>
            <strong className="mt-1 block font-[family-name:var(--font-display)] text-[21px] leading-none text-[var(--title)]">
              {value}
            </strong>
          </div>
        ))}
      </div>
      <SectionHeader title="Products" />
      {focusedProduct ? (
        <p className="t-footnote pb-2" style={{ color: 'var(--muted)' }}>
          Showing {focusedProduct.name} from search.{' '}
          <Link href="/inventory" className="font-semibold" style={{ color: 'var(--brand-strong)' }}>
            Show all products
          </Link>
        </p>
      ) : null}
      <div
        className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]"
        role="group"
        aria-label="Filter products by category"
      >
        <FilterPill
          label="All"
          selected={catFilter === 'all'}
          onSelect={() => setCatFilter('all')}
        />
        {PRODUCT_CATEGORIES.map((c) => (
          <FilterPill
            key={c}
            label={PRODUCT_CATEGORY_LABEL[c]}
            selected={catFilter === c}
            onSelect={() => setCatFilter(c)}
          />
        ))}
      </div>
      {categoryGroups.map((g) => (
        <div key={g.key}>
          <h2 className="pb-[5px] pt-[13px] text-[10px] font-[800] uppercase tracking-[.06em] text-[var(--taupe)]">
            {g.label}{' '}
            <span className="t-footnote" style={{ color: 'var(--muted)' }}>
              {g.items.length}
            </span>
          </h2>
          <div className="grid gap-[10px]">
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
        </div>
      ))}
      {visibleProducts.length === 0 ? (
        <p className="t-footnote pt-4 text-center">No products in this category yet.</p>
      ) : null}

      <div className="mt-4">
        <AddProductForm
          onAdded={(p, b) => {
            setProducts((prev) => [...prev, p]);
            if (b) setBatches((prev) => [...prev, b].sort((a, x) => a.expiry.localeCompare(x.expiry)));
            showToast(`Product “${p.name}” added.`, async () => {
              await deleteProduct(p.id);
              setProducts((prev) => prev.filter((x) => x.id !== p.id));
              setBatches((prev) => prev.filter((x) => x.productId !== p.id));
            });
          }}
        />
      </div>

      <SectionHeader title="Expiry watch" icon="calendar" />
      <p className="t-footnote pb-2" style={{ color: 'var(--muted)' }}>
        Batches sorted by expiry. Expired batches are flagged for removal —
        flagging a batch does not change stock on its own.
      </p>
      <RowList>
        {batches.map((b) => (
          <ExpiryRow
            key={b.id}
            batch={b}
            product={products.find((p) => p.id === b.productId)}
          />
        ))}
      </RowList>

      <SectionHeader title="Suppliers" icon="truck" />
      <div className="grid gap-[10px]">
        {suppliers.map((s) => (
          <div key={s.id} className={`${REQUEST_CARD}`}>
            <p className="t-headline">{s.name}</p>
            <p className="t-footnote mt-0.5">
              {s.contact} · {s.phone}
            </p>
            <p className="t-footnote break-all" style={{ color: 'var(--muted)' }}>
              {s.email}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {s.productIds.map((pid) => {
                const p = products.find((x) => x.id === pid);
                return (
                  <a
                    key={pid}
                    href={`#product-${pid}`}
                    className="pressable chip chip-compact inline-flex min-h-[44px] items-center"
                    aria-label={`Go to ${p?.name ?? 'product'} in inventory`}
                  >
                    {p?.name ?? pid}
                  </a>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <SectionHeader title="Purchase orders" icon="doc" />
      <p className="t-footnote pb-2" style={{ color: 'var(--muted)' }}>
        Marking an order received adds its quantities to product stock.
      </p>
      <div className="grid gap-[10px]">
        {pos.map((po) => (
          <PurchaseOrderCard
            key={po.id}
            po={po}
            supplier={suppliers.find((s) => s.id === po.supplierId)}
            products={products}
            onChanged={replacePO}
            onProducts={applyProducts}
            toast={showToast}
          />
        ))}
      </div>

      <div className="mt-4 pb-2">
        <NewPurchaseOrderForm
          suppliers={suppliers}
          products={products}
          onCreated={(po) => {
            setPOs((prev) => sortPOs([...prev, po]));
            showToast(`PO ${po.id} created as a draft.`, async () => {
              const back = await deletePurchaseOrder(po.id);
              if (back.ok) {
                setPOs((prev) => prev.filter((x) => x.id !== po.id));
              } else {
                showToast(back.error); // error toast: no undo, never clobbers shell offer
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
