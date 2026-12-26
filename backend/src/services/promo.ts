import {
  BadRequestException, ConflictException,
} from '@nestjs/common';
import type { Prisma, PromoCode } from '@prisma/client';

/**
 * Promo redemption (Slice C), shared by booking create and order
 * create. The discount is always computed server-side from the stored
 * total — clients send only the code.
 *
 * Race safety: a limited code's use is claimed with one conditional
 * decrement (remainingUses > 0) inside the creation transaction, so
 * concurrent redemptions serialize on the row and can never exceed
 * usageLimit; a failed creation rolls the claim back. Once-per-pet
 * codes are additionally guarded by a partial unique index on
 * PromoRedemption (migration SQL). Undoing the creation (delete of a
 * pending booking / unpaid order) releases the use; cancelling a paid
 * order keeps it consumed (the discount was honored).
 */

export interface PromoClaim {
  promo: PromoCode;
  code: string;
  discountCentavos: number;
  totalBeforeCentavos: number;
  totalAfterCentavos: number;
}

/**
 * Discount in integer centavos. PERCENT floors (never rounds up in the
 * customer's favor beyond the stated percent); FIXED caps at the
 * total. Booking totals are whole pesos, so wholePesos floors the
 * discount to a whole-peso multiple — price + discount = catalog
 * price exactly, invoice integrity preserved.
 */
export function computeDiscountCentavos(
  promo: Pick<PromoCode, 'discountType' | 'discountValue'>,
  totalCentavos: number,
  wholePesos = false,
): number {
  let discount =
    promo.discountType === 'PERCENT'
      ? Math.floor((totalCentavos * promo.discountValue) / 100)
      : Math.min(promo.discountValue, totalCentavos);
  discount = Math.max(0, Math.min(discount, totalCentavos));
  if (wholePesos) discount = Math.floor(discount / 100) * 100;
  return discount;
}

/**
 * Validate + claim one use of `code` inside the caller's transaction.
 * Returns null when no code was supplied (blank counts as none).
 * Throws with a customer-safe message for invalid/expired/used-up/
 * wrong-service/already-used-for-this-pet codes; the throw rolls back
 * the creation, so a bad code never creates a full-price record
 * silently.
 */
export async function claimPromo(
  tx: Prisma.TransactionClient,
  input: {
    code?: string | null;
    totalCentavos: number;
    wholePesos?: boolean;
    /** Catalog service being booked; undefined for orders. */
    serviceId?: string;
    petId?: string;
    now?: Date;
  },
): Promise<PromoClaim | null> {
  const code = (input.code ?? '').trim().toUpperCase();
  if (!code) return null;
  const promo = await tx.promoCode.findUnique({ where: { code } });
  if (!promo || !promo.active) {
    throw new BadRequestException("That promo code isn't valid.");
  }
  if (promo.expiresAt && promo.expiresAt.getTime() <= (input.now ?? new Date()).getTime()) {
    throw new BadRequestException('That promo code has expired.');
  }
  const saneValue =
    promo.discountType === 'PERCENT'
      ? promo.discountValue >= 1 && promo.discountValue <= 100
      : promo.discountValue > 0;
  if (!saneValue) {
    throw new BadRequestException("That promo code isn't valid.");
  }
  if (promo.serviceId && promo.serviceId !== input.serviceId) {
    const scoped = await tx.service.findUnique({
      where: { id: promo.serviceId },
      select: { name: true },
    });
    throw new BadRequestException(
      scoped
        ? `${code} only applies to ${scoped.name} bookings.`
        : `${code} only applies to a specific service booking.`,
    );
  }
  if (promo.oncePerPet) {
    if (!input.petId) {
      throw new BadRequestException(
        `${code} is one use per pet — apply it on a booking for that pet.`,
      );
    }
    const prior = await tx.promoRedemption.findFirst({
      where: { promoCodeId: promo.id, petId: input.petId, oncePerPet: true },
      select: { id: true },
    });
    if (prior) {
      throw new ConflictException(
        'That promo code was already used for this pet.',
      );
    }
  }
  const discountCentavos = computeDiscountCentavos(
    promo, input.totalCentavos, input.wholePesos,
  );
  if (discountCentavos <= 0) {
    throw new BadRequestException(
      "That promo code doesn't discount this total.",
    );
  }
  // Atomic claim: one conditional decrement. Unlimited codes
  // (remainingUses NULL) match the first branch and NULL - 1 stays
  // NULL; limited codes only match while uses remain.
  const claimed = await tx.promoCode.updateMany({
    where: {
      id: promo.id,
      active: true,
      OR: [{ remainingUses: null }, { remainingUses: { gt: 0 } }],
    },
    data: { remainingUses: { decrement: 1 } },
  });
  if (claimed.count === 0) {
    throw new ConflictException('That promo code has been used up.');
  }
  return {
    promo,
    code,
    discountCentavos,
    totalBeforeCentavos: input.totalCentavos,
    totalAfterCentavos: input.totalCentavos - discountCentavos,
  };
}

/** Persist the redemption row once the booking/order id exists. */
export async function recordRedemption(
  tx: Prisma.TransactionClient,
  claim: PromoClaim,
  link: {
    appointmentId?: string;
    orderId?: string;
    clientId?: string | null;
    petId?: string | null;
  },
): Promise<void> {
  await tx.promoRedemption.create({
    data: {
      promoCodeId: claim.promo.id,
      code: claim.code,
      appointmentId: link.appointmentId ?? null,
      orderId: link.orderId ?? null,
      clientId: link.clientId ?? null,
      petId: link.petId ?? null,
      oncePerPet: claim.promo.oncePerPet,
      discountCentavos: claim.discountCentavos,
      totalBeforeCentavos: claim.totalBeforeCentavos,
      totalAfterCentavos: claim.totalAfterCentavos,
    },
  });
}

/**
 * Release a redemption on undo-of-create: delete the record and give
 * the use back (limited codes only). No-op when none exists.
 */
export async function releasePromo(
  tx: Prisma.TransactionClient,
  link: { appointmentId: string } | { orderId: string },
): Promise<boolean> {
  const redemption = await tx.promoRedemption.findFirst({
    where: link,
  });
  if (!redemption) return false;
  await tx.promoRedemption.delete({ where: { id: redemption.id } });
  await tx.promoCode.updateMany({
    where: { id: redemption.promoCodeId, remainingUses: { not: null } },
    data: { remainingUses: { increment: 1 } },
  });
  return true;
}
