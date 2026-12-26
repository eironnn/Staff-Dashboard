'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  getPet,
  outstandingTotal,
  peso,
  type Invoice,
  type Owner,
  type Species,
} from '@/lib/data';
import { registerClient, undoRegisterClient, updateClient } from '@/lib/actions';
import { Icon, PrimaryButton, SecondaryButton } from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';
import {
  ACTION_ROW,
  BADGE,
  BADGE_TONE,
  BTN_SECONDARY,
  CARD,
  CONTROL,
  EMPTY_STATE,
  FACT,
  FACT_LABEL,
  FACT_VALUE,
  FIELD,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  REPLY_CHIP,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
  SNAPSHOT,
} from '@/components/ui/html';

// /clients — exact-HTML view-clients: hero + "{n} client families"
// snapshot, .inventory-tools (search max-340 + Register client),
// collapsible .product-form register card, .client-grid of
// .card.pad owner cards (.client-head / .client-pets reply-chips /
// .client-stats facts / Message family). Address + species are
// backend fields the HTML form lacks; they sit in a second form row
// and an extra sub-line so no data is dropped. All roles.

interface Toast {
  message: string;
  undo: () => Promise<void>;
}

function ownerOutstanding(ownerId: string, invoices: Invoice[]): number {
  return outstandingTotal(invoices.filter((i) => i.ownerId === ownerId));
}

function matchesQuery(o: Owner, q: string): boolean {
  const hay = [
    o.name,
    o.phone,
    o.phone.replace(/\D/g, ''),
    o.email,
    ...(o.petSummaries?.map((p) => p.name) ?? o.petIds.map((id) => getPet(id)?.name ?? '')),
    ...o.unlinkedPets,
  ]
    .join(' ')
    .toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

function OwnerCard({
  owner,
  invoices,
  fresh,
  onUpdated,
  notify,
}: {
  owner: Owner;
  invoices: Invoice[];
  fresh: boolean;
  onUpdated: (o: Owner) => void;
  notify: (t: Toast) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ name: '', phone: '', email: '', address: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function startEdit() {
    setDraft({
      name: owner.name,
      phone: owner.phone,
      email: owner.email ?? '',
      address: owner.address ?? '',
    });
    setError(null);
    setEditing(true);
  }

  async function save() {
    const prev = {
      name: owner.name,
      phone: owner.phone,
      email: owner.email ?? '',
      address: owner.address ?? '',
    };
    setBusy(true);
    setError(null);
    const res = await updateClient(owner.id, draft);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setEditing(false);
    onUpdated(res.owner);
    notify({
      message: `Client ${res.owner.name} updated.`,
      undo: async () => {
        const back = await updateClient(owner.id, prev);
        if (back.ok) onUpdated(back.owner);
      },
    });
  }
  const due = ownerOutstanding(owner.id, invoices);
  const linkedPets = (
    owner.petSummaries ??
    owner.petIds.map((id) => ({ id, name: getPet(id)?.name, photoUrl: getPet(id)?.photoUrl }))
  ).filter((p) => p.name);
  const initials = owner.name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join('');
  const badge = fresh
    ? { tone: BADGE_TONE.blue, label: 'New client' }
    : due > 0
      ? { tone: BADGE_TONE.amber, label: `Balance ${peso(due)}` }
      : { tone: BADGE_TONE.green, label: 'Paid up' };
  return (
    <article className={`${CARD} p-[15px] min-[621px]:p-5`}>
      <div className="flex items-center gap-[11px]">
        <span
          aria-hidden="true"
          className="flex h-[42px] w-[42px] shrink-0 items-center justify-center overflow-hidden rounded-full text-[11px] font-[850] text-white"
          style={{ background: 'var(--grad-brand)' }}
        >
          {initials}
        </span>
        <div className="min-w-0 flex-1">
          <strong className="block truncate text-[13px] font-[700] leading-[1.35] text-[var(--title)]">
            {owner.name}
          </strong>
          <span className="mt-[2px] block text-[10px] leading-[1.4] text-[var(--muted)] [overflow-wrap:anywhere]">
            {owner.phone} · {owner.email || 'No email on file'}
          </span>
          {owner.address ? (
            <span className="block text-[10px] leading-[1.4] text-[var(--muted)] [overflow-wrap:anywhere]">
              {owner.address}
            </span>
          ) : null}
        </div>
        <span className={`${BADGE} ${badge.tone} shrink-0`}>
          <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
          <span className="min-w-0 truncate">{badge.label}</span>
        </span>
      </div>
      <div className="mt-[11px] flex flex-wrap gap-1.5">
        {linkedPets.map((p) => {
          const pet = getPet(p.id);
          const detail = pet?.breed ?? (pet ? (pet.species === 'cat' ? 'Cat' : 'Dog') : null);
          return (
            <Link
              key={p.id}
              href={`/patients/${p.id}`}
              className={`${REPLY_CHIP} min-h-[44px] cursor-pointer transition-[border-color,transform] duration-150 hover:border-[var(--taupe)] active:scale-[.98]`}
              aria-label={`${p.name}'s patient profile`}
            >
              {p.name}
              {detail ? ` · ${detail}` : ''}
            </Link>
          );
        })}
        {owner.unlinkedPets.map((name) => (
          <span key={name} className={REPLY_CHIP} title="No patient record yet">
            {name}
          </span>
        ))}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <div className={FACT}>
          <span className={FACT_LABEL}>Visits</span>
          <strong className={FACT_VALUE}>{owner.visitCount}</strong>
        </div>
        <div className={FACT}>
          <span className={FACT_LABEL}>Lifetime spend</span>
          <strong className={FACT_VALUE}>{peso(owner.lifetimeSpend)}</strong>
        </div>
        <div className={FACT}>
          <span className={FACT_LABEL}>No-shows</span>
          <strong className={FACT_VALUE}>{owner.noShows}</strong>
        </div>
      </div>
      {owner.noShows >= 2 ? (
        <p className="mb-0 mt-2 text-[10px] leading-[1.45] text-[var(--red)]">
          Repeat no-shows — confirm the next booking by phone before reserving a slot.
        </p>
      ) : null}
      {editing ? (
        <div className="mt-3">
          <div className="grid gap-[10px] min-[621px]:grid-cols-2">
            <label className={FIELD} htmlFor={`edit-name-${owner.id}`}>
              Owner name
              <input
                id={`edit-name-${owner.id}`}
                type="text"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                autoComplete="name"
                className={CONTROL}
              />
            </label>
            <label className={FIELD} htmlFor={`edit-phone-${owner.id}`}>
              Phone number
              <input
                id={`edit-phone-${owner.id}`}
                type="tel"
                value={draft.phone}
                onChange={(e) => setDraft({ ...draft, phone: e.target.value })}
                autoComplete="tel"
                className={CONTROL}
              />
            </label>
            <label className={FIELD} htmlFor={`edit-email-${owner.id}`}>
              Email
              <input
                id={`edit-email-${owner.id}`}
                type="email"
                value={draft.email}
                onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                autoComplete="email"
                className={CONTROL}
              />
            </label>
            <label className={FIELD} htmlFor={`edit-address-${owner.id}`}>
              Address
              <input
                id={`edit-address-${owner.id}`}
                type="text"
                value={draft.address}
                onChange={(e) => setDraft({ ...draft, address: e.target.value })}
                autoComplete="street-address"
                className={CONTROL}
              />
            </label>
          </div>
          {error ? (
            <p role="alert" className="mb-0 mt-2 text-[10px] font-[700] text-[var(--red)]">
              {error}
            </p>
          ) : null}
          <div className="mt-[13px] flex flex-wrap gap-[7px]">
            <PrimaryButton label="Save client" disabled={busy} onClick={() => void save()} />
            <SecondaryButton
              label="Cancel"
              disabled={busy}
              onClick={() => {
                setError(null);
                setEditing(false);
              }}
            />
          </div>
        </div>
      ) : (
        <div className={ACTION_ROW}>
          <Link href="/inbox" className={BTN_SECONDARY} aria-label={`Message ${owner.name}'s family`}>
            Message family
          </Link>
          <SecondaryButton label="Edit client" onClick={startEdit} />
        </div>
      )}
    </article>
  );
}

export default function ClientsScreen({
  initialOwners,
  initialInvoices,
  focusId,
}: {
  initialOwners: Owner[];
  initialInvoices: Invoice[];
  /** Phase B: ?focus=<ownerId> from global search — filter to that family. */
  focusId?: string;
}) {
  const [owners, setOwners] = useState<Owner[]>(initialOwners);
  const [invoices, setInvoices] = useState<Invoice[]>(initialInvoices);
  const [prevOwners, setPrevOwners] = useState(initialOwners);
  if (prevOwners !== initialOwners) {
    setPrevOwners(initialOwners);
    setOwners(initialOwners);
  }
  const [prevInvoices, setPrevInvoices] = useState(initialInvoices);
  if (prevInvoices !== initialInvoices) {
    setPrevInvoices(initialInvoices);
    setInvoices(initialInvoices);
  }
  const [query, setQuery] = useState('');
  const [toast, setToast] = useState<Toast | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [freshIds, setFreshIds] = useState<Set<string>>(new Set());

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [petName, setPetName] = useState('');
  const [species, setSpecies] = useState<Species>('dog');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clearToast = useCallback(() => setToast(null), []);

  const focusedOwner = focusId ? owners.find((o) => o.id === focusId) : undefined;
  const visible = focusedOwner ? [focusedOwner] : owners.filter((o) => matchesQuery(o, query));

  useEffect(() => {
    if (!focusedOwner) return;
    document.getElementById(`client-${focusedOwner.id}`)?.scrollIntoView({ block: 'center' });
  }, [focusedOwner]);

  const doRegister = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await registerClient({
        name,
        phone,
        email,
        address,
        firstPetName: petName || undefined,
        firstPetSpecies: petName ? species : undefined,
      });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      const created = r.owner;
      setOwners((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
      setFreshIds((prev) => new Set(prev).add(created.id));
      setName('');
      setPhone('');
      setEmail('');
      setAddress('');
      setPetName('');
      setQuery('');
      setFormOpen(false);
      setToast({
        message: 'Client registered — profile created',
        undo: () =>
          undoRegisterClient(created.id).then(() => {
            setOwners((prev) => prev.filter((o) => o.id !== created.id));
          }),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Clients</h1>
          <p className={HERO_SUB}>
            Owner profiles with contact details, their pets, and visit &amp; payment history.
          </p>
        </div>
        <span className={SNAPSHOT}>{owners.length} client families</span>
      </div>

      <div className="mb-[14px] flex flex-col items-stretch gap-[10px] min-[621px]:flex-row min-[621px]:items-center min-[621px]:justify-between">
        <label className="relative min-w-0 flex-1 min-[621px]:max-w-[340px]">
          <span className="sr-only">Search clients</span>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-[11px] top-1/2 -translate-y-1/2 text-[var(--taupe)]"
          >
            <Icon name="search" size={16} />
          </span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name, pet, or phone number"
            autoComplete="off"
            className={`${CONTROL} pl-[35px]`}
          />
        </label>
        <div className="flex items-center gap-2">
          <PrimaryButton label="Register client" onClick={() => setFormOpen(true)} />
        </div>
      </div>

      {formOpen ? (
        <section className={`${CARD} mb-[14px] p-[17px]`} aria-labelledby="client-form-title">
          <div className={SECTION_HEAD}>
            <div>
              <h2 id="client-form-title" className={SECTION_TITLE}>
                Register a new client
              </h2>
              <p className={SECTION_SUB}>
                Add the owner and their first pet — the profile starts with a clean history.
              </p>
            </div>
          </div>
          <div className="grid items-end gap-[10px] min-[621px]:grid-cols-[1.15fr_.95fr_.55fr_.55fr]">
            <label className={FIELD} htmlFor="reg-name">
              Owner name
              <input
                id="reg-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Maria Santos"
                autoComplete="name"
                className={CONTROL}
              />
            </label>
            <label className={FIELD} htmlFor="reg-phone">
              Phone number
              <input
                id="reg-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="e.g. (555) 010-0000"
                autoComplete="tel"
                className={CONTROL}
              />
            </label>
            <label className={FIELD} htmlFor="reg-email">
              Email
              <input
                id="reg-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@mail.com"
                autoComplete="email"
                className={CONTROL}
              />
            </label>
            <label className={FIELD} htmlFor="reg-pet">
              First pet’s name
              <input
                id="reg-pet"
                type="text"
                value={petName}
                onChange={(e) => setPetName(e.target.value)}
                placeholder="e.g. Rocky"
                autoComplete="off"
                className={CONTROL}
              />
            </label>
          </div>
          <div className="mt-[10px] grid items-end gap-[10px] min-[621px]:grid-cols-2">
            <label className={FIELD} htmlFor="reg-address">
              Address (optional)
              <input
                id="reg-address"
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                autoComplete="street-address"
                className={CONTROL}
              />
            </label>
            <label className={FIELD} htmlFor="reg-species">
              Species
              <select
                id="reg-species"
                value={species}
                onChange={(e) => setSpecies(e.target.value as Species)}
                className={CONTROL}
              >
                <option value="dog">Dog</option>
                <option value="cat">Cat</option>
              </select>
            </label>
          </div>
          {error ? (
            <p role="alert" className="mb-0 mt-2 text-[10px] font-[700] text-[var(--red)]">
              {error}
            </p>
          ) : null}
          <div className="mt-[13px] flex flex-wrap gap-[7px]">
            <PrimaryButton label="Register client" disabled={busy} onClick={doRegister} />
            <SecondaryButton label="Cancel" disabled={busy} onClick={() => setFormOpen(false)} />
          </div>
        </section>
      ) : null}

      {focusedOwner ? (
        <p className="mb-2 mt-0 text-[12px] text-[var(--muted)]">
          Showing {focusedOwner.name} from search.{' '}
          <Link href="/clients" className="font-[800] text-[var(--accent-text,var(--brand))]">
            Show all clients
          </Link>
        </p>
      ) : null}
      {visible.length === 0 ? (
        <div className={EMPTY_STATE}>
          <strong className="text-[var(--title)]">No clients match that search.</strong>
          <br />
          Try a name, a pet’s name, or part of a phone number.
        </div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-3 min-[621px]:grid-cols-2">
          {visible.map((o) => (
            <div
              key={o.id}
              id={`client-${o.id}`}
              className={`scroll-mt-40 md:scroll-mt-24 ${focusedOwner?.id === o.id ? 'search-focus' : ''}`}
            >
              <OwnerCard
                owner={o}
                invoices={invoices}
                fresh={freshIds.has(o.id)}
                onUpdated={(next) =>
                  setOwners((prev) =>
                    prev
                      .map((x) => (x.id === next.id ? next : x))
                      .sort((a, b) => a.name.localeCompare(b.name)),
                  )
                }
                notify={setToast}
              />
            </div>
          ))}
        </div>
      )}

      {toast ? (
        <UndoToast
          message={toast.message}
          onUndo={() => {
            const undo = toast.undo;
            setToast(null);
            void undo();
          }}
          onDone={clearToast}
        />
      ) : null}
    </div>
  );
}
