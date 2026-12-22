// tests/phase-k3.test.ts — Phase K5/K6: leave approvals + undo, branch
// edit validation, CSV exports (revenue sum = 24850, escaping), triage
// agreement = 75%, feedback summary math, demand forecast, and the admin
// guard on every new privileged action.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  __store,
  csvCell,
  demandForecast,
  demoUserForRole,
  feedbackSummary,
  getFeedbacks,
  getTriageAgreement,
  getTriageQueue,
  setCurrentUserSeed,
  type Branch,
  type LeaveRequest,
} from '@/lib/data';
import {
  decideLeaveRequest,
  exportClientsCsv,
  exportInventoryCsv,
  exportRevenueCsv,
  restoreLeaveRequest,
  updateBranch,
} from '@/lib/actions';

let leaveSnap: LeaveRequest[];
let branchSnap: Branch[];
let auditLenSnap: number;

beforeEach(() => {
  leaveSnap = structuredClone(__store.leaveRequests);
  branchSnap = structuredClone(__store.branches);
  auditLenSnap = __store.auditLog.length;
  setCurrentUserSeed(demoUserForRole('admin'));
});

afterEach(() => {
  __store.leaveRequests.length = 0;
  __store.leaveRequests.push(...leaveSnap);
  __store.branches.length = 0;
  __store.branches.push(...branchSnap);
  __store.auditLog.length = auditLenSnap;
  setCurrentUserSeed(demoUserForRole('admin'));
});

describe('leave approvals', () => {
  it('approves a pending request and logs the audit entry', async () => {
    const res = await decideLeaveRequest('lr1', 'approved');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.request.status).toBe('approved');
    expect(res.request.decidedBy).toBe('Joanne');
    expect(res.request.decidedAt).toBeTruthy();
    const entry = __store.auditLog[__store.auditLog.length - 1];
    expect(entry.action).toBe('Leave request approved');
    expect(entry.target).toBe('Ana Reyes');
  });

  it('declines a pending request', async () => {
    const res = await decideLeaveRequest('lr2', 'declined');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.request.status).toBe('declined');
    const entry = __store.auditLog[__store.auditLog.length - 1];
    expect(entry.action).toBe('Leave request declined');
    expect(entry.target).toBe('Miguel Cruz');
  });

  it('rejects an already-decided request with {ok:false}', async () => {
    const res = await decideLeaveRequest('lr3', 'approved');
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toContain('already decided');
  });

  it('rejects an unknown request id with {ok:false}', async () => {
    const res = await decideLeaveRequest('lr-nope', 'approved');
    expect(res.ok).toBe(false);
  });

  it('undoes a decision: restoreLeaveRequest returns it to pending', async () => {
    const decided = await decideLeaveRequest('lr1', 'approved');
    expect(decided.ok).toBe(true);
    const back = await restoreLeaveRequest('lr1');
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(back.request.status).toBe('pending');
    expect(back.request.decidedBy).toBeUndefined();
    expect(back.request.decidedAt).toBeUndefined();
    const entry = __store.auditLog[__store.auditLog.length - 1];
    expect(entry.action).toBe('Leave request reopened');
  });

  it('restoring an already-pending request returns {ok:false}', async () => {
    const res = await restoreLeaveRequest('lr1');
    expect(res.ok).toBe(false);
  });
});

describe('branch edits', () => {
  it('updates phone and hours, and logs the audit entry', async () => {
    const res = await updateBranch('br-bgc', {
      phone: '+63 2 8899 0303',
      hours: 'Mon–Sat 9:00 AM–6:00 PM',
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.branch.phone).toBe('+63 2 8899 0303');
    expect(res.branch.hours).toBe('Mon–Sat 9:00 AM–6:00 PM');
    const entry = __store.auditLog[__store.auditLog.length - 1];
    expect(entry.action).toBe('Updated branch');
    expect(entry.target).toBe('CarePaws BGC Satellite');
  });

  it('rejects empty phone or hours with {ok:false}', async () => {
    const noPhone = await updateBranch('br-main', { phone: '  ', hours: '9-5' });
    expect(noPhone.ok).toBe(false);
    const noHours = await updateBranch('br-main', { phone: '+63 2 8700 0000', hours: '' });
    expect(noHours.ok).toBe(false);
    // failed edits leave the branch untouched
    const main = __store.branches.find((b) => b.id === 'br-main')!;
    expect(main.phone).toBe('+63 2 8724 0101');
  });

  it('rejects an unknown branch id with {ok:false}', async () => {
    const res = await updateBranch('br-nope', { phone: 'x', hours: 'y' });
    expect(res.ok).toBe(false);
  });
});

describe('CSV exports', () => {
  it('revenue CSV rows sum to exactly 24850 (paid invoices only)', async () => {
    const res = await exportRevenueCsv();
    expect(res.ok).toBe(true);
    const lines = res.csv.trim().split('\n');
    expect(lines.length).toBe(10); // header + inv1..inv9
    expect(lines[0]).toContain('Amount (PHP)');
    const amounts = lines.slice(1).map((l) => Number(l.split(',')[5]));
    expect(amounts).toHaveLength(9);
    expect(amounts.reduce((s, n) => s + n, 0)).toBe(24850);
    expect(res.csv).not.toContain('inv10');
    expect(res.csv).not.toContain('inv11');
  });

  it('clients CSV has the expected header and one row per client', async () => {
    const res = await exportClientsCsv();
    const lines = res.csv.trim().split('\n');
    expect(lines[0]).toBe('Name,Phone,Pets,Visits,Lifetime spend (PHP),No-shows');
    expect(lines.length).toBe(1 + __store.owners.length);
    expect(res.csv).toContain('Maria Santos');
  });

  it('inventory CSV covers products and batch rows', async () => {
    const res = await exportInventoryCsv();
    const lines = res.csv.trim().split('\n');
    expect(lines[0]).toContain('Batch');
    // 8 products, 7 batch rows + 1 batchless row = 8 product rows listed
    expect(lines.length).toBeGreaterThanOrEqual(1 + __store.products.length);
    expect(res.csv).toContain('SF-2407');
  });

  it('csvCell escapes commas, quotes, and newlines', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
    expect(csvCell(1240)).toBe('1240');
  });
});

describe('triage agreement (K5)', () => {
  it('is exactly 75%: 6 confirmed of 8 reviewed', () => {
    const a = getTriageAgreement();
    expect(a.reviewed).toBe(8);
    expect(a.confirmed).toBe(6);
    expect(a.rate).toBe(75);
  });

  it('leaves the 4 open cases on the review queue', () => {
    const open = getTriageQueue().filter((t) => t.reviewStatus === 'new');
    expect(open).toHaveLength(4);
  });
});

describe('feedback summary (K5)', () => {
  it('computes total, average, and per-star distribution', () => {
    const s = feedbackSummary(getFeedbacks());
    expect(s.total).toBe(7);
    expect(s.average).toBe(4.0);
    expect(s.distribution).toEqual({ 1: 0, 2: 1, 3: 1, 4: 2, 5: 3 });
  });

  it('handles an empty list without NaN', () => {
    const s = feedbackSummary([]);
    expect(s.total).toBe(0);
    expect(s.average).toBe(0);
  });
});

describe('demand forecast (K5)', () => {
  it('returns per-service expected bookings, seed-relative only', () => {
    const rows = demandForecast();
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.serviceName.length).toBeGreaterThan(0);
      expect(Number.isInteger(r.expected)).toBe(true);
      expect(r.expected).toBeGreaterThanOrEqual(0);
    }
    const consult = rows.find((r) => r.serviceName === 'Vet Consultation')!;
    expect(consult.expected).toBe(1);
  });
});

describe('admin guard on new actions', () => {
  const NEW_ADMIN_ACTIONS = [
    () => decideLeaveRequest('lr1', 'approved'),
    () => restoreLeaveRequest('lr3'),
    () => exportClientsCsv(),
    () => exportRevenueCsv(),
    () => exportInventoryCsv(),
    () => updateBranch('br-main', { phone: 'x', hours: 'y' }),
  ] as const;

  it.each(['vet', 'staffGroomer'] as const)(
    'every new admin action throws "Admin only" for %s',
    async (role) => {
      setCurrentUserSeed(demoUserForRole(role));
      for (const run of NEW_ADMIN_ACTIONS) {
        await expect(run()).rejects.toThrow('Admin only');
      }
    },
  );

  it('a non-admin leave decision leaves requests untouched', async () => {
    setCurrentUserSeed(demoUserForRole('vet'));
    await expect(decideLeaveRequest('lr1', 'approved')).rejects.toThrow('Admin only');
    expect(__store.leaveRequests.find((r) => r.id === 'lr1')!.status).toBe('pending');
  });
});
