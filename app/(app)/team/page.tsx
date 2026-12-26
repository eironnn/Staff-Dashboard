import { pageGate } from '@/lib/page-gate';
import {
  ROLE_LABEL,
  availabilitySummary,
  getStaff,
} from '@/lib/data';

// Availability summaries change when hours are saved on /availability,
// so this segment reads the roster per request instead of a build-time
// snapshot.
export const instant = false;
import { DataRow, FadeIn, RowList, SectionHeader, Avatar } from '@/components/ui';
import { HERO_TITLE, REQUEST_CARD } from '@/components/ui/html';

export default async function TeamPage() {
  const denied = await pageGate('teamView', 'The team page is for clinic staff.');
  if (denied) return denied;
  const staff = getStaff();

  return (
    <>
      <h1 className={`${HERO_TITLE} pt-6`}>Team</h1>
      <p className="mb-6 mt-[9px] text-[15px] leading-[1.45] text-[var(--muted)]">
        Everyone who keeps the clinic running.
      </p>
      <SectionHeader title={`${staff.length} team members`} />
      <FadeIn index={0}>
        <RowList>
          {staff.map((s) => (
            <DataRow
              key={s.id}
              leading={<Avatar src={s.photoUrl} name={s.name} initials={s.initials} size={40} decorative />}
              title={s.name}
              subtitle={`${ROLE_LABEL[s.role]} · ${s.contact}`}
              label={`${s.name}, ${ROLE_LABEL[s.role]}`}
              trailing={
                <span className="t-footnote max-w-[104px] shrink-0 text-right min-[560px]:max-w-[140px]">
                  {availabilitySummary(s.id)}
                </span>
              }
            />
          ))}
        </RowList>
      </FadeIn>
      <div className="mt-[17px] grid grid-cols-1 items-start gap-[17px] min-[900px]:grid-cols-2">
        {staff.map((s) => (
          <div key={s.id} className={REQUEST_CARD}>
            <div className="flex items-center gap-[11px]">
              <Avatar src={s.photoUrl} name={s.name} initials={s.initials} size={42} decorative />
              <p className="min-w-0">
                <span className="block truncate text-[13px] font-[800] text-[var(--title)]">
                  {s.name} <span className="font-[650] text-[var(--taupe)]">· {s.years} yrs</span>
                </span>
                <span className="mt-[2px] block text-[10px] text-[var(--muted)]">{s.focus}</span>
              </p>
            </div>
            <p className="mt-[7px] text-[12px] leading-[1.55] text-[var(--muted)]">{s.bio}</p>
          </div>
        ))}
      </div>
    </>
  );
}
