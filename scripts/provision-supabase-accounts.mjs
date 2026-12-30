#!/usr/bin/env node
// CarePaws pure-Supabase account provisioning (Phase 5, one-time).
//
// Creates Supabase Auth users + profiles linked to the existing legacy
// "User" rows (by email lookup) for: Joanne (the single ADMIN), Doctor,
// Staff, Ana Reyes (INVITED groomer), and the single SUPER_ADMIN.
// Exactly-one Admin / Super Admin is guarded here AND by the partial
// unique indexes on profiles.
//
// PASSWORDS — Lester's decision (2026-12-30): the Super Admin uses the
// SAME email and password as Render (superadmin@example.com; password
// only in Render env, unknown to Muse, NEVER pasted in chat). Two ways
// to set that same password in Supabase Auth, both Lester-only:
//   1. Local env at run time: SUPER_ADMIN_PASSWORD='...' node ... --apply
//      (read from env, sent once to the Auth admin API, never printed,
//      never written to disk by this script), or
//   2. No password env: the script returns a one-time invite/reset
//      link and Lester sets the same password himself through it
//      (or later via Supabase Dashboard -> Authentication -> Users).
// The same optional env-password path applies to the seed accounts for
// continuity (SEED_ADMIN_PASSWORD / SEED_DOCTOR_PASSWORD /
// SEED_STAFF_PASSWORD, the Render seed env names). Without a password
// env, each person gets a one-time link and sets their own password;
// their profile starts INVITED and activate_my_profile() flips it
// ACTIVE. With a password env, the profile starts ACTIVE. Ana always
// stays INVITED via link (parity with today).
//
// Safety:
//   * --dry-run is the DEFAULT: prints the plan, zero network, zero
//     writes, no env required.
//   * --apply requires --confirm=carepaws-live plus SUPABASE_URL and
//     SUPABASE_SERVICE_ROLE_KEY in env. The service key is never
//     printed or logged; error messages are scrubbed of secrets.
//   * Preflight reads (legacy rows, existing profiles, exactly-one
//     guards) all pass before the first write.
//   * Idempotent: an existing profile is skipped (no link rotation)
//     unless --reset-links is passed. A profile-provision failure
//     rolls back an Auth user created by this run.
//   * Invite/reset links are printed ONCE at the end of an --apply
//     run for Lester to share privately. Treat stdout as secret then.
//
// Env (all optional except as noted for --apply):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   (required for --apply)
//   SUPER_ADMIN_EMAIL     default superadmin@example.com
//   SUPER_ADMIN_PASSWORD  optional, >=12 chars, never printed
//   SUPER_ADMIN_NAME      default "Super Admin"
//   SEED_ADMIN_EMAIL / SEED_DOCTOR_EMAIL / SEED_STAFF_EMAIL
//                         default the demo seed emails; legacy row
//                         must exist with the expected role
//   SEED_ADMIN_PASSWORD / SEED_DOCTOR_PASSWORD / SEED_STAFF_PASSWORD
//                         optional continuity passwords, never printed
//   CAREPAWS_ANA_EMAIL    default ana.reyes@carepaws.test
//   INVITE_REDIRECT_TO    where invite/reset links land (must be in
//                         Supabase Auth redirect URL allowlist)
//
// Usage:
//   node scripts/provision-supabase-accounts.mjs            # dry-run
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
//     node scripts/provision-supabase-accounts.mjs \
//       --apply --confirm=carepaws-live

const CONFIRM_VALUE = 'carepaws-live';

export function maskEmail(email) {
  const [local, domain] = String(email).split('@');
  if (!domain) return '***';
  return `${local.slice(0, 1)}***@${domain}`;
}

const clean = (v) => {
  const t = String(v ?? '').trim();
  return t.startsWith('<') ? '' : t; // .env.example placeholder parity
};

/**
 * The provisioning plan. Passwords are referenced by env NAME only in
 * the plan; values are read at apply time and never stored on plan
 * objects that get printed.
 */
export function buildPlan(env = {}) {
  const email = (v, fallback) => (clean(v) || fallback).toLowerCase();
  return [
    {
      key: 'admin',
      label: 'Joanne (Admin)',
      name: 'Joanne',
      email: email(env.CAREPAWS_ADMIN_EMAIL || env.SEED_ADMIN_EMAIL,
        'joanne@carepaws.test'),
      role: 'ADMIN',
      profileClinicalRole: null,
      legacyClinicalRole: null,
      legacyRequired: true,
      passwordEnv: 'SEED_ADMIN_PASSWORD',
      minPasswordLength: 8,
    },
    {
      key: 'doctor',
      label: 'Doctor',
      name: 'Dr. Rafael Alvarez',
      email: email(env.SEED_DOCTOR_EMAIL, 'rafael.alvarez@carepaws.test'),
      role: 'DOCTOR',
      profileClinicalRole: 'vet',
      legacyClinicalRole: 'VET',
      legacyRequired: true,
      passwordEnv: 'SEED_DOCTOR_PASSWORD',
      minPasswordLength: 8,
    },
    {
      key: 'staff',
      label: 'Staff',
      name: 'Miguel Cruz',
      email: email(env.SEED_STAFF_EMAIL, 'miguel.cruz@carepaws.test'),
      role: 'STAFF_GROOMER',
      profileClinicalRole: 'staff',
      legacyClinicalRole: 'VET_ASSISTANT',
      legacyRequired: true,
      passwordEnv: 'SEED_STAFF_PASSWORD',
      minPasswordLength: 8,
    },
    {
      key: 'ana',
      label: 'Ana Reyes (invited groomer)',
      name: 'Ana Reyes',
      email: email(env.CAREPAWS_ANA_EMAIL, 'ana.reyes@carepaws.test'),
      role: 'STAFF_GROOMER',
      profileClinicalRole: 'groomer',
      legacyClinicalRole: 'GROOMER',
      legacyRequired: true,
      passwordEnv: null, // always INVITED via link, parity with today
      minPasswordLength: 0,
    },
    {
      key: 'superAdmin',
      label: 'Super Admin',
      name: clean(env.SUPER_ADMIN_NAME).slice(0, 120) || 'Super Admin',
      // Same email Lester used in Render; overridable, masked in output.
      email: email(env.SUPER_ADMIN_EMAIL, 'superadmin@example.com'),
      role: 'SUPER_ADMIN',
      profileClinicalRole: null,
      legacyClinicalRole: null,
      legacyRequired: false,
      passwordEnv: 'SUPER_ADMIN_PASSWORD',
      minPasswordLength: 12,
      maskInOutput: true,
    },
  ];
}

export function parseArgs(argv) {
  const args = { apply: false, confirm: null, resetLinks: false, help: false };
  for (const arg of argv) {
    if (arg === '--dry-run') args.apply = false;
    else if (arg === '--apply') args.apply = true;
    else if (arg === '--reset-links') args.resetLinks = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else if (arg.startsWith('--confirm=')) args.confirm = arg.slice(10);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return args;
}

export function displayEmail(account) {
  return account.maskInOutput ? maskEmail(account.email) : account.email;
}

export function formatPlan(plan, env = {}) {
  const lines = [
    'CarePaws Supabase account provisioning — PLAN (no writes)',
    '',
  ];
  for (const a of plan) {
    const hasPassword = a.passwordEnv && clean(env[a.passwordEnv]) !== '';
    lines.push(
      `- ${a.label}: ${displayEmail(a)} role=${a.role}` +
        ` clinical=${a.profileClinicalRole ?? 'none'}` +
        ` legacy=${a.legacyRequired ? 'required (email lookup)' : 'optional (email lookup)'}` +
        ` credential=${
          hasPassword
            ? `password from $${a.passwordEnv} (value not shown) -> ACTIVE`
            : 'one-time invite/reset link -> INVITED until password set'
        }`,
    );
  }
  lines.push(
    '',
    'Guards: legacy role must match; existing ADMIN/SUPER_ADMIN profile',
    'under a different email aborts before any write; partial unique',
    'indexes enforce exactly-one in the database as backstop.',
    'Super Admin password: set by Lester only — via $SUPER_ADMIN_PASSWORD',
    'in his local shell at run time, or through the one-time link /',
    'Supabase Auth dashboard. Never in chat, never printed.',
    '',
    'Apply: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \\',
    `  node scripts/provision-supabase-accounts.mjs --apply --confirm=${CONFIRM_VALUE}`,
  );
  return lines.join('\n');
}

/**
 * Preflight guards over already-read state. Pure + unit-tested.
 * legacyByEmail / profileByEmail: Map email -> row (or undefined).
 * privilegedProfiles: existing ADMIN/SUPER_ADMIN profile rows.
 * Returns a list of fatal problems (empty = safe to write).
 */
export function validatePreflight(plan, state) {
  const problems = [];
  const emails = new Set();
  for (const a of plan) {
    if (!/^\S+@\S+\.\S+$/.test(a.email)) {
      problems.push(`${a.label}: invalid email.`);
    }
    if (emails.has(a.email)) {
      problems.push(
        `${a.label}: email duplicates another planned account ` +
          `(${displayEmail(a)}); refusing.`,
      );
    }
    emails.add(a.email);

    const legacy = state.legacyByEmail.get(a.email);
    if (a.legacyRequired && !legacy) {
      problems.push(
        `${a.label}: no legacy "User" row for ${displayEmail(a)}; ` +
          'refusing to provision unlinked.',
      );
    }
    if (legacy && legacy.role !== a.role) {
      problems.push(
        `${a.label}: legacy row role is ${legacy.role}, expected ` +
          `${a.role}; refusing (possible email mix-up).`,
      );
    }
    if (
      legacy &&
      a.legacyClinicalRole &&
      legacy.clinicalRole &&
      legacy.clinicalRole !== a.legacyClinicalRole
    ) {
      problems.push(
        `${a.label}: legacy clinicalRole is ${legacy.clinicalRole}, ` +
          `expected ${a.legacyClinicalRole}; refusing.`,
      );
    }

    const profile = state.profileByEmail.get(a.email);
    if (profile && profile.access_role !== a.role) {
      problems.push(
        `${a.label}: existing profile role is ${profile.access_role}, ` +
          `expected ${a.role}; refusing to hijack.`,
      );
    }
  }

  // Exactly-one Admin / Super Admin (DB partial unique indexes are the
  // backstop; this gives a readable abort before any write).
  for (const role of ['ADMIN', 'SUPER_ADMIN']) {
    const planned = plan.find((a) => a.role === role);
    for (const existing of state.privilegedProfiles) {
      if (
        existing.access_role === role &&
        existing.email.toLowerCase() !== planned.email
      ) {
        problems.push(
          `Exactly-one ${role}: a profile already exists under a ` +
            'different email; refusing to create a second.',
        );
      }
    }
  }
  return problems;
}

function scrub(text, secrets) {
  let out = String(text ?? '');
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join('[redacted]');
  }
  return out;
}

export async function runProvision({
  argv = [],
  env = {},
  fetchImpl = fetch,
  out = (s) => console.log(s),
  err = (s) => console.error(s),
} = {}) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    err(e.message);
    return 2;
  }
  const plan = buildPlan(env);

  if (args.help || !args.apply) {
    out(formatPlan(plan, env));
    if (!args.help) out('\nDry-run only. Nothing was read or written.');
    return 0;
  }

  // ---- apply gates ----
  if (args.confirm !== CONFIRM_VALUE) {
    err(`Refusing: --apply requires --confirm=${CONFIRM_VALUE}.`);
    return 2;
  }
  const supabaseUrl = clean(env.SUPABASE_URL).replace(/\/+$/, '');
  const serviceKey = clean(env.SUPABASE_SERVICE_ROLE_KEY);
  if (!supabaseUrl || !serviceKey) {
    err(
      'Refusing: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be ' +
        'set in env (values are never printed).',
    );
    return 2;
  }
  const secrets = [
    serviceKey,
    ...plan.map((a) => (a.passwordEnv ? env[a.passwordEnv] : null)),
  ].filter(Boolean);

  for (const a of plan) {
    if (!a.passwordEnv) continue;
    const password = env[a.passwordEnv] ?? '';
    if (clean(password) !== '' && password.length < a.minPasswordLength) {
      err(
        `Refusing: $${a.passwordEnv} is set but shorter than ` +
          `${a.minPasswordLength} characters.`,
      );
      return 2;
    }
  }

  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
  };
  const call = async (method, path, body) => {
    const res = await fetchImpl(`${supabaseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  };
  const fail = (message) => {
    err(scrub(message, secrets));
    return 1;
  };

  // ---- preflight reads (no writes yet) ----
  const legacyByEmail = new Map();
  const profileByEmail = new Map();
  for (const a of plan) {
    const legacy = await call(
      'GET',
      `/rest/v1/User?select=id,email,name,role,clinicalRole,status` +
        `&email=eq.${encodeURIComponent(a.email)}`,
    );
    if (!legacy.ok) return fail(`Preflight legacy lookup failed (${legacy.status}).`);
    if (legacy.data?.[0]) legacyByEmail.set(a.email, legacy.data[0]);

    const profile = await call(
      'GET',
      `/rest/v1/profiles?select=id,email,name,access_role,clinical_role,status,legacy_user_id` +
        `&email=eq.${encodeURIComponent(a.email)}`,
    );
    if (!profile.ok) return fail(`Preflight profile lookup failed (${profile.status}).`);
    if (profile.data?.[0]) profileByEmail.set(a.email, profile.data[0]);
  }
  const privileged = await call(
    'GET',
    '/rest/v1/profiles?select=id,email,access_role' +
      '&access_role=in.(ADMIN,SUPER_ADMIN)',
  );
  if (!privileged.ok) {
    return fail(`Preflight privileged-profile lookup failed (${privileged.status}).`);
  }

  const problems = validatePreflight(plan, {
    legacyByEmail,
    profileByEmail,
    privilegedProfiles: privileged.data ?? [],
  });
  if (problems.length > 0) {
    for (const p of problems) err(`Preflight: ${scrub(p, secrets)}`);
    return fail('Aborted before any write.');
  }

  // Existing Auth users (orphan from an earlier partial run): one list.
  const authList = await call('GET', '/auth/v1/admin/users?per_page=1000');
  if (!authList.ok) return fail(`Auth user list failed (${authList.status}).`);
  const authByEmail = new Map(
    (authList.data?.users ?? []).map((u) => [
      String(u.email ?? '').toLowerCase(),
      u,
    ]),
  );

  const redirectTo = clean(env.INVITE_REDIRECT_TO) || undefined;
  const links = [];

  for (const a of plan) {
    const legacy = legacyByEmail.get(a.email);
    const existingProfile = profileByEmail.get(a.email);
    const password =
      a.passwordEnv && clean(env[a.passwordEnv]) !== ''
        ? env[a.passwordEnv]
        : null;

    if (existingProfile && !args.resetLinks) {
      out(`${a.label}: profile already exists — skipped (idempotent).`);
      continue;
    }
    if (existingProfile && args.resetLinks) {
      const link = await call('POST', '/auth/v1/admin/generate_link', {
        type: 'recovery',
        email: a.email,
        redirect_to: redirectTo,
      });
      if (!link.ok || !link.data?.action_link) {
        return fail(`${a.label}: reset-link generation failed (${link.status}).`);
      }
      links.push({ label: a.label, email: displayEmail(a), link: link.data.action_link });
      out(`${a.label}: fresh reset link generated (printed once below).`);
      continue;
    }

    // Create (or adopt an orphan) Auth user.
    let authUserId = authByEmail.get(a.email)?.id ?? null;
    let createdAuthUser = false;
    let actionLink = null;

    if (!authUserId && password) {
      const created = await call('POST', '/auth/v1/admin/users', {
        email: a.email,
        password,
        email_confirm: true,
        user_metadata: { name: a.name },
      });
      if (!created.ok || !created.data?.id) {
        return fail(`${a.label}: Auth user creation failed (${created.status}).`);
      }
      authUserId = created.data.id;
      createdAuthUser = true;
    } else if (!authUserId) {
      const link = await call('POST', '/auth/v1/admin/generate_link', {
        type: 'invite',
        email: a.email,
        data: { name: a.name },
        redirect_to: redirectTo,
      });
      if (!link.ok || !link.data?.id || !link.data?.action_link) {
        return fail(`${a.label}: invite-link generation failed (${link.status}).`);
      }
      authUserId = link.data.id;
      actionLink = link.data.action_link;
      createdAuthUser = true;
    } else if (password) {
      // Orphan Auth user + env password: set it (Lester's same
      // password) without printing it.
      const updated = await call('PUT', `/auth/v1/admin/users/${authUserId}`, {
        password,
        email_confirm: true,
      });
      if (!updated.ok) {
        return fail(`${a.label}: Auth password update failed (${updated.status}).`);
      }
    } else {
      const link = await call('POST', '/auth/v1/admin/generate_link', {
        type: 'recovery',
        email: a.email,
        redirect_to: redirectTo,
      });
      if (!link.ok || !link.data?.action_link) {
        return fail(`${a.label}: reset-link generation failed (${link.status}).`);
      }
      actionLink = link.data.action_link;
    }

    const status = password ? 'ACTIVE' : 'INVITED';
    const provisioned = await call('POST', '/rest/v1/rpc/provision_profile', {
      p_auth_id: authUserId,
      p_email: a.email,
      p_name: legacy?.name ?? a.name,
      p_access_role: a.role,
      p_clinical_role: a.profileClinicalRole,
      p_status: status,
      p_legacy_user_id: legacy?.id ?? null,
    });
    if (!provisioned.ok) {
      if (createdAuthUser) {
        // Orphan rollback so a retry starts clean.
        await call('DELETE', `/auth/v1/admin/users/${authUserId}`);
      }
      return fail(
        `${a.label}: provision_profile failed (${provisioned.status}); ` +
          (createdAuthUser
            ? 'created Auth user rolled back.'
            : 'pre-existing Auth user left untouched.'),
      );
    }

    await call('POST', '/rest/v1/AuditEntry', {
      id: crypto.randomUUID(),
      at: new Date().toISOString(),
      actorId: null,
      actorName: 'Provisioning script',
      action: 'Provisioned Supabase account',
      target: legacy?.name ?? a.name,
      detail:
        `${a.role} profile provisioned for ${displayEmail(a)} ` +
        `(${status}${legacy ? ', linked to legacy User' : ''}).`,
    });

    if (actionLink) {
      links.push({ label: a.label, email: displayEmail(a), link: actionLink });
    }
    out(
      `${a.label}: provisioned ${a.role} ${status}` +
        `${legacy ? ' linked to legacy User' : ''}` +
        `${password ? ' (password from env, not shown)' : ' (link below)'}.`,
    );
  }

  if (links.length > 0) {
    out('');
    out('ONE-TIME LINKS — share privately, each sets a password once:');
    for (const l of links) out(`  ${l.label} <${l.email}>: ${l.link}`);
    out('Do not paste these in chat or commit them anywhere.');
  }
  out('Done. Verify sign-in per role before cutover; NestJS untouched.');
  return 0;
}

const isMain =
  process.argv[1] &&
  import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  runProvision({ argv: process.argv.slice(2), env: process.env }).then(
    (code) => process.exit(code),
  );
}
