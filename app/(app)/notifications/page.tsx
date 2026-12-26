import { pageGate } from '@/lib/page-gate';
import { getCurrentDemoUser } from '@/lib/session';
import { ACCESS_ROLE_LABEL, visibleNotifications } from '@/lib/access';
import NotificationsList from './NotificationsList';

// Role-scoped notification center: the role comes from the demo session
// cookie, and the list is filtered by notification preferences that can be
// changed on /settings — so this segment reads the session and the store
// per request and opts out of instant-navigation prerendering (established
// pattern).
export const instant = false;

export default async function NotificationsPage() {
  const denied = await pageGate('notifications', 'Notifications are for clinic staff.');
  if (denied) return denied;
  const user = await getCurrentDemoUser();
  return <NotificationsList initialItems={visibleNotifications(user.role, user.staffId)} roleLabel={ACCESS_ROLE_LABEL[user.role]} />;
}
