// ---------------------------------------------------------------------------
// CarePaws dashboard — global search (Phase B).
//
// Pure and client-safe: no server APIs, no next/headers, no Date. Safe to
// import from client components, server components, and unit tests.
//
// The index is built only from existing lib/data.ts getters — no new data,
// no new dependencies. The (app) layout builds the role-filtered index once
// per request and passes it as props to the client SearchBar; matching
// itself is pure and runs in the browser as the user types.
//
// MATCHING RULE (documented, tested in tests/search.test.ts):
// - Case-insensitive. The query is split on whitespace; EVERY token must
//   appear as a substring of the entry's searchable text. Token matching
//   (not whole-phrase matching) is what makes multi-word queries work:
//   "ear care" matches the product whose name is "Gentle Ear & Eye
//   Cleansing Drops" via its category "ear & eye care" (name + category
//   are both searchable), and a last name alone ("santos") matches the
//   client "Maria Santos" because the full name is searchable.
// - Punctuation-insensitive fallback: tokens are also compared against a
//   punctuation-stripped copy of the text, so "4820" and "PC-4820" both
//   match pickup code "PC-4820", and "pc4820" does too.
// RANKING RULE: within a group, exact matches on a primary field sort
// first (score 0), then primary-field prefix matches (score 1), then
// plain substring matches (score 2). Ties keep seed order (stable
// sort). Groups are capped at 5 results each and always returned in the
// fixed order Pet, Client, Product, Order, Invoice, Page.
// ROLE GATING:
// - Page results come only from visibleNav(role): a role never sees a
//   page it cannot open (verified against lib/access.ts NAV_ITEMS).
// - Invoice results only for roles that can open Billing, i.e. can(role,
//   'billing') — admin and vet by the base matrix. Staff & Groomer never
//   gets an invoice result (they cannot open /billing).
// - Pet / Client / Product / Order results are open to all roles: the
//   Patients, Clients, Inventory, and Orders nav items carry roles ALL
//   in NAV_ITEMS, verified against lib/access.ts rather than assumed.
// ---------------------------------------------------------------------------

import { can, visibleNav, type AccessRole } from './access';
import {
  getInvoices,
  getOrders,
  getOwners,
  getPets,
  getProducts,
  type Invoice,
  type Order,
  type Owner,
  type Pet,
  type Product,
} from './data';

export type SearchGroup =
  | 'Pet'
  | 'Client'
  | 'Product'
  | 'Order'
  | 'Invoice'
  | 'Page';

/** One searchable entry: plain data, safe to pass from server to client. */
export interface SearchEntry {
  group: SearchGroup;
  /** Primary display line (the field exact/prefix ranking keys on). */
  title: string;
  /** Secondary line shown under the title in the dropdown. */
  subtitle: string;
  href: string;
  /** Lowercased searchable text (name + supporting fields). */
  searchText: string;
  /** Lowercased primary field used for exact/prefix ranking. */
  primary: string;
}

export interface SearchGroupResult {
  group: SearchGroup;
  results: SearchEntry[];
}

export const SEARCH_GROUPS: readonly SearchGroup[] = [
  'Pet',
  'Client',
  'Product',
  'Order',
  'Invoice',
  'Page',
];

/** Max results per group in the dropdown. */
export const SEARCH_PER_GROUP = 5;

/** Small synonym map for page names, keyed by nav href. The label itself
 *  always matches too (substring), so synonyms only add alternate words:
 *  "appointments" → Appointments, "settings"/"appearance" → Settings. */
const PAGE_SYNONYMS: Record<string, string[]> = {
  '/': ['today', 'home', 'overview', 'dashboard'],
  '/appointments': ['appointments', 'appointment', 'schedule', 'calendar'],
  '/checkin': ['checkin', 'check-in', 'waiting', 'waiting room'],
  '/triage': ['triage', 'urgent', 'assessment'],
  '/inbox': ['inbox', 'messages', 'chat'],
  '/orders': ['orders', 'order', 'pickup', 'pickups'],
  '/my-work': ['my work', 'mywork', 'tasks', 'queue'],
  '/patients': ['patients', 'patient', 'pets', 'pet'],
  '/clients': ['clients', 'client', 'owners', 'owner', 'families'],
  '/bookings': ['bookings', 'booking', 'requests'],
  '/availability': ['availability', 'hours', 'shifts'],
  '/inventory': ['inventory', 'stock', 'products', 'supplies'],
  '/billing': ['billing', 'invoices', 'invoice', 'payments'],
  '/reminders': ['reminders', 'reminder'],
  '/announcements': ['announcements', 'announcement', 'notices'],
  '/analytics': ['analytics', 'reports', 'stats', 'revenue'],
  '/team': ['team', 'staff', 'members'],
  '/settings': ['settings', 'appearance', 'theme', 'preferences'],
  '/admin': ['admin', 'roles', 'permissions', 'audit', 'activity log'],
};

function norm(s: string): string {
  return s.toLowerCase().trim().replace(/\s+/g, ' ');
}

/** Lowercase + punctuation stripped, for code-style matching. */
function stripped(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function entry(
  group: SearchGroup,
  title: string,
  subtitle: string,
  href: string,
  searchable: string[],
  primary: string,
): SearchEntry {
  return {
    group,
    title,
    subtitle,
    href,
    searchText: norm(searchable.join(' ')),
    primary: norm(primary),
  };
}

function petEntry(p: Pet): SearchEntry {
  return entry(
    'Pet',
    p.name,
    `${p.breed} · ${p.species === 'dog' ? 'Dog' : 'Cat'}`,
    `/patients/${p.id}`,
    [p.name, p.breed],
    p.name,
  );
}

function clientEntry(o: Owner): SearchEntry {
  return entry(
    'Client',
    o.name,
    `Client · ${o.phone}`,
    `/clients?focus=${o.id}`,
    [o.name, o.phone, o.phone.replace(/\D/g, ''), o.email],
    o.name,
  );
}

function productEntry(p: Product): SearchEntry {
  return entry(
    'Product',
    p.name,
    `${p.category} · ${p.stock === 0 ? 'Out of stock' : `${p.stock} in stock`}`,
    `/inventory?focus=${p.id}`,
    [p.name, p.category],
    p.name,
  );
}

function orderEntry(o: Order): SearchEntry {
  return entry(
    'Order',
    `Order ${o.id}`,
    `Pickup code ${o.pickupCode} · ${o.status}`,
    `/orders?focus=${o.id}`,
    [o.id, o.pickupCode],
    o.pickupCode,
  );
}

function invoiceEntry(i: Invoice): SearchEntry {
  return entry(
    'Invoice',
    `Invoice ${i.id}`,
    `${i.petName} · ${i.description} · ${i.status}`,
    `/billing?focus=${i.id}`,
    [i.id, i.petName, i.description],
    i.id,
  );
}

/**
 * The full role-filtered index. Pet / Client / Product / Order entries
 * for every role; Invoice entries only when can(role, 'billing'); Page
 * entries only from visibleNav(role).
 */
export function buildSearchEntries(role: AccessRole): SearchEntry[] {
  const entries: SearchEntry[] = [];
  entries.push(...getPets().map(petEntry));
  entries.push(...getOwners().map(clientEntry));
  entries.push(...getProducts().map(productEntry));
  entries.push(...getOrders().map(orderEntry));
  if (can(role, 'billing')) {
    entries.push(...getInvoices().map(invoiceEntry));
  }
  for (const item of visibleNav(role)) {
    const synonyms = PAGE_SYNONYMS[item.href] ?? [];
    entries.push(
      entry(
        'Page',
        item.label,
        'Page',
        item.href,
        [item.label, ...synonyms],
        item.label,
      ),
    );
  }
  return entries;
}

/** Ranking score for one entry against the normalized query. */
function rankScore(e: SearchEntry, query: string): number {
  if (e.primary === query) return 0;
  if (e.primary.startsWith(query)) return 1;
  return 2;
}

function matches(e: SearchEntry, tokens: string[]): boolean {
  const flat = stripped(e.searchText);
  return tokens.every(
    (t) => e.searchText.includes(t) || flat.includes(stripped(t)),
  );
}

/**
 * Pure matcher: grouped, ranked, capped results for a query against an
 * index built by buildSearchEntries. Empty/blank queries return [] (the
 * dropdown stays hidden); a non-empty query with no matches returns []
 * too, and the UI renders the no-match message from that.
 */
export function searchEntries(
  entries: SearchEntry[],
  query: string,
): SearchGroupResult[] {
  const q = norm(query);
  if (!q) return [];
  const tokens = q.split(' ').filter(Boolean);
  const out: SearchGroupResult[] = [];
  for (const group of SEARCH_GROUPS) {
    const scored = entries
      .filter((e) => e.group === group && matches(e, tokens))
      .map((e, i) => ({ e, score: rankScore(e, q), i }))
      .sort((a, b) => a.score - b.score || a.i - b.i)
      .slice(0, SEARCH_PER_GROUP)
      .map(({ e }) => e);
    if (scored.length > 0) out.push({ group, results: scored });
  }
  return out;
}

/** Convenience for tests/callers that hold a role, not an index. */
export function searchForRole(
  role: AccessRole,
  query: string,
): SearchGroupResult[] {
  return searchEntries(buildSearchEntries(role), query);
}
