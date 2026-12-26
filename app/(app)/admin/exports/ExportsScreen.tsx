// CSV exports (admin only). The server action returns { filename, csv };
// the client triggers the download via Blob + object URL. Nothing is
// stored or sent anywhere — demo only.
'use client';

import { useState } from 'react';
import type { CsvExport } from '@/lib/actions';
import { Icon, type IconName } from '@/components/ui/icons';
import { SecondaryButton, SectionHeader } from '@/components/ui';
import { HERO_TITLE, REQUEST_CARD } from '@/components/ui/html';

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
      <h1 className={`${HERO_TITLE} pt-6`}>Data exports</h1>
      <p className="mb-6 mt-[9px] text-[15px] leading-[1.45] text-[var(--muted)]">
        Download clinic data as CSV. Admin only — the file is generated in
        your browser session and sent nowhere else.
      </p>

      <SectionHeader title="Download" icon="download" />
      <div className="grid items-start gap-[17px] sm:grid-cols-2">
        {EXPORTS.map((def) => (
          <div key={def.key} className={`${REQUEST_CARD} flex flex-col items-start gap-3`}>
            <span
              className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[11px]"
              style={{ background: 'var(--grad-tint)', color: 'var(--brand-strong)' }}
              aria-hidden="true"
            >
              <Icon name={def.icon} size={22} />
            </span>
            <div>
              <p className="t-headline">{def.title}</p>
              <p className="t-footnote mt-0.5" style={{ color: 'var(--muted)' }}>
                {def.desc}
              </p>
            </div>
            <SecondaryButton
              label={busyKey === def.key ? 'Preparing…' : 'Download CSV'}
              icon="download"
              compact
              disabled={busyKey !== null}
              onClick={() => run(def)}
            />
          </div>
        ))}
      </div>

      {error ? (
        <p className="t-body mt-3" role="alert" style={{ color: 'var(--red)' }}>
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="t-body mt-3 break-all" role="status" style={{ color: 'var(--green)' }}>
          {notice}
        </p>
      ) : null}
    </>
  );
}
