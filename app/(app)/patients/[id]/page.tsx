import { pageGate } from '@/lib/page-gate';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import {
  ROLE_LABEL,
  ageLabel,
  formatDate,
  getPet,
  getReminders,
} from '@/lib/data';
import { getCurrentDemoUser } from '@/lib/session';
import { can } from '@/lib/access';
import {
  Chip,
  DataRow,
  FadeIn,
  Icon,
  PetPhoto,
  RowList,
  SectionHeader,
  StatStrip,
} from '@/components/ui';
import { PetAllergyFlag } from '@/components/PetAllergyFlag';
import { MedicalRecords } from '@/components/medical/MedicalRecords';
import { CARD_PAD, HERO_TITLE } from '@/components/ui/html';

// The profile reads the demo session (vet/admin medical-edit guard) at
// request time, so it opts out of instant-navigation prerendering.
export const instant = false;

export default async function PatientDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const denied = await pageGate('patients', 'Patients are for clinic staff.');
  if (denied) return denied;
  const { id } = await params;
  const pet = getPet(id);
  if (!pet) notFound();
  const user = await getCurrentDemoUser();
  const canEditMedical = can(user.role, 'patientsMedicalEdit');
  const plainAllergies = pet.allergies.filter(
    (a) => !pet.allergyFlags.some((f) => f.allergen.toLowerCase() === a.toLowerCase()),
  );
  const hasFlags =
    pet.allergyFlags.length > 0 || pet.chronicConditions.length > 0 || plainAllergies.length > 0;
  // Vaccinations with a pending reminder (server-fresh): MedicalRecords
  // must not read these from the client bundle — it goes stale after
  // reminder mutations and causes a hydration mismatch.
  const pendingForPet = getReminders().filter(
    (r) => r.petId === id && r.status === 'pending',
  );
  const initialRemindedVaccinationIds = pet.vaccinations
    .filter((v) => pendingForPet.some((r) => r.source === v.name))
    .map((v) => v.id);

  return (
    <>
      <Link
        href="/patients"
        className="t-footnote-emph inline-flex min-h-[44px] items-center gap-1 pt-4 lg:hidden"
        style={{ color: 'var(--brand-strong)' }}
      >
        <Icon name="chevronLeft" size={16} strokeWidth={2.2} />
        Patients
      </Link>
      <FadeIn index={0}>
        <div className={`${CARD_PAD} mt-3`}>
          <div className="flex flex-wrap items-center gap-4">
            <PetPhoto name={pet.name} photoUrl={pet.photoUrl} size={112} radius={16} decorative />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className={`${HERO_TITLE} min-w-0 flex-1 break-words`}>{pet.name}</h1>
                <Chip label={pet.petCode} />
              </div>
              <p className="mt-[9px] text-[13px] text-[var(--muted)]">
                {pet.breed} · {pet.sex}, {ageLabel(pet.birthDate)}
              </p>
              <div className="mt-3 grid grid-cols-2 gap-[10px] min-[621px]:grid-cols-3">
                {[
                  ['Breed', pet.breed],
                  ['Age', ageLabel(pet.birthDate)],
                  ['Sex', pet.sex],
                  ['Weight', `${pet.weightKg} kg`],
                  ['Microchip', pet.microchip],
                  ['Patient code', pet.petCode],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-[10px] border border-[var(--line)] bg-[var(--raised)] p-[13px]">
                    <span className="block text-[10px] text-[var(--muted)]">{label}</span>
                    <strong className="mt-[2px] block break-words text-[12px] text-[var(--title)]">{value}</strong>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-1.5" aria-label="Health flags">
            <PetAllergyFlag petId={pet.id} />
            {pet.chronicConditions.map((c) => (
              <span
                key={c}
                className="inline-flex max-w-full items-center gap-[5px] rounded-full px-[9px] py-[6px] text-[10px] font-[850] [overflow-wrap:anywhere]"
                style={{
                  color: 'var(--amber)',
                  background: 'var(--amber-bg)',
                  border: '1px solid color-mix(in srgb, var(--amber) 45%, var(--line))',
                }}
              >
                <Icon name="info" size={11} strokeWidth={2.4} />
                {c}
              </span>
            ))}
            {plainAllergies.map((a) => (
              <Chip key={a} label={`Allergy: ${a}`} compact />
            ))}
            {!hasFlags ? (
              <p className="t-footnote">No known allergies or chronic conditions.</p>
            ) : null}
          </div>
        </div>
      </FadeIn>

      <SectionHeader title="Vitals" />
      <FadeIn index={1}>
        <StatStrip
          stats={pet.vitals.map((v) => ({
            icon: v.icon,
            value: `${v.value} ${v.unit}`,
            label: v.label,
          }))}
        />
      </FadeIn>

      <FadeIn index={2}>
        <MedicalRecords
          petId={pet.id}
          petName={pet.name}
          canEdit={canEditMedical}
          visits={pet.visits}
          vaccinations={pet.vaccinations}
          labResults={pet.labResults}
          prescriptions={pet.prescriptions}
          weightHistory={pet.weightHistory}
          initialRemindedVaccinationIds={initialRemindedVaccinationIds}
        />
      </FadeIn>

      <SectionHeader title="Timeline" />
      <FadeIn index={3}>
        <RowList>
          {pet.timeline.map((t) => (
            <DataRow
              key={t.id}
              icon="doc"
              title={t.title}
              subtitle={`${formatDate(t.date)} · ${t.staffName} (${ROLE_LABEL[t.role]})`}
              detail={t.detail}
            />
          ))}
        </RowList>
      </FadeIn>

      <SectionHeader title="Documents" />
      <FadeIn index={4}>
        <RowList>
          {pet.docs.map((d) => (
            <DataRow
              key={d.name}
              icon="doc"
              title={d.name}
              subtitle={`${d.kind} · ${formatDate(d.date)}`}
              trailing={<span className="t-caption shrink-0">{d.sizeKb} KB</span>}
            />
          ))}
        </RowList>
      </FadeIn>
    </>
  );
}
