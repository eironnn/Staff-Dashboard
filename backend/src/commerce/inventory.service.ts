import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { assertCapability } from '../access/capabilities';
import type { Product, ProductBatch, PurchaseOrder, Supplier } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { NotificationsService } from '../comms/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type {
  AddProductDto,
  AdjustStockDto,
  CreatePurchaseOrderDto,
  CreateSupplierDto,
  RestorePurchaseOrderDto,
  SignOffProductDto,
  UpdateProductDto,
  UpdateSupplierDto,
} from './dto';
import { centavosToPesos, pesosToCentavos } from './money';

/** lib/data.ts LOW_STOCK_AT: 0 < stock <= 6 reads as low (0 is out). */
export const LOW_STOCK_AT = 6;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Legacy need label -> category (lib/data.ts NEED_TO_CATEGORY). */
const NEED_TO_CATEGORY: Record<string, string> = {
  Food: 'food',
  Medicine: 'vaccines',
  Grooming: 'shampoo & grooming',
  Toys: 'toys',
  Accessories: 'toys',
};

/** lib/data.ts resolveProductCategory: explicit category wins. */
export function resolveProductCategory(input: {
  need: string;
  category?: string;
}): string {
  const c = input.category?.trim();
  if (c) return c;
  return NEED_TO_CATEGORY[input.need.trim()] ?? 'food';
}

/** YYYY-MM-DD today in the clinic timezone (Asia/Manila). */
export function todayManila(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Whole days from today until a YYYY-MM-DD expiry (lib/data.ts
 *  daysUntilExpiry; backend uses the real Manila today, not SEED_TODAY). */
export function daysUntilExpiry(
  expiry: string,
  today: string = todayManila(),
): number {
  const [ey, em, ed] = expiry.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  return Math.round(
    (Date.UTC(ey, em - 1, ed) - Date.UTC(ty, tm - 1, td)) / 86400000,
  );
}

export type ExpiryStatus = 'expired' | 'expiring' | 'ok';

/** lib/data.ts batchExpiryStatus: expired < today, expiring within 30d. */
export function batchExpiryStatus(
  expiry: string,
  today: string = todayManila(),
): ExpiryStatus {
  const d = daysUntilExpiry(expiry, today);
  if (d < 0) return 'expired';
  if (d <= 30) return 'expiring';
  return 'ok';
}

type ProductRow = Product & { batches?: ProductBatch[] };
type PurchaseOrderRow = PurchaseOrder & {
  lines: {
    id: string;
    productId: string;
    qty: number;
    unitPriceCentavos: number;
  }[];
  supplier?: { id: string; name: string };
};
type SupplierRow = Supplier & { products?: { productId: string }[] };

const PRODUCT_INCLUDE = {
  batches: { orderBy: { expiry: 'asc' as const } },
} as const;
const PO_INCLUDE = {
  lines: true,
  supplier: { select: { id: true, name: true } },
} as const;

/**
 * Inventory — parity with the frontend product / sign-off / purchase-order
 * actions and getProducts / getProductBatches / getSuppliers /
 * getPurchaseOrders reads. inventoryManage is all-role; inventorySignoff
 * is Admin/Doctor and the signer must be a vet (lib/access.ts).
 * Validation failures keep the frontend { ok: false, error } contract.
 */
@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  // -------------------------------------------------------------- products

  async listProducts() {
    const products = await this.prisma.product.findMany({
      orderBy: { createdAt: 'asc' },
      include: PRODUCT_INCLUDE,
    });
    return products.map((p) => this.mapProduct(p));
  }

  async getProduct(id: string) {
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: PRODUCT_INCLUDE,
    });
    if (!product) throw new NotFoundException(`Unknown product ${id}`);
    return this.mapProduct(product);
  }

  /** Expiry watch: every batch, soonest expiry first (getProductBatches). */
  async listBatches() {
    const batches = await this.prisma.productBatch.findMany({
      orderBy: { expiry: 'asc' },
      include: { product: { select: { id: true, name: true } } },
    });
    return batches.map((b) => this.mapBatch(b));
  }

  /** addProduct: optional expiry creates the first batch, atomically. */
  async addProduct(actor: AuthenticatedUser, dto: AddProductDto) {
    const name = dto.name.trim();
    if (!name) return { ok: false as const, error: 'Enter a product name.' };
    const need = dto.need.trim();
    if (!need) return { ok: false as const, error: 'Pick a category.' };
    const priceCentavos = pesosToCentavos(dto.price);
    if (priceCentavos === null || priceCentavos < 0) {
      return { ok: false as const, error: 'Enter a valid price.' };
    }
    if (!Number.isInteger(dto.stock) || dto.stock < 0) {
      return { ok: false as const, error: 'Enter a valid stock count.' };
    }
    if (dto.expiry && !DATE_RE.test(dto.expiry)) {
      return { ok: false as const, error: 'Enter a valid expiry date.' };
    }
    const expiry = dto.expiry;
    const created = await this.prisma.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: {
          name,
          priceCentavos,
          stock: dto.stock,
          restricted: false,
          need,
          category: resolveProductCategory(dto),
        },
      });
      const batch = expiry
        ? await tx.productBatch.create({
            data: {
              productId: product.id,
              batchCode: `B-${expiry.replaceAll('-', '')}-${product.id.slice(-6)}`,
              expiry,
              qty: dto.stock,
            },
          })
        : undefined;
      await this.audit.record(
        {
          actorId: actor.id,
          actorName: actor.name,
          action: 'Added product',
          target: product.name,
          detail: `Product added by ${actor.name} with stock ${dto.stock}.`,
        },
        tx,
      );
      await this.notifications.checkStockCrossing(
        {
          productId: product.id, productName: product.name,
          prev: null, next: dto.stock, actorId: actor.id,
        },
        tx,
      );
      return { product, batch };
    });
    return {
      ok: true as const,
      product: this.mapProduct(created.product),
      ...(created.batch ? { batch: this.mapBatch(created.batch) } : {}),
    };
  }

  /** updateProduct; undo re-calls with the caller-snapshotted prev values. */
  async updateProduct(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateProductDto,
  ) {
    const product = await this.prisma.product.findUnique({ where: { id } });
    if (!product) {
      return { ok: false as const, error: `Unknown product ${id}.` };
    }
    if (dto.name !== undefined && !dto.name.trim()) {
      return { ok: false as const, error: 'Enter a product name.' };
    }
    let priceCentavos: number | undefined;
    if (dto.price !== undefined) {
      const parsed = pesosToCentavos(dto.price);
      if (parsed === null || parsed < 0) {
        return { ok: false as const, error: 'Enter a valid price.' };
      }
      priceCentavos = parsed;
    }
    if (
      dto.stock !== undefined &&
      (!Number.isInteger(dto.stock) || dto.stock < 0)
    ) {
      return { ok: false as const, error: 'Enter a valid stock count.' };
    }
    const updated = await this.prisma.product.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(priceCentavos !== undefined ? { priceCentavos } : {}),
        ...(dto.stock !== undefined ? { stock: dto.stock } : {}),
        ...(dto.need !== undefined ? { need: dto.need } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
      },
      include: PRODUCT_INCLUDE,
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Updated product',
      target: updated.name,
      detail: `Product updated by ${actor.name}.`,
    });
    if (dto.stock !== undefined) {
      await this.notifications.checkStockCrossingSafe({
        productId: id, productName: updated.name,
        prev: product.stock, next: dto.stock, actorId: actor.id,
      });
    }
    return { ok: true as const, product: this.mapProduct(updated) };
  }

  /** adjustStock: delta applied floored at 0; appliedDelta is what undo
   *  must reverse (a clamped change restores the exact previous count). */
  async adjustStock(actor: AuthenticatedUser, id: string, dto: AdjustStockDto) {
    const product = await this.prisma.product.findUnique({ where: { id } });
    if (!product) {
      return { ok: false as const, error: `Unknown product ${id}.` };
    }
    if (!Number.isInteger(dto.delta)) {
      return {
        ok: false as const,
        error: 'Stock changes must be whole numbers.',
      };
    }
    const stock = Math.max(0, product.stock + dto.delta);
    const appliedDelta = stock - product.stock;
    const updated = await this.prisma.product.update({
      where: { id },
      data: { stock },
      include: PRODUCT_INCLUDE,
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Adjusted stock',
      target: updated.name,
      detail: `Stock ${product.stock} -> ${stock} by ${actor.name}.`,
    });
    await this.notifications.checkStockCrossingSafe({
      productId: id, productName: updated.name,
      prev: product.stock, next: stock, actorId: actor.id,
    });
    return {
      ok: true as const,
      product: this.mapProduct(updated),
      appliedDelta,
    };
  }

  /** deleteProduct (undo of addProduct) plus its batches. A product
   *  referenced by order/PO lines is refused instead of leaving the
   *  dangling lines the seed store tolerated. */
  async deleteProduct(actor: AuthenticatedUser, id: string) {
    const product = await this.prisma.product.findUnique({ where: { id } });
    if (!product) {
      return { ok: false as const, error: `Unknown product ${id}.` };
    }
    const [orderLines, poLines] = await Promise.all([
      this.prisma.orderLine.count({ where: { productId: id } }),
      this.prisma.purchaseOrderLine.count({ where: { productId: id } }),
    ]);
    if (orderLines > 0 || poLines > 0) {
      return {
        ok: false as const,
        error: `${product.name} is on existing orders and cannot be deleted.`,
      };
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.productBatch.deleteMany({ where: { productId: id } });
      await tx.supplierProduct.deleteMany({ where: { productId: id } });
      await tx.product.delete({ where: { id } });
      await this.notifications.retract(
        {
          sourceRef: `product:${id}`,
          events: ['low-stock', 'out-of-stock'],
        },
        tx,
      );
      await this.audit.record(
        {
          actorId: actor.id,
          actorName: actor.name,
          action: 'Deleted product',
          target: product.name,
          detail: `Product and its batches deleted by ${actor.name}.`,
        },
        tx,
      );
    });
    return { ok: true as const };
  }

  /** signOffProduct: Admin/Doctor caller, signer must be a vet. */
  async signOffProduct(
    actor: AuthenticatedUser,
    id: string,
    dto: SignOffProductDto,
  ) {
    await this.assertSignoff(actor);
    const signer = await this.prisma.user.findUnique({
      where: { id: dto.staffId },
    });
    if (!signer || signer.clinicalRole !== 'VET') {
      throw new BadRequestException('Sign-off must come from a vet.');
    }
    const product = await this.prisma.product.findUnique({ where: { id } });
    if (!product) throw new NotFoundException(`Unknown product ${id}`);
    if (!product.restricted) {
      throw new BadRequestException(`${product.name} is not restricted`);
    }
    const updated = await this.prisma.product.update({
      where: { id },
      data: { signoffById: dto.staffId, signoffAt: new Date() },
      include: PRODUCT_INCLUDE,
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Signed off product',
      target: updated.name,
      detail: `Restricted product released by vet ${signer.name}.`,
    });
    return this.mapProduct(updated);
  }

  /** undoSignOffProduct: stale state returns { ok: false }. */
  async undoSignOffProduct(actor: AuthenticatedUser, id: string) {
    await this.assertSignoff(actor);
    const product = await this.prisma.product.findUnique({ where: { id } });
    if (!product) {
      return { ok: false as const, error: `Unknown product ${id}.` };
    }
    if (!product.signoffById) {
      return {
        ok: false as const,
        error: `${product.name} is not signed off.`,
      };
    }
    const updated = await this.prisma.product.update({
      where: { id },
      data: { signoffById: null, signoffAt: null },
      include: PRODUCT_INCLUDE,
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Undid product sign-off',
      target: updated.name,
      detail: `Sign-off removed by ${actor.name}; product is restricted again.`,
    });
    return { ok: true as const, product: this.mapProduct(updated) };
  }

  // -------------------------------------------------------------- suppliers

  async listSuppliers() {
    const suppliers = await this.prisma.supplier.findMany({
      orderBy: { createdAt: 'asc' },
      include: { products: { select: { productId: true } } },
    });
    return suppliers.map((s) => this.mapSupplier(s));
  }

  async getSupplier(id: string) {
    const supplier = await this.prisma.supplier.findUnique({
      where: { id },
      include: { products: { select: { productId: true } } },
    });
    if (!supplier) throw new NotFoundException(`Unknown supplier ${id}`);
    return this.mapSupplier(supplier);
  }

  /**
   * Supplier writes are admin-only (Slice C): settingsClinic is a
   * locked admin-only capability, so roles-editor overrides can never
   * grant them. Reads stay inventoryManage (all roles).
   */
  private async assertSupplierAdmin(actor: AuthenticatedUser): Promise<void> {
    await assertCapability(
      this.prisma, actor, 'settingsClinic',
      'Only the admin can manage suppliers.',
    );
  }

  private validSupplierFields(input: {
    name?: string; contact?: string; phone?: string; email?: string;
  }): { name: string; contact: string; phone: string; email: string } {
    const name = (input.name ?? '').trim();
    const contact = (input.contact ?? '').trim();
    const phone = (input.phone ?? '').trim();
    const email = (input.email ?? '').trim();
    if (name.length < 2) {
      throw new BadRequestException('Enter the supplier name.');
    }
    if (!contact) {
      throw new BadRequestException('Enter the contact person.');
    }
    if (phone.replace(/\D/g, '').length < 7) {
      throw new BadRequestException('Enter a valid phone number.');
    }
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      throw new BadRequestException('Enter a valid email address.');
    }
    return { name, contact, phone, email };
  }

  private async validProductIds(
    productIds: string[] | undefined,
  ): Promise<string[]> {
    const ids = [...new Set(productIds ?? [])];
    for (const productId of ids) {
      const product = await this.prisma.product.findUnique({
        where: { id: productId },
        select: { id: true },
      });
      if (!product) {
        throw new BadRequestException(`Unknown product ${productId}.`);
      }
    }
    return ids;
  }

  async createSupplier(actor: AuthenticatedUser, dto: CreateSupplierDto) {
    await this.assertSupplierAdmin(actor);
    const fields = this.validSupplierFields(dto);
    const productIds = await this.validProductIds(dto.productIds);
    const created = await this.prisma.$transaction(async (tx) => {
      const supplier = await tx.supplier.create({ data: fields });
      for (const productId of productIds) {
        await tx.supplierProduct.create({
          data: { supplierId: supplier.id, productId },
        });
      }
      await this.audit.record(
        {
          actorId: actor.id,
          actorName: actor.name,
          action: 'Created supplier',
          target: `${fields.name} · ${supplier.id}`,
          detail: `Supplier ${fields.name} created by ${actor.name} (${productIds.length} product link(s)).`,
        },
        tx,
      );
      return supplier;
    });
    return this.getSupplier(created.id);
  }

  async updateSupplier(
    actor: AuthenticatedUser, id: string, dto: UpdateSupplierDto,
  ) {
    await this.assertSupplierAdmin(actor);
    const existing = await this.prisma.supplier.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException(`Unknown supplier ${id}`);
    const fields = this.validSupplierFields({
      name: dto.name ?? existing.name,
      contact: dto.contact ?? existing.contact,
      phone: dto.phone ?? existing.phone,
      email: dto.email ?? existing.email,
    });
    const productIds =
      dto.productIds === undefined
        ? undefined
        : await this.validProductIds(dto.productIds);
    await this.prisma.$transaction(async (tx) => {
      await tx.supplier.update({
        where: { id },
        data: {
          ...fields,
          ...(dto.active !== undefined ? { active: dto.active } : {}),
        },
      });
      if (productIds !== undefined) {
        await tx.supplierProduct.deleteMany({ where: { supplierId: id } });
        for (const productId of productIds) {
          await tx.supplierProduct.create({
            data: { supplierId: id, productId },
          });
        }
      }
      await this.audit.record(
        {
          actorId: actor.id,
          actorName: actor.name,
          action: dto.active === false && existing.active
            ? 'Deactivated supplier'
            : 'Updated supplier',
          target: `${fields.name} · ${id}`,
          detail: `Supplier ${fields.name} (${id}) updated by ${actor.name}.`,
        },
        tx,
      );
    });
    return this.getSupplier(id);
  }

  /** Deactivate (soft delete): PO history keeps the supplier; new POs
   *  refuse inactive suppliers. Undo = PATCH { active: true }. */
  async deactivateSupplier(actor: AuthenticatedUser, id: string) {
    await this.assertSupplierAdmin(actor);
    const existing = await this.prisma.supplier.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException(`Unknown supplier ${id}`);
    if (existing.active) {
      await this.prisma.supplier.update({
        where: { id },
        data: { active: false },
      });
      await this.audit.record({
        actorId: actor.id,
        actorName: actor.name,
        action: 'Deactivated supplier',
        target: `${existing.name} · ${id}`,
        detail: `Supplier ${existing.name} (${id}) deactivated by ${actor.name}; purchase-order history is kept.`,
      });
    }
    return this.getSupplier(id);
  }

  // ---------------------------------------------------------- purchase orders

  /** Purchase orders, newest first (getPurchaseOrders). */
  async listPurchaseOrders() {
    const pos = await this.prisma.purchaseOrder.findMany({
      orderBy: { createdAt: 'desc' },
      include: PO_INCLUDE,
    });
    return pos.map((po) => this.mapPurchaseOrder(po));
  }

  async getPurchaseOrder(id: string) {
    const po = await this.prisma.purchaseOrder.findUnique({
      where: { id },
      include: PO_INCLUDE,
    });
    if (!po) throw new NotFoundException(`Unknown purchase order ${id}.`);
    return this.mapPurchaseOrder(po);
  }

  /** createPurchaseOrder: starts DRAFT, line prices locked in centavos. */
  async createPurchaseOrder(
    actor: AuthenticatedUser,
    dto: CreatePurchaseOrderDto,
  ) {
    const supplier = await this.prisma.supplier.findUnique({
      where: { id: dto.supplierId },
    });
    if (!supplier) return { ok: false as const, error: 'Choose a supplier.' };
    if (supplier.active === false) {
      return {
        ok: false as const,
        error: `${supplier.name} is deactivated — reactivate the supplier before ordering.`,
      };
    }
    const lines: { productId: string; qty: number; unitPriceCentavos: number }[] =
      [];
    for (const line of dto.lines) {
      const product = await this.prisma.product.findUnique({
        where: { id: line.productId },
      });
      if (!product) {
        return {
          ok: false as const,
          error: 'One of the lines has an unknown product.',
        };
      }
      if (!Number.isInteger(line.qty) || line.qty <= 0) {
        return {
          ok: false as const,
          error: 'Line quantities must be at least 1.',
        };
      }
      const unitPriceCentavos = pesosToCentavos(line.unitPrice);
      if (unitPriceCentavos === null || unitPriceCentavos < 0) {
        return { ok: false as const, error: 'Enter a valid unit price.' };
      }
      lines.push({ productId: line.productId, qty: line.qty, unitPriceCentavos });
    }
    if (lines.length === 0) {
      return { ok: false as const, error: 'Add at least one line item.' };
    }
    const po = await this.prisma.$transaction(async (tx) => {
      const created = await tx.purchaseOrder.create({
        data: {
          supplierId: dto.supplierId,
          status: 'DRAFT',
          lines: { create: lines },
        },
        include: PO_INCLUDE,
      });
      await this.audit.record(
        {
          actorId: actor.id,
          actorName: actor.name,
          action: 'Created purchase order',
          target: created.id,
          detail: `Draft PO to ${supplier.name} created by ${actor.name}.`,
        },
        tx,
      );
      return created;
    });
    return { ok: true as const, po: this.mapPurchaseOrder(po) };
  }

  async sendPurchaseOrder(actor: AuthenticatedUser, id: string) {
    const po = await this.findPurchaseOrder(id);
    if (!po) {
      return { ok: false as const, error: `Unknown purchase order ${id}.` };
    }
    if (po.status !== 'DRAFT') {
      return { ok: false as const, error: 'Only draft orders can be sent.' };
    }
    const updated = await this.setPoStatus(actor, id, 'SENT', 'Sent purchase order');
    return { ok: true as const, po: updated };
  }

  async unsendPurchaseOrder(actor: AuthenticatedUser, id: string) {
    const po = await this.findPurchaseOrder(id);
    if (!po) {
      return { ok: false as const, error: `Unknown purchase order ${id}.` };
    }
    if (po.status !== 'SENT') {
      return { ok: false as const, error: 'That order is no longer sent.' };
    }
    const updated = await this.setPoStatus(
      actor,
      id,
      'DRAFT',
      'Unsent purchase order',
    );
    return { ok: true as const, po: updated };
  }

  /** markPurchaseOrderReceived: line quantities added to stock, atomically.
   *  All products are validated before any stock moves (the seed store
   *  could half-apply; the transaction cannot). */
  async markPurchaseOrderReceived(actor: AuthenticatedUser, id: string) {
    const po = await this.findPurchaseOrder(id);
    if (!po) {
      return { ok: false as const, error: `Unknown purchase order ${id}.` };
    }
    if (po.status !== 'SENT') {
      return {
        ok: false as const,
        error: 'Only sent orders can be marked received.',
      };
    }
    return this.applyReceipt(actor, po, 1);
  }

  /** unmarkPurchaseOrderReceived: quantities subtracted, floored at 0. */
  async unmarkPurchaseOrderReceived(actor: AuthenticatedUser, id: string) {
    const po = await this.findPurchaseOrder(id);
    if (!po) {
      return { ok: false as const, error: `Unknown purchase order ${id}.` };
    }
    if (po.status !== 'RECEIVED') {
      return {
        ok: false as const,
        error: 'That order is not marked received.',
      };
    }
    return this.applyReceipt(actor, po, -1);
  }

  /** deletePurchaseOrder: drafts only, returns the snapshot for restore. */
  async deletePurchaseOrder(actor: AuthenticatedUser, id: string) {
    const po = await this.findPurchaseOrder(id);
    if (!po) {
      return { ok: false as const, error: `Unknown purchase order ${id}.` };
    }
    if (po.status === 'SENT') {
      return {
        ok: false as const,
        error: 'That order was already sent — unsend it before deleting.',
      };
    }
    if (po.status === 'RECEIVED') {
      return {
        ok: false as const,
        error: 'That order was already received — undo the receipt before deleting.',
      };
    }
    const snapshot = this.mapPurchaseOrder(po);
    await this.prisma.$transaction(async (tx) => {
      await tx.purchaseOrderLine.deleteMany({
        where: { purchaseOrderId: id },
      });
      await tx.purchaseOrder.delete({ where: { id } });
      await this.audit.record(
        {
          actorId: actor.id,
          actorName: actor.name,
          action: 'Deleted purchase order',
          target: id,
          detail: `Draft PO deleted by ${actor.name}.`,
        },
        tx,
      );
    });
    return { ok: true as const, po: snapshot };
  }

  /** restorePurchaseOrder: re-insert a deleted draft snapshot. */
  async restorePurchaseOrder(
    actor: AuthenticatedUser,
    dto: RestorePurchaseOrderDto,
  ) {
    const existing = await this.prisma.purchaseOrder.findUnique({
      where: { id: dto.id },
    });
    if (existing) {
      return {
        ok: false as const,
        error: 'That purchase order is already there.',
      };
    }
    if (dto.status && dto.status !== 'DRAFT') {
      return {
        ok: false as const,
        error: 'Only draft purchase orders can be restored.',
      };
    }
    const supplier = await this.prisma.supplier.findUnique({
      where: { id: dto.supplierId },
    });
    if (!supplier) return { ok: false as const, error: 'Choose a supplier.' };
    if (supplier.active === false) {
      return {
        ok: false as const,
        error: `${supplier.name} is deactivated — reactivate the supplier before ordering.`,
      };
    }
    const lines: { productId: string; qty: number; unitPriceCentavos: number }[] =
      [];
    for (const line of dto.lines) {
      const product = await this.prisma.product.findUnique({
        where: { id: line.productId },
      });
      if (!product) {
        return {
          ok: false as const,
          error: 'One of the lines has an unknown product.',
        };
      }
      if (!Number.isInteger(line.qty) || line.qty <= 0) {
        return {
          ok: false as const,
          error: 'Line quantities must be at least 1.',
        };
      }
      const unitPriceCentavos =
        line.unitPriceCentavos ??
        (line.unitPrice !== undefined
          ? pesosToCentavos(line.unitPrice)
          : null);
      if (unitPriceCentavos === null || unitPriceCentavos < 0) {
        return { ok: false as const, error: 'Enter a valid unit price.' };
      }
      lines.push({ productId: line.productId, qty: line.qty, unitPriceCentavos });
    }
    const po = await this.prisma.$transaction(async (tx) => {
      const created = await tx.purchaseOrder.create({
        data: {
          id: dto.id,
          supplierId: dto.supplierId,
          status: 'DRAFT',
          lines: { create: lines },
        },
        include: PO_INCLUDE,
      });
      await this.audit.record(
        {
          actorId: actor.id,
          actorName: actor.name,
          action: 'Restored purchase order',
          target: created.id,
          detail: `Draft PO restored by ${actor.name}.`,
        },
        tx,
      );
      return created;
    });
    return { ok: true as const, po: this.mapPurchaseOrder(po) };
  }

  // ---------------------------------------------------------------- helpers

  private async assertSignoff(actor: AuthenticatedUser): Promise<void> {
    await assertCapability(this.prisma, actor, 'inventorySignoff', 'Only a vet or admin can sign off a restricted product.');
  }

  private async findPurchaseOrder(id: string) {
    return this.prisma.purchaseOrder.findUnique({
      where: { id },
      include: PO_INCLUDE,
    });
  }

  private async setPoStatus(
    actor: AuthenticatedUser,
    id: string,
    status: 'DRAFT' | 'SENT',
    action: string,
  ) {
    const updated = await this.prisma.purchaseOrder.update({
      where: { id },
      data: { status },
      include: PO_INCLUDE,
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action,
      target: id,
      detail: `PO ${id} ${status === 'SENT' ? 'sent to supplier' : 'returned to draft'} by ${actor.name}.`,
    });
    return this.mapPurchaseOrder(updated);
  }

  /** Shared receive (+1) / unreceive (-1) stock application. */
  private async applyReceipt(
    actor: AuthenticatedUser,
    po: PurchaseOrderRow,
    direction: 1 | -1,
  ) {
    const products = await this.prisma.product.findMany({
      where: { id: { in: po.lines.map((l) => l.productId) } },
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    for (const line of po.lines) {
      if (!byId.has(line.productId)) {
        return {
          ok: false as const,
          error: `Unknown product ${line.productId} on this order.`,
        };
      }
    }
    const result = await this.prisma.$transaction(async (tx) => {
      const touched: Product[] = [];
      for (const line of po.lines) {
        const product = byId.get(line.productId) as Product;
        const stock =
          direction === 1
            ? product.stock + line.qty
            : Math.max(0, product.stock - line.qty);
        touched.push(
          await tx.product.update({
            where: { id: product.id },
            data: { stock },
          }),
        );
        await this.notifications.checkStockCrossing(
          {
            productId: product.id, productName: product.name,
            prev: product.stock, next: stock, actorId: actor.id,
          },
          tx,
        );
        // Keep the in-memory copy current for duplicate lines.
        product.stock = stock;
      }
      const updated = await tx.purchaseOrder.update({
        where: { id: po.id },
        data: { status: direction === 1 ? 'RECEIVED' : 'SENT' },
        include: PO_INCLUDE,
      });
      await this.audit.record(
        {
          actorId: actor.id,
          actorName: actor.name,
          action:
            direction === 1
              ? 'Received purchase order'
              : 'Undid purchase order receipt',
          target: po.id,
          detail:
            direction === 1
              ? `PO ${po.id} received — stock updated by ${actor.name}.`
              : `PO ${po.id} receipt undone by ${actor.name}; stock subtracted.`,
        },
        tx,
      );
      return { po: updated, products: touched };
    });
    return {
      ok: true as const,
      po: this.mapPurchaseOrder(result.po),
      products: result.products.map((p) => this.mapProduct(p)),
    };
  }

  private mapBatch(batch: ProductBatch & { product?: { id: string; name: string } }) {
    return {
      ...batch,
      daysUntilExpiry: daysUntilExpiry(batch.expiry),
      expiryStatus: batchExpiryStatus(batch.expiry),
    };
  }

  private mapProduct(product: ProductRow) {
    const { batches, ...rest } = product;
    return {
      ...rest,
      price: centavosToPesos(product.priceCentavos),
      signoff:
        product.signoffById && product.signoffAt
          ? { by: product.signoffById, at: product.signoffAt }
          : null,
      lowStock: product.stock > 0 && product.stock <= LOW_STOCK_AT,
      outOfStock: product.stock === 0,
      ...(batches ? { batches: batches.map((b) => this.mapBatch(b)) } : {}),
    };
  }

  private mapSupplier(supplier: SupplierRow) {
    const { products, ...rest } = supplier;
    return {
      ...rest,
      productIds: (products ?? []).map((p) => p.productId),
    };
  }

  private mapPurchaseOrder(po: PurchaseOrderRow) {
    const totalCentavos = po.lines.reduce(
      (sum, l) => sum + l.qty * l.unitPriceCentavos,
      0,
    );
    return {
      ...po,
      lines: po.lines.map((l) => ({
        ...l,
        unitPrice: centavosToPesos(l.unitPriceCentavos),
      })),
      totalCentavos,
      total: centavosToPesos(totalCentavos),
    };
  }
}
