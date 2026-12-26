import { pageGate } from '@/lib/page-gate';
import { AUTHOR_LABEL, formatTime, getThreads } from '@/lib/data';
import { Chip, DataRow, FadeIn, RowList, SectionHeader } from '@/components/ui';
import { HERO_TITLE } from '@/components/ui/html';

// Threads gain last messages from replies sent on /inbox/[id], so this
// segment reads the list per request instead of a build-time snapshot.
export const instant = false;

export default async function InboxPage() {
  const denied = await pageGate('inbox', 'The inbox is for clinic staff.');
  if (denied) return denied;
  const threads = getThreads();

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-5 pt-6">
        <h1 className={HERO_TITLE}>Inbox</h1>
        <p className="text-[11px] font-[720] text-[var(--taupe)]">
          {threads.filter((t) => t.unread).length} new
        </p>
      </div>
      <SectionHeader title="Clinic message threads" />
      <FadeIn index={0}>
        <RowList>
          {threads.map((t) => (
            <DataRow
              key={t.id}
              icon="chat"
              href={`/inbox/${t.id}`}
              title={
                <span className="flex min-w-0 items-center gap-2">
                  <span className={`min-w-0 flex-1 truncate ${t.unread ? 'font-bold' : ''}`}>
                    {t.title}
                  </span>
                  {t.unread ? <Chip label="New" compact className="shrink-0" /> : null}
                </span>
              }
              subtitle={`${t.lastMessage.sentByMe ? 'Customer' : AUTHOR_LABEL[t.lastMessage.author]}: ${t.lastMessage.text}`}
              label={`${t.title}, ${t.subtitle}`}
              trailing={
                <span className="flex shrink-0 flex-col items-end gap-1">
                  {t.badge ? (
                    <span className="hidden sm:block">
                      <Chip label={t.badge} compact />
                    </span>
                  ) : null}
                  <span className="t-caption">{formatTime(t.lastMessage.at)}</span>
                </span>
              }
            />
          ))}
        </RowList>
      </FadeIn>
    </>
  );
}
