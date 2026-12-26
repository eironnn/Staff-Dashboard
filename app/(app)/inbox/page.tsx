import { pageGate } from '@/lib/page-gate';
import {
  getActiveTeamMembers,
  getOwners,
  getPets,
  getStaff,
  getThreadMessages,
  getThreads,
} from '@/lib/data';
import { InboxShell } from './inbox-shell';
import { NewThreadForm } from './new-thread-form';
import { ThreadView } from './[id]/thread-view';

// Threads gain last messages from replies sent on /inbox/[id], so this
// segment reads the list per request instead of a build-time snapshot.
export const instant = false;

export default async function InboxPage() {
  const denied = await pageGate('inbox', 'The inbox is for clinic staff.');
  if (denied) return denied;
  const threads = getThreads();
  // HTML opens with the first thread active in the conversation pane;
  // on phone the pane is hidden and the list is the single pane.
  const active = threads[0];

  return (
    <>
      <NewThreadForm owners={getOwners()} pets={getPets()} />
      <InboxShell threads={threads} activeId={active?.id} mode="list">
      {active ? (
        <ThreadView
          key={active.id}
          threadId={active.id}
          initialThread={active}
          initialMessages={getThreadMessages(active.id)}
          staff={getStaff()}
          activeStaff={getActiveTeamMembers()}
        />
      ) : (
        <div className="cp-conversation">
          <div className="cp-inbox-empty">
            <strong>No conversations need a reply.</strong>
            <br />
            New customer messages and triage handoffs will appear here.
          </div>
        </div>
      )}
      </InboxShell>
    </>
  );
}
