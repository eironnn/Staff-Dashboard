import { pageGate } from '@/lib/page-gate';
import { SEED_TODAY, getAppointmentsForDay, getPets, getServices, getWaitingEntries, getWaitlistEntries } from '@/lib/data';
import CheckinScreen from './CheckinScreen';

// Check-in reflects queue advances made here (including the auto-invoice
// on "Mark done") and booking decisions made elsewhere, so this segment
// reads the lists per request instead of from the client bundle snapshot
// (established server-wrapper pattern, same as inventory): a Done visit
// never re-offers "Mark done" after navigation or reload, and SSR and
// hydration agree.
export const instant = false;

export default async function CheckinPage() {
  const denied = await pageGate('checkin', 'Check-in is for clinic staff.');
  if (denied) return denied;
  const todayAppts = getAppointmentsForDay(SEED_TODAY).filter(
    (a) => a.status === 'confirmed' || a.status === 'booked',
  );
  return (
    <CheckinScreen
      initialEntries={getWaitingEntries()}
      initialWaitlist={getWaitlistEntries()}
      initialTodayAppts={todayAppts}
      pets={getPets()}
      services={getServices()}
    />
  );
}
