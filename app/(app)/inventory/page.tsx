import { pageGate } from '@/lib/page-gate';
import { can } from '@/lib/access';
import { getCurrentDemoUser } from '@/lib/session';
import {
  getProductBatches,
  getProducts,
  getPurchaseOrders,
  getStaff,
  getSuppliers,
} from '@/lib/data';
import InventoryScreen from './InventoryScreen';

// Stock changes and purchase-order receipts land here via server actions,
// so this segment reads the lists per request instead of from the client
// bundle snapshot (established server-wrapper pattern, same as reminders).
export const instant = false;

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<{ focus?: string | string[] }>;
}) {
  const denied = await pageGate('inventoryManage', 'Inventory is for clinic staff.');
  if (denied) return denied;
  const params = await searchParams;
  const focus = params.focus;
  const focusId = Array.isArray(focus) ? focus[0] : focus;
  const user = await getCurrentDemoUser();
  return (
    <InventoryScreen
      maySignOff={can(user.role, 'inventorySignoff')}
      mayManageSuppliers={can(user.role, 'settingsClinic')}
      initialProducts={getProducts()}
      initialBatches={getProductBatches()}
      suppliers={getSuppliers()}
      initialPOs={getPurchaseOrders()}
      staff={getStaff()}
      focusId={focusId}
    />
  );
}
