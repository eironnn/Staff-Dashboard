import { getAuditLog } from '@/lib/data';
import ActivityScreen from './ActivityScreen';

// /admin/activity — append-only audit log. Entries are written by actions
// all over the dashboard, so this segment reads the log per request
// instead of from the client bundle snapshot (established server-wrapper
// pattern). The admin gate lives in app/(app)/admin/layout.tsx.
export const instant = false;

export default async function AdminActivityPage() {
  return <ActivityScreen initialEntries={getAuditLog()} />;
}
