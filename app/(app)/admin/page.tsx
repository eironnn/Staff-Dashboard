import { connection } from 'next/server';
import { getAnnouncements, getAuditLog, getBranches, getLeaveRequests, getTeamMembers, recentAuditEntries } from '@/lib/data';
import AdminScreen from './AdminScreen';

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
  return (
    <AdminScreen
      initialTeam={getTeamMembers()}
      initialAnnouncements={getAnnouncements()}
      initialWeekCount={recentAuditEntries(getAuditLog(), new Date()).length}
      initialLeave={getLeaveRequests()}
      initialBranches={getBranches()}
    />
  );
}
