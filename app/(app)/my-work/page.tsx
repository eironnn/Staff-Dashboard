import { pageGate } from '@/lib/page-gate';
import { getLeaveRequests } from '@/lib/data';
import { getCurrentDemoUser } from '@/lib/session';
import MyWorkList from './MyWorkList';
import { tasksFor } from './tasks';

// Role-aware task list: the role comes from the demo session cookie, and the
// tasks derive from data mutated on other pages (bookings, triage, orders,
// inbox) — so this segment reads the session and the store per request and
// opts out of instant-navigation prerendering (established pattern).
export const instant = false;

export default async function MyWorkPage() {
  const denied = await pageGate('myWork', 'My Work is for clinic staff.');
  if (denied) return denied;
  const user = await getCurrentDemoUser();
  // Own leave requests only (admin hydration carries everyone's; the
  // section below is personal). Admin has no staffId, so match by name.
  const ownLeave = getLeaveRequests().filter((r) =>
    user.staffId ? r.memberId === user.staffId : r.memberName === user.name,
  );
  return (
    <MyWorkList
      role={user.role}
      name={user.name}
      tasks={tasksFor(user.role)}
      leaveRequests={ownLeave}
    />
  );
}
