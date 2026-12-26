import { getServices } from '@/lib/data';
import ServicesScreen from './ServicesScreen';

// Services catalog (admin only, Slice C): create/edit/deactivate land
// here via server actions, so this segment reads the catalog per
// request (established server-wrapper pattern). The /admin layout
// gates non-admin roles; the API enforces settingsClinic server-side.
// Admins receive inactive services too, for reactivation.
export const instant = false;

export default function ServicesPage() {
  return <ServicesScreen initialServices={getServices()} />;
}
