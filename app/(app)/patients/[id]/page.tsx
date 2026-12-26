import { pageGate } from '@/lib/page-gate';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import {
  ROLE_LABEL,
  ROUTE_LABEL,
  SEED_TODAY,
  ageLabel,
  formatDate,
  getAppointments,
  getOwners,
  getPet,
  getReminders,
  getService,
  getTriageQueue,
} from '@/lib/data';
import { getCurrentDemoUser } from '@/lib/session';
import { can } from '@/lib/access';
import { FadeIn, PetPhoto, StatStrip } from '@/components/ui';
import { PetAllergyFlag } from '@/components/PetAllergyFlag';
import { MedicalRecords } from '@/components/medical/MedicalRecords';
import {
  BADGE,
  BADGE_TONE,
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

// Exact-HTML view-patient: back button, hero (name / breed · code /
// "Pet profile" snapshot), profile card (.pet-profile 300px photo +
// facts incl. Owner + Patient since from the linked client record,
// care notes, flag row, pet actions), "Care at a glance", then
// MedicalRecords (visits / records grid / discharge). Vitals,
// timeline and documents are backend extras kept after, in HTML
// card/mini-row language.
export const instant = false;

function monthYear(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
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

  // Owner card data: pet -> client via the hydrated owners list
  // (petIds, or denormalized petSummaries from the API).
  const owner = getOwners().find(
    (o) => o.petIds.includes(pet.id) || o.petSummaries?.some((p) => p.id === pet.id),
  );

  const pendingForPet = getReminders().filter(
    (r) => r.petId === id && r.status === 'pending',
  );
  const initialRemindedVaccinationIds = pet.vaccinations
    .filter((v) => pendingForPet.some((r) => r.source === v.name))
    .map((v) => v.id);

  // Care at a glance, derived from hydrated appointments/triage.
  const petAppts = getAppointments()
    .filter((a) => a.petId === pet.id && a.status !== 'cancelled')
    .sort((a, b) => a.start.localeCompare(b.start));
  const currentVisit =
    petAppts.find((a) => a.start.slice(0, 10) >= SEED_TODAY) ?? petAppts[petAppts.length - 1];
  const currentVisitLabel = currentVisit
    ? (currentVisit.serviceName ?? getService(currentVisit.serviceId).name)
    : 'No visits booked';
  const triageCase = getTriageQueue()
    .filter((t) => t.petId === pet.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const careNotes =
    [
      ...pet.allergyFlags.map((f) => `Allergy: ${f.allergen}${f.note ? ` — ${f.note}` : ''}`),
      ...pet.chronicConditions,
      ...plainAllergies.map((a) => `Allergy: ${a}`),
    ].join('. ') || 'No care notes on file.';

  const facts: [string, string][] = [
    ['Breed', pet.breed],
    ['Age', ageLabel(pet.birthDate)],
    ['Sex', pet.sex],
    ['Weight', `${pet.weightKg} kg`],
    ['Owner', owner?.name ?? 'No owner on file'],
    ['Patient since', owner ? monthYear(owner.joinedAt) : '—'],
  ];

  return (
    <>
      <Link href="/patients" className={`${BTN_SECONDARY} mb-[18px]`}>
        ← Back to Patients
      </Link>
      <div className={HERO}>
        <div className="min-w-0">
          <h1 className={`${HERO_TITLE} break-words`}>{pet.name}</h1>
          <p className={HERO_SUB}>
            {pet.breed} · {pet.petCode}
          </p>
        </div>
        <span className={SNAPSHOT}>Pet profile</span>
      </div>

      <FadeIn index={0}>
        <article className={CARD_PAD}>
          <div className="grid items-start gap-[22px] min-[861px]:grid-cols-[300px_minmax(0,1fr)]">
            <div className="[&_img]:object-[center_22%]">
              <PetPhoto
                name={pet.name}
                photoUrl={pet.photoUrl}
                radius={16}
                aspectRatio="4/3.4"
                className="border border-[var(--line)] shadow-[0_18px_38px_rgba(87,48,22,.18)]"
              />
            </div>
            <div className="min-w-0">
              <div className={SECTION_HEAD}>
                <div>
                  <h2 className={SECTION_TITLE}>Profile</h2>
                  <p className={SECTION_SUB}>Patient details on file at CarePaws.</p>
                </div>
                <span className={`${BADGE} ${BADGE_TONE.green} shrink-0`}>
                  <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
                  Active patient
                </span>
              </div>
              <div className="grid grid-cols-2 gap-[10px] min-[621px]:grid-cols-3">
                {facts.map(([label, value]) => (
                  <div
                    key={label}
                    className="rounded-[10px] border border-[var(--line)] bg-[var(--raised)] p-[13px]"
                  >
                    <span className="block text-[9px] leading-[1.35] text-[var(--muted)]">{label}</span>
                    <strong className="mt-[2px] block break-words text-[11px] font-[700] leading-[1.35] text-[var(--title)]">
                      {value}
                    </strong>
                  </div>
                ))}
              </div>
              {owner ? (
                <p className="mb-0 mt-2 text-[10px] leading-[1.45] text-[var(--muted)]">
                  {owner.phone}
                  {owner.email ? ` · ${owner.email}` : ''}
                  {owner.address ? ` · ${owner.address}` : ''} ·{' '}
                  <Link
                    href={`/clients?focus=${owner.id}`}
                    className="font-[800] text-[var(--accent-text,var(--brand))]"
                  >
                    View client
                  </Link>
                </p>
              ) : null}
              <div className="mt-[14px] rounded-[11px] bg-[var(--field)] p-3 text-[11px] leading-[1.45]">
                <strong className="mb-[2px] block font-[700] text-[var(--title)]">Care notes</strong>
                <span className="text-[var(--text)] [overflow-wrap:anywhere]">{careNotes}</span>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Health flags">
                <PetAllergyFlag petId={pet.id} />
                {pet.chronicConditions.map((c) => (
                  <span key={c} className={`${BADGE} ${BADGE_TONE.amber}`}>
                    <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
                    <span className="min-w-0 truncate">{c}</span>
                  </span>
                ))}
                {plainAllergies.map((a) => (
                  <span key={a} className={`${BADGE} ${BADGE_TONE.red}`}>
                    <span className="min-w-0 truncate">Allergy · {a}</span>
                  </span>
                ))}
              </div>
              <div className="mt-[14px] flex flex-wrap gap-[7px]">
                <Link href="/appointments" className={BTN_SECONDARY}>
                  View appointments
                </Link>
                <Link href="/inbox" className={BTN_SECONDARY}>
                  Message family
                </Link>
                <Link href="/orders" className={BTN_SECONDARY}>
                  View orders
                </Link>
              </div>
            </div>
          </div>
        </article>
      </FadeIn>

      <article className={`${CARD_PAD} mt-[17px]`}>
        <div className={SECTION_HEAD}>
          <div>
            <h2 className={SECTION_TITLE}>Care at a glance</h2>
            <p className={SECTION_SUB}>Linked activity already shown across today’s dashboard.</p>
          </div>
        </div>
        <div className="grid gap-[10px] min-[621px]:grid-cols-3">
          {(
            [
              ['Current visit', currentVisitLabel],
              ['Triage route', triageCase ? ROUTE_LABEL[triageCase.route] : 'No triage case'],
              // Orders carry no pet link in the hydrated data, so no
              // per-pet order state can be shown without inventing it.
              ['Order', 'Not linked to orders'],
            ] as [string, string][]
          ).map(([label, value]) => (
            <div
              key={label}
              className="rounded-[10px] border border-[var(--line)] bg-[var(--raised)] p-[13px]"
            >
              <span className="block text-[9px] leading-[1.35] text-[var(--muted)]">{label}</span>
              <strong className="mt-[2px] block break-words text-[11px] font-[700] leading-[1.35] text-[var(--title)]">
                {value}
              </strong>
            </div>
          ))}
        </div>
        <p className="mb-0 mt-2 text-[10px] leading-[1.45] text-[var(--muted)]">
          Microchip {pet.microchip} · Patient code {pet.petCode}
        </p>
      </article>

      <FadeIn index={1}>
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

      <div className="mt-[17px]">
        <div className={SECTION_HEAD}>
          <div>
            <h2 className={SECTION_TITLE}>Vitals</h2>
          </div>
        </div>
        <StatStrip
          stats={pet.vitals.map((v) => ({
            value: `${v.value} ${v.unit}`,
            label: v.label,
          }))}
        />
      </div>

      <article className={CARD_PAD}>
        <div className={SECTION_HEAD}>
          <div>
            <h2 className={SECTION_TITLE}>Timeline</h2>
          </div>
        </div>
        <div>
          {pet.timeline.map((t) => (
            <div key={t.id} className={MINI_ROW}>
              <div className="min-w-0">
                <strong className={MINI_TITLE}>{t.title}</strong>
                <span className={MINI_SUB}>
                  {formatDate(t.date)} · {t.staffName} ({ROLE_LABEL[t.role]}) · {t.detail}
                </span>
              </div>
            </div>
          ))}
        </div>
      </article>

      <article className={`${CARD_PAD} mt-[17px]`}>
        <div className={SECTION_HEAD}>
          <div>
            <h2 className={SECTION_TITLE}>Documents</h2>
          </div>
        </div>
        <div>
          {pet.docs.map((d) => (
            <div key={d.name} className={MINI_ROW}>
              <div className="min-w-0">
                <strong className={MINI_TITLE}>{d.name}</strong>
                <span className={MINI_SUB}>
                  {d.kind} · {formatDate(d.date)}
                </span>
              </div>
              <strong className="text-[11.5px] font-[700] text-[var(--title)]">{d.sizeKb} KB</strong>
            </div>
          ))}
        </div>
      </article>
    </>
  );
}
