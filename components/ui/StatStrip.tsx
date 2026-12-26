import Link from 'next/link';
import type { IconName } from './icons';

// StatStrip — exact-HTML .stats/.stat: 4 columns (2 at <=1120px),
// gap 12 (8 at <=620px), margin-bottom 20; gradient-tinted glass
// cards, radius 20 (14 mobile), padding 17 (14 mobile), NO icon —
// 11px/720 muted label, 29px display value (25 mobile) margin-top 12,
// 10px taupe sub margin-top 7. A stat with `href` renders as a link,
// like the HTML button stats (.stat:hover border taupe).
export interface Stat {
  /** Kept for call-site compatibility; HTML .stat has no icon. */
  icon?: IconName | string;
  value: string;
  label: string;
  href?: string;
  /** .stat small line. */
  hint?: string;
}

const STAT_CLS =
  'block w-full rounded-[14px] border border-[var(--line)] bg-[linear-gradient(165deg,var(--card,var(--surface))_52%,color-mix(in_srgb,var(--brand-soft)_68%,var(--card,var(--surface))))] p-[14px] text-left shadow-[var(--glass-sheen),var(--shadow)] [backdrop-filter:var(--glass-blur)] min-[621px]:rounded-[20px] min-[621px]:p-[17px]';

function StatBody({ s }: { s: Stat }) {
  return (
    <>
      <span className="block text-[11px] font-[720] leading-[1.35] text-[var(--muted)]">
        {s.label}
      </span>
      <strong className="mt-3 block font-[family-name:var(--font-display)] text-[25px] font-[700] leading-[1] tracking-[-.04em] text-[var(--title,var(--ink))] [overflow-wrap:anywhere] min-[621px]:text-[29px]">
        {s.value}
      </strong>
      {s.hint ? (
        <small className="mt-[7px] block text-[10px] leading-[1.35] text-[var(--taupe)]">{s.hint}</small>
      ) : null}
    </>
  );
}

export function StatStrip({ stats }: { stats: Stat[] }) {
  return (
    <div className="mb-5 grid grid-cols-2 gap-2 min-[621px]:gap-3 min-[1121px]:grid-cols-4">
      {stats.map((s) =>
        s.href ? (
          <Link
            key={s.label}
            href={s.href}
            aria-label={`${s.label}: ${s.value}`}
            className={`${STAT_CLS} cursor-pointer transition-[border-color] duration-150 hover:border-[var(--taupe)] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-[color-mix(in_srgb,var(--brand)_32%,transparent)] focus-visible:outline-offset-2`}
          >
            <StatBody s={s} />
          </Link>
        ) : (
          <article key={s.label} className={STAT_CLS}>
            <StatBody s={s} />
          </article>
        ),
      )}
    </div>
  );
}
