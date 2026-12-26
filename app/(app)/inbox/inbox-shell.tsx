import Link from 'next/link';
import { formatTime, getPet, type Thread } from '@/lib/data';
import { PetPhoto } from '@/components/ui';
import { HERO, HERO_SUB, HERO_TITLE, SNAPSHOT } from '@/components/ui/html';

// Inbox two-pane shell — HTML .inbox grid: .threads list (310px) beside
// the .conversation pane on tablet/desktop (>=768px). Phone is
// single-pane via the cp-inbox-list / cp-inbox-thread modifiers in
// globals.css: /inbox shows the list, /inbox/[id] shows the thread.
// Thread selection is the existing /inbox/[id] route, so every reply /
// assign action keeps working unchanged.
export function InboxShell({
  threads,
  activeId,
  mode,
  children,
}: {
  threads: Thread[];
  activeId?: string;
  mode: 'list' | 'thread';
  children: React.ReactNode;
}) {
  const unread = threads.filter((t) => t.unread).length;
  return (
    <>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Inbox</h1>
          <p className={HERO_SUB}>
            Customer conversations, triage handoffs, and quick replies.
          </p>
        </div>
        <span className={SNAPSHOT}>
          {unread > 0 ? `${unread} new` : 'All read'}
        </span>
      </div>
      <article className={`card cp-inbox cp-inbox-${mode}`}>
        <div className="cp-threads">
          <div className="cp-thread-head">
            <h2>Threads</h2>
            <span className={`badge ${unread > 0 ? 'amber' : 'green'}`}>
              {unread > 0 ? `${unread} new` : 'All read'}
            </span>
          </div>
          {threads.map((t) => {
            const pet = t.petId ? getPet(t.petId) : undefined;
            const active = t.id === activeId;
            return (
              <Link
                key={t.id}
                href={`/inbox/${t.id}`}
                aria-current={active ? 'page' : undefined}
                aria-label={`${t.title}, ${t.subtitle}${t.unread ? ', new' : ''}`}
                className={`cp-thread pressable${active ? ' active' : ''}`}
              >
                <PetPhoto
                  name={pet?.name ?? t.petName ?? t.title}
                  photoUrl={pet?.photoUrl}
                  size={36}
                  radius={11}
                  decorative
                />
                <span className="cp-thread-copy">
                  <strong>{t.title}</strong>
                  <p>{t.lastMessage.text}</p>
                </span>
                <span className="cp-thread-meta">
                  {t.unread ? <span className="cp-new-badge">New</span> : null}
                  <span>{formatTime(t.lastMessage.at)}</span>
                </span>
              </Link>
            );
          })}
          {threads.length === 0 ? (
            <div className="cp-inbox-empty">
              <strong>No conversations need a reply.</strong>
              <br />
              New customer messages and triage handoffs will appear here.
            </div>
          ) : null}
        </div>
        {children}
      </article>
    </>
  );
}
