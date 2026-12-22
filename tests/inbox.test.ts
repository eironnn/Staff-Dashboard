// tests/inbox.test.ts
import { describe, it, expect } from 'vitest';
import { getThread, getThreadMessages } from '@/lib/data';
import { sendStaffReply } from '@/lib/actions';

describe('sendStaffReply', () => {
  it('appends a message and clears unread', async () => {
    await sendStaffReply('th_clinic', 'On it — checking the schedule now.', 'vetAssistant');
    expect(getThread('th_clinic')!.unread).toBe(false);
    expect(getThreadMessages('th_clinic').at(-1)!.author).toBe('vetAssistant');
  });
  it('throws on unknown thread', async () => {
    await expect(sendStaffReply('nope', 'hi', 'vet')).rejects.toThrow();
  });
  it('seed clinic thread contains a triage handoff for a pet', () => {
    const handoff = getThreadMessages('th_clinic').find(m => m.kind === 'triageHandoff');
    expect(handoff).toBeDefined();
    expect(handoff!.petId).toBe('p1');
  });
});
