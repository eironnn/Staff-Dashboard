import { getLeaveRequests } from '@/lib/data';
import LeaveScreen from './LeaveScreen';

// Leave & shift-swap approvals (admin only): decisions land here via
// server actions, so this segment reads the requests per request (the
// established server-wrapper pattern). The /admin layout gates
// non-admin roles; the actions re-assert admin themselves.
export const instant = false;

export default function LeavePage() {
  return <LeaveScreen initialRequests={getLeaveRequests()} />;
}
