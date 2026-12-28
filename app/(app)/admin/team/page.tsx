import { getTeamMembers } from '@/lib/data';
import { getCurrentDemoUser } from '@/lib/session';
import TeamScreen from './TeamScreen';

// /admin/team — invite, deactivate/reactivate, change clinical role. The
// roster is mutated here and read on other pages (availability picker,
// inbox assignees, my-work), so this segment reads it per request instead
// of from the client bundle snapshot (established server-wrapper pattern).
// The admin gate lives in app/(app)/admin/layout.tsx.
export const instant = false;

export default async function AdminTeamPage() {
  const user = await getCurrentDemoUser();
  return <TeamScreen initialMembers={getTeamMembers()} actorRole={user.role} />;
}
