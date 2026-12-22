import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { assertCapability } from '../access/capabilities';
import type { Invoice, PaymentMethod } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { PrismaService } from '../prisma/prisma.service';
import { centavosToPesos, wholePesosToCentavos } from './money';

const PAYMENT_METHODS: Record<string, PaymentMethod> = {
  cash: 'CASH',
  card: 'CARD',
  gcash: 'GCASH',
  CASH: 'CASH',
  CARD: 'CARD',
  GCASH: 'GCASH',
};

/**
 * Billing — parity with the frontend markInvoicePaid / unmarkInvoicePaid /
 * closeDay / reopenDay actions and getInvoices / getRefunds / getDayClose /
 * outstandingTotal / collectedTotal / paymentSplit reads. The billing
 * capability is Admin/Doctor only (lib/access.ts), enforced here and by
 * the route guard.
 *
 * Invoice.amount stays whole pesos (module 2); responses add
 * amountCentavos. Stored status is returned as-is plus effectiveStatus:
 * an unpaid invoice past its dueAt derives OVERDUE at read time (the
 * seed froze this; the API derives it). Day close locks nothing in the
 * frontend — it is a reconciliation marker — so neither does the API;
 * close returns the derived summary totals alongside the marker.
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Invoices: open (unpaid/overdue) by due date, then paid newest. */
  async listInvoices(actor: AuthenticatedUser) {
    await this.assertBilling(actor);
    const invoices = await this.prisma.invoice.findMany();
    return this.sortInvoices(invoices).map((i) => this.mapInvoice(i));
  }

  async getInvoice(actor: AuthenticatedUser, id: string) {
    await this.assertBilling(actor);
    return this.mapInvoice(await this.mustFindInvoice(id));
  }

  /** markInvoicePaid: validation failures keep { ok: false, error }. */
  async markInvoicePaid(
    actor: AuthenticatedUser,
    id: string,
    methodInput?: string,
  ) {
    await this.assertBilling(actor);
    const method = PAYMENT_METHODS[methodInput ?? 'cash'];
    if (!method) return { ok: false as const, error: 'Pick a payment method.' };
    const invoice = await this.mustFindInvoice(id);
    if (invoice.status === 'PAID') {
      return { ok: false as const, error: 'That invoice is already paid.' };
    }
    const updated = await this.prisma.invoice.update({
      where: { id },
      data: { status: 'PAID', paidAt: new Date(), method },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Marked invoice paid',
      target: id,
      detail: `Invoice ${id} marked paid (${method.toLowerCase()}) by ${actor.name}.`,
    });
    return { ok: true as const, invoice: this.mapInvoice(updated) };
  }

  /** unmarkInvoicePaid: back to UNPAID (effectiveStatus may re-derive
   *  OVERDUE at read time if the due date has passed). */
  async unmarkInvoicePaid(actor: AuthenticatedUser, id: string) {
    await this.assertBilling(actor);
    const invoice = await this.mustFindInvoice(id);
    if (invoice.status !== 'PAID') {
      throw new BadRequestException('That invoice is not paid.');
    }
    const updated = await this.prisma.invoice.update({
      where: { id },
      data: { status: 'UNPAID', paidAt: null, method: null },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Unmarked invoice paid',
      target: id,
      detail: `Invoice ${id} returned to unpaid by ${actor.name}.`,
    });
    return this.mapInvoice(updated);
  }

  /** Refund history, newest first (frontend getRefunds). */
  async listRefunds(actor: AuthenticatedUser) {
    await this.assertBilling(actor);
    const refunds = await this.prisma.refund.findMany({
      orderBy: { at: 'desc' },
    });
    return refunds.map((r) => ({
      ...r,
      amount: centavosToPesos(r.amountCentavos),
    }));
  }

  /**
   * Derived billing totals (frontend outstandingTotal / collectedTotal /
   * paymentSplit over all invoices), in pesos and centavos, plus refund
   * total and the day-close marker.
   */
  async summary(actor: AuthenticatedUser) {
    await this.assertBilling(actor);
    const [invoices, refunds, dayClose] = await Promise.all([
      this.prisma.invoice.findMany(),
      this.prisma.refund.findMany(),
      this.prisma.dayClose.findUnique({ where: { id: 'current' } }),
    ]);
    const outstanding = invoices
      .filter((i) => i.status !== 'PAID')
      .reduce((sum, i) => sum + i.amount, 0);
    const collected = invoices
      .filter((i) => i.status === 'PAID')
      .reduce((sum, i) => sum + i.amount, 0);
    const split = { cash: 0, card: 0, gcash: 0 };
    for (const invoice of invoices) {
      if (invoice.status === 'PAID' && invoice.method) {
        split[invoice.method.toLowerCase() as keyof typeof split] +=
          invoice.amount;
      }
    }
    const refundsCentavos = refunds.reduce(
      (sum, r) => sum + r.amountCentavos,
      0,
    );
    return {
      outstanding,
      outstandingCentavos: wholePesosToCentavos(outstanding),
      collected,
      collectedCentavos: wholePesosToCentavos(collected),
      paymentSplit: split,
      paymentSplitCentavos: {
        cash: wholePesosToCentavos(split.cash),
        card: wholePesosToCentavos(split.card),
        gcash: wholePesosToCentavos(split.gcash),
      },
      refundsTotal: centavosToPesos(refundsCentavos),
      refundsTotalCentavos: refundsCentavos,
      invoiceCount: invoices.length,
      openInvoiceCount: invoices.filter((i) => i.status !== 'PAID').length,
      dayClose,
    };
  }

  /**
   * Promo codes for the billing page (display/copy only — no redemption
   * exists in the frontend, so none is implemented here). Active only,
   * catalog order. Billing capability, like the rest of this service.
   */
  async listPromoCodes(actor: AuthenticatedUser) {
    await this.assertBilling(actor);
    return this.prisma.promoCode.findMany({
      where: { active: true },
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
      select: {
        id: true, code: true, label: true, detail: true,
        active: true, sortOrder: true,
      },
    });
  }

  async getDayClose(actor: AuthenticatedUser) {
    await this.assertBilling(actor);
    return this.prisma.dayClose.findUnique({ where: { id: 'current' } });
  }

  /** closeDay: singleton marker; already-closed returns { ok: false }. */
  async closeDay(actor: AuthenticatedUser) {
    await this.assertBilling(actor);
    const existing = await this.prisma.dayClose.findUnique({
      where: { id: 'current' },
    });
    if (existing) {
      return { ok: false as const, error: 'The day is already closed.' };
    }
    const dayClose = await this.prisma.$transaction(async (tx) => {
      const created = await tx.dayClose.create({
        data: { id: 'current', by: actor.name },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          actorName: actor.name,
          action: 'Closed the day',
          target: 'Billing',
          detail: `Day closed by ${actor.name}.`,
        },
        tx,
      );
      return created;
    });
    return {
      ok: true as const,
      dayClose,
      summary: await this.summary(actor),
    };
  }

  /** reopenDay: the undo of closeDay. */
  async reopenDay(actor: AuthenticatedUser) {
    await this.assertBilling(actor);
    const existing = await this.prisma.dayClose.findUnique({
      where: { id: 'current' },
    });
    if (!existing) {
      return { ok: false as const, error: 'The day is not closed.' };
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.dayClose.delete({ where: { id: 'current' } });
      await this.audit.record(
        {
          actorId: actor.id,
          actorName: actor.name,
          action: 'Reopened the day',
          target: 'Billing',
          detail: `Day reopened by ${actor.name}.`,
        },
        tx,
      );
    });
    return { ok: true as const };
  }

  // ---------------------------------------------------------------- helpers

  private async assertBilling(actor: AuthenticatedUser): Promise<void> {
    await assertCapability(this.prisma, actor, 'billing', 'Billing is for the admin and doctor roles.');
  }

  private async mustFindInvoice(id: string): Promise<Invoice> {
    const invoice = await this.prisma.invoice.findUnique({ where: { id } });
    if (!invoice) throw new NotFoundException(`Unknown invoice ${id}`);
    return invoice;
  }

  private sortInvoices(invoices: Invoice[]): Invoice[] {
    const open = invoices
      .filter((i) => i.status !== 'PAID')
      .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
    const paid = invoices
      .filter((i) => i.status === 'PAID')
      .sort(
        (a, b) =>
          (b.paidAt?.getTime() ?? 0) - (a.paidAt?.getTime() ?? 0),
      );
    return [...open, ...paid];
  }

  private mapInvoice(invoice: Invoice) {
    const isOverdue =
      invoice.status !== 'PAID' && invoice.dueAt.getTime() < Date.now();
    return {
      ...invoice,
      amountCentavos: wholePesosToCentavos(invoice.amount),
      effectiveStatus: isOverdue ? 'OVERDUE' : invoice.status,
      isOverdue,
    };
  }
}
