import { exportClientsCsv, exportInventoryCsv, exportRevenueCsv } from '@/lib/actions';
import ExportsScreen from './ExportsScreen';

// CSV exports (admin only): the downloads are generated per request by the
// server actions, so this segment opts out of prerendering (established
// server-wrapper pattern). The /admin layout gates non-admin roles.
export const instant = false;

export default function ExportsPage() {
  return (
    <ExportsScreen
      onExportClients={exportClientsCsv}
      onExportRevenue={exportRevenueCsv}
      onExportInventory={exportInventoryCsv}
    />
  );
}
