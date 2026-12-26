import { getCurrentDemoUser } from '@/lib/session';
import {
  getActiveTeamMembers,
  getAppointments,
  getOwners,
  getPets,
  getRecurringRules,
  getServices,
} from '@/lib/data';
import { can } from '@/lib/access';
import { pageGate } from '@/lib/page-gate';
import ScheduleScreen from './ScheduleScreen';

// The schedule shows booking decisions and recurring-rule pauses made here
// and on other pages, so this segment reads both lists per request instead
// of from the client bundle snapshot (established server-wrapper pattern,
// same as settings). Pets/owners/services/staff feed the create forms.
export const instant = false;

export default async function AppointmentsPage() {
  const denied = await pageGate('schedule', 'Appointments are for clinic staff.');
  if (denied) return denied;
  const user = await getCurrentDemoUser();
  return (
    <ScheduleScreen
      role={user.role}
      canBookings={can(user.role, 'bookings')}
      canDecideClinical={user.role !== 'staffGroomer'}
      initialAppointments={getAppointments()}
      initialRules={getRecurringRules()}
      pets={getPets()}
      owners={getOwners()}
      services={getServices()}
      staff={getActiveTeamMembers()}
    />
  );
}
