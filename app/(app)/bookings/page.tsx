import { getAppointments } from '@/lib/data';
import { can } from '@/lib/access';
import { pageGate } from '@/lib/page-gate';
import { getCurrentDemoUser } from '@/lib/session';
import BookingsScreen from './BookingsScreen';

// Booking requests are decided here and on /appointments, so this segment
// reads the queue per request instead of from the client bundle snapshot
// (established server-wrapper pattern). This page's own mutations apply to
// local state via the actions' results.
export const instant = false;

export default async function BookingsPage() {
  const denied = await pageGate('bookings', 'Booking requests are for clinic staff.');
  if (denied) return denied;
  const user = await getCurrentDemoUser();
  return (
    <BookingsScreen
      initialAppointments={getAppointments()}
      canBookings={can(user.role, 'bookings')}
      canDecideClinical={user.role !== 'staffGroomer'}
    />
  );
}
