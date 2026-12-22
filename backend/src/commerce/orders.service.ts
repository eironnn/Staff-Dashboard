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
import { centavosToPesos } from './money';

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
    const amountCentavos = order.lines.reduce(
      (sum, l) => sum + l.qty * l.unitPriceCentavos,
      0,
    );
    const wasPickedUp = order.status === 'PICKED_UP';
    const result = await this.prisma.$transaction(async (tx) => {
      const restocked = wasPickedUp
        ? (await this.restock(tx, order.lines, actor.id)).length > 0
        : false;
      const refund = await tx.refund.create({
        data: {
          orderId: id,
          amountCentavos,
          reason: `Order ${id} cancelled and refunded`,
          by: actor.name,
        },
      });
      const updated = await tx.order.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          cancelPreviousStatus: order.status,
          cancelRestocked: restocked,
          cancelRefundId: refund.id,
        },
        include: ORDER_INCLUDE,
      });
      await this.audit.record(
        {
          actorId: actor.id,
          actorName: actor.name,
          action: 'Cancelled order',
          target: id,
          detail: `Order ${id} cancelled and refunded by ${actor.name}${restocked ? '; items restocked' : ''}.`,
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
          body: `Order ${id} was cancelled and refunded by ${actor.name}.`,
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
      refund: {
        ...result.refund,
        amount: centavosToPesos(result.refund.amountCentavos),
      },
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
    const totalCentavos = order.lines.reduce(
      (sum, l) => sum + l.qty * l.unitPriceCentavos,
      0,
    );
    return {
      ...order,
      lines: order.lines.map((l) => ({
        ...l,
        unitPrice: centavosToPesos(l.unitPriceCentavos),
      })),
      totalCentavos,
      total: centavosToPesos(totalCentavos),
    };
  }
}
