import { Icon, type IconName } from './icons';
import { BADGE, BADGE_TONE, SEG_BTN, SEG_BTN_ACTIVE } from './html';

// Chip — exact-HTML .code-chip/.route family: pill, 10px/850,
// padding 6/9, brand-soft surface. FilterPill — .seg-btn: radius 9,
// padding 10/14, 12px/780, active = card surface + soft shadow
// (pair with a .segmented track where the HTML does).
export function Chip({
  label,
  icon,
  compact = false,
  className = '',
}: {
  label: string;
  icon?: IconName | string;
  compact?: boolean;
  className?: string;
}) {
  return (
    <span className={`${BADGE} ${BADGE_TONE.brand} ${compact ? 'px-2 py-1' : ''} ${className}`}>
      {icon ? <Icon name={icon} size={11} strokeWidth={2.2} /> : null}
      <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
    </span>
  );
}

export function FilterPill({
  label,
  selected,
  onSelect,
  icon,
}: {
  label: string;
  selected: boolean;
  onSelect: () => void;
  icon?: IconName | string;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={`${SEG_BTN} ${selected ? SEG_BTN_ACTIVE : 'hover:text-[var(--text,var(--ink))]'}`}
    >
      {icon ? <Icon name={icon} size={14} strokeWidth={2.1} /> : null}
      <span>{label}</span>
    </button>
  );
}
