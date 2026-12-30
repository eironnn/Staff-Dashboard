// Tests for scripts/provision-supabase-accounts.mjs (mock fetch, no
// network, no real secrets — fixture values only).
// Run: node --test scripts/provision-supabase-accounts.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPlan,
  parseArgs,
  formatPlan,
  validatePreflight,
  maskEmail,
  runProvision,
} from './provision-supabase-accounts.mjs';

test('plan defaults: Joanne/Admin, Doctor, Staff, Ana INVITED, Super Admin', () => {
  const plan = buildPlan({});
  assert.deepEqual(plan.map((a) => a.role),
    ['ADMIN', 'DOCTOR', 'STAFF_GROOMER', 'STAFF_GROOMER', 'SUPER_ADMIN']);
  assert.equal(plan[0].email, 'joanne@carepaws.test');
  assert.equal(plan[3].email, 'ana.reyes@carepaws.test');
  assert.equal(plan[3].passwordEnv, null);
  // Lester's Render Super Admin email is the default.
  assert.equal(plan[4].email, 'superadmin@example.com');
  assert.equal(plan[4].passwordEnv, 'SUPER_ADMIN_PASSWORD');
  assert.equal(maskEmail(plan[4].email), 's***@example.com');
});

test('dry-run is default, prints plan, masks SA email, hides passwords', async () => {
  let fetched = false;
  const lines = [];
  const code = await runProvision({
    argv: [],
    env: { SUPER_ADMIN_PASSWORD: 'fixture-password-123' },
    fetchImpl: async () => { fetched = true; throw new Error('no network'); },
    out: (s) => lines.push(s),
    err: (s) => lines.push(s),
  });
  assert.equal(code, 0);
  assert.equal(fetched, false);
  const text = lines.join('\n');
  assert.match(text, /Dry-run only/);
  assert.match(text, /s\*\*\*@example\.com/);
  assert.ok(!text.includes('superadmin@example.com'));
  assert.ok(!text.includes('fixture-password-123'));
  assert.match(text, /\$SUPER_ADMIN_PASSWORD/);
});

test('apply gates: confirm flag + service key env required', async () => {
  const errs = [];
  const deps = {
    fetchImpl: async () => { throw new Error('must not fetch'); },
    out: () => {},
    err: (s) => errs.push(s),
  };
  assert.equal(await runProvision({ argv: ['--apply'], env: {}, ...deps }), 2);
  assert.equal(await runProvision({
    argv: ['--apply', '--confirm=carepaws-live'], env: {}, ...deps,
  }), 2);
  assert.equal(await runProvision({
    argv: ['--apply', '--confirm=carepaws-live'],
    env: { SUPABASE_URL: 'https://x.supabase.co' },
    ...deps,
  }), 2);
  assert.throws(() => parseArgs(['--force']), /Unknown argument/);
});

test('short Super Admin password env refused before network', async () => {
  const code = await runProvision({
    argv: ['--apply', '--confirm=carepaws-live'],
    env: {
      SUPABASE_URL: 'https://x.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'fixture-service-key',
      SUPER_ADMIN_PASSWORD: 'short',
    },
    fetchImpl: async () => { throw new Error('must not fetch'); },
    out: () => {},
    err: () => {},
  });
  assert.equal(code, 2);
});

const legacyRow = (email, role, clinicalRole = null) => ({
  id: `legacy-${email}`, email, name: email, role, clinicalRole,
  status: 'ACTIVE',
});
const fullLegacy = () => new Map([
  ['joanne@carepaws.test', legacyRow('joanne@carepaws.test', 'ADMIN')],
  ['rafael.alvarez@carepaws.test',
    legacyRow('rafael.alvarez@carepaws.test', 'DOCTOR', 'VET')],
  ['miguel.cruz@carepaws.test',
    legacyRow('miguel.cruz@carepaws.test', 'STAFF_GROOMER', 'VET_ASSISTANT')],
  ['ana.reyes@carepaws.test',
    legacyRow('ana.reyes@carepaws.test', 'STAFF_GROOMER', 'GROOMER')],
]);

test('validatePreflight guards', () => {
  const plan = buildPlan({});
  const clean = {
    legacyByEmail: fullLegacy(),
    profileByEmail: new Map(),
    privilegedProfiles: [],
  };
  assert.deepEqual(validatePreflight(plan, clean), []);

  // Missing legacy row aborts.
  const missing = { ...clean, legacyByEmail: new Map(fullLegacy()) };
  missing.legacyByEmail.delete('ana.reyes@carepaws.test');
  assert.match(validatePreflight(plan, missing).join(' '), /no legacy/);

  // Role mismatch (email mix-up) aborts.
  const mismatch = { ...clean, legacyByEmail: new Map(fullLegacy()) };
  mismatch.legacyByEmail.set('joanne@carepaws.test',
    legacyRow('joanne@carepaws.test', 'DOCTOR', 'VET'));
  assert.match(validatePreflight(plan, mismatch).join(' '), /expected ADMIN/);

  // Exactly-one: another ADMIN / SUPER_ADMIN profile aborts.
  const secondAdmin = {
    ...clean,
    privilegedProfiles: [
      { email: 'other@example.com', access_role: 'ADMIN' },
    ],
  };
  assert.match(validatePreflight(plan, secondAdmin).join(' '),
    /Exactly-one ADMIN/);
  const secondSa = {
    ...clean,
    privilegedProfiles: [
      { email: 'other@example.com', access_role: 'SUPER_ADMIN' },
    ],
  };
  assert.match(validatePreflight(plan, secondSa).join(' '),
    /Exactly-one SUPER_ADMIN/);

  // Same-email privileged profile is the idempotent re-run case: fine.
  const rerun = {
    ...clean,
    privilegedProfiles: [
      { email: 'joanne@carepaws.test', access_role: 'ADMIN' },
      { email: 'superadmin@example.com', access_role: 'SUPER_ADMIN' },
    ],
  };
  assert.deepEqual(validatePreflight(plan, rerun), []);

  // SA email colliding with a seed account aborts.
  const collide = buildPlan({ SUPER_ADMIN_EMAIL: 'joanne@carepaws.test' });
  assert.match(validatePreflight(collide, clean).join(' '), /duplicates/);
});

// ------------------------------------------------------------ mock apply

function mockFetch({ existingProfiles = [], failProvisionFor = null } = {}) {
  const calls = [];
  const legacy = fullLegacy();
  const fetchImpl = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push([method, url, body]);
    const json = (data, status = 200) => ({
      ok: status < 300,
      status,
      text: async () => JSON.stringify(data),
    });
    if (url.includes('/rest/v1/User?')) {
      const email = decodeURIComponent(url.split('email=eq.')[1]);
      return json(legacy.has(email) ? [legacy.get(email)] : []);
    }
    if (url.includes('/rest/v1/profiles?') && url.includes('access_role=in')) {
      return json(existingProfiles.filter(
        (p) => ['ADMIN', 'SUPER_ADMIN'].includes(p.access_role)));
    }
    if (url.includes('/rest/v1/profiles?')) {
      const email = decodeURIComponent(url.split('email=eq.')[1]);
      return json(existingProfiles.filter((p) => p.email === email));
    }
    if (url.endsWith('/auth/v1/admin/users?per_page=1000')) {
      return json({ users: [] });
    }
    if (url.endsWith('/auth/v1/admin/users') && method === 'POST') {
      return json({ id: `auth-${body.email}` }, 201);
    }
    if (url.endsWith('/auth/v1/admin/generate_link')) {
      return json({
        id: `auth-${body.email}`,
        action_link: `https://x.supabase.co/verify?email=${body.email}`,
      });
    }
    if (url.endsWith('/rest/v1/rpc/provision_profile')) {
      if (failProvisionFor === body.p_email) {
        return json({ message: 'boom with fixture-service-key inside' }, 400);
      }
      return json({ id: body.p_auth_id });
    }
    if (url.includes('/auth/v1/admin/users/') && method === 'DELETE') {
      return json({});
    }
    if (url.endsWith('/rest/v1/AuditEntry')) return json(null, 201);
    throw new Error(`unexpected fetch ${method} ${url}`);
  };
  return { fetchImpl, calls };
}

const APPLY_ENV = {
  SUPABASE_URL: 'https://fixture.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'fixture-service-key',
  SUPER_ADMIN_PASSWORD: 'fixture-super-password',
};

test('apply: SA via env password ACTIVE, others via link INVITED, secrets never printed', async () => {
  const { fetchImpl, calls } = mockFetch();
  const lines = [];
  const code = await runProvision({
    argv: ['--apply', '--confirm=carepaws-live'],
    env: APPLY_ENV,
    fetchImpl,
    out: (s) => lines.push(s),
    err: (s) => lines.push(s),
  });
  assert.equal(code, 0);
  const text = lines.join('\n');
  assert.ok(!text.includes('fixture-super-password'));
  assert.ok(!text.includes('fixture-service-key'));
  assert.ok(!text.includes('superadmin@example.com'), 'SA email masked');
  assert.match(text, /ONE-TIME LINKS/);

  const provisions = calls
    .filter(([, url]) => url.endsWith('/rpc/provision_profile'))
    .map(([, , body]) => body);
  assert.equal(provisions.length, 5);
  const sa = provisions.find((p) => p.p_access_role === 'SUPER_ADMIN');
  assert.equal(sa.p_status, 'ACTIVE');
  assert.equal(sa.p_legacy_user_id, null);
  const ana = provisions.find((p) => p.p_email === 'ana.reyes@carepaws.test');
  assert.equal(ana.p_status, 'INVITED');
  assert.equal(ana.p_clinical_role, 'groomer');
  assert.equal(ana.p_legacy_user_id, 'legacy-ana.reyes@carepaws.test');
  const admin = provisions.find((p) => p.p_access_role === 'ADMIN');
  assert.equal(admin.p_status, 'INVITED');
  assert.equal(admin.p_legacy_user_id, 'legacy-joanne@carepaws.test');

  // SA created with password (never in a link); others via invite link.
  const createUser = calls.find(
    ([m, url]) => m === 'POST' && url.endsWith('/auth/v1/admin/users'));
  assert.equal(createUser[2].email, 'superadmin@example.com');
  assert.equal(createUser[2].password, 'fixture-super-password');
  const links = calls.filter(([, url]) => url.endsWith('/generate_link'));
  assert.equal(links.length, 4);
  assert.ok(links.every(([, , b]) => b.type === 'invite'));
});

test('apply without SA password env: SA gets one-time link, INVITED', async () => {
  const { fetchImpl, calls } = mockFetch();
  const lines = [];
  const code = await runProvision({
    argv: ['--apply', '--confirm=carepaws-live'],
    env: { ...APPLY_ENV, SUPER_ADMIN_PASSWORD: '' },
    fetchImpl,
    out: (s) => lines.push(s),
    err: (s) => lines.push(s),
  });
  assert.equal(code, 0);
  const sa = calls
    .filter(([, url]) => url.endsWith('/rpc/provision_profile'))
    .map(([, , body]) => body)
    .find((p) => p.p_access_role === 'SUPER_ADMIN');
  assert.equal(sa.p_status, 'INVITED');
  assert.ok(!calls.some(
    ([m, url]) => m === 'POST' && url.endsWith('/auth/v1/admin/users')));
});

test('apply idempotent: existing profiles skipped, no writes for them', async () => {
  const existingProfiles = [
    { id: 'p1', email: 'joanne@carepaws.test', access_role: 'ADMIN' },
    { id: 'p2', email: 'superadmin@example.com', access_role: 'SUPER_ADMIN' },
  ];
  const { fetchImpl, calls } = mockFetch({ existingProfiles });
  const lines = [];
  const code = await runProvision({
    argv: ['--apply', '--confirm=carepaws-live'],
    env: APPLY_ENV,
    fetchImpl,
    out: (s) => lines.push(s),
    err: (s) => lines.push(s),
  });
  assert.equal(code, 0);
  assert.match(lines.join('\n'), /already exists — skipped/);
  const provisions = calls.filter(
    ([, url]) => url.endsWith('/rpc/provision_profile'));
  assert.equal(provisions.length, 3); // doctor, staff, ana only
});

test('apply rollback: provision failure deletes created Auth user, error scrubbed', async () => {
  const { fetchImpl, calls } = mockFetch({
    failProvisionFor: 'joanne@carepaws.test',
  });
  const lines = [];
  const code = await runProvision({
    argv: ['--apply', '--confirm=carepaws-live'],
    env: APPLY_ENV,
    fetchImpl,
    out: (s) => lines.push(s),
    err: (s) => lines.push(s),
  });
  assert.equal(code, 1);
  assert.ok(calls.some(([m, url]) =>
    m === 'DELETE' && url.includes('/auth/v1/admin/users/auth-joanne')));
  assert.ok(!lines.join('\n').includes('fixture-service-key'));
});

test('formatPlan documents Lester password routes', () => {
  const text = formatPlan(buildPlan({}), {});
  assert.match(text, /SUPER_ADMIN_PASSWORD/);
  assert.match(text, /Never in chat, never printed/);
});
