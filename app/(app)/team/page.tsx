import { pageGate } from '@/lib/page-gate';
import {
  ROLE_LABEL,
  availabilitySummary,
  getStaff,
  getTeamMembers,
} from '@/lib/data';
import { ACCESS_ROLE_LABEL } from '@/lib/access';

// Availability summaries change when hours are saved on /availability,
// so this segment reads the roster per request instead of a build-time
// snapshot.
export const instant = false;
import { FadeIn, Avatar } from '@/components/ui';
import {
  CARD,
  CARD_PAD,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
  SNAPSHOT,
} from '@/components/ui/html';

export default async function TeamPage() {
  const denied = await pageGate('teamView', 'The team page is for clinic staff.');
  if (denied) return denied;
  const staff = getStaff();
  // Protected oversight rows sit above the clinical roster, labelled by
  // access role (never by their placeholder clinical role).
  const protectedRows = getTeamMembers()
    .filter((m) => m.accessRole === 'superAdmin' || m.accessRole === 'admin')
    .sort((a, b) => (a.accessRole === 'superAdmin' ? -1 : 1) - (b.accessRole === 'superAdmin' ? -1 : 1));

  return (
    <>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Team</h1>
          <p className={HERO_SUB}>Everyone who keeps the clinic running.</p>
        </div>
        <span className={SNAPSHOT}>{staff.length + protectedRows.length} team members</span>
      </div>
      <FadeIn index={0}>
        <article className={CARD_PAD}>
          <div className={SECTION_HEAD}>
            <div>
              <h2 className={SECTION_TITLE}>Team access</h2>
              <p className={SECTION_SUB}>Roles and weekly availability.</p>
            </div>
          </div>
          <div>
            {protectedRows.map((s) => (
              <div
                key={s.id}
                className="grid grid-cols-[38px_minmax(0,1fr)_auto] items-center gap-3 border-b border-[var(--line)] py-[13px] last:border-b-0"
              >
                <Avatar src={s.photoUrl} name={s.name} initials={s.initials} size={38} decorative />
                <div className="min-w-0">
                  <strong className="block truncate text-[11px] font-[700] leading-[1.35] text-[var(--title)]">
                    {s.name}
                  </strong>
                  <span className="mt-[2px] block text-[9px] leading-[1.4] text-[var(--muted)]">
                    {ACCESS_ROLE_LABEL[s.accessRole as 'superAdmin' | 'admin']}
                    {s.loginEmail ? ` · ${s.loginEmail}` : ''}
                  </span>
                </div>
                <span className="max-w-[140px] text-right text-[9px] leading-[1.4] text-[var(--muted)]">
                  Protected account
                </span>
              </div>
            ))}
            {staff.map((s) => (
              <div
                key={s.id}
                className="grid grid-cols-[38px_minmax(0,1fr)_auto] items-center gap-3 border-b border-[var(--line)] py-[13px] last:border-b-0"
              >
                <Avatar src={s.photoUrl} name={s.name} initials={s.initials} size={38} decorative />
                <div className="min-w-0">
                  <strong className="block truncate text-[11px] font-[700] leading-[1.35] text-[var(--title)]">
                    {s.name}
                  </strong>
                  <span className="mt-[2px] block text-[9px] leading-[1.4] text-[var(--muted)]">
                    {ROLE_LABEL[s.role]} · {s.contact}
                  </span>
                </div>
                <span className="max-w-[140px] text-right text-[9px] leading-[1.4] text-[var(--muted)]">
                  {availabilitySummary(s.id)}
                </span>
              </div>
            ))}
          </div>
        </article>
      </FadeIn>
      <div className="mt-[17px] grid items-start gap-3 min-[621px]:grid-cols-2">
        {staff.map((s) => (
          <article key={s.id} className={`${CARD} p-[15px] min-[621px]:p-5`}>
            <div className="flex items-center gap-[11px]">
              <Avatar src={s.photoUrl} name={s.name} initials={s.initials} size={42} decorative />
              <div className="min-w-0 flex-1">
                <strong className="block truncate text-[13px] font-[700] leading-[1.35] text-[var(--title)]">
                  {s.name}
                </strong>
                <span className="mt-[2px] block text-[10px] leading-[1.4] text-[var(--muted)]">
                  {s.focus} · {s.years} yrs
                </span>
              </div>
            </div>
            <p className="mb-0 mt-[11px] text-[11px] leading-[1.45] text-[var(--muted)]">{s.bio}</p>
          </article>
        ))}
      </div>
    </>
  );
}
