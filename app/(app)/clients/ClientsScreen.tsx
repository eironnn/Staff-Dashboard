'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  formatDate,
  getPet,
  outstandingTotal,
  peso,
  type Invoice,
  type Owner,
  type Species,
} from '@/lib/data';
import { registerClient, undoRegisterClient } from '@/lib/actions';
import {
  DataRow,
  Icon,
  PetPhoto,
  PrimaryButton,
  SectionHeader,
} from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';
import { CARD_PAD, EMPTY_STATE, HERO_TITLE, REQUEST_CARD } from '@/components/ui/html';

// /clients — owner profiles with linked pets, visit stats, payment status,
// search (name / pet / phone), and a register-client form with 8-second
// Undo. All roles (plan §1.2).
//
// Initial seed snapshots only; the client bundle holds its own copy of the
// seed store, so every later change comes from the server actions' return
// values — get* is never called again after init.

interface Toast {
  message: string;
  undo: () => Promise<void>;
}

/** Outstanding balance for one owner across the invoice list. */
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

function OwnerCard({ owner, invoices }: { owner: Owner; invoices: Invoice[] }) {
  const due = ownerOutstanding(owner.id, invoices);
  const linkedPets = (
    owner.petSummaries ??
    owner.petIds.map((id) => ({ id, name: getPet(id)?.name, photoUrl: getPet(id)?.photoUrl }))
  ).filter((p) => p.name);
  return (
    <div className={`${REQUEST_CARD} flex flex-col gap-2`}>
      <div className="flex items-center gap-[11px]">
        <span
          aria-hidden="true"
          className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full text-[11px] font-[850] text-white"
          style={{ background: 'var(--grad-brand)' }}
        >
          {owner.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[13px] font-[800] leading-[1.25] text-[var(--title)]">{owner.name}</h3>
          <p className="t-footnote" style={{ color: 'var(--muted)' }}>
            Client since {formatDate(owner.joinedAt)}
          </p>
        </div>
        <span
          className="t-footnote shrink-0 font-semibold"
          style={{ color: due > 0 ? 'var(--brand-strong)' : 'var(--title)' }}
        >
          {due > 0 ? `${peso(due)} outstanding` : 'Paid up'}
        </span>
      </div>
      <div className="flex flex-col gap-1">
        <DataRow icon="phone" title={owner.phone} label={`Call ${owner.name} at ${owner.phone}`} />
        {owner.email ? (
          <DataRow icon="chat" title={owner.email} wrapTitle label={`Email ${owner.name}`} />
        ) : null}
        {owner.address ? (
          <DataRow icon="pin" title={owner.address} wrapTitle label={`Address of ${owner.name}`} />
        ) : null}
      </div>
      <div>
        <p className="t-caption pb-1 font-semibold uppercase tracking-wide" style={{ color: 'var(--muted)' }}>
          Pets
        </p>
        <div className="flex flex-wrap gap-2">
          {linkedPets.map((p) => (
            <Link
              key={p.id}
              href={`/patients/${p.id}`}
              className="pressable chip min-h-[44px] gap-2"
              aria-label={`${p.name}'s patient profile`}
            >
              <PetPhoto name={p.name ?? 'Pet'} photoUrl={p.photoUrl} size={28} radius={10} decorative />
              {p.name}
            </Link>
          ))}
          {owner.unlinkedPets.map((name) => (
            <span key={name} className="chip" title="No patient record yet">
              {name}
            </span>
          ))}
          {linkedPets.length === 0 && owner.unlinkedPets.length === 0 ? (
            <span className="rounded-[10px] border border-[var(--line)] bg-[var(--raised)] px-[9px] py-2 text-[10px] text-[var(--muted)]">
              No pets on file yet.
            </span>
          ) : null}
        </div>
      </div>
      <div
        className="mt-1 grid grid-cols-3 gap-2"
        aria-label={`${owner.name}: ${owner.visitCount} visits, ${peso(owner.lifetimeSpend)} lifetime spend, ${owner.noShows} no-shows`}
      >
        <span className="rounded-[10px] border border-[var(--line)] bg-[var(--raised)] px-[9px] py-2 text-[10px] text-[var(--muted)]">
          <span className="block text-[12px] font-[800] text-[var(--title)]">
            {owner.visitCount}
          </span>{' '}
          visits
        </span>
        <span className="rounded-[10px] border border-[var(--line)] bg-[var(--raised)] px-[9px] py-2 text-[10px] text-[var(--muted)]">
          <span className="block text-[12px] font-[800] text-[var(--title)]">
            {peso(owner.lifetimeSpend)}
          </span>{' '}
          lifetime
        </span>
        <span
          className="rounded-[10px] border border-[var(--line)] bg-[var(--raised)] px-[9px] py-2 text-[10px] font-semibold"
          style={{ color: owner.noShows > 0 ? 'var(--brand-strong)' : 'var(--muted)' }}
        >
          <span className="block text-[12px] font-[800]" style={{ color: owner.noShows > 0 ? 'var(--brand-strong)' : 'var(--title)' }}>
            {owner.noShows}
          </span>{' '}
          no-show{owner.noShows === 1 ? '' : 's'}
        </span>
      </div>
    </div>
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
  // Fresh server props on navigation / revalidation replace local state
  // (own mutations already match server truth via return values).
  // Render-phase adjustment (React's documented prop-change pattern):
  // an effect-based sync trips the set-state-in-effect lint rule.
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

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [petName, setPetName] = useState('');
  const [species, setSpecies] = useState<Species>('dog');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clearToast = useCallback(() => setToast(null), []);

  // Phase B focus landing: a valid focus id narrows the list to that one
  // family (invalid ids are ignored — the full list shows instead).
  const focusedOwner = focusId
    ? owners.find((o) => o.id === focusId)
    : undefined;
  const visible = focusedOwner
    ? [focusedOwner]
    : owners.filter((o) => matchesQuery(o, query));

  useEffect(() => {
    if (!focusedOwner) return;
    document
      .getElementById(`client-${focusedOwner.id}`)
      ?.scrollIntoView({ block: 'center' });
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
      // Validation failures come back as { ok: false, error } — server
      // action throws are redacted in production. Surface inline.
      if (!r.ok) {
        setError(r.error);
        return;
      }
      const created = r.owner;
      // Client state comes from the action's return value — the client
      // bundle holds its own stale seed copy, so it never re-reads get*.
      setOwners((prev) =>
        [...prev, created].sort((a, b) => a.name.localeCompare(b.name)),
      );
      setName('');
      setPhone('');
      setEmail('');
      setAddress('');
      setPetName('');
      setToast({
        message: `${created.name} registered.`,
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

  const inputCls = 't-body mt-1 block min-h-[44px] w-full px-3 outline-none';
  const inputStyle = { background: 'var(--field)', border: '1px solid var(--line)', borderRadius: 12 } as const;

  return (
    <div>
      <h1 className={`${HERO_TITLE} mb-6 pt-6`}>Clients</h1>

      <div className="pb-1">
        <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor="client-search">
          Search clients
        </label>
        <div className="relative">
          <input
            id="client-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Name, pet, or phone"
            className={`${inputCls} max-w-[420px] pl-10`}
            style={{ ...inputStyle, borderRadius: 999 }}
            autoComplete="off"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
            style={{ color: 'var(--taupe)' }}
          >
            <Icon name="search" size={18} />
          </span>
        </div>
      </div>

      <SectionHeader title="Register client" icon="plus" />
      <div className={`${CARD_PAD}`}>
        <div className="flex flex-col gap-3">
          <div>
            <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor="reg-name">
              Full name
            </label>
            <input id="reg-name" type="text" value={name} onChange={(e) => setName(e.target.value)} className={inputCls} style={inputStyle} autoComplete="name" />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor="reg-phone">
                Phone
              </label>
              <input id="reg-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} style={inputStyle} autoComplete="tel" />
            </div>
            <div>
              <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor="reg-email">
                Email (optional)
              </label>
              <input id="reg-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} style={inputStyle} autoComplete="email" />
            </div>
          </div>
          <div>
            <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor="reg-address">
              Address (optional)
            </label>
            <input id="reg-address" type="text" value={address} onChange={(e) => setAddress(e.target.value)} className={inputCls} style={inputStyle} autoComplete="street-address" />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor="reg-pet">
                First pet (optional)
              </label>
              <input id="reg-pet" type="text" value={petName} onChange={(e) => setPetName(e.target.value)} className={inputCls} style={inputStyle} autoComplete="off" />
            </div>
            <div>
              <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor="reg-species">
                Species
              </label>
              <select
                id="reg-species"
                value={species}
                onChange={(e) => setSpecies(e.target.value as Species)}
                className={inputCls}
                style={inputStyle}
              >
                <option value="dog">Dog</option>
                <option value="cat">Cat</option>
              </select>
            </div>
          </div>
          {error ? (
            <p role="alert" className="t-footnote font-semibold" style={{ color: 'var(--red)' }}>
              {error}
            </p>
          ) : null}
          <PrimaryButton label="Register client" disabled={busy} onClick={doRegister} />
        </div>
      </div>

      <SectionHeader title={`All clients (${visible.length})`} icon="person" />
      {focusedOwner ? (
        <p className="t-footnote pb-2" style={{ color: 'var(--muted)' }}>
          Showing {focusedOwner.name} from search.{' '}
          <Link href="/clients" className="font-semibold" style={{ color: 'var(--brand-strong)' }}>
            Show all clients
          </Link>
        </p>
      ) : null}
      {visible.length === 0 ? (
        <div className={`${EMPTY_STATE}`}>
          <p className="t-body" style={{ color: 'var(--muted)' }}>
            No clients match “{query}”.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-3 min-[900px]:grid-cols-2 min-[1500px]:grid-cols-3">
          {visible.map((o) => (
            <div
              key={o.id}
              id={`client-${o.id}`}
              className={`scroll-mt-40 md:scroll-mt-24 ${focusedOwner?.id === o.id ? 'search-focus' : ''}`}
            >
              <OwnerCard owner={o} invoices={invoices} />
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
