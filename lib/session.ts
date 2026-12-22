// ---------------------------------------------------------------------------
// Demo session (Phase F). Demo only — no real auth.
//
// Mechanism: a `cp-demo-role` cookie set by the signInAs / signOut server
// actions (lib/actions.ts), read per request in server components via
// `await cookies()`. Chosen over module state because module state is not
// shared across requests/workers and breaks under `next start`; chosen over
// middleware because module state isn't shared there either. Reading cookies
// in the (app) layout opts those routes into dynamic rendering, which is
// correct for a per-account dashboard.
//
// SERVER-ONLY: imports next/headers. Never import from client components.
// A backend replaces getCurrentDemoUser() with a session lookup.
// ---------------------------------------------------------------------------

import { cookies } from 'next/headers';
import { demoUserForRole, getCurrentUser, type DemoUser } from './data';
import { isAccessRole } from './access';

export const DEMO_ROLE_COOKIE = 'cp-demo-role';

/** DemoUser for the current request: the cookie's role, or the Admin seed default. */
export async function getCurrentDemoUser(): Promise<DemoUser> {
  const raw = (await cookies()).get(DEMO_ROLE_COOKIE)?.value;
  if (isAccessRole(raw)) return demoUserForRole(raw);
  return getCurrentUser();
}
