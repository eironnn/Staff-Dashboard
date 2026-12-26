import {
  claimPromo, computeDiscountCentavos, recordRedemption, releasePromo,
} from './promo';

/**
 * In-memory transaction fake. promoCode.updateMany implements the
 * conditional-decrement semantics of the real SQL update (check +
 * mutate with no await in between, modeling the row lock), so the
 * concurrency test exercises the same claim protocol production uses.
 */
function makeTx(promoOverrides: Record<string, unknown> = {}) {
  const promo = {
    id: 'promo1', code: 'PAWELCOME10', label: '10% off', detail: '',
    active: true, sortOrder: 1, discountType: 'PERCENT',
    discountValue: 10, serviceId: null, oncePerPet: false,
    usageLimit: null, remainingUses: null, expiresAt: null,
    createdAt: new Date(), updatedAt: new Date(),
    ...promoOverrides,
  } as Record<string, unknown>;
  const redemptions: Record<string, unknown>[] = [];
  const tx = {
    promoCode: {
      findUnique: jest.fn(async ({ where }: never) =>
        (where as { code: string }).code === promo.code ? promo : null),
      updateMany: jest.fn(({ where, data }: never) => {
        const w = where as {
          id: string; active: boolean;
          OR?: [{ remainingUses: null }, { remainingUses: { gt: number } }];
          remainingUses?: { not: null };
        };
        const d = data as {
          remainingUses: { decrement?: number; increment?: number };
        };
        // Synchronous check-and-mutate = atomic conditional update.
        let matches = w.id === promo.id && (w.active === undefined || promo.active === w.active);
        if (matches && w.OR) {
          matches =
            promo.remainingUses === null ||
            (promo.remainingUses as number) > 0;
        }
        if (matches && w.remainingUses?.not === null) {
          matches = promo.remainingUses !== null;
        }
        if (!matches) return Promise.resolve({ count: 0 });
        if (promo.remainingUses !== null) {
          promo.remainingUses =
            (promo.remainingUses as number) +
            (d.remainingUses.increment ?? 0) -
            (d.remainingUses.decrement ?? 0);
        }
        return Promise.resolve({ count: 1 });
      }),
    },
    promoRedemption: {
      findFirst: jest.fn(async ({ where }: never) => {
        const w = where as Record<string, unknown>;
        return (
          redemptions.find((r) =>
            Object.entries(w).every(([k, v]) => r[k] === v),
          ) ?? null
        );
      }),
      create: jest.fn(async ({ data }: never) => {
        const row = { id: `red${redemptions.length + 1}`, ...(data as object) };
        redemptions.push(row);
        return row;
      }),
      delete: jest.fn(async ({ where }: never) => {
        const i = redemptions.findIndex(
          (r) => r.id === (where as { id: string }).id,
        );
        if (i >= 0) redemptions.splice(i, 1);
        return {};
      }),
    },
    service: {
      findUnique: jest.fn(async ({ where }: never) =>
        (where as { id: string }).id === 'sv4'
          ? { name: 'Full Grooming' }
          : null),
    },
  };
  return { tx: tx as never, promo, redemptions };
}

describe('computeDiscountCentavos', () => {
  it('percent floors to the centavo; fixed caps at the total', () => {
    expect(
      computeDiscountCentavos(
        { discountType: 'PERCENT', discountValue: 15 } as never, 145000,
      ),
    ).toBe(21750);
    expect(
      computeDiscountCentavos(
        { discountType: 'PERCENT', discountValue: 10 } as never, 9999,
      ),
    ).toBe(999);
    expect(
      computeDiscountCentavos(
        { discountType: 'FIXED', discountValue: 50000 } as never, 32000,
      ),
    ).toBe(32000);
    expect(
      computeDiscountCentavos(
        { discountType: 'PERCENT', discountValue: 100 } as never, 85000,
      ),
    ).toBe(85000);
  });

  it('wholePesos floors the booking discount to whole pesos', () => {
    // GROOM15 on ₱1,450: ₱217.50 -> ₱217 so price stays whole pesos.
    expect(
      computeDiscountCentavos(
        { discountType: 'PERCENT', discountValue: 15 } as never,
        145000, true,
      ),
    ).toBe(21700);
  });
});

describe('claimPromo', () => {
  it('blank code claims nothing', async () => {
    const { tx } = makeTx();
    await expect(
      claimPromo(tx, { code: '  ', totalCentavos: 85000 }),
    ).resolves.toBeNull();
    await expect(
      claimPromo(tx, { totalCentavos: 85000 }),
    ).resolves.toBeNull();
  });

  it('claims case-insensitively and computes the payable total', async () => {
    const { tx } = makeTx();
    const claim = await claimPromo(tx, {
      code: ' pawelcome10 ', totalCentavos: 85000, wholePesos: true,
      serviceId: 'sv1', petId: 'p1',
    });
    expect(claim).toMatchObject({
      code: 'PAWELCOME10', discountCentavos: 8500,
      totalBeforeCentavos: 85000, totalAfterCentavos: 76500,
    });
  });

  it('rejects unknown, inactive, expired, and nonsense codes', async () => {
    const { tx } = makeTx();
    await expect(
      claimPromo(tx, { code: 'NOPE', totalCentavos: 10000 }),
    ).rejects.toThrow(/isn't valid/);
    const inactive = makeTx({ active: false });
    await expect(
      claimPromo(inactive.tx, { code: 'PAWELCOME10', totalCentavos: 10000 }),
    ).rejects.toThrow(/isn't valid/);
    const expired = makeTx({ expiresAt: new Date('2020-01-01') });
    await expect(
      claimPromo(expired.tx, { code: 'PAWELCOME10', totalCentavos: 10000 }),
    ).rejects.toThrow(/expired/);
    const nonsense = makeTx({ discountValue: 150 });
    await expect(
      claimPromo(nonsense.tx, { code: 'PAWELCOME10', totalCentavos: 10000 }),
    ).rejects.toThrow(/isn't valid/);
  });

  it('service-scoped codes only redeem on their service booking', async () => {
    const { tx } = makeTx({ code: 'GROOM15', discountValue: 15, serviceId: 'sv4' });
    await expect(
      claimPromo(tx, {
        code: 'GROOM15', totalCentavos: 85000, serviceId: 'sv1', petId: 'p1',
      }),
    ).rejects.toThrow(/only applies to Full Grooming/);
    // Orders have no service: scoped codes refuse there too.
    await expect(
      claimPromo(tx, { code: 'GROOM15', totalCentavos: 85000 }),
    ).rejects.toThrow(/only applies to Full Grooming/);
    const ok = await claimPromo(tx, {
      code: 'GROOM15', totalCentavos: 145000, wholePesos: true,
      serviceId: 'sv4', petId: 'p1',
    });
    expect(ok?.discountCentavos).toBe(21700);
    expect(ok?.totalAfterCentavos).toBe(123300);
  });

  it('once-per-pet: second redemption for the same pet is refused', async () => {
    const { tx } = makeTx({ oncePerPet: true });
    const first = await claimPromo(tx, {
      code: 'PAWELCOME10', totalCentavos: 85000, petId: 'p1',
    });
    await recordRedemption(tx, first!, { appointmentId: 'a1', petId: 'p1' });
    await expect(
      claimPromo(tx, {
        code: 'PAWELCOME10', totalCentavos: 85000, petId: 'p1',
      }),
    ).rejects.toThrow(/already used for this pet/);
    // A different pet may still redeem; orders (no pet) may not.
    await expect(
      claimPromo(tx, {
        code: 'PAWELCOME10', totalCentavos: 85000, petId: 'p2',
      }),
    ).resolves.toMatchObject({ discountCentavos: 8500 });
    await expect(
      claimPromo(tx, { code: 'PAWELCOME10', totalCentavos: 85000 }),
    ).rejects.toThrow(/one use per pet/);
  });

  it('usage limit: concurrent claims cannot exceed remainingUses', async () => {
    const { tx, promo } = makeTx({ usageLimit: 1, remainingUses: 1 });
    const results = await Promise.allSettled([
      claimPromo(tx, { code: 'PAWELCOME10', totalCentavos: 85000, petId: 'p1' }),
      claimPromo(tx, { code: 'PAWELCOME10', totalCentavos: 85000, petId: 'p2' }),
      claimPromo(tx, { code: 'PAWELCOME10', totalCentavos: 85000, petId: 'p3' }),
    ]);
    const won = results.filter((r) => r.status === 'fulfilled');
    const lost = results.filter((r) => r.status === 'rejected');
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(2);
    for (const r of lost) {
      expect((r as PromiseRejectedResult).reason.message).toMatch(/used up/);
    }
    expect(promo.remainingUses).toBe(0);
  });

  it('release gives the use back exactly once', async () => {
    const { tx, promo, redemptions } = makeTx({
      usageLimit: 1, remainingUses: 1,
    });
    const claim = await claimPromo(tx, {
      code: 'PAWELCOME10', totalCentavos: 85000, petId: 'p1',
    });
    await recordRedemption(tx, claim!, { orderId: 'o1' });
    expect(promo.remainingUses).toBe(0);
    await expect(releasePromo(tx, { orderId: 'o1' })).resolves.toBe(true);
    expect(promo.remainingUses).toBe(1);
    expect(redemptions).toHaveLength(0);
    await expect(releasePromo(tx, { orderId: 'o1' })).resolves.toBe(false);
    expect(promo.remainingUses).toBe(1);
  });

  it('zero-discount totals refuse without burning a use', async () => {
    const { tx, promo } = makeTx({
      discountType: 'FIXED', discountValue: 50,
      usageLimit: 1, remainingUses: 1,
    });
    // ₱0.50 fixed on a booking floors to ₱0 whole-peso discount.
    await expect(
      claimPromo(tx, {
        code: 'PAWELCOME10', totalCentavos: 85000, wholePesos: true,
      }),
    ).rejects.toThrow(/doesn't discount/);
    expect(promo.remainingUses).toBe(1);
  });
});
