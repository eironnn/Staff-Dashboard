// tests/search.test.ts — Phase B global search: grouping, role gating,
// matching (last name / product name / pickup code / invoice number),
// no-match, ranking, and the per-group cap. Uses the real seed index via
// buildSearchEntries/searchForRole, plus hand-built entries for ranking.
import { describe, it, expect } from 'vitest';
import {
  buildSearchEntries,
  searchEntries,
  searchForRole,
  type SearchEntry,
  type SearchGroup,
} from '@/lib/search';

const groupTitles = (groups: { group: string; results: SearchEntry[] }[], group: string) =>
  groups.find((g) => g.group === group)?.results.map((r) => r.title) ?? [];

const groupHrefs = (groups: { group: string; results: SearchEntry[] }[], group: string) =>
  groups.find((g) => g.group === group)?.results.map((r) => r.href) ?? [];

describe('seed matching', () => {
  it('matches a pet by name, case-insensitively', () => {
    const got = searchForRole('admin', 'BISCUIT');
    expect(groupTitles(got, 'Pet')).toContain('Biscuit');
    expect(groupHrefs(got, 'Pet')).toContain('/patients/p1');
  });

  it('matches a client by last name alone', () => {
    expect(groupTitles(searchForRole('admin', 'santos'), 'Client')).toContain(
      'Maria Santos',
    );
    expect(groupTitles(searchForRole('admin', 'villanueva'), 'Client')).toContain(
      'Omar Villanueva',
    );
  });

  it('matches a client by first name and by full name', () => {
    expect(groupTitles(searchForRole('admin', 'maria'), 'Client')).toContain(
      'Maria Santos',
    );
    expect(groupTitles(searchForRole('admin', 'maria santos'), 'Client')).toContain(
      'Maria Santos',
    );
  });

  it('matches a product by name, including a multi-word category query', () => {
    // "ear care" is not a substring of the product name; it matches via
    // name + category searchable text ("ear & eye care").
    const titles = groupTitles(searchForRole('admin', 'ear care'), 'Product');
    expect(titles).toContain('Gentle Ear & Eye Cleansing Drops');
    expect(
      groupHrefs(searchForRole('admin', 'ear care'), 'Product'),
    ).toContain('/inventory?focus=pr11');
  });

  it('matches an order by pickup code, with or without the PC- prefix', () => {
    for (const q of ['4820', 'PC-4820', 'pc4820']) {
      const got = searchForRole('admin', q);
      expect(groupTitles(got, 'Order')).toContain('Order o1');
      expect(groupHrefs(got, 'Order')).toContain('/orders?focus=o1');
    }
    expect(groupTitles(searchForRole('admin', '9102'), 'Order')).toContain(
      'Order o2',
    );
  });

  it('matches an invoice by number, exact match first', () => {
    const titles = groupTitles(searchForRole('admin', 'inv1'), 'Invoice');
    expect(titles[0]).toBe('Invoice inv1');
    expect(
      groupHrefs(searchForRole('admin', 'inv1'), 'Invoice'),
    ).toContain('/billing?focus=inv1');
  });

  it('matches pages by label and by synonym', () => {
    expect(groupHrefs(searchForRole('admin', 'appointments'), 'Page')).toContain(
      '/appointments',
    );
    expect(groupHrefs(searchForRole('admin', 'appearance'), 'Page')).toContain(
      '/settings',
    );
    expect(groupHrefs(searchForRole('admin', 'settings'), 'Page')).toContain(
      '/settings',
    );
  });

  it('returns no groups for a blank query and for a non-matching query', () => {
    expect(searchForRole('admin', '')).toEqual([]);
    expect(searchForRole('admin', '   ')).toEqual([]);
    expect(searchForRole('admin', 'zzzzqqq')).toEqual([]);
  });
});

describe('role gating', () => {
  it('never returns invoice results for Staff & Groomer', () => {
    expect(groupTitles(searchForRole('staffGroomer', 'inv1'), 'Invoice')).toEqual(
      [],
    );
    expect(searchForRole('staffGroomer', 'inv1').some((g) => g.group === 'Invoice')).toBe(
      false,
    );
  });

  it('never returns Billing / Analytics / Admin pages for Staff & Groomer', () => {
    const hrefs = [
      ...groupHrefs(searchForRole('staffGroomer', 'billing'), 'Page'),
      ...groupHrefs(searchForRole('staffGroomer', 'analytics'), 'Page'),
      ...groupHrefs(searchForRole('staffGroomer', 'admin'), 'Page'),
    ];
    expect(hrefs).not.toContain('/billing');
    expect(hrefs).not.toContain('/analytics');
    expect(hrefs).not.toContain('/admin');
  });

  it('returns Billing and Analytics pages for admin and vet', () => {
    for (const role of ['admin', 'vet'] as const) {
      expect(groupHrefs(searchForRole(role, 'billing'), 'Page')).toContain(
        '/billing',
      );
      expect(groupHrefs(searchForRole(role, 'analytics'), 'Page')).toContain(
        '/analytics',
      );
    }
  });

  it('returns Announcements for Staff & Groomer (composer stays full)', () => {
    expect(
      groupHrefs(searchForRole('staffGroomer', 'announcements'), 'Page'),
    ).toContain('/announcements');
  });

  it('returns pet / client / product / order results for every role', () => {
    for (const role of ['admin', 'vet', 'staffGroomer'] as const) {
      const entries = buildSearchEntries(role);
      expect(entries.some((e) => e.group === 'Pet')).toBe(true);
      expect(entries.some((e) => e.group === 'Client')).toBe(true);
      expect(entries.some((e) => e.group === 'Product')).toBe(true);
      expect(entries.some((e) => e.group === 'Order')).toBe(true);
    }
  });
});

describe('grouping, ranking, cap', () => {
  const fake = (
    title: string,
    searchText: string,
    primary: string,
  ): SearchEntry => ({
    group: 'Pet',
    title,
    subtitle: '',
    href: `/patients/${title}`,
    searchText,
    primary,
  });

  it('orders groups Pet, Client, Product, Order, Invoice, Page', () => {
    // "o" is broad; the point is group order, not exact membership.
    const got = searchForRole('admin', 'biscuit');
    const order = got.map((g) => g.group);
    const expected: SearchGroup[] = ['Pet', 'Client', 'Product', 'Order', 'Invoice', 'Page'];
    expect(order).toEqual(expected.filter((g) => order.includes(g)));
  });

  it('ranks exact before prefix before plain substring', () => {
    const entries = [
      fake('Sub', 'x biscuit', 'xbiscuit'),
      fake('Prefix', 'biscuits for dogs', 'biscuits for dogs'),
      fake('Exact', 'biscuit', 'biscuit'),
    ];
    const got = searchEntries(entries, 'biscuit');
    expect(got[0].results.map((r) => r.title)).toEqual([
      'Exact',
      'Prefix',
      'Sub',
    ]);
  });

  it('caps each group at 5 results', () => {
    const entries = Array.from({ length: 7 }, (_, i) =>
      fake(`Pet${i}`, `biscuit ${i}`, `biscuit ${i}`),
    );
    const got = searchEntries(entries, 'biscuit');
    expect(got).toHaveLength(1);
    expect(got[0].results).toHaveLength(5);
  });

  it('client results land on /clients with a focus param', () => {
    const hrefs = groupHrefs(searchForRole('admin', 'santos'), 'Client');
    expect(hrefs).toContain('/clients?focus=o1');
  });
});
