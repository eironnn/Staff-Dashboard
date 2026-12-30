import { describe, expect, it } from 'vitest';
import { recurringOccurrences, type RecurringRule } from '@/lib/data';
import { readFileSync } from 'node:fs';

// Regression: production Appointments tab crashed to the Next error
// boundary (2026-12-30). Live recurring rules carry DB ids (cuid staff,
// custom service ids) unknown to the client seed store; generated
// occurrences dropped the denormalized names, then the row render called
// must-throwing getStaffMember(cuid) and killed the whole page.
describe('appointments page live-data crash', () => {
  const liveRule: RecurringRule = {
    id: 'cmlive-rule-1',
    label: 'Weekly joint check',
    petId: 'cm-live-pet-id',
    serviceId: 'sv-custom-live',
    staffId: 'cm-live-staff-id',
    weekday: 3,
    time: '14:00',
    frequency: 'weekly',
    status: 'active',
    petName: 'Biscuit',
    petCode: 'PC-001',
    serviceName: 'Joint Check',
    serviceRole: 'vet',
    staffName: 'Dr. Rafael Alvarez',
  };

  it('occurrences from a live-shaped rule do not throw and carry display names', () => {
    const occ = recurringOccurrences(liveRule, new Date('2026-12-28T00:00:00+08:00'), 4);
    expect(occ.length).toBeGreaterThan(0);
    for (const o of occ) {
      expect(o.petName).toBe('Biscuit');
      expect(o.serviceName).toBe('Joint Check');
      expect(o.staffName).toBe('Dr. Rafael Alvarez');
      expect(o.durationMinutes).toBeGreaterThan(0);
    }
  });

  it('ScheduleScreen never uses must-throwing seed-store lookups', () => {
    const src = readFileSync('app/(app)/appointments/ScheduleScreen.tsx', 'utf8');
    expect(src).not.toContain('getStaffMember(');
    expect(src).not.toContain('getService(');
  });
});
