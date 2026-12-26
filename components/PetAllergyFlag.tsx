// PetAllergyFlag — shared allergy-flag chip (Phase K1), styled as the
// exact-HTML .rx chip (red on red-bg, 10px/850 pill); milder severities
// step down through amber / brand tones. Text + color, never color alone.
import { getPet, type AllergySeverity } from '@/lib/data';
import { Icon } from './ui';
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
          style={
            f.severity === 'severe'
              ? { border: '1px solid color-mix(in srgb, var(--red, var(--destructive)) 45%, transparent)' }
              : undefined
          }
        >
          <Icon name="alert" size={11} strokeWidth={2.4} />
          Allergy: {f.allergen} · {SEVERITY_LABEL[f.severity]}
        </span>
      ))}
    </span>
  );
}
