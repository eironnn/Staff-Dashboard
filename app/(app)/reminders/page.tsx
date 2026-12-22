// Reminders — Phase K1: real (demo-recorded) reminder list wired to the
// vaccination "Send reminder" button on pet profiles. Sending is simulated
// in the demo; the page carries the demo label.
import { pageGate } from '@/lib/page-gate';
import { getCurrentDemoUser } from '@/lib/session';
import { getMessageTemplates, getPets, getReminders, getSettings } from '@/lib/data';
import RemindersScreen from './RemindersScreen';

// Reminders are recorded by server actions from other pages (the pet
// profile's vaccination "Send reminder"), so this segment reads the list
// per request instead of from the client bundle snapshot — a cross-page
// mutation stays visible after client-side navigation and reload
// (established server-wrapper pattern, same as settings).
export const instant = false;

export default async function RemindersPage() {
  const denied = await pageGate('reminders', 'Reminders are for clinic staff.');
  if (denied) return denied;
  const user = await getCurrentDemoUser();
  return (
    <RemindersScreen
      role={user.role}
      initialReminders={getReminders()}
      initialTemplates={getMessageTemplates()}
      pets={getPets()}
      clinic={getSettings().clinic}
    />
  );
}
