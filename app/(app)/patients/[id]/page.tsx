import { pageGate } from '@/lib/page-gate';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import {
  ROLE_LABEL,
  ageLabel,
  formatDate,
  getPet,
  getPets,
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
  SoftCard,
  StatStrip,
} from '@/components/ui';
import { PetAllergyFlag } from '@/components/PetAllergyFlag';
import { MedicalRecords } from '@/components/medical/MedicalRecords';

// The profile reads the demo session (vet/admin medical-edit guard) at
// request time, so it opts out of instant-navigation prerendering.
export const instant = false;

export function generateStaticParams() {
  return getPets().map((p) => ({ id: p.id }));
}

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
        className="t-footnote-emph inline-flex items-center gap-1 pt-6 lg:hidden"
        style={{ color: 'var(--terracotta-text)' }}
      >
        <Icon name="chevronLeft" size={16} strokeWidth={2.2} />
        Patients
      </Link>
      <FadeIn index={0}>
        <SoftCard className="mt-3">
          <div className="flex items-center gap-4">
            <PetPhoto name={pet.name} photoUrl={pet.photoUrl} size={84} radius={22} decorative />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="t-title1 flex-1">{pet.name}</h1>
                <Chip label={pet.petCode} />
              </div>
              <p className="t-footnote mt-2">
                {pet.breed} · {pet.sex}, {ageLabel(pet.birthDate)} · {pet.weightKg} kg
              </p>
              <p className="t-caption mt-1">Microchip {pet.microchip}</p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-1.5" aria-label="Health flags">
            <PetAllergyFlag petId={pet.id} />
            {pet.chronicConditions.map((c) => (
              <span
                key={c}
                className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-semibold"
                style={{
                  color: 'var(--terracotta-text)',
                  border: '1.5px solid var(--terracotta-text)',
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
        </SoftCard>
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
