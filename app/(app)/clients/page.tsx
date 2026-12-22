import { pageGate } from '@/lib/page-gate';
import { getInvoices, getOwners } from '@/lib/data';
import ClientsScreen from './ClientsScreen';

// Clients: owner records are registered here, but the per-owner invoice
// totals are mutated on /billing — so this segment reads both lists per
// request instead of from the client bundle snapshot (established
// server-wrapper pattern). Registering a client still applies via the
// action's return value.
export const instant = false;

export default async function ClientsPage({
  searchParams,
}: {
  searchParams: Promise<{ focus?: string | string[] }>;
}) {
  const denied = await pageGate('clients', 'Clients are for clinic staff.');
  if (denied) return denied;
  const params = await searchParams;
  const focus = params.focus;
  const focusId = Array.isArray(focus) ? focus[0] : focus;
  return (
    <ClientsScreen
      initialOwners={getOwners()}
      initialInvoices={getInvoices()}
      focusId={focusId}
    />
  );
}
