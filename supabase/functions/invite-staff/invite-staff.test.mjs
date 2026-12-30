// Mock-based unit tests for the invite-staff Edge Function.
// Run: node --test supabase/functions/invite-staff/invite-staff.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveInviteRole,
  validateInviteInput,
  guardTeamAction,
  effectiveStatus,
  corsHeaders,
  InviteError,
} from './logic.ts';
import { createHandler } from './handler.ts';

// ------------------------------------------------------------ pure logic

test('ADMIN/SUPER_ADMIN refused under every spelling, either field', () => {
  const spellings = [
    'ADMIN', 'admin', 'Admin', ' admin ', 'administrator',
    'SUPER_ADMIN', 'superAdmin', 'super_admin', 'super-admin',
    'Super Admin', 'SUPERADMIN', 'owner', 'root',
  ];
  for (const s of spellings) {
    assert.throws(() => resolveInviteRole(s), InviteError, s);
    assert.throws(() => resolveInviteRole('vet', s), InviteError, s);
  }
});

test('invite role combos match NestJS resolveInviteRole parity', () => {
  assert.deepEqual(
    (({ role, profileClinicalRole }) => ({ role, profileClinicalRole }))(
      resolveInviteRole('vet')),
    { role: 'DOCTOR', profileClinicalRole: 'vet' });
  assert.equal(resolveInviteRole('DOCTOR', 'VET').role, 'DOCTOR');
  assert.equal(
    resolveInviteRole('staffGroomer').profileClinicalRole, 'staff');
  assert.equal(
    resolveInviteRole('staffGroomer', 'groomer').profileClinicalRole,
    'groomer');
  assert.equal(resolveInviteRole('groomer').profileClinicalRole, 'groomer');
  assert.equal(
    resolveInviteRole('STAFF_GROOMER', 'VET_ASSISTANT').legacyClinicalRole,
    'VET_ASSISTANT');
  assert.throws(() => resolveInviteRole('vet', 'groomer'), /Veterinarian/);
  assert.throws(() => resolveInviteRole('staffGroomer', 'vet'), /Vet Assistant/);
  assert.throws(() => resolveInviteRole('groomer', 'vetAssistant'), InviteError);
  assert.throws(() => resolveInviteRole('nurse'), InviteError);
  assert.throws(() => resolveInviteRole(undefined), InviteError);
});

test('validateInviteInput whitelists keys and bounds fields', () => {
  const ok = validateInviteInput({
    name: '  Ana  ', email: 'ANA@Example.com', accessRole: 'groomer',
  });
  assert.equal(ok.email, 'ana@example.com');
  assert.deepEqual(ok.rpcPayload, {
    name: 'Ana', email: 'ana@example.com',
    accessRole: 'staffGroomer', clinicalRole: 'groomer',
  });
  // Mass-assignment attempts are rejected, not ignored.
  for (const extra of [
    { status: 'ACTIVE' }, { legacyUserId: 'x' }, { role: 'ADMIN' },
    { isAdmin: true }, { id: 'x' },
  ]) {
    assert.throws(
      () => validateInviteInput({
        name: 'A', email: 'a@b.co', accessRole: 'vet', ...extra,
      }),
      InviteError,
    );
  }
  assert.throws(
    () => validateInviteInput({ name: '', email: 'a@b.co', accessRole: 'vet' }),
    /name/);
  assert.throws(
    () => validateInviteInput({ name: 'A', email: 'nope', accessRole: 'vet' }),
    /valid email/);
});

test('guardTeamAction: privileged targets + status parity', () => {
  const t = (role, status) => ({ role, status, name: 'X' });
  assert.throws(() => guardTeamAction('revoke', 'SUPER_ADMIN', t('ADMIN', 'INVITED')), /cannot be invited or revoked/);
  assert.throws(() => guardTeamAction('resend', 'ADMIN', t('SUPER_ADMIN', 'INVITED')), InviteError);
  assert.throws(() => guardTeamAction('deactivate', 'SUPER_ADMIN', t('SUPER_ADMIN', 'ACTIVE')), /cannot be deactivated/);
  assert.throws(() => guardTeamAction('deactivate', 'ADMIN', t('ADMIN', 'ACTIVE')), /only be deactivated by the super admin/);
  assert.equal(guardTeamAction('deactivate', 'SUPER_ADMIN', t('ADMIN', 'ACTIVE')), 'apply');
  assert.throws(() => guardTeamAction('deactivate', 'ADMIN', t('DOCTOR', 'INVITED')), /revoke the invite instead/);
  assert.throws(() => guardTeamAction('reactivate', 'ADMIN', t('DOCTOR', 'INVITED')), /resend the invite/);
  assert.equal(guardTeamAction('deactivate', 'ADMIN', t('DOCTOR', 'DEACTIVATED')), 'repair-session');
  assert.equal(guardTeamAction('reactivate', 'ADMIN', t('DOCTOR', 'ACTIVE')), 'repair-session');
  assert.throws(() => guardTeamAction('resend', 'ADMIN', t('DOCTOR', 'ACTIVE')), /Only pending/);
});

test('effectiveStatus is conservative across dual records', () => {
  assert.equal(effectiveStatus(['INVITED', 'INVITED']), 'INVITED');
  assert.equal(effectiveStatus(['INVITED', 'ACTIVE']), 'ACTIVE');
  assert.equal(effectiveStatus(['DEACTIVATED', 'ACTIVE']), 'ACTIVE');
  assert.equal(effectiveStatus(['DEACTIVATED', 'DEACTIVATED']), 'DEACTIVATED');
  assert.equal(effectiveStatus([null, 'INVITED']), 'INVITED');
});

test('corsHeaders echoes only allowlisted origins', () => {
  assert.equal(corsHeaders('https://evil.example', 'https://app.example')['Access-Control-Allow-Origin'], undefined);
  assert.equal(corsHeaders('https://app.example', 'https://app.example')['Access-Control-Allow-Origin'], 'https://app.example');
  assert.equal(corsHeaders(null, undefined)['Access-Control-Allow-Origin'], '*');
});

// ------------------------------------------------------------ handler mocks

const CALLER = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'joanne@carepaws.test', name: 'Joanne',
  access_role: 'ADMIN', clinical_role: null, status: 'ACTIVE',
  legacy_user_id: 'legacy-admin',
};

function makeDeps(overrides = {}) {
  const calls = [];
  const state = {
    can: true,
    caller: CALLER,
    profiles: new Map([[CALLER.id, CALLER]]),
    legacy: new Map(),
    rpc: {},        // name -> {data,error} | fn(args)
    linkError: false,
    deleteError: false,
    banError: false,
    audits: [],
    ...overrides.state,
  };
  const rpcImpl = (name, args) => {
    calls.push(['rpc', name, args]);
    const stub = state.rpc[name];
    if (typeof stub === 'function') return stub(args);
    if (stub) return stub;
    return { data: { ok: true }, error: null };
  };
  const userClient = {
    auth: {
      getUser: async (token) => {
        calls.push(['getUser', token]);
        return token === 'good-jwt'
          ? { data: { user: { id: CALLER.id } }, error: null }
          : { data: { user: null }, error: { message: 'bad jwt' } };
      },
    },
    rpc: async (name, args) => {
      if (name === 'can') {
        calls.push(['rpc', 'can', args]);
        return { data: state.can, error: null };
      }
      return rpcImpl(name, args);
    },
  };
  const adminClient = {
    auth: {
      admin: {
        generateLink: async (args) => {
          calls.push(['generateLink', args]);
          if (state.linkError) return { data: null, error: { message: 'exists' } };
          return {
            data: {
              user: { id: '22222222-2222-4222-8222-222222222222' },
              properties: {
                action_link: 'https://example.supabase.co/auth/v1/verify?token=SECRET-LINK',
                hashed_token: 'SECRET-HASH',
              },
            },
            error: null,
          };
        },
        deleteUser: async (id) => {
          calls.push(['deleteUser', id]);
          return state.deleteError
            ? { data: null, error: { message: 'nope' } }
            : { data: {}, error: null };
        },
        updateUserById: async (id, attrs) => {
          calls.push(['updateUserById', id, attrs]);
          return state.banError
            ? { data: null, error: { message: 'nope' } }
            : { data: {}, error: null };
        },
      },
    },
    rpc: async (name, args) => rpcImpl(name, args),
    from: (table) => ({
      select: () => ({
        eq: (column, value) => ({
          maybeSingle: async () => {
            const rows = table === 'profiles' ? state.profiles : state.legacy;
            for (const row of rows.values()) {
              if (row[column] === value) return { data: row, error: null };
            }
            return { data: null, error: null };
          },
        }),
      }),
      insert: async (row) => {
        state.audits.push([table, row]);
        return { data: null, error: null };
      },
    }),
  };
  const logs = [];
  const handler = createHandler({
    createUserClient: () => userClient,
    createAdminClient: () => adminClient,
    log: (code) => logs.push(code),
    ...overrides.deps,
  });
  return { handler, calls, state, logs };
}

const post = (body, headers = {}) =>
  new Request('https://fn.example/invite-staff', {
    method: 'POST',
    headers: { Authorization: 'Bearer good-jwt', ...headers },
    body: JSON.stringify(body),
  });

test('OPTIONS preflight + method + auth gates', async () => {
  const { handler } = makeDeps();
  const pre = await handler(new Request('https://fn.example/', { method: 'OPTIONS' }));
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('Access-Control-Allow-Origin'), '*');

  const noAuth = await handler(new Request('https://fn.example/', {
    method: 'POST', body: '{}',
  }));
  assert.equal(noAuth.status, 401);

  const badJwt = await handler(post({ action: 'revoke', id: 'x' },
    { Authorization: 'Bearer wrong' }));
  assert.equal(badJwt.status, 401);
});

test('caller without teamManage is forbidden before any write', async () => {
  const { handler, calls } = makeDeps({ state: { can: false } });
  const res = await handler(post({ name: 'A', email: 'a@b.co', accessRole: 'vet' }));
  assert.equal(res.status, 403);
  assert.ok(!calls.some(([kind]) => kind === 'generateLink'));
});

test('invite happy path: legacy record + Auth link + linked profile', async () => {
  const { handler, calls } = makeDeps({
    state: {
      rpc: {
        create_invite_record: {
          data: { id: 'legacy-new', inviteToken: 'plain-token', inviteExpiresAt: '2027-01-06T00:00:00Z' },
          error: null,
        },
      },
    },
  });
  const res = await handler(post({
    name: 'New Vet', email: 'vet@example.com', accessRole: 'vet',
  }));
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.id, 'legacy-new');
  assert.equal(body.profileId, '22222222-2222-4222-8222-222222222222');
  assert.equal(body.inviteToken, 'plain-token');
  assert.match(body.inviteLink, /SECRET-LINK/);
  assert.ok(!JSON.stringify(body).includes('SECRET-HASH'),
    'hashed_token must never be returned');
  const provision = calls.find(([, name]) => name === 'provision_profile');
  assert.equal(provision[2].p_legacy_user_id, 'legacy-new');
  assert.equal(provision[2].p_access_role, 'DOCTOR');
  assert.equal(provision[2].p_clinical_role, 'vet');
  assert.equal(provision[2].p_status, 'INVITED');
});

test('invite refusing ADMIN spelling creates nothing', async () => {
  const { handler, calls } = makeDeps();
  const res = await handler(post({
    name: 'Eve', email: 'eve@example.com', accessRole: 'SuperAdmin',
  }));
  assert.equal(res.status, 400);
  assert.ok(!calls.some(([kind, name]) =>
    kind === 'generateLink' || name === 'create_invite_record'));
});

test('invite rollback: profile failure deletes Auth user + legacy row', async () => {
  const { handler, calls } = makeDeps({
    state: {
      rpc: {
        create_invite_record: {
          data: { id: 'legacy-new', inviteToken: 't' }, error: null,
        },
        provision_profile: { data: null, error: { message: 'unique violation detail' } },
      },
    },
  });
  const res = await handler(post({
    name: 'A', email: 'a@b.co', accessRole: 'staffGroomer',
  }));
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.ok(!body.error.includes('unique'), 'generic error, no DB detail');
  assert.ok(calls.some(([kind]) => kind === 'deleteUser'));
  assert.ok(calls.some(([, name]) => name === 'revoke_invite'));
});

test('invite rollback: link failure revokes legacy record', async () => {
  const { handler, calls } = makeDeps({
    state: {
      linkError: true,
      rpc: {
        create_invite_record: {
          data: { id: 'legacy-new', inviteToken: 't' }, error: null,
        },
      },
    },
  });
  const res = await handler(post({
    name: 'A', email: 'a@b.co', accessRole: 'vet',
  }));
  assert.equal(res.status, 400);
  assert.ok(calls.some(([, name]) => name === 'revoke_invite'));
});

const ANA_PROFILE = {
  id: '33333333-3333-4333-8333-333333333333',
  email: 'ana.reyes@carepaws.test', name: 'Ana Reyes',
  access_role: 'STAFF_GROOMER', clinical_role: 'groomer',
  status: 'INVITED', legacy_user_id: 'legacy-ana',
};
const ANA_LEGACY = {
  id: 'legacy-ana', email: 'ana.reyes@carepaws.test', name: 'Ana Reyes',
  role: 'STAFF_GROOMER', clinicalRole: 'GROOMER', status: 'INVITED',
};

test('resend rotates legacy token and issues recovery link', async () => {
  const { handler, calls } = makeDeps({
    state: {
      profiles: new Map([[CALLER.id, CALLER], [ANA_PROFILE.id, ANA_PROFILE]]),
      legacy: new Map([[ANA_LEGACY.id, ANA_LEGACY]]),
      rpc: {
        resend_invite: {
          data: { inviteToken: 'rotated', inviteExpiresAt: '2027-01-06' },
          error: null,
        },
      },
    },
  });
  const res = await handler(post({ action: 'resend', id: 'legacy-ana' }));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.inviteToken, 'rotated');
  const link = calls.find(([kind]) => kind === 'generateLink');
  assert.equal(link[1].type, 'recovery');
});

test('resend for legacy-only invite creates Auth user + profile', async () => {
  const { handler, calls } = makeDeps({
    state: {
      legacy: new Map([[ANA_LEGACY.id, ANA_LEGACY]]),
      rpc: {
        resend_invite: { data: { inviteToken: 'rotated' }, error: null },
      },
    },
  });
  const res = await handler(post({ action: 'resend', id: 'legacy-ana' }));
  assert.equal(res.status, 200);
  const link = calls.find(([kind]) => kind === 'generateLink');
  assert.equal(link[1].type, 'invite');
  const provision = calls.find(([, name]) => name === 'provision_profile');
  assert.equal(provision[2].p_legacy_user_id, 'legacy-ana');
  assert.equal(provision[2].p_clinical_role, 'groomer');
});

test('revoke deletes records via RPC then Auth user; cleanup pending is ok', async () => {
  const { handler, calls } = makeDeps({
    state: {
      deleteError: true,
      profiles: new Map([[CALLER.id, CALLER], [ANA_PROFILE.id, ANA_PROFILE]]),
      legacy: new Map([[ANA_LEGACY.id, ANA_LEGACY]]),
    },
  });
  const res = await handler(post({ action: 'revoke', id: ANA_PROFILE.id }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, authCleanup: 'pending' });
  assert.ok(calls.some(([, name]) => name === 'revoke_invite'));
  assert.ok(calls.some(([kind]) => kind === 'deleteUser'));
});

test('deactivate flips via RPC then bans Auth user; ban failure is pending, retry repairs', async () => {
  const doctorProfile = {
    ...ANA_PROFILE, id: '44444444-4444-4444-8444-444444444444',
    email: 'rafael.alvarez@carepaws.test', name: 'Dr. Rafael Alvarez',
    access_role: 'DOCTOR', clinical_role: 'vet', status: 'ACTIVE',
    legacy_user_id: 'legacy-doc',
  };
  const doctorLegacy = {
    id: 'legacy-doc', email: doctorProfile.email, name: doctorProfile.name,
    role: 'DOCTOR', clinicalRole: 'VET', status: 'ACTIVE',
  };
  const { handler, calls } = makeDeps({
    state: {
      banError: true,
      profiles: new Map([[CALLER.id, CALLER], [doctorProfile.id, doctorProfile]]),
      legacy: new Map([[doctorLegacy.id, doctorLegacy]]),
    },
  });
  const res = await handler(post({ action: 'deactivate', id: 'legacy-doc' }));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).sessionBan, 'pending');
  const order = calls.map(([kind, name]) => (kind === 'rpc' ? name : kind));
  assert.ok(order.indexOf('deactivate_staff_member') <
    order.indexOf('updateUserById'), 'RPC flip before ban');
  const ban = calls.find(([kind]) => kind === 'updateUserById');
  assert.equal(ban[2].ban_duration, '876000h');
});

test('deactivate ADMIN target refused for Admin caller; SA target always refused', async () => {
  const saProfile = {
    ...ANA_PROFILE, id: '55555555-5555-4555-8555-555555555555',
    email: 'superadmin@example.com', name: 'Super Admin',
    access_role: 'SUPER_ADMIN', clinical_role: null, status: 'ACTIVE',
    legacy_user_id: null,
  };
  const { handler, calls } = makeDeps({
    state: {
      profiles: new Map([[CALLER.id, CALLER], [saProfile.id, saProfile]]),
    },
  });
  const res = await handler(post({ action: 'deactivate', id: saProfile.id }));
  assert.equal(res.status, 403);
  assert.ok(!calls.some(([kind]) => kind === 'updateUserById'));
});

test('reactivate unbans with ban_duration none', async () => {
  const profile = {
    ...ANA_PROFILE, status: 'DEACTIVATED',
  };
  const legacy = { ...ANA_LEGACY, status: 'DEACTIVATED' };
  const { handler, calls } = makeDeps({
    state: {
      profiles: new Map([[CALLER.id, CALLER], [profile.id, profile]]),
      legacy: new Map([[legacy.id, legacy]]),
    },
  });
  const res = await handler(post({ action: 'reactivate', id: 'legacy-ana' }));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).sessionBan, 'lifted');
  const unban = calls.find(([kind]) => kind === 'updateUserById');
  assert.equal(unban[2].ban_duration, 'none');
});

test('unknown target 404, malformed body 400, logs carry codes only', async () => {
  const { handler, logs } = makeDeps();
  assert.equal(
    (await handler(post({ action: 'revoke', id: 'missing' }))).status, 404);
  const bad = await handler(new Request('https://fn.example/', {
    method: 'POST',
    headers: { Authorization: 'Bearer good-jwt' },
    body: 'not json',
  }));
  assert.equal(bad.status, 400);
  assert.ok(logs.every((l) => /^[a-z_]+$/.test(l)));
});
