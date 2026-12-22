import { pageGate } from '@/lib/page-gate';
import { getCurrentDemoUser } from '@/lib/session';
import {
  getNotificationPrefs,
  getSettings,
  getStaff,
  getUserProfile,
} from '@/lib/data';
import SettingsScreen from './SettingsScreen';

// Settings reads the demo session (per-role sections), so this segment opts
// out of instant-navigation prerendering (established pattern).
export const instant = false;

export default async function SettingsPage() {
  const denied = await pageGate('settingsSelf', 'Settings are for clinic staff.');
  if (denied) return denied;
  const user = await getCurrentDemoUser();
  return (
    <SettingsScreen
      role={user.role}
      userName={user.name}
      initialPrefs={{ ...getNotificationPrefs()[user.role] }}
      initialProfile={{ ...getUserProfile(user.role) }}
      initialSettings={getSettings()}
      staff={getStaff()}
    />
  );
}
