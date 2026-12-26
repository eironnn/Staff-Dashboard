import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { assertCapability } from '../access/capabilities';
import type { Order, OrderLine, OrderStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import {
  NotificationsService, type NotificationDb,
} from '../comms/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { randomInt } from 'crypto';
import {
  claimPromo, recordRedemption, releasePromo,
} from '../services/promo';
import { centavosToPesos } from './money';
import type { CreateOrderDto } from './dto';

/** Frontend ORDER_FLOW: the only advance path. PENDING_PAYMENT and
 *  CANCELLED sit outside it and cannot advance/step back. */
const ORDER_FLOW: readonly OrderStatus[] = [
  'PAID',
  'PREPARING',
  'READY_FOR_PICKUP',
  'PICKED_UP',
];

export interface StockAdjustment {
  productId: string;
  name: string;
  qty: number;
}

type OrderRow = Order & { lines: OrderLine[] };

/** Structural transaction-client shape for the stock helpers. */
interface StockTx {
  product: {
    findUnique: (args: {
      where: { id: string };
    }) => Promise<{ id: string; name: string; stock: number } | null>;
    update: (args: {
      where: { id: string };
      data: { stock: number };
    }) => Promise<unknown>;
  };
}

const ORDER_INCLUDE = { lines: true } as const;

/** Payable total: stored applied total when present (Slice C promo),
 *  else line subtotal minus any stored discount. */
export function payableCentavos(order: {
  lines: { qty: number; unitPriceCentavos: number }[];
  discountCentavos?: number | null;
  totalCentavos?: number | null;
}): number {
  if (typeof order.totalCentavos === 'number') return order.totalCentavos;
  const subtotal = order.lines.reduce(
    (sum, l) => sum + l.qty * l.unitPriceCentavos, 0,
  );
  return Math.max(0, subtotal - (order.discountCentavos ?? 0));
}

/** Payment method allowlist: frontend label keyed by accepted input. */
const PAYMENT_METHOD_LABEL: Record<string, string> = {
  cash: 'Cash',
  card: 'Card',
  gcash: 'GCash',
  CASH: 'Cash',
  CARD: 'Card',
  GCASH: 'GCash',
  Cash: 'Cash',
  Card: 'Card',
  GCash: 'GCash',
};

/**
 * Orders — parity with the frontend advanceOrder / stepBackOrder /
 * verifyPickupCode / undoPickupOrder / cancelOrder / undoCancelOrder
 * actions. ordersAdvance is all-role; cancel/refund is Admin only
 * (ordersCancelRefund, lib/access.ts), enforced here and by route guard.
 *
 * Stock deducts only at pickup (advance into PICKED_UP or pickup-code
 * verification), floored at 0, unknown products skipped and reported.
 * Undo-pickup and picked-up-cancel restock the full line quantities
 * (frontend asymmetry preserved: a clamped deduction still restocks in
 * full). Every multi-row change runs in one $transaction with its audit
 * entry. Pre-pickup / pre-cancel snapshots persist on the order row.
 */
@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Orders, newest placed first (frontend getOrders). */
  async list() {
    const orders = await this.prisma.order.findMany({
      orderBy: { placedAt: 'desc' },
      include: ORDER_INCLUDE,
    });
    return orders.map((o) => this.mapOrder(o));
  }

  async get(id: string) {
    return this.mapOrder(await this.mustFind(id));
  }

  /**
   * Create a pickup order at the counter. ordersAdvance (all roles,
   * override-denial respected). Prices lock from the product rows in
   * centavos; client-sent totals never reach here (DTO whitelist).
   * Stock is checked but NOT deducted — deduction stays at pickup, so
   * an unpaid/cancelled order never moves inventory. Restricted
   * products need a vet sign-off on file before they can be sold.
   * Duplicate product lines merge before the stock check.
   */
  async create(actor: AuthenticatedUser, dto: CreateOrderDto) {
    await assertCapability(
      this.prisma, actor, 'ordersAdvance',
      'Orders are not available for your role.',
    );
    if (!dto.lines?.length) {
      throw new BadRequestException('Add at least one product to the order.');
    }
    let client: { id: string; name: string } | null = null;
    if (dto.clientId) {
      client = await this.prisma.client.findUnique({
        where: { id: dto.clientId },
        select: { id: true, name: true },
      });
      if (!client) {
        throw new NotFoundException(`Unknown client ${dto.clientId}.`);
      }
    }
    const merged = new Map<string, number>();
    for (const line of dto.lines) {
      if (!Number.isInteger(line.qty) || line.qty < 1 || line.qty > 1000) {
        throw new BadRequestException(
          'Quantities must be whole numbers between 1 and 1000.',
        );
      }
      merged.set(line.productId, (merged.get(line.productId) ?? 0) + line.qty);
    }
    const lines: { productId: string; qty: number; unitPriceCentavos: number }[] = [];
    for (const [productId, qty] of merged) {
      const product = await this.prisma.product.findUnique({
        where: { id: productId },
      });
      if (!product) {
        throw new NotFoundException(`Unknown product ${productId}.`);
      }
      if (product.restricted && !product.signoffById) {
        throw new BadRequestException(
          `${product.name} is restricted and needs a vet sign-off in Inventory before it can be sold.`,
        );
      }
      if (qty > product.stock) {
        throw new BadRequestException(
          `Only ${product.stock} × ${product.name} in stock.`,
        );
      }
      lines.push({ productId, qty, unitPriceCentavos: product.priceCentavos });
    }
    const pickupCode = await this.newPickupCode();
    const subtotalCentavos = lines.reduce(
      (sum, l) => sum + l.qty * l.unitPriceCentavos, 0,
    );
    const order = await this.prisma.$transaction(async (tx) => {
      // Promo claim inside the creation transaction (race-safe limit;
      // invalid/used-up code rejects the whole order). Exact centavo
      // discount — orders are not whole-peso constrained.
      const claim = await claimPromo(tx, {
        code: dto.promoCode,
        totalCentavos: subtotalCentavos,
      });
      const created = await tx.order.create({
        data: {
          status: 'PENDING_PAYMENT',
          pickupCode,
          method: 'Cash',
          clientId: client?.id ?? null,
          clientName: client?.name ?? null,
          promoCode: claim?.code ?? null,
          discountCentavos: claim?.discountCentavos ?? 0,
          totalCentavos: claim
            ? claim.totalAfterCentavos
            : subtotalCentavos,
          lines: { create: lines },
        },
        include: ORDER_INCLUDE,
      });
      if (claim) {
        await recordRedemption(tx, claim, {
          orderId: created.id,
          clientId: client?.id ?? null,
        });
      }
      await this.audit.record(
        {
          actorId: actor.id,
          actorName: actor.name,
          action: 'Created order',
          target: created.id,
          detail:
            `Order ${created.id} (${pickupCode}) created by ${actor.name}` +
            `${client ? ` for ${client.name}` : ''}; awaiting payment.` +
            (claim
              ? ` Promo ${claim.code} redeemed: ${claim.discountCentavos} centavos off, payable ${claim.totalAfterCentavos} centavos.`
              : ''),
        },
        tx,
      );
      await this.notifications.emit(
        {
          kind: 'ORDER',
          title: `Order ${pickupCode} awaiting payment`,
          body:
            `Order ${created.id} was created by ${actor.name}` +
            `${client ? ` for ${client.name}` : ''} and is awaiting payment.`,
          href: '/orders',
          actorId: actor.id,
          sourceRef: `order:${created.id}`,
          event: 'order-awaiting-payment',
          dedupeKey: `order:${created.id}:awaiting-payment`,
        },
        tx,
      );
      return created;
    });
    return { order: this.mapOrder(order as OrderRow) };
  }

  /**
   * Record payment: PENDING_PAYMENT -> PAID with an allowlisted
   * method. Amount is the server-derived order total — the client
   * sends only the method. No stock movement (pickup deducts).
   */
  async recordPayment(actor: AuthenticatedUser, id: string, methodInput: string) {
    await assertCapability(
      this.prisma, actor, 'ordersAdvance',
      'Orders are not available for your role.',
    );
    const method = PAYMENT_METHOD_LABEL[methodInput ?? ''];
    if (!method) throw new BadRequestException('Pick a payment method.');
    const order = await this.mustFind(id);
    if (order.status !== 'PENDING_PAYMENT') {
      throw new BadRequestException(
        `Order ${id} cannot take payment from ${order.status}`,
      );
    }
    const totalCentavos = payableCentavos(order);
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.order.update({
        where: { id },
        data: { status: 'PAID', method, paidAt: new Date() },
        include: ORDER_INCLUDE,
      });
      await this.audit.record(
        {
          actorId: actor.id,
          actorName: actor.name,
          action: 'Recorded order payment',
          target: id,
          detail:
            `Order ${id} paid via ${method} ` +
            `(${centavosToPesos(totalCentavos)} pesos) by ${actor.name}.`,
        },
        tx,
      );
      await this.notifications.retract(
        { dedupeKey: `order:${id}:awaiting-payment` }, tx,
      );
      await this.notifications.emit(
        {
          kind: 'ORDER',
          title: `Order ${order.pickupCode} paid`,
          body: `Order ${id} was paid via ${method}; recorded by ${actor.name}.`,
          href: '/orders',
          actorId: actor.id,
          sourceRef: `order:${id}`,
          event: 'order-paid',
          dedupeKey: `order:${id}:paid`,
        },
        tx,
      );
      return row;
    });
    return { order: this.mapOrder(updated as OrderRow) };
  }

  /** Undo a recorded payment: PAID (with paidAt) -> PENDING_PAYMENT. */
  async unrecordPayment(actor: AuthenticatedUser, id: string) {
    await assertCapability(
      this.prisma, actor, 'ordersAdvance',
      'Orders are not available for your role.',
    );
    const order = await this.mustFind(id);
    if (order.status !== 'PAID' || !order.paidAt) {
      throw new BadRequestException(
        `Order ${id} has no recorded payment to undo.`,
      );
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.order.update({
        where: { id },
        data: { status: 'PENDING_PAYMENT', paidAt: null },
        include: ORDER_INCLUDE,
      });
      await this.audit.record(
        {
          actorId: actor.id,
          actorName: actor.name,
          action: 'Undid order payment',
          target: id,
          detail: `Order ${id} returned to awaiting payment by ${actor.name}.`,
        },
        tx,
      );
      await this.notifications.retract({ dedupeKey: `order:${id}:paid` }, tx);
      await this.notifications.emit(
        {
          kind: 'ORDER',
          title: `Order ${order.pickupCode} awaiting payment`,
          body: `Order ${id} payment was undone by ${actor.name}; awaiting payment again.`,
          href: '/orders',
          actorId: actor.id,
          sourceRef: `order:${id}`,
          event: 'order-awaiting-payment',
          dedupeKey: `order:${id}:awaiting-payment`,
        },
        tx,
      );
      return row;
    });
    return { order: this.mapOrder(updated as OrderRow) };
  }

  /**
   * Delete an unpaid order — the Undo path of create. Paid or further
   * orders go through cancel/refund (Admin) instead.
   */
  async deleteOrder(actor: AuthenticatedUser, id: string) {
    await assertCapability(
      this.prisma, actor, 'ordersAdvance',
      'Orders are not available for your role.',
    );
    const order = await this.mustFind(id);
    if (order.status !== 'PENDING_PAYMENT') {
      throw new BadRequestException(
        `Order ${id} cannot be deleted from ${order.status}; cancel it instead.`,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      // Undo of create releases any promo use back to the code.
      const released = await releasePromo(tx, { orderId: id });
      await tx.order.delete({ where: { id } });
      await this.audit.record(
        {
          actorId: actor.id,
          actorName: actor.name,
          action: 'Deleted order',
          target: id,
          detail:
            `Unpaid order ${id} deleted by ${actor.name} (undo of create).` +
            (released && order.promoCode
              ? ` Promo ${order.promoCode} use released.`
              : ''),
        },
        tx,
      );
      await this.notifications.retract(
        { dedupeKey: `order:${id}:awaiting-payment` }, tx,
      );
    });
    return { ok: true as const, id };
  }

  /** PC-XXXX pickup code, unique among open orders. */
  private async newPickupCode(): Promise<string> {
    for (let attempt = 0; attempt < 20; attempt++) {
      const code = `PC-${String(randomInt(0, 10000)).padStart(4, '0')}`;
      const clash = await this.prisma.order.findFirst({
        where: {
          pickupCode: code,
          status: { notIn: ['PICKED_UP', 'CANCELLED'] },
        },
        select: { id: true },
      });
      if (!clash) return code;
    }
    throw new BadRequestException(
      'Could not assign a pickup code — try again.',
    );
  }

  /** advanceOrder: PAID -> PREPARING -> READY_FOR_PICKUP -> PICKED_UP. */
  async advance(actor: AuthenticatedUser, id: string) {
    const order = await this.mustFind(id);
    const i = ORDER_FLOW.indexOf(order.status);
    if (i < 0 || i >= ORDER_FLOW.length - 1) {
      throw new BadRequestException(
        `Order ${id} cannot advance from ${order.status}`,
      );
    }
    const next = ORDER_FLOW[i + 1];
    if (next !== 'PICKED_UP') {
      const updated = await this.prisma.order.update({
        where: { id },
        data: { status: next },
        include: ORDER_INCLUDE,
      });
      await this.audit.record({
        actorId: actor.id,
        actorName: actor.name,
        action: 'Advanced order',
        target: id,
        detail: `Order ${id} advanced to ${next} by ${actor.name}.`,
      });
      if (next === 'READY_FOR_PICKUP') {
        await this.notifications.retractSafe({
          dedupeKey: `order:${id}:preparing`,
        });
      }
      await this.notifyOrderStatus(
        actor, order, next as 'PREPARING' | 'READY_FOR_PICKUP',
      );
      return { order: this.mapOrder(updated), deducted: [], skipped: [] };
    }
    return this.completePickup(actor, order, 'Advanced order');
  }

  /** stepBackOrder: one step back; picked-up orders must undo pickup. */
  async stepBack(actor: AuthenticatedUser, id: string) {
    const order = await this.mustFind(id);
    const i = ORDER_FLOW.indexOf(order.status);
    if (i <= 0) {
      throw new BadRequestException(
        `Order ${id} cannot step back from ${order.status}`,
      );
    }
    if (order.status === 'PICKED_UP') {
      throw new BadRequestException(
        'Use undoPickupOrder for a picked-up order so stock is restored.',
      );
    }
    const updated = await this.prisma.order.update({
      where: { id },
      data: { status: ORDER_FLOW[i - 1] },
      include: ORDER_INCLUDE,
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Stepped back order',
      target: id,
      detail: `Order ${id} stepped back to ${ORDER_FLOW[i - 1]} by ${actor.name}.`,
    });
    // Retract the status just left (stepping back from ready clears
    // the pickup-ready alert); stepping back into preparing
    // re-emits that state fresh.
    await this.notifications.retractSafe({
      dedupeKey: `order:${id}:${order.status === 'READY_FOR_PICKUP' ? 'ready' : 'preparing'}`,
    });
    if (ORDER_FLOW[i - 1] === 'PREPARING') {
      await this.notifyOrderStatus(actor, order, 'PREPARING');
    }
    return { order: this.mapOrder(updated) };
  }

  /** verifyPickupCode: right code completes handoff from any open status. */
  async verifyPickup(actor: AuthenticatedUser, id: string, code: string) {
    const order = await this.mustFind(id);
    if (order.status === 'PICKED_UP' || order.status === 'CANCELLED') {
      throw new BadRequestException(`Order ${id} is already ${order.status}`);
    }
    if (order.status === 'PENDING_PAYMENT') {
      throw new BadRequestException('Record payment before pickup.');
    }
    if (code.trim().toUpperCase() !== order.pickupCode.toUpperCase()) {
      throw new BadRequestException('That code does not match this order.');
    }
    return this.completePickup(actor, order, 'Verified order pickup');
  }

  /** undoPickupOrder: back to pre-pickup status, stock restored. */
  async undoPickup(actor: AuthenticatedUser, id: string) {
    const order = await this.mustFind(id);
    if (order.status !== 'PICKED_UP') {
      throw new BadRequestException(`Order ${id} is not picked up.`);
    }
    const result = await this.prisma.$transaction(async (tx) => {
      const deducted = await this.restock(tx, order.lines, actor.id);
      const updated = await tx.order.update({
        where: { id },
        data: {
          status: order.previousStatus ?? 'READY_FOR_PICKUP',
          previousStatus: null,
        },
        include: ORDER_INCLUDE,
      });
      await this.audit.record(
        {
          actorId: actor.id,
          actorName: actor.name,
          action: 'Undid order pickup',
          target: id,
          detail: `Order ${id} pickup undone by ${actor.name}; stock restored.`,
        },
        tx,
      );
      await this.notifications.retract(
        { dedupeKey: `order:${id}:picked-up` }, tx,
      );
      const restoredStatus = order.previousStatus ?? 'READY_FOR_PICKUP';
      if (
        restoredStatus === 'READY_FOR_PICKUP' ||
        restoredStatus === 'PREPARING'
      ) {
        await this.notifyOrderStatus(actor, order, restoredStatus, tx);
      }
      return { order: updated, deducted };
    });
    return { order: this.mapOrder(result.order), deducted: result.deducted };
  }

  /**
   * cancelOrder (Admin only): posts a refund for the order total.
   * A picked-up order is a return — items restock. A not-yet-picked-up
   * order was never deducted, so only the refund record is created.
   */
  async cancel(actor: AuthenticatedUser, id: string) {
    await this.assertCancelRefund(actor);
    const order = await this.mustFind(id);
    if (order.status === 'CANCELLED') {
      throw new BadRequestException(
        `Order ${id} cannot be cancelled from ${order.status}`,
      );
    }
    // Refund the amount actually payable (promo discount honored);
    // the promo use stays consumed on cancel.
    const amountCentavos = payableCentavos(order);
    const wasPickedUp = order.status === 'PICKED_UP';
    // An unpaid order was never charged, so cancelling it posts no
    // refund — only paid orders refund.
    const wasPaid = order.status !== 'PENDING_PAYMENT';
    const result = await this.prisma.$transaction(async (tx) => {
      const restocked = wasPickedUp
        ? (await this.restock(tx, order.lines, actor.id)).length > 0
        : false;
      const refund = wasPaid
        ? await tx.refund.create({
            data: {
              orderId: id,
              amountCentavos,
              reason: `Order ${id} cancelled and refunded`,
              by: actor.name,
            },
          })
        : null;
      const updated = await tx.order.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          cancelPreviousStatus: order.status,
          cancelRestocked: restocked,
          cancelRefundId: refund?.id ?? null,
        },
        include: ORDER_INCLUDE,
      });
      await this.audit.record(
        {
          actorId: actor.id,
          actorName: actor.name,
          action: 'Cancelled order',
          target: id,
          detail: wasPaid
            ? `Order ${id} cancelled and refunded by ${actor.name}${restocked ? '; items restocked' : ''}.`
            : `Unpaid order ${id} cancelled by ${actor.name}; no refund posted.`,
        },
        tx,
      );
      await this.notifications.retract(
        {
          sourceRef: `order:${id}`,
          events: [
            'order-preparing', 'order-ready',
            'order-picked-up', 'order-restored',
          ],
        },
        tx,
      );
      await this.notifications.emit(
        {
          kind: 'ORDER',
          title: `Order ${order.pickupCode} cancelled`,
          body: wasPaid
            ? `Order ${id} was cancelled and refunded by ${actor.name}.`
            : `Unpaid order ${id} was cancelled by ${actor.name}.`,
          href: '/orders',
          actorId: actor.id,
          sourceRef: `order:${id}`,
          event: 'order-cancelled',
          dedupeKey: `order:${id}:cancelled`,
        },
        tx,
      );
      return { refund, order: updated };
    });
    return {
      refund: result.refund
        ? {
            ...result.refund,
            amount: centavosToPesos(result.refund.amountCentavos),
          }
        : null,
      order: this.mapOrder(result.order),
    };
  }

  /**
   * undoCancelOrder (Admin only): pre-cancel status restored, refund
   * removed, restock reversed. Stale state (unknown / not cancelled,
   * e.g. a historical seed refund) returns { ok: false }, never throws.
   */
  async undoCancel(actor: AuthenticatedUser, id: string) {
    await this.assertCancelRefund(actor);
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: ORDER_INCLUDE,
    });
    if (!order) {
      return { ok: false as const, error: 'That order could not be found.' };
    }
    if (order.status !== 'CANCELLED') {
      return {
        ok: false as const,
        error: 'This refund cannot be undone — the order is not cancelled.',
      };
    }
    const prevStatus = order.cancelPreviousStatus ?? 'PAID';
    const refundId = order.cancelRefundId ?? undefined;
    const updated = await this.prisma.$transaction(async (tx) => {
      if (order.cancelRestocked) {
        await this.deduct(tx, order.lines, actor.id);
      }
      if (refundId) {
        const refund = await tx.refund.findUnique({
          where: { id: refundId },
        });
        if (refund) await tx.refund.delete({ where: { id: refundId } });
      }
      const restored = await tx.order.update({
        where: { id },
        data: {
          status: prevStatus,
          cancelPreviousStatus: null,
          cancelRestocked: false,
          cancelRefundId: null,
        },
        include: ORDER_INCLUDE,
      });
      await this.audit.record(
        {
          actorId: actor.id,
          actorName: actor.name,
          action: 'Undid order cancel',
          target: id,
          detail: `Order ${id} restored to ${prevStatus} by ${actor.name}; refund removed.`,
        },
        tx,
      );
      await this.notifications.retract(
        { dedupeKey: `order:${id}:cancelled` }, tx,
      );
      await this.notifications.emit(
        {
          kind: 'ORDER',
          title: `Order ${order.pickupCode} restored`,
          body:
            `Order ${id} is back to ${prevStatus.toLowerCase().replaceAll('_', ' ')} ` +
            `after ${actor.name} undid the cancellation.`,
          href: '/orders',
          actorId: actor.id,
          sourceRef: `order:${id}`,
          event: 'order-restored',
          dedupeKey: `order:${id}:restored`,
        },
        tx,
      );
      return restored;
    });
    return {
      ok: true as const,
      status: prevStatus,
      order: this.mapOrder(updated),
      refundId,
    };
  }

  // ---------------------------------------------------------------- helpers

  private async assertCancelRefund(actor: AuthenticatedUser): Promise<void> {
    await assertCapability(this.prisma, actor, 'ordersCancelRefund', 'Only the admin can cancel or refund an order.');
  }

  private async mustFind(id: string): Promise<OrderRow> {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: ORDER_INCLUDE,
    });
    if (!order) throw new NotFoundException(`Unknown order ${id}`);
    return order as OrderRow;
  }

  /** Shared pickup completion: deduct stock + PICKED_UP, atomically. */
  private async completePickup(
    actor: AuthenticatedUser,
    order: OrderRow,
    action: string,
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      const { deducted, skipped } = await this.deduct(tx, order.lines, actor.id);
      const updated = await tx.order.update({
        where: { id: order.id },
        data: { status: 'PICKED_UP', previousStatus: order.status },
        include: ORDER_INCLUDE,
      });
      await this.audit.record(
        {
          actorId: actor.id,
          actorName: actor.name,
          action,
          target: order.id,
          detail: `Order ${order.id} picked up; stock deducted by ${actor.name}.`,
        },
        tx,
      );
      await this.notifications.retract(
        {
          sourceRef: `order:${order.id}`,
          events: ['order-preparing', 'order-ready'],
        },
        tx,
      );
      await this.notifications.emit(
        {
          kind: 'ORDER',
          title: `Order ${order.pickupCode} picked up`,
          body: `Order ${order.id} was picked up; stock deducted by ${actor.name}.`,
          href: '/orders',
          actorId: actor.id,
          sourceRef: `order:${order.id}`,
          event: 'order-picked-up',
          dedupeKey: `order:${order.id}:picked-up`,
        },
        tx,
      );
      return { order: updated, deducted, skipped };
    });
    return {
      order: this.mapOrder(result.order),
      deducted: result.deducted,
      skipped: result.skipped,
    };
  }

  /** Deduct line quantities, floored at 0; unknown products skipped. */
  private async deduct(
    tx: StockTx,
    lines: OrderLine[],
    actorId: string,
  ): Promise<{ deducted: StockAdjustment[]; skipped: string[] }> {
    const deducted: StockAdjustment[] = [];
    const skipped: string[] = [];
    for (const line of lines) {
      const product = await tx.product.findUnique({
        where: { id: line.productId },
      });
      if (!product) {
        skipped.push(line.productId);
        continue;
      }
      const next = Math.max(0, product.stock - line.qty);
      await tx.product.update({
        where: { id: product.id },
        data: { stock: next },
      });
      await this.notifications.checkStockCrossing(
        {
          productId: product.id, productName: product.name,
          prev: product.stock, next, actorId,
        },
        tx as unknown as NotificationDb,
      );
      deducted.push({ productId: product.id, name: product.name, qty: line.qty });
    }
    return { deducted, skipped };
  }

  /** Add line quantities back (full qty, frontend parity). */
  private async restock(
    tx: StockTx,
    lines: OrderLine[],
    actorId: string,
  ): Promise<StockAdjustment[]> {
    const restocked: StockAdjustment[] = [];
    for (const line of lines) {
      const product = await tx.product.findUnique({
        where: { id: line.productId },
      });
      if (!product) continue;
      const next = product.stock + line.qty;
      await tx.product.update({
        where: { id: product.id },
        data: { stock: next },
      });
      await this.notifications.checkStockCrossing(
        {
          productId: product.id, productName: product.name,
          prev: product.stock, next, actorId,
        },
        tx as unknown as NotificationDb,
      );
      restocked.push({ productId: product.id, name: product.name, qty: line.qty });
    }
    return restocked;
  }

  /** Preparing / ready-for-pickup rows. Ready is gated by the clinic
   *  pickup-ready toggle; preparing is a plain order update. With a
   *  transaction client the emit joins the transaction (errors
   *  propagate); without one it is safe-after-commit. */
  private async notifyOrderStatus(
    actor: AuthenticatedUser,
    order: OrderRow,
    status: 'PREPARING' | 'READY_FOR_PICKUP',
    client?: NotificationDb,
  ): Promise<void> {
    const ready = status === 'READY_FOR_PICKUP';
    const input = {
      kind: 'ORDER' as const,
      title: ready
        ? `Order ${order.pickupCode} ready for pickup`
        : `Order ${order.pickupCode} being prepared`,
      body: ready
        ? `Order ${order.id} is ready — pickup code ${order.pickupCode}.`
        : `Order ${order.id} is being prepared by ${actor.name}.`,
      href: '/orders',
      actorId: actor.id,
      sourceRef: `order:${order.id}`,
      event: ready ? 'order-ready' : 'order-preparing',
      dedupeKey: `order:${order.id}:${ready ? 'ready' : 'preparing'}`,
      ...(ready ? { gate: 'pickupReady' as const } : {}),
    };
    if (client) await this.notifications.emit(input, client);
    else await this.notifications.emitSafe(input);
  }

  private mapOrder(order: OrderRow) {
    const subtotalCentavos = order.lines.reduce(
      (sum, l) => sum + l.qty * l.unitPriceCentavos,
      0,
    );
    const totalCentavos = payableCentavos(order);
    return {
      ...order,
      lines: order.lines.map((l) => ({
        ...l,
        unitPrice: centavosToPesos(l.unitPriceCentavos),
      })),
      subtotalCentavos,
      discountCentavos: order.discountCentavos ?? 0,
      totalCentavos,
      total: centavosToPesos(totalCentavos),
    };
  }
}
