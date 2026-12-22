# Staff/Doctor Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete the CarePaws staff/doctor dashboard frontend in phases, mirroring the carepawsDesign Flutter app's data models and flows exactly. Frontend features only — no backend work in this plan.

**Architecture:** Next.js 16 App Router stays as-is. `lib/data.ts` is the single data seam: read functions stay pure, a new `lib/actions.ts` ('use server') holds every mutation against an in-memory seed store. When the backend ships, both files get their bodies swapped for fetch/DB calls with signatures unchanged. Each phase is independently shippable.

**Tech Stack:** Next.js 16 (App Router), TypeScript, Tailwind v4, Vitest (new dev dependency for logic tests), existing component library (`components/ui`).

**Spec:** `~/workspace/carepaws-web/carepawsDesign` — the app's code is the spec (app code wins over its README). Authoritative sources: `lib/data/models.dart` (models + enums), `lib/data/seed.dart` (staff, services, products, clinic facts), `lib/screens/appointments/book_flow.dart` (booking rules), `lib/screens/triage_screen.dart` + `lib/services/staff_replies.dart` (triage + staff reply topics), `lib/screens/shop/orders_screen.dart` (order lifecycle), `lib/data/clinic.dart` (hours).

## Global Constraints

- Locked design tokens from `carepawsDesign/lib/design/tokens.dart`: taupe `#7A6854`, destructive `#C62828`, cream/espresso/terracotta. Tokens only — no raw hex in new code. (App code values win over the app's stale README.)
- WCAG 2.2 AA: urgency/status shown as text + color (never color alone), contrast ≥4.5:1 body, touch targets ≥44px, visible focus, `prefers-reduced-motion` honored.
- Copy and status labels identical to the app's label maps (`APPT_STATUS_LABEL`, `ORDER_STATUS_LABEL`, `ROLE_LABEL`, `URGENCY_LABEL`).
- Currency ₱, locale `en-PH`, clinic timezone Asia/Manila for all "today" derivations.
- Clinic facts: Mon–Sat 9:00 AM–6:00 PM, closed Sundays. Slot spacing floors: groomer 60 min, vet 30 min, vetAssistant 15 min.
- No emoji-as-icons; 67-icon SVG set only. Existing `impeccable` hard bans apply.
- Design reference: Apple's design language (clarity, deference, depth) — content-first hierarchy, generous whitespace, restrained chrome, large titles, subtle transform/opacity motion, frosted-glass depth. Applied *within* the locked CarePaws tokens; the app is already Cupertino-first, so this deepens that direction rather than replacing the palette.
- Loop rules: evidence (build/lint/test output) before "done"; maker/checker split; 3 attempts then escalate. No `new Date()` in prerender paths — pages needing "today" call `await connection()` from `next/server` and compute at request time.

## Review Focus

1. Sunday or after-hours view: slot grid shows no slots, inbox shows the offline note; "today" still renders for a closed clinic. Test: `getSlotsForDay(staffId, sundayDate)` returns `[]`.
2. Double-submitting "mark picked up": second call on a `pickedUp` order is rejected, not double-counted in revenue. Test: `markPickedUp` throws/returns error when status !== 'paid'.
3. Verdict on an already-reviewed triage case: `recordVerdict` throws when `reviewStatus === 'reviewed'`; UI offers reopen explicitly.
4. Pickup-code lookup: unknown or mistyped code shows a "not found" state, never a crash; matching is trimmed and case-insensitive. Test: `getOrderByPickupCode('pc-0000')` → `undefined`.
5. Midnight edge for "today": `getAppointmentsForDay` uses Asia/Manila date boundaries, not the server's. Test with a fixed `now` of `2026-10-16T23:30:00+08:00`.

---

## Phase 1 — Booking queue + daily-ops "Today" command center

Baseline (done): overview, schedule, patients + detail, triage queue (read-only), inbox (read-only), orders (read-only), component library, data seam.

### Task 1: Extend `lib/data.ts` with staff-side model fields

**Files:**
- Modify: `lib/data.ts`
- Test: `tests/data-transitions.test.ts` (new)

**Interfaces:**
- Consumes: existing `Appointment`, `StaffMember` interfaces
- Produces: `GroomingIntake`, extended `Appointment` (`sickPet: boolean`, `triageSummary?: string`, `groomingIntake?: GroomingIntake`, `cancelNote?: string`), extended `StaffMember` (`years: number`, `bio: string`), plus `getAppointmentsForDay(isoDate: string): Appointment[]`, `getOrdersForPickup(): Order[]`, `todayISO(now: Date): string` (Asia/Manila `YYYY-MM-DD`; `now` is a required param — never default it, to keep prerender deterministic)

- [ ] **Step 1: Write the failing tests**

```ts
// tests/data-transitions.test.ts
import { describe, it, expect } from 'vitest';
import { getAppointmentsForDay, todayISO } from '@/lib/data';
describe('getAppointmentsForDay', () => {
  it('returns only appointments starting on the given Asia/Manila date', () => {
    const rows = getAppointmentsForDay('2026-10-16');
    expect(rows.every(a => a.start.startsWith('2026-10-16'))).toBe(true);
  });
});
describe('todayISO', () => {
  it('uses Asia/Manila boundaries, not server time', () => {
    expect(todayISO(new Date('2026-10-16T23:30:00+08:00'))).toBe('2026-10-16');
    expect(todayISO(new Date('2026-10-17T00:30:00+08:00'))).toBe('2026-10-17');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/data-transitions.test.ts`
Expected: FAIL with "getAppointmentsForDay is not a function"

- [ ] **Step 3: Implement in `lib/data.ts`**

Add `GroomingIntake { size: string; coat: string; notes: string }`; extend `Appointment` with `sickPet: boolean; triageSummary?: string; groomingIntake?: GroomingIntake`; extend `StaffMember` with `years: number; bio: string`; populate seed values from `carepawsDesign/lib/data/seed.dart` (s1 Dr. Rafael Alvarez, 14 yrs, 'Internal medicine, dermatology'; s2 Miguel Cruz, 6 yrs, 'Vaccinations, microchipping, client care'; s3 Ana Reyes, 9 yrs, 'Breed-standard cuts, desensitising'). Add `getAppointmentsForDay(isoDate)` filtering on the ISO date prefix (seed dates are `+08:00`), and `getOrdersForPickup()` returning orders with `status === 'paid'`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/data-transitions.test.ts`
Expected: PASS

- [ ] **Step 5: Run typecheck + build**

Run: `npx tsc --noEmit && npm run build`
Expected: exit 0, no type errors

- [ ] **Step 6: Commit**

```bash
git add lib/data.ts tests/data-transitions.test.ts
git commit -m "feat: staff-side model fields and day filters in data seam"
```

### Task 2: Booking-queue confirm/decline (`lib/actions.ts` + appointments page)

**Files:**
- Create: `lib/actions.ts`
- Modify: `app/appointments/page.tsx`, `lib/data.ts` (module-scope mutable store copy)
- Test: `tests/data-transitions.test.ts` (append)

**Interfaces:**
- Consumes: `Appointment`, `ApptStatus`
- Produces: `confirmBooking(id: string): Promise<void>`, `declineBooking(id: string, reason?: string): Promise<void>` — both throw unless current status is `'requestPending'`; confirm → `'confirmed'`, decline → `'cancelled'`. This mirrors `book_flow.dart`'s rule: only sick-pet vet requests land in `requestPending`.

- [ ] **Step 1: Write the failing tests**

```ts
it('confirmBooking moves requestPending -> confirmed', async () => {
  await confirmBooking('ap-req-1');
  expect(getAppointments().find(a => a.id === 'ap-req-1')!.status).toBe('confirmed');
});
it('declineBooking rejects a non-pending appointment and stores the reason', async () => {
  await expect(declineBooking('ap-conf-1')).rejects.toThrow();
  await declineBooking('ap-req-2', 'No vet slot today');
  const a = getAppointments().find(a => a.id === 'ap-req-2')!;
  expect(a.status).toBe('cancelled');
  expect(a.cancelNote).toBe('No vet slot today');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/data-transitions.test.ts`
Expected: FAIL with "confirmBooking is not defined"

- [ ] **Step 3: Implement `lib/actions.ts` with `'use server'`**

Module-scope store = deep copies of the seed arrays (reset on redeploy; documented as seed-stage behavior). Actions mutate the store and call `revalidatePath('/appointments')`. Seed two `requestPending` appointments with ids `ap-req-1` and `ap-req-2` (sick-pet vet consults per `book_flow.dart`: `sickPet: true`, `triageSummary` present), plus one `confirmed` appointment with id `ap-conf-1` for the rejection test.

- [ ] **Step 4: Wire the appointments page**

Add a "Requests" `FilterPill` (count badge) listing `requestPending` rows with pet name/code, service, triage summary, sick-pet flag, and Confirm / Decline buttons (`PrimaryButton`/`SecondaryButton destructive`). Decline opens a small inline reason input.

- [ ] **Step 5: Run tests + build**

Run: `npx vitest run && npm run build`
Expected: all PASS, build exit 0

- [ ] **Step 6: Verify in browser**

Run: `curl -s http://localhost:3000/appointments | grep -c "Requests"`
Expected: ≥1

- [ ] **Step 7: Commit**

```bash
git add lib/actions.ts lib/data.ts app/appointments/page.tsx tests/data-transitions.test.ts
git commit -m "feat: booking queue confirm/decline for requestPending appointments"
```

### Task 3: "Today" command center on the overview page

**Files:**
- Modify: `app/page.tsx`

**Interfaces:**
- Consumes: `getAppointmentsForDay`, `getOrdersForPickup`, `getTriageQueue`, `getActiveAppointments`
- Produces: none new (composition only)

- [ ] **Step 1: Implement in `app/page.tsx`**

Page calls `await connection()` from `next/server`, computes today's `YYYY-MM-DD` in Asia/Manila at request time, and renders: StatStrip (today's appointments count, pending requests, unreviewed triage, orders awaiting pickup); "Today's schedule" (today's appointments with staff + status badge); "Needs review" (unreviewed triage, urgency badge + route chip); "Awaiting pickup" (paid orders + pickup code chip). Keep existing all-upcoming sections below or remove — keep them, retitled "Upcoming".

- [ ] **Step 2: Verify build**

Run: `npm run build`
Expected: exit 0

- [ ] **Step 3: Verify rendered content**

Run: `npm run start & sleep 3 && curl -s http://localhost:3000/ | grep -o "Today's schedule" | head -1; pkill -f "next-server"` (use PID-based kill per workspace learning)
Expected: "Today's schedule" present

- [ ] **Step 4: Commit**

```bash
git add app/page.tsx
git commit -m "feat: overview becomes the daily-ops today command center"
```

---

## Phase 2 — Triage verdict, inbox quick replies, order board

### Task 4: Triage verdict model + review flow

**Files:**
- Modify: `lib/data.ts`, `lib/actions.ts`, `app/triage/page.tsx`
- Test: `tests/triage-verdict.test.ts` (new)

**Interfaces:**
- Consumes: `TriageCase`, `Urgency`
- Produces: `ReviewStatus = 'new' | 'reviewed'`, `Verdict = 'confirmed' | 'adjusted' | 'dismissed'`; `TriageCase` gains `reviewStatus: ReviewStatus`, `verdict?: Verdict`, `verdictBy?: string` (staffId), `verdictNote?: string`, `verdictAt?: string`; `recordVerdict(id, verdict, note, staffId): Promise<void>` — throws if `reviewStatus === 'reviewed'`; `getTriageQueue()` re-sorts: unreviewed first by urgency rank, then reviewed by `verdictAt` desc.

- [ ] **Step 1: Write the failing tests**

```ts
it('recordVerdict marks a case reviewed with verdict metadata', async () => {
  await recordVerdict('tr-1', 'confirmed', 'Matches AI read', 's1');
  const c = getTriageQueue().find(c => c.id === 'tr-1')!;
  expect(c.reviewStatus).toBe('reviewed');
  expect(c.verdictBy).toBe('s1');
});
it('recordVerdict throws on an already-reviewed case', async () => {
  await expect(recordVerdict('tr-1', 'dismissed', 'x', 's1')).rejects.toThrow();
});
```

(Seed triage case `tr-1` starts unreviewed.)

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/triage-verdict.test.ts`
Expected: FAIL with "recordVerdict is not defined"

- [ ] **Step 3: Implement model + action + resort**

Per Interfaces above. `verdictAt` = ISO string at action time (allowed: inside server action, not prerender).

- [ ] **Step 4: Wire `/triage`**

Each card gets Confirm / Adjust / Dismiss actions (`PrimaryButton`, `SecondaryButton`, `SecondaryButton destructive`). Adjust/Dismiss require a note (inline textarea). Reviewed cards collapse to a summary row with verdict chip + staff name + note.

- [ ] **Step 5: Run tests + build**

Run: `npx vitest run && npm run build`
Expected: all PASS, build exit 0

- [ ] **Step 6: Commit**

```bash
git add lib/data.ts lib/actions.ts app/triage/page.tsx tests/triage-verdict.test.ts
git commit -m "feat: triage verdict review flow (confirm/adjust/dismiss)"
```

### Task 5: Inbox thread detail + staff quick replies

**Files:**
- Create: `app/inbox/[id]/page.tsx`
- Modify: `lib/data.ts`, `lib/actions.ts`, `app/inbox/page.tsx`
- Test: `tests/inbox.test.ts` (new)

**Interfaces:**
- Consumes: `Thread`, `StaffRole`
- Produces: `ChatAuthor = 'ai' | 'vetAssistant' | 'vet' | 'groomer'`, `ChatKind = 'text' | 'image' | 'triageHandoff' | 'system'`; `ThreadMessage` gains `author: ChatAuthor`, `kind: ChatKind`, `petId?: string`; `Thread` gains `petId?: string`; `getThread(id): Thread | undefined`; `getThreadMessages(id): ThreadMessage[]`; `QUICK_REPLIES: Record<StaffRole, string[]>` seeded from `staff_replies.dart` topics (groomer: nail walk-in before 5 PM, grooming prices from sv4; vetAssistant: booking hold/cancel-free, symptom flag-to-Dr.-Alvarez line, hours/address; vet: one clarifying follow-up + "never diagnose remotely" escalation line); `sendStaffReply(threadId, text, author): Promise<void>` — appends message, marks thread read, throws on unknown thread.

- [ ] **Step 1: Write the failing tests**

```ts
it('sendStaffReply appends a message and clears unread', async () => {
  await sendStaffReply('th_clinic', 'On it — checking the schedule now.', 'vetAssistant');
  expect(getThread('th_clinic')!.unread).toBe(false);
  expect(getThreadMessages('th_clinic').at(-1)!.author).toBe('vetAssistant');
});
it('throws on unknown thread', async () => {
  await expect(sendStaffReply('nope', 'hi', 'vet')).rejects.toThrow();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/inbox.test.ts`
Expected: FAIL with "sendStaffReply is not defined"

- [ ] **Step 3: Implement model + action + seed**

Per Interfaces. Seed two threads mirroring the app seed: `th_ai` ('CarePaws AI') and `th_clinic` ('Clinic team'). Seed `th_clinic` with: one `triageHandoff` message (`petId` set, kind `triageHandoff`), one customer text, one staff reply. Badge stays 'Usually replies in ~10 min'. Offline note rendered when outside Mon–Sat 9–18 (mirror `staffOnline()`).

- [ ] **Step 4: Build `app/inbox/[id]/page.tsx`**

Client page: message list (staff vs customer alignment, triage-handoff card style), quick-reply chips (tap to fill composer, staff picks their role via a small role select defaulting to vetAssistant — Miguel Cruz "runs this inbox"), send button. Rows on `/inbox` link to the thread.

- [ ] **Step 5: Run tests + build + route check**

Run: `npx vitest run && npm run build`
Expected: all PASS, build exit 0, route `/inbox/th_clinic` in build output

- [ ] **Step 6: Commit**

```bash
git add lib/data.ts lib/actions.ts app/inbox/page.tsx "app/inbox/[id]/page.tsx" tests/inbox.test.ts
git commit -m "feat: inbox thread detail with staff quick replies"
```

### Task 6: Order board — pickup verification + refunds

**Files:**
- Modify: `lib/data.ts`, `lib/actions.ts`, `app/orders/page.tsx`
- Test: `tests/orders.test.ts` (new)

**Interfaces:**
- Consumes: `Order`, `OrderStatus`
- Produces: `Order` gains `refunded: boolean`; `getOrderByPickupCode(code: string): Order | undefined` (trimmed, case-insensitive); `markPickedUp(id): Promise<void>` — throws unless `status === 'paid'`; `refundOrder(id): Promise<void>` — throws unless status is `pendingPayment`|`paid` and `!refunded`; sets `status: 'cancelled'`, `refunded: true` (pickup code stops working — mirrors `orders_screen.dart`).

- [ ] **Step 1: Write the failing tests**

```ts
it('markPickedUp moves paid -> pickedUp', async () => {
  await markPickedUp('o1');
  expect(getOrders().find(o => o.id === 'o1')!.status).toBe('pickedUp');
});
it('markPickedUp throws when not paid', async () => {
  await expect(markPickedUp('o1')).rejects.toThrow();
});
it('refundOrder cancels and flags refunded', async () => {
  await refundOrder('o2');
  const o = getOrders().find(o => o.id === 'o2')!;
  expect(o.status).toBe('cancelled');
  expect(o.refunded).toBe(true);
});
it('getOrderByPickupCode finds by code, case-insensitive', () => {
  expect(getOrderByPickupCode('pc-4820')!.id).toBe('o1');
  expect(getOrderByPickupCode('PC-0000')).toBeUndefined();
});
```

(Seed order `o1` stays `paid` with pickup code `PC-4820` from the app seed; add a second order `o2` in `pendingPayment` for the refund test.)

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/orders.test.ts`
Expected: FAIL with "markPickedUp is not defined"

- [ ] **Step 3: Implement model + actions**

Per Interfaces above.

- [ ] **Step 4: Wire `/orders`**

Add a "Verify pickup" input at the top: entering a code finds the order and shows its card with a **Mark picked up** button (disabled unless `paid`). Each order card gets Refund (`SecondaryButton destructive`, confirm inline) when refundable.

- [ ] **Step 5: Run tests + build**

Run: `npx vitest run && npm run build`
Expected: all PASS, build exit 0

- [ ] **Step 6: Commit**

```bash
git add lib/data.ts lib/actions.ts app/orders/page.tsx tests/orders.test.ts
git commit -m "feat: order board pickup verification and refunds"
```

---

## Phase 3 — Clinic management: availability, inventory, reminders, staff roster

### Task 7: Availability manager (slot derivation + overrides)

**Files:**
- Create: `app/availability/page.tsx`
- Modify: `lib/data.ts`, `lib/actions.ts`
- Test: `tests/availability.test.ts` (new)

**Interfaces:**
- Consumes: `Appointment`, `StaffMember`, `ACTIVE_APPT`
- Produces: `CLINIC_HOURS = { openHour: 9, closeHour: 18, closedSunday: true } as const`; `ScheduleOverride { id, staffId, date: string, kind: 'dayOff' | 'customHours', start?: string, end?: string }`; `Slot { start: string, end: string, status: 'free' | 'booked' }`; `getSlotsForDay(staffId, isoDate, now?: Date): Slot[]` — Sundays → `[]`; spacing floor by role (groomer 60, vet 30, vetAssistant 15); slots end by 18:00, start ≥ `now` + 30 min (defaults `now` to module `REFERENCE_NOW` for deterministic tests); booked = overlaps any `ACTIVE_APPT` appointment for that staff; `dayOff` override → `[]`; `getOverrides(): ScheduleOverride[]`; `addOverride(o: Omit<ScheduleOverride,'id'>): Promise<void>`; `removeOverride(id): Promise<void>`.

- [ ] **Step 1: Write the failing tests**

```ts
it('returns no slots on Sunday', () => {
  expect(getSlotsForDay('s1', '2026-10-18')).toEqual([]); // a Sunday
});
it('marks slots overlapping active appointments as booked', () => {
  const slots = getSlotsForDay('s1', '2026-10-16', new Date('2026-10-16T08:00:00+08:00'));
  expect(slots.some(s => s.status === 'booked')).toBe(true);
});
it('dayOff override empties the day', async () => {
  await addOverride({ staffId: 's1', date: '2026-10-19', kind: 'dayOff' });
  expect(getSlotsForDay('s1', '2026-10-19')).toEqual([]);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/availability.test.ts`
Expected: FAIL with "getSlotsForDay is not defined"

- [ ] **Step 3: Implement slot derivation + overrides**

Mirror `book_flow.dart` step 5 exactly (14-day window handled by the page, not the function).

- [ ] **Step 4: Build `app/availability/page.tsx`**

Staff select, 7-day strip, slot grid (free/booked chips), "Mark day off" toggle + custom-hours form, "Next available" hint when a day is empty (mirrors the app's suggestion card).

- [ ] **Step 5: Run tests + build + add nav item**

Run: `npx vitest run && npm run build`. Add `/availability` ("Availability", `clock` icon — add the `clock` SVG path to `icons.tsx` if absent) to `components/nav.tsx` `ITEMS`.

- [ ] **Step 6: Commit**

```bash
git add lib/data.ts lib/actions.ts app/availability/page.tsx components/nav.tsx tests/availability.test.ts
git commit -m "feat: availability manager with slot derivation and day-off overrides"
```

### Task 8: Inventory page

**Files:**
- Create: `app/inventory/page.tsx`
- Modify: `lib/data.ts`, `lib/actions.ts`, `components/nav.tsx`
- Test: `tests/inventory.test.ts` (new)

**Interfaces:**
- Consumes: `Product`
- Produces: `getProducts(): Product[]`; `adjustStock(id: string, delta: number): Promise<void>` — throws on unknown id; floors at 0. Seed from `seed.dart` (pr4 Oatmeal Shampoo stock 0, pr6 restricted with rx note).

- [ ] **Step 1: Write the failing tests**

```ts
it('adjustStock changes stock and floors at zero', async () => {
  await adjustStock('pr1', -3);
  expect(getProduct('pr1').stock).toBe(15);
  await adjustStock('pr4', -5);
  expect(getProduct('pr4').stock).toBe(0);
});
it('throws on unknown product', async () => {
  await expect(adjustStock('nope', 1)).rejects.toThrow();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/inventory.test.ts`
Expected: FAIL with "adjustStock is not defined"

- [ ] **Step 3: Implement + build page**

Rows: product name, need chip, price, stock stepper (−/+), status chip (Out of stock / Low ≤5 / In stock), restricted badge with "Rx required — rx1 active until 25 Sep 2027" note. Nav: `/inventory` ("Inventory", `box` icon — add the `box` SVG path to `icons.tsx` if absent).

- [ ] **Step 4: Run tests + build**

Run: `npx vitest run && npm run build`
Expected: all PASS, build exit 0

- [ ] **Step 5: Commit**

```bash
git add lib/data.ts lib/actions.ts app/inventory/page.tsx components/nav.tsx tests/inventory.test.ts
git commit -m "feat: inventory page with stock adjustment"
```

### Task 9: Reminders board

**Files:**
- Create: `app/reminders/page.tsx`
- Modify: `lib/data.ts`, `lib/actions.ts`, `components/nav.tsx`
- Test: `tests/reminders.test.ts` (new)

**Interfaces:**
- Consumes: `Pet`
- Produces: `ReminderKind = 'medication' | 'vaccine' | 'appointment' | 'grooming'`; `ScheduledReminder { id, title, kind: ReminderKind, dueAt: string, petId?: string, done: boolean }`; `getReminders(): ScheduledReminder[]` (sorted by `dueAt`); `toggleReminderDone(id): Promise<void>` — throws on unknown id. **My call (deviation from app):** the app's `Reminder` stores only `on` + kind with derivations inline; the dashboard needs a real `dueAt`, so this model adds it. Seed from `reminders_screen.dart` derivations (joint supplement 8:00 AM daily, Mochi booster 9 Jul 2027, Biscuit vet consult 16 Oct).

- [ ] **Step 1: Write the failing tests**

```ts
it('getReminders returns dueAt-sorted reminders', () => {
  const rs = getReminders();
  expect(rs.map(r => r.dueAt)).toEqual([...rs.map(r => r.dueAt)].sort());
});
it('toggleReminderDone flips done', async () => {
  const before = getReminders()[0].done;
  await toggleReminderDone(getReminders()[0].id);
  expect(getReminders()[0].done).toBe(!before);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/reminders.test.ts`
Expected: FAIL with "getReminders is not defined"

- [ ] **Step 3: Implement + build page**

Grouped by kind with kind chips; each row: title, pet name/code link, due date/time, done toggle (`FilterPill`-style). Nav: `/reminders` ("Reminders", `bell` icon — add the `bell` SVG path to `icons.tsx` if absent).

- [ ] **Step 4: Run tests + build**

Run: `npx vitest run && npm run build`
Expected: all PASS, build exit 0

- [ ] **Step 5: Commit**

```bash
git add lib/data.ts lib/actions.ts app/reminders/page.tsx components/nav.tsx tests/reminders.test.ts
git commit -m "feat: reminders board with due-date model"
```

### Task 10: Staff roster page

**Files:**
- Create: `app/team/page.tsx`
- Modify: `components/nav.tsx`

**Interfaces:**
- Consumes: `getStaff`, `getAppointmentsForDay`, `ROLE_LABEL`
- Produces: none new

- [ ] **Step 1: Implement `app/team/page.tsx`**

Roster cards: initials avatar, name, role chip, years, focus, bio, and "today's load" (count of today's appointments via `getAppointmentsForDay` + staffId filter). Uses `await connection()` + Asia/Manila today like Task 3. Nav: `/team` ("Team", `users` icon — add `users` SVG path to `icons.tsx` if absent).

- [ ] **Step 2: Verify build + route**

Run: `npm run build`
Expected: exit 0, `/team` in route list

- [ ] **Step 3: Commit**

```bash
git add app/team/page.tsx components/nav.tsx components/ui/icons.tsx
git commit -m "feat: staff roster page with today's load"
```

---


## Phase 4 — Analytics

### Task 11: Analytics page

**Files:**
- Create: `app/analytics/page.tsx`
- Modify: `lib/data.ts`, `components/nav.tsx`
- Test: `tests/analytics.test.ts` (new)

**Interfaces:**
- Consumes: `Appointment`, `Order`, `TriageCase`, `Urgency`
- Produces: `getRevenue(startISO, endISO): number` — completed appointments' price + orders with status `paid`|`pickedUp` totals (refunded excluded); `getUtilization(staffId, isoDate): number` — active-appointment minutes ÷ available slot minutes from `getSlotsForDay` (0 when no slots); `getTriageCounts(startISO, endISO): Record<Urgency, number>`.

- [ ] **Step 1: Write the failing tests**

```ts
it('getRevenue sums completed appointments and paid orders, excluding refunded', () => {
  expect(getRevenue('2026-10-01', '2026-10-31')).toBeGreaterThan(0);
});
it('getUtilization is 0 on Sunday', () => {
  expect(getUtilization('s1', '2026-10-18')).toBe(0);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/analytics.test.ts`
Expected: FAIL with "getRevenue is not defined"

- [ ] **Step 3: Implement + build page**

Cards: revenue (this week, `peso`), utilization per staff (progress-style bar + %), triage counts by urgency (text + badge), orders by status. Range: fixed "last 7 days" from Asia/Manila today via `await connection()`. Nav: `/analytics` ("Analytics", `chart` icon — add SVG path if absent).

- [ ] **Step 4: Run tests + build**

Run: `npx vitest run && npm run build`
Expected: all PASS, build exit 0

- [ ] **Step 5: Commit**

```bash
git add lib/data.ts app/analytics/page.tsx components/nav.tsx components/ui/icons.tsx tests/analytics.test.ts
git commit -m "feat: analytics page (revenue, utilization, triage counts)"
```

---

## Final verification (whole project)

- [ ] `npm run build` → exit 0, all routes listed
- [ ] `npm run lint` → clean
- [ ] `npx vitest run` → all suites PASS
- [ ] Every route serves 200 with expected content (curl checklist: `/`, `/appointments`, `/patients`, `/triage`, `/inbox`, `/orders`, `/availability`, `/inventory`, `/reminders`, `/team`, `/analytics`, `/inbox/th_clinic`)
- [ ] Rendered check at 375 / 768 / 1024 / 1440 (impeccable pass: no hard bans, contrast, targets ≥44px)
