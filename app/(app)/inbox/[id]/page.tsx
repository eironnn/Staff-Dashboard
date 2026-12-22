import { pageGate } from '@/lib/page-gate';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getActiveTeamMembers, getStaff, getThread, getThreadMessages, getThreads } from '@/lib/data';
import { ThreadView } from './thread-view';

// The thread view reads the clinic's current open state at request time,
// so it opts out of instant-navigation prerendering (same as the Today view).
export const instant = false;

export function generateStaticParams() {
  return getThreads().map((t) => ({ id: t.id }));
}

export default async function ThreadPage({ params }: { params: Promise<{ id: string }> }) {
  const denied = await pageGate('inbox', 'The inbox is for clinic staff.');
  if (denied) return denied;
  await connection();
  const { id } = await params;
  const thread = getThread(id);
  if (!thread) notFound();
  return (
    <ThreadView
      threadId={id}
      initialThread={thread}
      initialMessages={getThreadMessages(id)}
      staff={getStaff()}
      activeStaff={getActiveTeamMembers()}
    />
  );
}
