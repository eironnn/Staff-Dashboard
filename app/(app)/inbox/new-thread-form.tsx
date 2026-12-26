'use client';

// New-thread form (Slice B): staff start a conversation with a client.
// Sits above the two-pane inbox; on success the thread appears in the
// list (router.refresh) with an Undo (delete) and a link to open it.
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { Owner, Pet } from '@/lib/data';
import { createThread, deleteThread } from '@/lib/actions';
import { PrimaryButton, SecondaryButton } from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';
import {
  CARD_PAD,
  CONTROL,
  FIELD,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
} from '@/components/ui/html';

export function NewThreadForm({
  owners,
  pets,
}: {
  owners: Owner[];
  pets: Pet[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [clientId, setClientId] = useState('');
  const [petId, setPetId] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    undo?: () => Promise<void>;
  } | null>(null);

  const client = owners.find((o) => o.id === clientId);
  const clientPets = client
    ? pets.filter(
        (pet) =>
          client.petIds.includes(pet.id) ||
          client.petSummaries?.some((x) => x.id === pet.id),
      )
    : [];

  async function submit() {
    if (!clientId) return setError('Choose the client first.');
    if (!subject.trim()) return setError('Enter a subject.');
    if (!message.trim()) return setError('Enter a message.');
    setBusy(true);
    setError(null);
    const r = await createThread({
      clientId,
      petId: petId || undefined,
      subject: subject.trim(),
      message: message.trim(),
    });
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setCreatedId(r.thread.id);
    setSubject('');
    setMessage('');
    setOpen(false);
    router.refresh();
    setToast({
      message: `Thread started with ${client?.name ?? 'the client'}.`,
      undo: async () => {
        const back = await deleteThread(r.thread.id);
        if (!back.ok) {
          setToast({ message: back.error });
          return;
        }
        setCreatedId(null);
        router.refresh();
      },
    });
  }

  return (
    <>
      {!open ? (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <PrimaryButton label="New thread" onClick={() => setOpen(true)} />
          {createdId ? (
            <Link
              href={`/inbox/${createdId}`}
              className="inline-flex min-h-[44px] items-center text-[12px] font-[800] text-[var(--accent-text,var(--brand))] underline underline-offset-[3px]"
            >
              Open the new conversation
            </Link>
          ) : null}
        </div>
      ) : (
        <article className={`${CARD_PAD} mb-4`} aria-label="New thread">
          <div className={SECTION_HEAD}>
            <div>
              <h2 className={SECTION_TITLE}>New thread</h2>
              <p className={SECTION_SUB}>
                Start a conversation with a client. They see it in their
                app; replies land here in the inbox.
              </p>
            </div>
          </div>
          <div className="flex flex-col gap-3">
            <div className="grid gap-3 min-[861px]:grid-cols-2">
              <label className={FIELD} htmlFor="nt-client">
                Client
                <select
                  id="nt-client"
                  value={clientId}
                  onChange={(e) => {
                    setClientId(e.target.value);
                    setPetId('');
                  }}
                  className={CONTROL}
                  aria-label="Client for the new thread"
                >
                  <option value="">Choose a client…</option>
                  {owners.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name} · {o.phone}
                    </option>
                  ))}
                </select>
              </label>
              <label className={FIELD} htmlFor="nt-pet">
                Pet (optional)
                <select
                  id="nt-pet"
                  value={petId}
                  onChange={(e) => setPetId(e.target.value)}
                  className={CONTROL}
                  aria-label="Pet for the new thread"
                  disabled={!clientId}
                >
                  <option value="">No specific pet</option>
                  {clientPets.map((pet) => (
                    <option key={pet.id} value={pet.id}>
                      {pet.name} · {pet.petCode}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className={FIELD} htmlFor="nt-subject">
              Subject
              <input
                id="nt-subject"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g. Biscuit’s lab results are ready"
                maxLength={120}
                className={CONTROL}
              />
            </label>
            <label className={FIELD} htmlFor="nt-message">
              First message
              <textarea
                id="nt-message"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Write the opening message to the client…"
                maxLength={4000}
                className={`${CONTROL} min-h-[80px] resize-y`}
              />
            </label>
            {error ? (
              <p className="m-0 text-[11px] font-[700] text-[var(--red)]" role="alert">
                {error}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-[7px]">
              <PrimaryButton label="Start thread" onClick={submit} disabled={busy} />
              <SecondaryButton label="Cancel" onClick={() => setOpen(false)} disabled={busy} />
            </div>
          </div>
        </article>
      )}
      {toast ? (
        <UndoToast
          message={toast.message}
          onUndo={
            toast.undo
              ? () => {
                  toast.undo?.();
                  setToast(null);
                }
              : undefined
          }
          onDone={() => setToast(null)}
        />
      ) : null}
    </>
  );
}
