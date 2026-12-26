import { connection } from 'next/server';
import { getAnnouncements, getAuditLog, getBranches, getLeaveRequests, getTeamMembers, recentAuditEntries } from '@/lib/data';
import AdminScreen from './AdminScreen';
import { getCurrentDemoUser } from '@/lib/session';

// Admin home: the overview counts derive from data mutated on other pages
// (team invites on /admin/team, announcements on /announcements, audit
// entries everywhere), so this segment reads them per request instead of
// from the client bundle snapshot (established server-wrapper pattern).
// `connection()` opts the request-time `new Date()` out of prerendering
// (same as the Today view). The admin gate lives in
// app/(app)/admin/layout.tsx.
export const instant = false;

export default async function AdminHomePage() {
  await connection();
  const user = await getCurrentDemoUser();
  const audit = getAuditLog();
  return (
    <AdminScreen
      initialTeam={getTeamMembers()}
      initialAnnouncements={getAnnouncements()}
      initialWeekCount={recentAuditEntries(audit, new Date()).length}
      initialAudit={audit}
      adminName={user.name}
      adminPhotoUrl={user.photoUrl}
      initialLeave={getLeaveRequests()}
      initialBranches={getBranches()}
    />
  );
}
