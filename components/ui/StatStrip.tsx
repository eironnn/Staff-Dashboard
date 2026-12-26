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
    <div className="card stat-fade flex px-2 py-3 min-[480px]:px-4">
      {stats.map((s, i) => (
        <div key={s.label} className="flex min-w-0 flex-1 items-stretch">
          {i > 0 ? (
            <div
              aria-hidden="true"
              className="my-1 w-px shrink-0"
              style={{ background: 'color-mix(in srgb, var(--taupe) 28%, transparent)' }}
            />
          ) : null}
          {s.href ? (
            <Link
              href={s.href}
              aria-label={`${s.label}: ${s.value}`}
              className="pressable flex min-w-0 flex-1 flex-col items-center gap-[5px] px-1 text-center min-[480px]:px-2"
            >
              <span style={{ color: 'var(--terracotta)' }}>
                <Icon name={s.icon} size={17} />
              </span>
              <span className="t-footnote-emph max-w-full text-[15px] [overflow-wrap:anywhere]">{s.value}</span>
              <span className="t-caption max-w-full break-words text-center">{s.label}</span>
            </Link>
          ) : (
            <div className="flex min-w-0 flex-1 flex-col items-center gap-[5px] px-1 text-center min-[480px]:px-2">
              <span style={{ color: 'var(--terracotta)' }}>
                <Icon name={s.icon} size={17} />
              </span>
              <span className="t-footnote-emph max-w-full text-[15px] [overflow-wrap:anywhere]">{s.value}</span>
              <span className="t-caption max-w-full break-words text-center">{s.label}</span>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
