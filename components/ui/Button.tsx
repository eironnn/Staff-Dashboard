import { Icon, type IconName } from './icons';

// PrimaryButton / SecondaryButton — ported from common.dart.
// Primary: terracottaDeep fill + white text, 54px (compact 46), radius 16.
// Secondary: fieldBg fill, terracotta 35% border, terracottaText label, 52px.
// Destructive primary uses destructive fill. Disabled ghosts the whole button.
interface BtnProps {
  label: string;
  icon?: IconName | string;
  onClick?: () => void;
  compact?: boolean;
  disabled?: boolean;
}

function Base({ label, icon, onClick, kind, compact = false, disabled = false }: BtnProps & { kind: 'primary' | 'secondary' | 'destructive' }) {
  const cls = `btn pressable ${compact ? 'btn-compact' : ''} ${
    kind === 'primary' ? 'btn-primary' : kind === 'destructive' ? 'btn-destructive' : 'btn-secondary'
  }`;
  return (
    <button type="button" onClick={onClick} disabled={disabled || !onClick} className={cls} aria-label={label}>
      {icon ? <Icon name={icon} size={19} strokeWidth={2.2} /> : null}
      <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
    </button>
  );
}

export function PrimaryButton(props: BtnProps & { destructive?: boolean }) {
  return <Base {...props} kind={props.destructive ? 'destructive' : 'primary'} />;
}

export function SecondaryButton(props: BtnProps) {
  return <Base {...props} kind="secondary" />;
}
