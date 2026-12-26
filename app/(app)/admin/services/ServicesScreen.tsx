// Services catalog (admin only, Slice C). Create/edit/deactivate the
// bookable services; price edits apply to new bookings only (existing
// bookings keep their snapshot). Deactivated services stay listed here
// for reactivation but disappear from booking pickers. The list is
// seeded per request by page.tsx; action return values update state.
'use client';

import { useState } from 'react';
import {
  ROLE_LABEL,
  peso,
  type Service,
  type ServiceInput,
  type StaffRole,
} from '@/lib/data';
import { createService, deleteService, updateService } from '@/lib/actions';
import { UndoToast } from '@/components/UndoToast';
import { PrimaryButton, SecondaryButton } from '@/components/ui';
import {
  ACTION_ROW,
  BADGE,
  BADGE_TONE,
  CARD_PAD,
  CONTROL,
  FIELD,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  MINI_SUB,
  MINI_TITLE,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
  SNAPSHOT,
} from '@/components/ui/html';

const ROLES: StaffRole[] = ['vet', 'vetAssistant', 'groomer'];

interface Draft {
  name: string;
  durationMinutes: string;
  price: string;
  role: StaffRole;
  sortOrder: string;
}

const EMPTY_DRAFT: Draft = {
  name: '',
  durationMinutes: '30',
  price: '',
  role: 'vet',
  sortOrder: '',
};

function toInput(d: Draft): ServiceInput {
  return {
    name: d.name.trim(),
    durationMinutes: Number(d.durationMinutes),
    price: Number(d.price),
    role: d.role,
    sortOrder: d.sortOrder.trim() === '' ? undefined : Number(d.sortOrder),
  };
}

function ServiceFields({
  idPrefix,
  draft,
  setDraft,
}: {
  idPrefix: string;
  draft: Draft;
  setDraft: (d: Draft) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-3 min-[621px]:grid-cols-2">
      <label className={`${FIELD} min-[621px]:col-span-2`} htmlFor={`${idPrefix}-name`}>
        Service name
        <input
          id={`${idPrefix}-name`}
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          maxLength={120}
          placeholder="e.g. Dental Cleaning"
          className={CONTROL}
        />
      </label>
      <label className={FIELD} htmlFor={`${idPrefix}-duration`}>
        Duration (minutes)
        <input
          id={`${idPrefix}-duration`}
          type="number"
          min={5}
          max={480}
          step={5}
          value={draft.durationMinutes}
          onChange={(e) => setDraft({ ...draft, durationMinutes: e.target.value })}
          className={CONTROL}
        />
      </label>
      <label className={FIELD} htmlFor={`${idPrefix}-price`}>
        Price (₱, whole pesos)
        <input
          id={`${idPrefix}-price`}
          type="number"
          min={0}
          max={100000}
          step={1}
          value={draft.price}
          onChange={(e) => setDraft({ ...draft, price: e.target.value })}
          placeholder="850"
          className={CONTROL}
        />
      </label>
      <label className={FIELD} htmlFor={`${idPrefix}-role`}>
        Clinical role
        <select
          id={`${idPrefix}-role`}
          value={draft.role}
          onChange={(e) => setDraft({ ...draft, role: e.target.value as StaffRole })}
          className={CONTROL}
        >
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </select>
      </label>
      <label className={FIELD} htmlFor={`${idPrefix}-sort`}>
        Sort order (optional)
        <input
          id={`${idPrefix}-sort`}
          type="number"
          min={0}
          max={999}
          step={1}
          value={draft.sortOrder}
          onChange={(e) => setDraft({ ...draft, sortOrder: e.target.value })}
          placeholder="Auto"
          className={CONTROL}
        />
      </label>
    </div>
  );
}

function ServiceCard({
  s,
  onUpdated,
  notify,
}: {
  s: Service;
  onUpdated: (s: Service) => void;
  notify: (message: string, undo?: () => Promise<void>) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = s.active !== false;

  function startEdit() {
    setDraft({
      name: s.name,
      durationMinutes: String(s.durationMinutes),
      price: String(s.price),
      role: s.role,
      sortOrder: s.sortOrder != null ? String(s.sortOrder) : '',
    });
    setError(null);
    setEditing(true);
  }

  async function save() {
    const prev: ServiceInput = {
      name: s.name,
      durationMinutes: s.durationMinutes,
      price: s.price,
      role: s.role,
      sortOrder: s.sortOrder,
      active,
    };
    setBusy(true);
    setError(null);
    const res = await updateService(s.id, toInput(draft));
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setEditing(false);
    onUpdated(res.service);
    notify(`Service ${res.service.name} updated.`, async () => {
      const back = await updateService(s.id, prev);
      if (back.ok) onUpdated(back.service);
    });
  }

  async function toggleActive() {
    setBusy(true);
    setError(null);
    const res = active
      ? await deleteService(s.id)
      : await updateService(s.id, { active: true });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onUpdated(res.service);
    notify(
      active
        ? `Service ${s.name} deactivated.`
        : `Service ${s.name} reactivated.`,
      async () => {
        const back = active
          ? await updateService(s.id, { active: true })
          : await deleteService(s.id);
        if (back.ok) onUpdated(back.service);
      },
    );
  }

  return (
    <div className={CARD_PAD}>
      <div className="flex items-start justify-between gap-[10px]">
        <div className="min-w-0">
          <strong className={MINI_TITLE}>{s.name}</strong>
          <span className={MINI_SUB}>
            {s.durationMinutes} min · {peso(s.price)} · {ROLE_LABEL[s.role]}
            {s.sortOrder != null ? ` · #${s.sortOrder}` : ''}
          </span>
        </div>
        <span className={`${BADGE} ${active ? BADGE_TONE.green : BADGE_TONE.amber} shrink-0`}>
          <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
          {active ? 'Bookable' : 'Inactive'}
        </span>
      </div>
      {!editing ? (
        <div className={ACTION_ROW}>
          <SecondaryButton label="Edit" disabled={busy} onClick={startEdit} />
          <SecondaryButton
            label={active ? 'Deactivate' : 'Reactivate'}
            disabled={busy}
            onClick={() => void toggleActive()}
          />
        </div>
      ) : (
        <div className="mt-3">
          <ServiceFields idPrefix={`svc-${s.id}`} draft={draft} setDraft={setDraft} />
          <div className="mt-3 flex gap-2">
            <PrimaryButton label="Save service" disabled={busy} onClick={() => void save()} />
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
      )}
      {error ? (
        <p className="mb-0 mt-3 text-[11px] font-[700] text-[var(--red)]" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export default function ServicesScreen({
  initialServices,
}: {
  initialServices: Service[];
}) {
  const [services, setServices] = useState<Service[]>(initialServices);
  const [prevServices, setPrevServices] = useState(initialServices);
  if (prevServices !== initialServices) {
    setPrevServices(initialServices);
    setServices(initialServices);
  }
  const [toast, setToast] = useState<{ message: string; undo: () => Promise<void> } | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sorted = [...services].sort(
    (a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999) || a.name.localeCompare(b.name),
  );
  const activeCount = services.filter((s) => s.active !== false).length;

  function upsert(next: Service) {
    setServices((prev) =>
      prev.some((x) => x.id === next.id)
        ? prev.map((x) => (x.id === next.id ? next : x))
        : [...prev, next],
    );
  }

  async function add() {
    setBusy(true);
    setError(null);
    const res = await createService(toInput(draft));
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setDraft(EMPTY_DRAFT);
    upsert(res.service);
    setToast({
      message: `Service ${res.service.name} added.`,
      undo: async () => {
        const back = await deleteService(res.service.id);
        if (back.ok) upsert(back.service);
      },
    });
  }

  return (
    <>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Services</h1>
          <p className={HERO_SUB}>
            The bookable catalog. Price edits apply to new bookings only.
          </p>
        </div>
        <span className={SNAPSHOT}>
          {activeCount} bookable · {services.length - activeCount} inactive
        </span>
      </div>

      <article className={`${CARD_PAD} mb-[17px]`}>
        <div className={SECTION_HEAD}>
          <div>
            <h2 className={SECTION_TITLE}>Add a service</h2>
            <p className={SECTION_SUB}>
              Admin only. Whole-peso prices; duration 5–480 minutes.
            </p>
          </div>
        </div>
        <div className="mt-3">
          <ServiceFields idPrefix="svc-new" draft={draft} setDraft={setDraft} />
        </div>
        {error ? (
          <p className="mb-0 mt-3 text-[11px] font-[700] text-[var(--red)]" role="alert">
            {error}
          </p>
        ) : null}
        <div className={ACTION_ROW}>
          <PrimaryButton label="Add service" disabled={busy} onClick={() => void add()} />
        </div>
      </article>

      <div className="grid items-start gap-[17px] min-[901px]:grid-cols-2">
        {sorted.map((s) => (
          <ServiceCard
            key={s.id}
            s={s}
            onUpdated={upsert}
            notify={(message, undo) =>
              setToast({ message, undo: undo ?? (async () => setToast(null)) })
            }
          />
        ))}
      </div>

      {toast ? (
        <UndoToast
          message={toast.message}
          onUndo={() => {
            void toast.undo();
            setToast(null);
          }}
          onDone={() => setToast(null)}
        />
      ) : null}
    </>
  );
}
