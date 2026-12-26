import type { IconName } from './icons';
import { BADGE, BADGE_TONE, SEG_BTN, SEG_BTN_ACTIVE } from './html';

// Chip — exact-HTML .code-chip: pill, 10px/850, padding 6/9,
// brand-soft surface, brand-strong label, letter-spacing .12em,
// no dot and no icon (only .badge carries the dot).
// FilterPill — .seg-btn: radius 9, padding 10/14, 12px/780,
// active = card surface + soft shadow (pair with a .segmented
// track where the HTML does); 44px target kept for tablet.
export function Chip({
  label,
  className = '',
}: {
  label: string;
  /** Kept for call-site compatibility; HTML chips have no icon. */
  icon?: IconName | string;
  /** Kept for call-site compatibility; HTML padding is 6/9 for all. */
  compact?: boolean;
  className?: string;
}) {
  return (
    <span className={`${BADGE} ${BADGE_TONE.brand} tracking-[.12em] ${className}`}>
      <span className="min-w-0 truncate">{label}</span>
    </span>
  );
}

export function FilterPill({
  label,
  selected,
  onSelect,
}: {
  label: string;
  selected: boolean;
  onSelect: () => void;
  /** Kept for call-site compatibility; HTML .seg-btn is text-only. */
  icon?: IconName | string;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={`${SEG_BTN} ${selected ? SEG_BTN_ACTIVE : 'hover:text-[var(--text,var(--ink))]'}`}
    >
      <span>{label}</span>
    </button>
  );
}
