import { PERMISSION_MATRIX, can, type Capability } from '@/lib/access';
import RolesScreen, { type Draft } from './RolesScreen';

// Roles editor: the draft is seeded per request from the server store
// (saved overrides included) — the client bundle's seed copy would
// always show the base matrix (2026-12-22 audit item 4). Admin-only
// via the /admin layout gate.
export const instant = false;

export default async function AdminRolesPage() {
  const initialDraft = {} as Draft;
  for (const cap of Object.keys(PERMISSION_MATRIX) as Capability[]) {
    initialDraft[cap] = {
      vet: can('vet', cap),
      staffGroomer: can('staffGroomer', cap),
    };
  }
  return <RolesScreen initialDraft={initialDraft} />;
}
