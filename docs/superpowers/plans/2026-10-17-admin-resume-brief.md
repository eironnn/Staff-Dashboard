# Admin Build — Resume Brief (measured 2026-10-17, morning Asia/Singapore)

Parked item: the Next.js admin-role build, awaiting Joanne's go-ahead (per 2026-10-16 decision).
This brief measures what "resume" actually costs now, because the preview and the code
diverged significantly after the code build was verified.

## Code state — verified this morning (2026-10-17 ~01:41 UTC)

- `~/workspace/carepaws-web/dashboard/`, Next.js 16, 13 routes:
  analytics, appointments, availability, bookings, inbox, inventory, orders,
  patients, reminders, settings, team, triage (+ root page = Today command center)
- `npm run build` — exit 0 · `npm run lint` — clean · `npx vitest run` — 23/23 pass
- No login page, no role gating, no `lib/access.ts`.
- Typography still the system stack (`-apple-system … "SF Pro Text" …` in `app/globals.css`).

## Preview state — `staff-doctor-dashboard` artifact (2026-10-16, final pass)

- 15 views + login page with 3 role workspaces: **Admin (Joanne), Doctor, Staff & Groomer**
- New since the code build: login + role gating, **My Work queue** (`view-tasks`),
  **notification center** (`view-notifications`), **admin workspace** (`view-admin`:
  team invite/deactivate/reactivate + Undo, roles & permissions editor, activity log),
  **announcements** (`view-announcements`), per-role scoped Settings, profile/contact
  + account/security per role, and the typography upgrade
  (`--font-display: ui-rounded, "SF Pro Rounded", "Avenir Next Rounded", …` —
  system rounded stack, no webfont needed, cheap to port).

## The gap — net-new work to reach parity (preview → code)

1. Login page + demo role switcher + route/action gating (`lib/access.ts` per plan)
2. My Work queue (role-aware task list)
3. Notification center (read controls, per-role scoping)
4. Admin workspace: team management (invite/deactivate/reactivate + Undo)
5. Admin workspace: roles & permissions editor
6. Admin workspace: activity/audit log
7. Announcements compose/send (admin only)
8. Per-role Settings upgrades + profile/contact + account/security pages
9. Typography port (rounded display stack in `globals.css`)
10. Re-spec: the parked plan doc (`docs/superpowers/plans/2026-10-16-admin-role.md`)
    still describes 4 roles (vet/vetAssistant/groomer + admin); the preview now ships
    3 logins (Admin, Doctor, Staff & Groomer). The permission matrix needs one
    re-pass against the merged roles before building.

Roughly: ~9 screens of net-new frontend + 1 re-spec pass, all seed-backed through
`lib/data.ts`, no backend (per the frontend-only scope rule).

## What this changes for the go/no-go

- Saying "go" now starts a build materially larger than the parked plan's 11 checkboxes.
- The parked plan is still the right skeleton, but §1.1–§1.2 need the 3-role re-pass first.
- Suggested build order if resumed: login + access model → admin workspace (team,
  roles, activity log) → announcements → My Work + notifications → per-role settings
  + profile/security → typography port. Each verified with build/lint/tests +
  checker walkthrough per the loop rules.

## Standing rules that still apply

- Preview-in-chat before full build; 5-second Undo on consequential actions;
  maker/checker split; evidence before "done"; no backend/auth work (denylist).

---

## Addendum — preview growth since the morning measurement (2026-10-17, evening Asia/Singapore)

The preview kept growing after the morning measurement; the gap below understates
the net-new work. New since the morning brief:

- **Pet profiles** — a new profile view per pet (HD photo, breed, age, sex, weight,
  owner, patient-since, care notes, quick actions). Every pet name now links to it,
  photos replace icons everywhere pets appear. **+1 net-new screen.**
- **4 more pets** (Coco, Luna, Pepper, Milo) with HD photos — content, not screens.
- **Inventory expansion** — 14 products across 8 categories (food, vaccines,
  vitamins & supplements, shampoo & grooming, flea & tick, ear & eye care, dental,
  toys), each with HD photo, ₱ price, stock level; category headers + filter;
  Add product gained category picker, price field, and optional image picker.
- **Availability UX rebuilt** — same screen, redesigned (per-day cards, On/Off
  switches, Quick-set toolbar, "Copy to all days", per-person on-days summary).
- **Account switching moved** — out of Settings; now lives on the top-bar signed-in
  chip. Theme control stays in Settings → Appearance.
- **Announcements permission settled (2026-10-18)** — Joanne chose to leave it as
  is: Doctor and Staff & Groomer keep the full Announcements page including the
  composer (can draft/send, not just view). No re-spec needed on this item.

Revised count: **~10 screens of net-new frontend + 1 re-spec pass** (pet profiles
added; inventory and availability expanded within their screens).

---

## Addendum — preview growth on 2026-10-18 (morning Asia/Singapore)

The preview's biggest single-day growth landed after the evening addendum. Three
entirely new pages plus deep expansions to existing ones:

**New pages (+3 screens)**
- **Check-in & waiting** — arrivals check-in flow, live waiting-room board with
  queue numbers and room flow, plus a waitlist with notify + join for fully booked days.
- **Clients** — owner profiles with contact info, pet links, visit counts, lifetime
  spend, payment status and no-show counts; search by name, pet, or phone; working
  Register-client form.
- **Billing** — per-visit invoices with Mark paid (updates the outstanding total live),
  promo codes with copy buttons, refund history, and end-of-day cash/card/GCash
  reconciliation with Close the day.

**Expansions inside existing screens**
- **Pet profiles: full medical records** — visit history with SOAP notes, vaccinations
  (with "Set reminder" that adds a real card to Reminders), lab results, prescription
  history, weight-trend chart, allergy/chronic-condition flags that also surface on
  triage and booking screens, discharge instructions with signed consent forms.
- **Schedule** — recurring appointments with pause/resume.
- **Inventory** — Expiry watch with batch alerts, suppliers, and purchase orders
  where "Mark received" adds stock.
- **Reminders** — two-way SMS/push message templates.
- **Analytics** (Admin + Doctor) — demand forecasting, per-client no-show/cancellation
  tracking, AI-vs-vet triage agreement stats, client feedback with star ratings.
- **Admin workspace** — leave & shift-swap approvals logged to the activity log,
  working CSV exports (clients, revenue, inventory), and a Branches card.

**Design system changes (port items, not screens)**
- **Gradient pass** — the carepawsDesign repo's own gradient language throughout:
  brand gradient #E4843E → #D4621A (top-left to bottom-right), PetArt tint-fades,
  cream → warm amber washes, peach stat-card fades, amber → terracotta analytics
  bars; every gradient has a matching dark-mode variant in the espresso palette.
- **Glassmorphism luxury pass** — frosted-glass surfaces on cards, stat tiles,
  sidebar, sticky top bar, menus, toasts, mobile nav, and the login form panel;
  full dark-mode glass variants. Porting this means glass tokens + backdrop-blur
  utilities in `globals.css` alongside the gradient tokens.
- **HD user profile photos** — real portraits for all accounts (Joanne/Admin,
  Dr. Rafael Alvarez, Miguel Cruz, Ana Reyes) on the login chooser, sidebar, team
  list, availability picker.
- **Top bar simplified** — signed-in chip removed; top bar holds only search.
  Sign out lives in the sidebar and Settings → Session; account switching happens
  at the login screen's account chooser.

**Corrections to the gap list above**
- Item 7 ("Announcements compose/send (admin only)") is now stale: permission settled
  2026-10-18 — Doctor and Staff & Groomer keep the full Announcements composer
  (draft/send, not just view). No re-spec needed; the port just builds the composer
  for all three roles.

**Verification state of the new preview work (2026-10-18, final detail sweep)**
- Three real mistakes found and fixed during the sweep: page headers said
  "Friday, October 16" but Oct 16 was a Thursday → corrected to "Thursday,
  October 16" in 6 places; the Analytics AI triage agreement claimed 86% while
  its counts give 75% → corrected; the revenue CSV double-counted the two unpaid
  invoices in "Total collected" → export now lists paid only, rows sum to ₱24,850.
- Verified consistent after the fixes: order totals, billing outstanding ₱3,240,
  end-of-day ₱24,850, refunds ₱850, inventory 14 products / 5 attention / 1 out of
  stock, expiry day counts, per-pet weights vs charts, all nav/stat counts.
- All of today's additions remain **demo-only** — payments, SMS, and backend-dependent
  features are designed on screen but labeled demo until a backend exists.

Revised count: **~13 screens of net-new frontend + design-system port items
(gradient + glassmorphism tokens) + 1 re-spec pass** (3-role model, still needed).
The port work roughly doubled since the morning measurement; nothing about the
standing rules or the suggested build order changes.
