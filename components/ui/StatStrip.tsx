import Link from 'next/link';
import { Icon, type IconName } from './icons';

// StatStrip — horizontal icon + value + label strip. Terracotta 17px icons,
// taupe hairline dividers, 15px semibold values, caption labels.
// A stat with `href` renders as a link (Phase A: tappable Today stats).
export interface Stat {
  icon: IconName | string;
  value: string;
  label: string;
  href?: string;
}

export function StatStrip({ stats }: { stats: Stat[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 min-[900px]:grid-cols-4 min-[900px]:gap-4">
      {stats.map((s) => (
        <div key={s.label} className="card flex min-w-0 px-4 py-4 min-[480px]:px-5">
                    {s.href ? (
            <Link
              href={s.href}
              aria-label={`${s.label}: ${s.value}`}
              className="pressable flex min-w-0 flex-1 flex-col items-start gap-2 text-left"
            >
              <span className="flex h-[38px] w-[38px] items-center justify-center rounded-[11px]" style={{ background: 'var(--brand-soft)', color: 'var(--brand-strong)' }}>
                <Icon name={s.icon} size={18} />
              </span>
              <span className="max-w-full text-[26px] font-[800] leading-none tracking-[-.04em] [overflow-wrap:anywhere]" style={{ color: 'var(--ink)' }}>{s.value}</span>
              <span className="t-caption max-w-full break-words">{s.label}</span>
            </Link>
          ) : (
            <div className="flex min-w-0 flex-1 flex-col items-start gap-2 text-left">
              <span className="flex h-[38px] w-[38px] items-center justify-center rounded-[11px]" style={{ background: 'var(--brand-soft)', color: 'var(--brand-strong)' }}>
                <Icon name={s.icon} size={18} />
              </span>
              <span className="max-w-full text-[26px] font-[800] leading-none tracking-[-.04em] [overflow-wrap:anywhere]" style={{ color: 'var(--ink)' }}>{s.value}</span>
              <span className="t-caption max-w-full break-words">{s.label}</span>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
