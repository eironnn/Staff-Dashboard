import { pageGate } from '@/lib/page-gate';
import { getPets } from '@/lib/data';
import PatientsScreen from './PatientsScreen';

// Pet records are edited on their detail pages (visit notes, reminders),
// so this segment reads the list per request instead of from the client
// bundle snapshot (established server-wrapper pattern, same as
// inventory): navigating away and back shows server truth, and SSR and
// hydration agree.
export const instant = false;

export default async function PatientsPage() {
  const denied = await pageGate('patients', 'Patients are for clinic staff.');
  if (denied) return denied;
  return <PatientsScreen pets={getPets()} />;
}
