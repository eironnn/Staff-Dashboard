import Link from 'next/link';
import { Icon, type IconName } from './icons';

// StatStrip — exact-HTML .stats/.stat: gradient-tinted glass cards,
// radius 20 (14 mobile), padding 17 (14 mobile), 11px/720 muted label,
// 29px display value (25 mobile), 10px taupe hint. A stat with `href`
// renders as a link, like the HTML button stats.
export interface Stat {
  icon: IconName | string;
  value: string;
  label: string;
  href?: string;
  /** .stat small line; defaults to a tap hint when linked. */
  hint?: string;
}

const STAT_CLS =
  'block w-full rounded-[14px] border border-[var(--line)] bg-[linear-gradient(165deg,var(--card,var(--surface))_52%,color-mix(in_srgb,var(--brand-soft)_68%,var(--card,var(--surface))))] p-[14px] text-left shadow-[var(--glass-sheen),var(--shadow)] [backdrop-filter:var(--glass-blur)] min-[621px]:rounded-[20px] min-[621px]:p-[17px]';

function StatBody({ s }: { s: Stat }) {
  const hint = s.hint ?? (s.href ? 'Tap to open' : undefined);
  return (
    <>
      <span className="flex items-center gap-1.5 text-[11px] font-[720] text-[var(--muted)]">
        <span className="shrink-0 text-[var(--brand)]" aria-hidden="true">
          <Icon name={s.icon} size={14} strokeWidth={2.1} />
        </span>
        <span className="min-w-0 break-words">{s.label}</span>
      </span>
      <strong className="mt-3 block font-[family-name:var(--font-display)] text-[25px] font-[760] leading-[1] tracking-[-.04em] text-[var(--title,var(--ink))] [overflow-wrap:anywhere] min-[621px]:text-[29px]">
        {s.value}
      </strong>
      {hint ? (
        <small className="mt-[7px] block text-[10px] text-[var(--taupe)]">{hint}</small>
      ) : null}
    </>
  );
}

export function StatStrip({ stats }: { stats: Stat[] }) {
  return (
    <div className="mb-5 grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(160px,100%),1fr))] min-[621px]:gap-3">
      {stats.map((s) =>
        s.href ? (
          <Link
            key={s.label}
            href={s.href}
            aria-label={`${s.label}: ${s.value}`}
            className={`${STAT_CLS} transition-[border-color,transform] duration-150 hover:border-[var(--taupe)] active:scale-[.99] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-[color-mix(in_srgb,var(--brand)_32%,transparent)] focus-visible:outline-offset-2`}
          >
            <StatBody s={s} />
          </Link>
        ) : (
          <div key={s.label} className={STAT_CLS}>
            <StatBody s={s} />
          </div>
        ),
      )}
    </div>
  );
}
