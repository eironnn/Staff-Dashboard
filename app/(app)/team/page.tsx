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

export default async function TeamPage() {
  const denied = await pageGate('teamView', 'The team page is for clinic staff.');
  if (denied) return denied;
  const staff = getStaff();

  return (
    <>
      <h1 className="t-large-title pb-2 pt-6">Team</h1>
      <p className="t-footnote pb-2" style={{ color: 'var(--ink-soft)' }}>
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
      {staff.map((s) => (
        <div key={s.id} className="pt-3">
          <p className="t-headline">
            {s.name} <span className="t-footnote">· {s.years} yrs</span>
          </p>
          <p className="t-footnote">{s.focus}</p>
          <p className="t-body pt-1">{s.bio}</p>
        </div>
      ))}
    </>
  );
}
