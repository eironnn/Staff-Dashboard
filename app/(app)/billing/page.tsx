import { Suspense } from 'react';
import { getDayClose, getInvoices, getOwners, getPromoCodes, getRefunds } from '@/lib/data';
import BillingScreen from './BillingScreen';

// Billing reflects mutations made elsewhere (auto-invoices from /checkin,
// refunds from /orders, payments here), so this segment reads the lists
// per request instead of from the client bundle snapshot (established
// server-wrapper pattern, same as inventory): navigating away and back
// shows server truth, and SSR and hydration agree.
export const instant = false;

export default async function BillingPage() {
  return (
    <Suspense>
      <BillingScreen
        initialInvoices={getInvoices()}
        initialPromos={getPromoCodes()}
        initialRefunds={getRefunds()}
        initialDayClose={getDayClose()}
        owners={getOwners()}
      />
    </Suspense>
  );
}
