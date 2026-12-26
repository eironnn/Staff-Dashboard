import { Suspense } from 'react';
import { getOrders, getOwners, getProducts } from '@/lib/data';
import { can } from '@/lib/access';
import { pageGate } from '@/lib/page-gate';
import { getCurrentDemoUser } from '@/lib/session';
import OrdersScreen from './OrdersScreen';

// Orders are decided here and their pickup deducts Inventory stock, so
// this segment reads the list per request instead of from the client
// bundle snapshot (established server-wrapper pattern, same as
// inventory): navigating away and back shows server truth, and SSR and
// hydration agree (no stale snapshot, no hydration mismatch).
export const instant = false;

export default async function OrdersPage() {
  const denied = await pageGate('ordersAdvance', 'Orders are for clinic staff.');
  if (denied) return denied;
  const user = await getCurrentDemoUser();
  return (
    <Suspense>
      <OrdersScreen
        initialOrders={getOrders()}
        products={getProducts()}
        owners={getOwners()}
        canCancelRefund={can(user.role, 'ordersCancelRefund')}
      />
    </Suspense>
  );
}
