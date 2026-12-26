// Patients list — no list view exists in the HTML file (pets open
// from search/clients/schedule), so this keeps the HTML language:
// hero, .inventory-tools search, .schedule-row list in a card.
'use client';

import { useState } from 'react';
import { ageLabel, type Pet } from '@/lib/data';
import { Chip, DataRow, FadeIn, Icon, PetPhoto, RowList } from '@/components/ui';
import { CONTROL, EMPTY_STATE, HERO, HERO_TITLE, SNAPSHOT } from '@/components/ui/html';

export default function PatientsScreen({ pets: allPets }: { pets: Pet[] }) {
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const pets = allPets.filter(
    (p) => !needle || `${p.name} ${p.petCode} ${p.breed}`.toLowerCase().includes(needle),
  );

  return (
    <>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Patients</h1>
        </div>
        <span className={SNAPSHOT}>{allPets.length} patients</span>
      </div>
      <div className="mb-[14px] flex items-center gap-[10px]">
        <label className="relative min-w-0 flex-1 min-[621px]:max-w-[340px]">
          <span className="sr-only">Search patients</span>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-[11px] top-1/2 -translate-y-1/2 text-[var(--taupe)]"
          >
            <Icon name="search" size={16} />
          </span>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by name, breed, or patient code"
            autoComplete="off"
            className={`${CONTROL} pl-[35px]`}
          />
        </label>
      </div>

      {pets.length === 0 ? (
        <div className={EMPTY_STATE}>
          <strong className="text-[var(--title)]">No patients match that search.</strong>
          <br />
          Try a name, a breed, or a patient code.
        </div>
      ) : (
        <FadeIn index={0}>
          <RowList>
            {pets.map((p) => (
              <DataRow
                key={p.id}
                leading={<PetPhoto name={p.name} photoUrl={p.photoUrl} decorative />}
                title={p.name}
                subtitle={`${p.breed} · ${p.sex}, ${ageLabel(p.birthDate)}`}
                label={`${p.name}, ${p.petCode}`}
                trailing={<Chip label={p.petCode} />}
                href={`/patients/${p.id}`}
              />
            ))}
          </RowList>
        </FadeIn>
      )}
    </>
  );
}
