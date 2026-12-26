import { Icon, type IconName } from './icons';
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY } from './html';

// PrimaryButton / SecondaryButton — exact-HTML .primary/.secondary/
// .danger-btn: radius 11, padding 0/15, 12px/800, min-height 44,
// gradient brand fill with inset sheen + brand glow; destructive is
// the transparent red-outline danger button. `compact` is kept for
// call-site compatibility — HTML final padding is 0/15 for every button.
interface BtnProps {
  label: string;
  icon?: IconName | string;
  onClick?: () => void;
  compact?: boolean;
  disabled?: boolean;
}

function Base({ label, icon, onClick, kind, disabled = false }: BtnProps & { kind: 'primary' | 'secondary' | 'destructive' }) {
  const cls = kind === 'primary' ? BTN_PRIMARY : kind === 'destructive' ? BTN_DANGER : BTN_SECONDARY;
  return (
    <button type="button" onClick={onClick} disabled={disabled || !onClick} className={cls} aria-label={label}>
      {icon ? <Icon name={icon} size={16} strokeWidth={2.2} /> : null}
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
