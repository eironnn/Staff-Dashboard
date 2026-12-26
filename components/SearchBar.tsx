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
// STYLING — hard requirement: the dropdown panel is SOLID in both themes
// (see .search-panel in app/globals.css: var(--card) — warm-white light,
// deep-espresso dark — strong border, heavy shadow). It deliberately uses
// NO glass/translucent classes, and the input turns solid on focus, so
// typed text and results stay readable in both themes.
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
          className="search-input min-h-[44px] w-full pl-10 pr-3"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
          style={{ color: 'var(--taupe)' }}
        >
          <Icon name="search" size={18} />
        </span>
      </div>
      {showPanel ? (
        <div id={listId} role="listbox" aria-label="Search results" className="search-panel absolute inset-x-0 top-[calc(100%+6px)] z-[60] max-h-[60dvh] overflow-y-auto p-1.5">
          {flat.length === 0 ? (
            <p className="break-words px-3 py-3 text-[15px] font-medium [overflow-wrap:anywhere]" style={{ color: 'var(--ink)' }}>
              No matches for &lsquo;{trimmed}&rsquo;. Try a pet, client,
              product, order number, or page name.
            </p>
          ) : (
            groups.map((g) => (
              <div key={g.group} role="group" aria-label={`${g.group} results`}>
                <p className="px-3 pb-1 pt-2.5 text-[12px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-secondary)' }}>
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
                      className={`search-row flex items-center gap-2.5 rounded-[12px] px-3 py-2.5 ${active ? 'search-row-highlighted' : ''}`}
                    >
                      <span className="search-tag shrink-0">{r.group}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[16px] font-semibold leading-snug" style={{ color: 'var(--ink)' }}>
                          {r.title}
                        </span>
                        <span className="block truncate text-[14px]" style={{ color: 'var(--text-secondary)' }}>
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
