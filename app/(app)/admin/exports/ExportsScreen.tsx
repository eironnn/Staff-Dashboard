// CSV exports (admin only). The server action returns { filename, csv };
// the client triggers the download via Blob + object URL. Nothing is
// stored or sent anywhere — demo only.
'use client';

import { useState } from 'react';
import type { CsvExport } from '@/lib/actions';
import { Icon, type IconName } from '@/components/ui/icons';
import {
  BTN_SECONDARY,
  CARD_PAD,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  MINI_ROW,
  MINI_SUB,
  MINI_TITLE,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
  SNAPSHOT,
} from '@/components/ui/html';

function downloadCsv(filename: string, csv: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

interface ExportDef {
  key: string;
  icon: IconName;
  title: string;
  desc: string;
}

const EXPORTS: ExportDef[] = [
  {
    key: 'clients',
    icon: 'person',
    title: 'Clients',
    desc: 'Name, phone, pets, visits, lifetime spend, no-shows — one row per client.',
  },
  {
    key: 'revenue',
    icon: 'wallet',
    title: 'Revenue',
    desc: 'Paid invoices only — matches the end-of-day total. Unpaid invoices are never in this export.',
  },
  {
    key: 'inventory',
    icon: 'bag',
    title: 'Inventory',
    desc: 'Product, category, price, stock, batch id, batch expiry, batch quantity.',
  },
];

export default function ExportsScreen({
  onExportClients,
  onExportRevenue,
  onExportInventory,
}: {
  onExportClients: () => Promise<CsvExport>;
  onExportRevenue: () => Promise<CsvExport>;
  onExportInventory: () => Promise<CsvExport>;
}) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const runners: Record<string, () => Promise<CsvExport>> = {
    clients: onExportClients,
    revenue: onExportRevenue,
    inventory: onExportInventory,
  };

  async function run(def: ExportDef) {
    setBusyKey(def.key);
    setError(null);
    setNotice(null);
    try {
      const res = await runners[def.key]();
      downloadCsv(res.filename, res.csv);
      setNotice(`${res.filename} downloaded.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The export failed.');
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Data export</h1>
          <p className={HERO_SUB}>Download CSV files for accounting and records.</p>
        </div>
        <span className={SNAPSHOT}>Admin only</span>
      </div>

      <article className={CARD_PAD}>
        <div className={SECTION_HEAD}>
          <div>
            <h2 className={SECTION_TITLE}>Data export</h2>
            <p className={SECTION_SUB}>Download CSV files for accounting and records.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-[7px]">
          {EXPORTS.map((def) => (
            <button
              key={def.key}
              type="button"
              disabled={busyKey !== null}
              onClick={() => run(def)}
              className={BTN_SECONDARY}
              aria-label={`Download ${def.title} CSV`}
            >
              <Icon name="download" size={18} />
              {busyKey === def.key ? 'Preparing…' : `${def.title} CSV`}
            </button>
          ))}
        </div>
        <div className="mt-3">
          {EXPORTS.map((def) => (
            <div key={def.key} className={MINI_ROW}>
              <div className="min-w-0">
                <strong className={MINI_TITLE}>{def.title}</strong>
                <span className={MINI_SUB}>{def.desc}</span>
              </div>
            </div>
          ))}
        </div>
        <p className="mb-0 mt-3 text-[10px] leading-[1.45] text-[var(--muted)]">
          Exports use the latest clinic data, including today&apos;s stock changes. The file is
          generated in your browser session and sent nowhere else.
        </p>
        {error ? (
          <p className="mb-0 mt-2 text-[10px] font-[700] text-[var(--red)]" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="mb-0 mt-2 break-all text-[10px] font-[700] text-[var(--green)]" role="status">
            {notice}
          </p>
        ) : null}
      </article>
    </>
  );
}
