// PetAllergyFlag — exact-HTML patient flags: severe = .rx chip
// (red on red-bg, 10px/850 pill, no dot, no icon); milder severities
// = .badge with the 6px currentColor dot (amber / brand tones).
// Text + color, never color alone.
import { getPet, type AllergySeverity } from '@/lib/data';
import { BADGE, BADGE_TONE, type BadgeTone } from './ui/html';

const SEVERITY_LABEL: Record<AllergySeverity, string> = {
  mild: 'Mild',
  moderate: 'Moderate',
  severe: 'Severe',
};

const SEVERITY_TONE: Record<AllergySeverity, BadgeTone> = {
  mild: 'amber',
  moderate: 'brand',
  severe: 'red',
};

export function PetAllergyFlag({ petId }: { petId: string }) {
  const pet = getPet(petId);
  if (!pet || pet.allergyFlags.length === 0) return null;
  const summary = pet.allergyFlags
    .map((f) => `${f.allergen} (${SEVERITY_LABEL[f.severity]})`)
    .join(', ');
  return (
    <span className="inline-flex flex-wrap gap-1.5" role="note" aria-label={`Allergy flags: ${summary}`}>
      {pet.allergyFlags.map((f) => (
        <span
          key={f.allergen}
          title={f.note}
          className={`${BADGE} ${BADGE_TONE[SEVERITY_TONE[f.severity]]} shrink-0`}
        >
          {f.severity !== 'severe' ? (
            <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
          ) : null}
          <span className="min-w-0 truncate">
            Allergy: {f.allergen} · {SEVERITY_LABEL[f.severity]}
          </span>
        </span>
      ))}
    </span>
  );
}
