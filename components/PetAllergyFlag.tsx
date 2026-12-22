// PetAllergyFlag — shared allergy-flag chip (Phase K1).
// Surfaced next to the pet's name on the pet profile, triage cases, and
// booking rows: text + color, never color alone.
import { getPet, type AllergySeverity } from '@/lib/data';
import { Icon } from './ui';

const SEVERITY_LABEL: Record<AllergySeverity, string> = {
  mild: 'Mild',
  moderate: 'Moderate',
  severe: 'Severe',
};

const SEVERITY_COLOR: Record<AllergySeverity, string> = {
  mild: 'var(--warning)',
  moderate: 'var(--terracotta-text)',
  severe: 'var(--destructive)',
};

export function PetAllergyFlag({ petId }: { petId: string }) {
  const pet = getPet(petId);
  if (!pet || pet.allergyFlags.length === 0) return null;
  const summary = pet.allergyFlags
    .map((f) => `${f.allergen} (${SEVERITY_LABEL[f.severity]})`)
    .join(', ');
  return (
    <span className="inline-flex flex-wrap gap-1" role="note" aria-label={`Allergy flags: ${summary}`}>
      {pet.allergyFlags.map((f) => (
        <span
          key={f.allergen}
          title={f.note}
          className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-semibold"
          style={{ color: SEVERITY_COLOR[f.severity], border: `1.5px solid ${SEVERITY_COLOR[f.severity]}` }}
        >
          <Icon name="alert" size={11} strokeWidth={2.4} />
          Allergy: {f.allergen} · {SEVERITY_LABEL[f.severity]}
        </span>
      ))}
    </span>
  );
}
