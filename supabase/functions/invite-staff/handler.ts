// invite-staff request handler with injected Supabase clients, so the
// full flow is mock-testable under Node. index.ts wires the real
// supabase-js clients (service_role exists only in function secrets).
//
// Actions (POST JSON, Authorization: Bearer <caller JWT>):
//   invite     {name,email,accessRole,clinicalRole?}  (action optional)
//   resend     {id}   rotate legacy hashed token + fresh Auth link
//   revoke     {id}   delete legacy+profile (RPC) + delete Auth user
//   deactivate {id}   RPC flip (dual-write+audit) + Auth admin ban
//   reactivate {id}   RPC flip + Auth unban
// `id` is the legacy "User".id or the profile uuid.
//
// Invite is dual-record during transition: create_invite_record mints
// the legacy INVITED row + SHA-256-hashed one-time token (7 days,
// NestJS accept-invite can still redeem it), generateLink creates the
// Supabase Auth user + one-time invite link, provision_profile links
// profile -> legacy id. Plaintext token/link are returned exactly once
// and never logged; only hashes are stored (legacy hash in Postgres,
// Auth token hash inside GoTrue).

import {
  BAN_DURATION,
  UNBAN_DURATION,
  InviteError,
  corsHeaders,
  effectiveStatus,
  guardTeamAction,
  parseAction,
  safeRpcError,
  validateInviteInput,
  validateTargetId,
  type AccessRole,
  type ProfileStatus,
} from './logic.ts';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Result<T> = { data: T | null; error: Row | null };

export interface UserClient {
  auth: {
    getUser: (token: string) => Promise<Result<{ user: Row | null }>>;
  };
  rpc: (name: string, args?: Row) => Promise<Result<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export interface AdminClient {
  auth: {
    admin: {
      generateLink: (args: Row) => Promise<Result<Row>>;
      deleteUser: (id: string) => Promise<Result<Row>>;
      updateUserById: (id: string, attrs: Row) => Promise<Result<Row>>;
    };
  };
  rpc: (name: string, args?: Row) => Promise<Result<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
  from: (table: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export interface HandlerDeps {
  createUserClient: (token: string) => UserClient;
  createAdminClient: () => AdminClient;
  allowedOrigins?: string;
  inviteRedirectTo?: string;
  /** Code-only logger. Never pass emails, tokens, links, or keys. */
  log?: (code: string) => void;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY_BYTES = 16_384;

export function createHandler(deps: HandlerDeps) {
  const log = deps.log ?? (() => {});

  return async function handle(req: Request): Promise<Response> {
    const cors = corsHeaders(req.headers.get('Origin'), deps.allowedOrigins);
    const json = (body: unknown, status: number): Response =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json', ...cors },
      });

    try {
      if (req.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: cors });
      }
      if (req.method !== 'POST') {
        return json({ error: 'Method not allowed.' }, 405);
      }
      if (
        deps.allowedOrigins &&
        req.headers.get('Origin') &&
        !cors['Access-Control-Allow-Origin']
      ) {
        return json({ error: 'Forbidden.' }, 403);
      }

      // --- caller JWT verify + can('teamManage') in the database ---
      const authHeader = req.headers.get('Authorization') ?? '';
      const token = authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : '';
      if (!token) return json({ error: 'Unauthorized.' }, 401);

      const userClient = deps.createUserClient(token);
      const { data: callerData, error: callerError } =
        await userClient.auth.getUser(token);
      const callerId: string | undefined = callerData?.user?.id;
      if (callerError || !callerId) {
        return json({ error: 'Unauthorized.' }, 401);
      }
      const { data: allowed, error: canError } = await userClient.rpc('can', {
        cap: 'teamManage',
      });
      if (canError || allowed !== true) {
        return json({ error: 'Forbidden.' }, 403);
      }

      const admin = deps.createAdminClient();
      const caller = await fetchProfile(admin, 'id', callerId);
      if (!caller || caller.status !== 'ACTIVE') {
        return json({ error: 'Forbidden.' }, 403);
      }
      const callerRole = caller.access_role as AccessRole;

      const raw = await req.text();
      if (raw.length > MAX_BODY_BYTES) {
        return json({ error: 'Invalid request.' }, 413);
      }
      let body: Row;
      try {
        body = JSON.parse(raw || '{}');
      } catch {
        return json({ error: 'Invalid request.' }, 400);
      }
      const action = parseAction(body);

      if (action === 'invite') {
        return json(
          await invite(deps, userClient, admin, body, log),
          201,
        );
      }
      const id = validateTargetId(body);
      const target = await resolveTarget(admin, id);
      if (!target) return json({ error: 'Staff member not found.' }, 404);
      const mode = guardTeamAction(action, callerRole, {
        role: target.role,
        status: target.status,
        name: target.name,
      });

      if (action === 'resend') {
        return json(await resend(deps, userClient, admin, caller, target, log), 200);
      }
      if (action === 'revoke') {
        return json(await revoke(userClient, admin, target, log), 200);
      }
      // deactivate / reactivate
      return json(
        await setActive(
          userClient,
          admin,
          caller,
          target,
          action,
          mode,
          log,
        ),
        200,
      );
    } catch (e) {
      if (e instanceof InviteError) {
        return json({ error: e.message, code: e.code }, e.status);
      }
      log('invite_staff_unhandled');
      return json({ error: 'Something went wrong. Try again.' }, 500);
    }
  };
}

// ---------------------------------------------------------------- invite

async function invite(
  deps: HandlerDeps,
  userClient: UserClient,
  admin: AdminClient,
  body: Row,
  log: (code: string) => void,
): Promise<Row> {
  const input = validateInviteInput(body);

  // 1. Legacy INVITED row + hashed token + audit + pending notification.
  //    The RPC re-checks can('teamManage'), role combos, and duplicates.
  const { data: record, error: recordError } = await userClient.rpc(
    'create_invite_record',
    { payload: input.rpcPayload },
  );
  if (recordError || !record?.id) {
    throw safeRpcError(recordError, 'Could not create the invite.');
  }
  const legacyId: string = record.id;

  const rollbackLegacy = async (): Promise<void> => {
    const { error } = await userClient.rpc('revoke_invite', {
      p_id: legacyId,
    });
    if (error) log('invite_rollback_legacy_failed');
  };

  // 2. Supabase Auth user + one-time invite link (no email sent).
  const link = await generateAuthLink(deps, admin, 'invite', input.email, {
    name: input.name,
  });
  if (!link) {
    await rollbackLegacy();
    throw new InviteError(400, 'invite_failed', 'Could not create the invite.');
  }

  // 3. Profile linked to the legacy row.
  const { error: profileError } = await admin.rpc('provision_profile', {
    p_auth_id: link.userId,
    p_email: input.email,
    p_name: input.name,
    p_access_role: input.resolved.role,
    p_clinical_role: input.resolved.profileClinicalRole,
    p_status: 'INVITED',
    p_legacy_user_id: legacyId,
  });
  if (profileError) {
    // Orphan rollback: Auth user first (profile cascades), then legacy.
    const { error: deleteError } = await admin.auth.admin.deleteUser(
      link.userId,
    );
    if (deleteError) log('invite_rollback_auth_failed');
    await rollbackLegacy();
    throw new InviteError(400, 'invite_failed', 'Could not create the invite.');
  }

  return {
    id: legacyId,
    profileId: link.userId,
    legacyUserId: legacyId,
    name: input.name,
    email: input.email,
    accessRole: input.resolved.accessRole,
    role: input.resolved.role,
    clinicalRole: input.resolved.clinicalRole,
    status: 'INVITED',
    // Returned once, never stored/logged by this function.
    inviteLink: link.actionLink,
    inviteToken: record.inviteToken,
    inviteExpiresAt: record.inviteExpiresAt,
  };
}

// ---------------------------------------------------------------- resend

async function resend(
  deps: HandlerDeps,
  userClient: UserClient,
  admin: AdminClient,
  caller: Row,
  target: Target,
  log: (code: string) => void,
): Promise<Row> {
  // Auth link first: 'invite' creates the Auth user for legacy-only
  // invites (e.g. Ana before provisioning); 'recovery' re-issues a
  // set-password link for an existing Auth user and supersedes the
  // previous link. If anything later fails, a retry rotates both.
  const createdAuthUser = !target.profile;
  const link = await generateAuthLink(
    deps,
    admin,
    createdAuthUser ? 'invite' : 'recovery',
    target.email,
    { name: target.name },
  );
  if (!link) {
    throw new InviteError(400, 'resend_failed', 'Could not resend the invite.');
  }

  if (createdAuthUser) {
    const { error } = await admin.rpc('provision_profile', {
      p_auth_id: link.userId,
      p_email: target.email,
      p_name: target.name,
      p_access_role: target.role,
      p_clinical_role: profileClinicalOf(target),
      p_status: 'INVITED',
      p_legacy_user_id: target.legacyId,
    });
    if (error) {
      const { error: deleteError } = await admin.auth.admin.deleteUser(
        link.userId,
      );
      if (deleteError) log('resend_rollback_auth_failed');
      throw new InviteError(
        400,
        'resend_failed',
        'Could not resend the invite.',
      );
    }
    target.profileId = link.userId;
  }

  // Rotate the legacy hashed token (old accept link dies at once);
  // the RPC audits + refreshes the pending notification.
  let inviteToken: string | undefined;
  let inviteExpiresAt: string | undefined;
  if (target.legacyId) {
    const { data, error } = await userClient.rpc('resend_invite', {
      p_id: target.legacyId,
    });
    if (error) {
      if (createdAuthUser) {
        // Return to the pre-resend state: no Auth user, old token live.
        const { error: deleteError } = await admin.auth.admin.deleteUser(
          link.userId,
        );
        if (deleteError) log('resend_rollback_auth_failed');
      }
      throw safeRpcError(error, 'Could not resend the invite.');
    }
    inviteToken = data?.inviteToken;
    inviteExpiresAt = data?.inviteExpiresAt;
  } else {
    await audit(admin, caller, 'Resent invite link', target.name,
      `New accept link for ${target.email}; previous link invalidated. No email sent.`,
      log);
  }

  return {
    id: target.legacyId ?? target.profileId,
    profileId: target.profileId,
    legacyUserId: target.legacyId,
    name: target.name,
    email: target.email,
    role: target.role,
    status: 'INVITED',
    inviteLink: link.actionLink,
    inviteToken,
    inviteExpiresAt,
  };
}

// ---------------------------------------------------------------- revoke

async function revoke(
  userClient: UserClient,
  admin: AdminClient,
  target: Target,
  log: (code: string) => void,
): Promise<Row> {
  // RPC deletes legacy + profile rows, audits, retracts notification.
  const { error } = await userClient.rpc('revoke_invite', {
    p_id: target.legacyId ?? target.profileId,
  });
  if (error) throw safeRpcError(error, 'Could not revoke the invite.');

  // Delete the orphan Auth user so the invite link dies with it.
  let authCleanup: 'done' | 'pending' | 'not-needed' = 'not-needed';
  if (target.profileId) {
    const { error: deleteError } = await admin.auth.admin.deleteUser(
      target.profileId,
    );
    authCleanup = deleteError ? 'pending' : 'done';
    if (deleteError) log('revoke_auth_cleanup_pending');
  }
  // A pending cleanup is not a failed revoke: no profile means
  // can() is false everywhere, so access is already dead.
  return { ok: true, authCleanup };
}

// ------------------------------------------------------- deactivate/ban

async function setActive(
  userClient: UserClient,
  admin: AdminClient,
  caller: Row,
  target: Target,
  action: 'deactivate' | 'reactivate',
  mode: 'apply' | 'repair-session',
  log: (code: string) => void,
): Promise<Row> {
  const deactivating = action === 'deactivate';
  let member: Row | null = null;

  if (mode === 'apply') {
    // RPC first (dual-write status, legacy refresh revoke, audit,
    // notification). can() denies from this moment even if the Auth
    // ban below fails; a banned-but-ACTIVE account is the worse order.
    const { data, error } = await userClient.rpc(
      deactivating ? 'deactivate_staff_member' : 'reactivate_staff_member',
      { p_id: target.legacyId ?? target.profileId },
    );
    if (error) {
      throw safeRpcError(
        error,
        deactivating
          ? 'Could not deactivate this member.'
          : 'Could not reactivate this member.',
      );
    }
    member = data;
  }

  // Kill (or restore) the Supabase Auth session: ban blocks sign-in
  // and refresh; the already-issued JWT expires on its own (<=1h)
  // and RLS/can() deny it in the meantime via profile status.
  let sessionBan: 'applied' | 'lifted' | 'pending' | 'not-needed' =
    'not-needed';
  if (target.profileId) {
    const { error } = await admin.auth.admin.updateUserById(
      target.profileId,
      { ban_duration: deactivating ? BAN_DURATION : UNBAN_DURATION },
    );
    if (error) {
      sessionBan = 'pending';
      log(deactivating ? 'deactivate_ban_pending' : 'reactivate_unban_pending');
    } else {
      sessionBan = deactivating ? 'applied' : 'lifted';
    }
  }

  if (mode === 'repair-session') {
    await audit(
      admin,
      caller,
      deactivating ? 'Deactivated staff member' : 'Reactivated staff member',
      target.name,
      `${caller.name} re-applied the session ${
        deactivating ? 'ban' : 'unban'
      } for ${target.name} (already ${
        deactivating ? 'deactivated' : 'active'
      }).`,
      log,
    );
  }

  return {
    ok: true,
    id: target.legacyId ?? target.profileId,
    profileId: target.profileId,
    legacyUserId: target.legacyId,
    name: target.name,
    status: deactivating ? 'DEACTIVATED' : 'ACTIVE',
    sessionBan,
    ...(member ? { member } : {}),
  };
}

// ---------------------------------------------------------------- helpers

interface Target {
  profile: Row | null;
  legacy: Row | null;
  profileId: string | null;
  legacyId: string | null;
  role: AccessRole;
  status: ProfileStatus;
  name: string;
  email: string;
}

async function fetchProfile(
  admin: AdminClient,
  column: string,
  value: string,
): Promise<Row | null> {
  const { data, error } = await admin
    .from('profiles')
    .select('id,email,name,access_role,clinical_role,status,legacy_user_id')
    .eq(column, value)
    .maybeSingle();
  return error ? null : data;
}

async function fetchLegacy(
  admin: AdminClient,
  column: string,
  value: string,
): Promise<Row | null> {
  const { data, error } = await admin
    .from('User')
    .select('id,email,name,role,clinicalRole,status')
    .eq(column, value)
    .maybeSingle();
  return error ? null : data;
}

async function resolveTarget(
  admin: AdminClient,
  id: string,
): Promise<Target | null> {
  let profile: Row | null = null;
  let legacy: Row | null = null;
  if (UUID_RE.test(id)) profile = await fetchProfile(admin, 'id', id);
  if (!profile) profile = await fetchProfile(admin, 'legacy_user_id', id);
  legacy = await fetchLegacy(admin, 'id', id);
  if (!legacy && profile?.legacy_user_id) {
    legacy = await fetchLegacy(admin, 'id', profile.legacy_user_id);
  }
  if (!profile && !legacy) return null;
  return {
    profile,
    legacy,
    profileId: profile?.id ?? null,
    legacyId: legacy?.id ?? profile?.legacy_user_id ?? null,
    role: (legacy?.role ?? profile?.access_role) as AccessRole,
    status: effectiveStatus([legacy?.status, profile?.status]),
    name: legacy?.name ?? profile?.name ?? '',
    email: (legacy?.email ?? profile?.email ?? '').toLowerCase(),
  };
}

function profileClinicalOf(
  target: Target,
): 'vet' | 'groomer' | 'staff' | null {
  if (target.profile?.clinical_role) return target.profile.clinical_role;
  switch (target.legacy?.clinicalRole) {
    case 'VET':
      return 'vet';
    case 'GROOMER':
      return 'groomer';
    case 'VET_ASSISTANT':
      return 'staff';
    default:
      return target.role === 'DOCTOR' ? 'vet' : null;
  }
}

async function generateAuthLink(
  deps: HandlerDeps,
  admin: AdminClient,
  type: 'invite' | 'recovery',
  email: string,
  data: Row,
): Promise<{ userId: string; actionLink: string } | null> {
  const { data: link, error } = await admin.auth.admin.generateLink({
    type,
    email,
    options: {
      data,
      ...(deps.inviteRedirectTo
        ? { redirectTo: deps.inviteRedirectTo }
        : {}),
    },
  });
  const userId: string | undefined = link?.user?.id;
  const rawActionLink: string | undefined = link?.properties?.action_link;
  if (error || !userId || !rawActionLink) return null;
  // Prefer the token_hash form (no session tokens in URL fragment/history,
  // no scanner-prefetch consumption): frontend accept-invite verifies it
  // server-side. Falls back to the raw action_link when no redirect base
  // is configured or GoTrue omits hashed_token.
  const hashedToken: string | undefined = link?.properties?.hashed_token;
  const actionLink =
    deps.inviteRedirectTo && hashedToken
      ? `${deps.inviteRedirectTo}${deps.inviteRedirectTo.includes('?') ? '&' : '?'}token_hash=${encodeURIComponent(hashedToken)}&type=${type}`
      : rawActionLink;
  return { userId, actionLink };
}

/** Direct AuditEntry insert (service_role): audit_write() is not
 *  granted to service_role, and its actor comes from auth.uid(),
 *  which a service-role call does not have. Best-effort: a failed
 *  audit insert never undoes the account action it describes. */
async function audit(
  admin: AdminClient,
  caller: Row | null,
  action: string,
  target: string,
  detail: string,
  log: (code: string) => void,
): Promise<void> {
  const { error } = await admin.from('AuditEntry').insert({
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    actorId: caller?.legacy_user_id ?? null,
    actorName: caller?.name ?? 'Admin',
    action,
    target,
    detail,
  });
  if (error) log('invite_staff_audit_failed');
}
