import {
  getActiveTeamMembers,
  getAppointments,
  getWeeklyHours,
  type DayHours,
} from '@/lib/data';
import { can } from '@/lib/access';
import { pageGate } from '@/lib/page-gate';
import { getCurrentDemoUser } from '@/lib/session';
import AvailabilityScreen from './AvailabilityScreen';

// Availability saves land here and are read on /team, so this segment
// reads the roster and weeks per request instead of from the client
// bundle snapshot (established server-wrapper pattern, same as
// inventory): navigating away and back shows server truth, and SSR and
// hydration agree.
export const instant = false;

export default async function AvailabilityPage() {
  const denied = await pageGate(
    ['availabilityOwn', 'availabilityOthers'],
    'Availability is for clinic staff.',
  );
  if (denied) return denied;
  const user = await getCurrentDemoUser();
  const staff = getActiveTeamMembers();
  const editableStaffIds = can(user.role, 'availabilityOthers')
    ? staff.map((m) => m.id)
    : staff.filter((m) => m.id === user.staffId).map((m) => m.id);
  const daysByStaff: Record<string, DayHours[]> = {};
  for (const m of staff) {
    try {
      daysByStaff[m.id] = getWeeklyHours(m.id);
    } catch {
      daysByStaff[m.id] = [];
    }
  }
  // Booked visits per staff member per weekday (Mon = 0), for the
  // week-row "N booked visits" line — live appointments only.
  const bookedByStaff: Record<string, number[]> = {};
  for (const m of staff) bookedByStaff[m.id] = [0, 0, 0, 0, 0, 0, 0];
  for (const a of getAppointments()) {
    if (!bookedByStaff[a.staffId]) continue;
    if (!['confirmed', 'booked', 'beingGroomed', 'readyForPickup'].includes(a.status)) {
      continue;
    }
    const day = new Date(`${a.start.slice(0, 10)}T12:00:00Z`).getUTCDay();
    bookedByStaff[a.staffId][(day + 6) % 7] += 1;
  }
  return (
    <AvailabilityScreen
      initialStaff={staff}
      initialDaysByStaff={daysByStaff}
      editableStaffIds={editableStaffIds}
      bookedByStaff={bookedByStaff}
    />
  );
}
