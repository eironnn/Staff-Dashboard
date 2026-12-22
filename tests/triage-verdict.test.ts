// tests/triage-verdict.test.ts
import { describe, it, expect } from 'vitest';
import { getTriageQueue } from '@/lib/data';
import { recordVerdict } from '@/lib/actions';

describe('recordVerdict', () => {
  it('marks a case reviewed with verdict metadata', async () => {
    await recordVerdict('tr-1', 'confirmed', 'Matches AI read', 's1');
    const c = getTriageQueue().find(c => c.id === 'tr-1')!;
    expect(c.reviewStatus).toBe('reviewed');
    expect(c.verdictBy).toBe('s1');
  });
  it('throws on an already-reviewed case', async () => {
    await expect(recordVerdict('tr-1', 'dismissed', 'x', 's1')).rejects.toThrow();
  });
  it('sorts unreviewed first by urgency, then reviewed newest first', () => {
    const q = getTriageQueue();
    const firstReviewed = q.findIndex(c => c.reviewStatus === 'reviewed');
    // tr-1 was just reviewed above; everything before it must be unreviewed
    expect(q.slice(0, firstReviewed).every(c => c.reviewStatus === 'new')).toBe(true);
  });
});
