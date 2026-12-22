// tests/data-transitions.test.ts
import { describe, it, expect } from 'vitest';
import { addDaysISO, getAppointments, getAppointmentsForDay, SEED_TODAY, todayISO } from '@/lib/data';
import { confirmBooking, declineBooking } from '@/lib/actions';
describe('getAppointmentsForDay', () => {
  it('returns only appointments starting on the given Asia/Manila date', () => {
    const day = addDaysISO(SEED_TODAY, -2);
    const rows = getAppointmentsForDay(day);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every(a => a.start.startsWith(day))).toBe(true);
  });
});
describe('todayISO', () => {
  it('uses Asia/Manila boundaries, not server time', () => {
    expect(todayISO(new Date('2026-10-16T23:30:00+08:00'))).toBe('2026-10-16');
    expect(todayISO(new Date('2026-10-17T00:30:00+08:00'))).toBe('2026-10-17');
  });
});
describe('confirmBooking', () => {
  it('moves requestPending -> confirmed', async () => {
    await confirmBooking('ap-req-1');
    expect(getAppointments().find(a => a.id === 'ap-req-1')!.status).toBe('confirmed');
  });
});
describe('declineBooking', () => {
  it('rejects a non-pending appointment and stores the reason', async () => {
    await expect(declineBooking('ap-conf-1')).rejects.toThrow();
    await declineBooking('ap-req-2', 'No vet slot today');
    const a = getAppointments().find(a => a.id === 'ap-req-2')!;
    expect(a.status).toBe('cancelled');
    expect(a.cancelNote).toBe('No vet slot today');
  });
});
