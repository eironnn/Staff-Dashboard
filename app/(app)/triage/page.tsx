import { pageGate } from '@/lib/page-gate';
import { getOwners, getPets, getStaff, getTriageQueue } from '@/lib/data';
import TriageScreen from './TriageScreen';

// Triage verdicts and urgency overrides are decided here and reflected on
// /analytics and /bookings, so this segment reads the queue per request
// instead of from the client bundle snapshot (established server-wrapper
// pattern, same as inventory): navigating away and back shows server
// truth, and SSR and hydration agree.
export const instant = false;

export default async function TriagePage() {
  const denied = await pageGate('triageConfirm', 'Triage is for the doctor, clinic Admin, and Super Admin.');
  if (denied) return denied;
  return <TriageScreen initialQueue={getTriageQueue()} pets={getPets()} owners={getOwners()} staff={getStaff()} />;
}
