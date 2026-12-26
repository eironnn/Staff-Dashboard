// Patients — client screen. The list is seeded per request by page.tsx
// (server-wrapper pattern) and rendered from props on every render, so
// pet records edited elsewhere never show a stale client-bundle copy.
// Only the search query is local state.
'use client';

import { useState } from 'react';
import { ageLabel, type Pet } from '@/lib/data';
import { Chip, DataRow, FadeIn, Icon, PetPhoto, RowList } from '@/components/ui';
import { HERO_TITLE } from '@/components/ui/html';

export default function PatientsScreen({ pets: allPets }: { pets: Pet[] }) {
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const pets = allPets.filter(
    (p) => !needle || `${p.name} ${p.petCode}`.toLowerCase().includes(needle),
  );

  return (
    <>
      <h1 className={`${HERO_TITLE} mb-6 pt-6`}>Patients</h1>
      <div
        className="flex min-h-[48px] max-w-[420px] items-center gap-2 px-4"
        style={{ background: 'var(--field)', border: '1px solid var(--line)', borderRadius: 999, boxShadow: '0 1px 2px rgba(42,26,14,.04)' }}
      >
        <span style={{ color: 'var(--taupe)' }} aria-hidden="true">
          <Icon name="search" size={20} />
        </span>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search name or patient code"
          aria-label="Search patients by name or patient code"
          className="t-body w-full bg-transparent py-3 outline-none placeholder:text-[var(--taupe)]"
        />
      </div>

      <FadeIn index={0}>
        <div className="pt-4">
          <RowList>
            {pets.map((p) => (
              <DataRow
                key={p.id}
                leading={<PetPhoto name={p.name} photoUrl={p.photoUrl} decorative />}
                title={p.name}
                subtitle={`${p.breed} · ${p.sex}, ${ageLabel(p.birthDate)}`}
                label={`${p.name}, ${p.petCode}`}
                trailing={<Chip label={p.petCode} compact />}
                href={`/patients/${p.id}`}
              />
            ))}
          </RowList>
        </div>
      </FadeIn>
      {pets.length === 0 ? (
        <p className="mt-4 break-words rounded-[16px] border border-dashed border-[var(--taupe)] p-8 text-center text-[12px] text-[var(--muted)] [overflow-wrap:anywhere]">No patients match “{q.trim()}”.</p>
      ) : null}
    </>
  );
}
