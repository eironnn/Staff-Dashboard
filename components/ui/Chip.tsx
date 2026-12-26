import { Icon, type IconName } from './icons';

// StatusChip — pill, chipBg/chipText, 13px bold. FilterPill — selectable pill,
// selected = terracottaDeep fill + white text (min-height 36, press scale).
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
    <span className={`chip ${compact ? 'chip-compact' : ''} ${className}`}>
      {icon ? <Icon name={icon} size={compact ? 11 : 13} strokeWidth={2.2} /> : null}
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
      className="pressable inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-[13px] font-semibold"
      style={
        selected
          ? { background: 'var(--terracotta-deep)', color: '#fff', border: '1px solid var(--terracotta-deep)' }
          : {
              background: 'var(--card)',
              color: 'var(--espresso)',
              border: '1px solid color-mix(in srgb, var(--taupe) 45%, transparent)',
            }
      }
    >
      {icon ? (
        <Icon
          name={icon}
          size={14}
          strokeWidth={2.1}
          className={selected ? '' : ''}
        />
      ) : null}
      <span style={selected ? undefined : { color: 'var(--espresso)' }}>{label}</span>
    </button>
  );
}
