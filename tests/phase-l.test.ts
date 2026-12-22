// tests/phase-l.test.ts — Phase L: content completion, product categories,
// HD photo wiring (data-level), and seed version bump.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  __store,
  CATEGORY_TO_NEED,
  PRODUCT_CATEGORIES,
  PRODUCT_CATEGORY_LABEL,
  PRODUCT_CATEGORY_PHOTO,
  SEED_VERSION,
  demoUserForRole,
  getOwner,
  getOwners,
  getPet,
  getPets,
  getProducts,
  getStaffMember,
  productPhoto,
  resolveProductCategory,
  setCurrentUserSeed,
  type Product,
} from '@/lib/data';
import { addProduct } from '@/lib/actions';

let productsSnap: Product[];

beforeEach(() => {
  productsSnap = structuredClone(__store.products);
  setCurrentUserSeed(demoUserForRole('admin'));
});

afterEach(() => {
  __store.products.length = 0;
  __store.products.push(...productsSnap);
  setCurrentUserSeed(demoUserForRole('admin'));
});

describe('L1: six pets with photos and medical records', () => {
  it('getPets returns 6 pets; each resolves via getPet with a local photoUrl', () => {
    const pets = getPets();
    expect(pets).toHaveLength(6);
    for (const p of pets) {
      const via = getPet(p.id);
      expect(via).toBeDefined();
      expect(via!.photoUrl).toMatch(/^\/img\/pets\/[a-z-]+\.jpg$/);
    }
  });

  it('p3–p6 carry K1-pattern medical records', () => {
    for (const id of ['p3', 'p4', 'p5', 'p6']) {
      const p = getPet(id)!;
      expect(p, id).toBeDefined();
      expect(p.visits.length).toBeGreaterThanOrEqual(1);
      expect(p.vaccinations.length).toBeGreaterThanOrEqual(2);
      expect(p.weightHistory.length).toBeGreaterThanOrEqual(3);
      expect(p.labResults.length + p.prescriptions.length).toBeGreaterThanOrEqual(1);
      expect(p.petCode).toMatch(/^CP-/);
    }
  });

  it('Coco (p3) carries the mild food allergy flag', () => {
    const coco = getPet('p3')!;
    expect(coco.name).toBe('Coco');
    const flag = coco.allergyFlags.find((f) => f.allergen === 'Beef');
    expect(flag).toBeDefined();
    expect(flag!.severity).toBe('mild');
  });

  it('owners o3–o6 link p3–p6 both ways; unlinkedPets cleared', () => {
    const pairs: Array<[string, string]> = [
      ['o3', 'p3'],
      ['o4', 'p4'],
      ['o5', 'p5'],
      ['o6', 'p6'],
    ];
    for (const [oid, pid] of pairs) {
      const o = getOwner(oid)!;
      expect(o.petIds).toContain(pid);
      expect(o.unlinkedPets).toHaveLength(0);
    }
    // every pet id referenced by an owner resolves
    for (const o of getOwners()) {
      for (const pid of o.petIds) {
        expect(getPet(pid), `${o.id} → ${pid}`).toBeDefined();
      }
    }
  });
});

describe('L1: fourteen products across eight categories', () => {
  it('14 products, every category valid and all 8 categories covered', () => {
    const products = getProducts();
    expect(products).toHaveLength(14);
    const valid = new Set<string>(PRODUCT_CATEGORIES);
    for (const p of products) {
      expect(valid.has(p.category), `${p.id} category`).toBe(true);
      expect(PRODUCT_CATEGORY_LABEL[p.category]).toBeTruthy();
    }
    const covered = new Set(products.map((p) => p.category));
    expect(covered.size).toBe(8);
  });

  it('phase-k2 pinned stock levels are untouched (pr1/pr3/pr6 = 18/24/9)', () => {
    const byId = new Map(getProducts().map((p) => [p.id, p]));
    expect(byId.get('pr1')!.stock).toBe(18);
    expect(byId.get('pr3')!.stock).toBe(24);
    expect(byId.get('pr6')!.stock).toBe(9);
  });

  it('new products include a vaccine, a supplement, an ear & eye care, and a dental item', () => {
    const cats = new Set(getProducts().map((p) => p.category));
    for (const c of ['vaccines', 'vitamins & supplements', 'ear & eye care', 'dental']) {
      expect(cats.has(c), c).toBe(true);
    }
  });

  it('category grouping (the screen filter logic) never drops a product', () => {
    const products = getProducts();
    // mirrors InventoryScreen: group by category, unknown → Other
    const groups = new Map<string, Product[]>();
    for (const p of products) {
      const key = (PRODUCT_CATEGORIES as readonly string[]).includes(p.category)
        ? p.category
        : 'other';
      groups.set(key, [...(groups.get(key) ?? []), p]);
    }
    const grouped = [...groups.values()].flat();
    expect(grouped).toHaveLength(products.length);
    expect(new Set(grouped.map((p) => p.id)).size).toBe(products.length);
    // filtering to one category returns exactly its members
    const food = products.filter((p) => p.category === 'food');
    expect(food.length).toBeGreaterThanOrEqual(3);
    expect(food.every((p) => p.category === 'food')).toBe(true);
  });
});

describe('L1/L5: product photo resolution (fallback behavior)', () => {
  it('productPhoto prefers the per-product override, then the category photo', () => {
    const withOverride: Product = {
      id: 'x', name: 'X', price: 1, stock: 1, restricted: false,
      need: 'Food', category: 'food', photoUrl: '/img/products/custom.jpg',
    };
    expect(productPhoto(withOverride)).toBe('/img/products/custom.jpg');

    const byCategory: Product = {
      id: 'y', name: 'Y', price: 1, stock: 1, restricted: false,
      need: 'Food', category: 'dental',
    };
    expect(productPhoto(byCategory)).toBe(PRODUCT_CATEGORY_PHOTO['dental']);
    expect(productPhoto(byCategory)).toMatch(/^\/img\/products\/[a-z-]+\.jpg$/);
  });

  it('every category has a local photo; unknown categories resolve to undefined (UI falls back to icon)', () => {
    for (const c of PRODUCT_CATEGORIES) {
      expect(PRODUCT_CATEGORY_PHOTO[c], c).toMatch(/^\/img\/products\/[a-z-]+\.jpg$/);
    }
    const unknown: Product = {
      id: 'z', name: 'Z', price: 1, stock: 1, restricted: false,
      need: 'Food', category: 'nope',
    };
    expect(productPhoto(unknown)).toBeUndefined();
  });
});

describe('L1: addProduct category handling', () => {
  it('explicit category is stored; legacy need-only calls map to a category', async () => {
    const res = await addProduct({
      name: 'Test Vaccine', need: 'Medicine', category: 'vaccines', price: 500, stock: 5,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error(res.error);
    expect(res.product.category).toBe('vaccines');

    const legacy = await addProduct({ name: 'Legacy Kibble', need: 'Food', price: 100, stock: 2 });
    expect(legacy.ok).toBe(true);
    if (!legacy.ok) throw new Error(legacy.error);
    expect(legacy.product.category).toBe('food');
  });

  it('resolveProductCategory: explicit wins; need maps; unknown need → food', () => {
    expect(resolveProductCategory({ need: 'Food', category: 'dental' })).toBe('dental');
    expect(resolveProductCategory({ need: 'Toys' })).toBe('toys');
    expect(resolveProductCategory({ need: 'Grooming' })).toBe('shampoo & grooming');
    expect(resolveProductCategory({ need: 'SomethingElse' })).toBe('food');
    // every category maps back to a legacy need label
    for (const c of PRODUCT_CATEGORIES) {
      expect(CATEGORY_TO_NEED[c]).toBeTruthy();
    }
  });
});

describe('L5: demo user and staff photos', () => {
  it('all three demo users and all staff resolve with local photoUrls', () => {
    for (const role of ['admin', 'vet', 'staffGroomer'] as const) {
      const u = demoUserForRole(role);
      expect(u.photoUrl, role).toMatch(/^\/img\/users\/[a-z-]+\.jpg$/);
    }
    for (const id of ['s1', 's2', 's3']) {
      expect(getStaffMember(id).photoUrl, id).toMatch(/^\/img\/users\/[a-z-]+\.jpg$/);
    }
  });
});

describe('L1: seed version', () => {
  // Bumped 4 → 5 on 2026-12-22: store gained the lastChange undo slot.
  it('SEED_VERSION is 6', () => {
    expect(SEED_VERSION).toBe(6);
  });
});
