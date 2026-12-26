// Phase B: global search bar (client component).
//
// The (app) layout builds the role-filtered index (lib/search.ts) on the
// server and passes it here as plain props — no API route, no fetch: the
// dataset is tiny (6 pets, a handful of clients, 14 products, orders,
// invoices). Matching runs in the browser as the user types.
//
// Behavior: dropdown while typing, grouped with type tags; click goes
// straight to the result; Enter opens the highlighted (top) match;
// ArrowUp/ArrowDown move the highlight; Escape closes; clicking outside
// closes; navigating closes. Empty query shows no dropdown; a non-empty
// query with no matches shows the no-match message (never silence).
//
// STYLING — exact HTML .search/.search-results: pill field input that
// turns solid (--search-bg) on focus; dropdown panel is SOLID in both
// themes (--search-bg, 1.5px --search-border, --search-shadow, no
// backdrop blur), rows .search-result with .sr-tag/.sr-copy type.
'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Icon } from './ui/icons';
import {
  searchEntries,
  type SearchEntry,
  type SearchGroupResult,
} from '@/lib/search';

export default function SearchBar({
  entries,
  instanceId,
}: {
  entries: SearchEntry[];
  /** Unique per shell instance ('desktop' | 'mobile') so ids never clash
   *  — both shells mount at once, only one is visible at a given width. */
  instanceId: string;
}) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);

  const groups: SearchGroupResult[] = useMemo(
    () => searchEntries(entries, query),
    [entries, query],
  );
  const flat: SearchEntry[] = useMemo(
    () => groups.flatMap((g) => g.results),
    [groups],
  );
  const trimmed = query.trim();
  const showPanel = open && trimmed.length > 0;

  // Navigating closes (and clears) the dropdown: the shells render
  // SearchBar with key={pathname}, so a route change remounts it fresh.
  // (Kept as a comment here so the behavior stays discoverable.)
  // Clicking outside closes the dropdown.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open ]);

  function goTo(href: string) {
    setOpen(false);
    setQuery('');
    setHighlight(0);
    router.push(href);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      setOpen(false);
      return;
    }
    if (flat.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlight((h) => (h + 1) % flat.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlight((h) => (h - 1 + flat.length) % flat.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      goTo(flat[Math.min(highlight, flat.length - 1)].href);
    }
  }

  const inputId = `global-search-${instanceId}`;
  const listId = `global-search-list-${instanceId}`;
  let flatIndex = -1;

  return (
    <div ref={wrapRef} className="relative w-full">
      <label className="sr-only" htmlFor={inputId}>
        Search
      </label>
      <div className="relative">
        <input
          id={inputId}
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setHighlight(0);
          }}
          onFocus={() => {
            if (trimmed.length > 0) setOpen(true);
          }}
          onKeyDown={onKeyDown}
          placeholder="Search pets, clients, products, orders…"
          aria-label="Search"
          autoComplete="off"
          role="combobox"
          aria-expanded={showPanel}
          aria-controls={listId}
          aria-activedescendant={
            showPanel && flat.length > 0
              ? `${listId}-option-${highlight}`
              : undefined
          }
          className="h-[44px] w-full rounded-full border border-[var(--line)] bg-[var(--field,var(--field-bg))] pl-[37px] pr-[14px] text-[14px] text-[var(--text,var(--ink))] shadow-[0_1px_2px_rgba(42,26,14,.04)] outline-none transition-[border-color,box-shadow,background] duration-150 placeholder:text-[var(--muted)] focus:border-[var(--brand)] focus:bg-[var(--search-bg,var(--surface))] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--brand)_16%,transparent)]"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-[13px] top-1/2 -translate-y-1/2 text-[var(--taupe)]"
        >
          <Icon name="search" size={16} />
        </span>
      </div>
      {showPanel ? (
        <div id={listId} role="listbox" aria-label="Search results" className="absolute left-0 top-[calc(100%+8px)] z-[70] max-h-[min(430px,62dvh)] w-[min(440px,calc(100vw-26px))] overflow-y-auto rounded-[16px] border-[1.5px] border-[var(--search-border,var(--taupe))] bg-[var(--search-bg,var(--surface))] p-[6px] shadow-[var(--search-shadow)] [backdrop-filter:none]">
          {flat.length === 0 ? (
            <p className="px-3 py-[13px] text-[12px] font-[600] leading-[1.5] text-[var(--search-sub,var(--muted))] [overflow-wrap:anywhere]">
              No matches for &lsquo;{trimmed}&rsquo;. Try a pet, client,
              product, order number, or page name.
            </p>
          ) : (
            groups.map((g) => (
              <div key={g.group} role="group" aria-label={`${g.group} results`}>
                <p className="px-[11px] pb-0.5 pt-2 text-[9px] font-[850] uppercase tracking-[.05em] text-[var(--taupe)]">
                  {g.group}
                </p>
                {g.results.map((r) => {
                  flatIndex += 1;
                  const idx = flatIndex;
                  const active = idx === highlight;
                  return (
                    <Link
                      key={r.href}
                      href={r.href}
                      id={`${listId}-option-${idx}`}
                      role="option"
                      aria-selected={active}
                      onMouseEnter={() => setHighlight(idx)}
                      onClick={() => {
                        setOpen(false);
                        setQuery('');
                        setHighlight(0);
                      }}
                      className={`flex min-h-[44px] w-full items-center gap-[10px] rounded-[11px] p-[11px] text-left text-[var(--text,var(--ink))] transition-[background,transform] duration-150 hover:bg-[var(--search-hover,var(--brand-softer))] active:scale-[.99] ${active ? 'bg-[var(--search-active,var(--brand-soft))] shadow-[inset_0_0_0_1.5px_var(--search-border,var(--taupe))]' : ''} [&+&]:border-t [&+&]:border-[color-mix(in_srgb,var(--search-border,var(--taupe))_28%,transparent)]`}
                    >
                      <span className="shrink-0 rounded-full border border-[var(--search-border,var(--taupe))] bg-[var(--brand-soft)] px-2 py-1 text-[9px] font-[850] uppercase tracking-[.05em] text-[var(--brand-strong)]">{r.group}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-[800] leading-[1.3] text-[var(--title,var(--ink))]">
                          {r.title}
                        </span>
                        <span className="mt-px block truncate text-[11px] font-[600] text-[var(--search-sub,var(--muted))]">
                          {r.subtitle}
                        </span>
                      </span>
                    </Link>
                  );
                })}
              </div>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
