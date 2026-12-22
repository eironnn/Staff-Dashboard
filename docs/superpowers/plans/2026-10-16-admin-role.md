# Admin Role Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an **Admin role** to the CarePaws staff/doctor dashboard so Joanne can manage the website: team, permissions, announcements, clinic settings, and an activity log — all as frontend demo state through the existing seed-backed data seam.

**Decision (2026-10-16, Joanne): there is exactly ONE admin — Joanne herself.** There is no multi-admin model and no ability to grant admin access to other staff. The single admin cannot demote or deactivate herself.

**Non-goals (explicit):**
- **No real authentication or authorization backend.** This is on the AGENT.md denylist (auth needs Joanne's explicit review) and the codebase has no backend at all. This plan covers *frontend only*: a role model, a demo `currentUser` in the data seam, route/action gating driven by that demo state, and clearly-labeled demo UI. A future backend swaps the seam bodies; the role checks become real then.
- No password hashing, sessions, tokens, or identity verification.
- No changes to the Flutter customer app.
- No backend API contract doc (per Joanne's frontend-only scope correction).

**Architecture:** Next.js 16 App Router as-is. `lib/data.ts` is the single data seam; `lib/actions.ts` holds all mutations against the seed store. The new `lib/access.ts` (client-safe, pure) holds the role model and permission checks, consumed by nav components and pages. When a backend ships, `getCurrentUser()` becomes a session lookup; everything else keeps its signatures.

**Spec sources:** `lib/data.ts` + `lib/actions.ts` (this repo), `components/ui/*` (Card, DataRow, RowList, Badge, Chip, Button, StickyCta, UndoToast, icons), `components/nav.tsx` (SideNav/TopBar/BottomNav).

## Global Constraints

- Locked design tokens (app code wins): tokens only, no raw hex; exact dark palette from `theme.dart`.
- WCAG 2.2 AA: status as text + color, never color alone; contrast ≥4.5:1 body; touch targets ≥44px; visible focus; labeled inputs (never placeholder-only); `prefers-reduced-motion` honored.
- No emoji-as-icons; the 67-icon SVG set only; no paw-print motifs.
- Joanne's standing rules: preview-in-chat before full build; 5-second Undo on consequential actions (use `UndoToast` pattern from bookings/triage); no truncated essential names (pet names, staff names, service names, codes); mobile-first 375/768/1024/1440; light + dark both rendered.
- Loop rules: evidence (build/lint/test output) before "done"; maker/checker split; 3 attempts then escalate. No `new Date()` in prerender paths.

---

## 1. Role model

### 1.1 Roles (re-spec'd 2026-10-18: 3 logins, merged Staff & Groomer)

| Role | Who | Seed `currentUser` |
|---|---|---|
| **Admin** | Exactly one: Joanne (clinic owner) | `currentUser = { staffId: null, role: 'admin', name: 'Joanne' }` — the Admin is not a clinical staff member and does not appear in the team roster, inbox assignees, or availability |
| **Doctor** | Dr. Rafael Alvarez (`s1`) — clinical authority **plus the full staff toolset** (decision 2026-10-17) | `{ staffId: 's1', role: 'vet' }` |
| **Staff & Groomer** | **Merged role** (decision 2026-10-17): union of vet-assistant + groomer feature sets. Miguel Cruz (`s2`) is the signed-in identity; Ana Reyes (`s3`) is a team member under the same access role | `{ staffId: 's2', role: 'staffGroomer' }` |

Note: `StaffMember.role` clinical roles (`'vet' | 'vetAssistant' | 'groomer'`) stay as-is on the data model. Access roles are a separate `AccessRole = 'admin' | 'vet' | 'staffGroomer'` type in `lib/access.ts`. Admin has no `StaffMember` record. There is no standalone groomer login and no way to assign the admin role.

### 1.2 Permission matrix (route-level visibility + action-level permissions)

| Capability | Admin (Joanne) | Doctor | Staff & Groomer |
|---|---|---|---|
| Overview / Today | ✓ | ✓ | ✓ |
| My Work queue | ✓ (all) | ✓ (clinical + own) | ✓ (own) |
| Notifications | ✓ all types | ✓ role-scoped | ✓ role-scoped |
| Bookings (confirm/decline/reschedule) | ✓ | ✓ | ✓ own grooming appointments* |
| Appointments/Schedule (+ recurring) | ✓ | ✓ | ✓ |
| Check-in & waiting room | ✓ | ✓ | ✓ |
| Patients + pet profiles | ✓ | ✓ | ✓ view; medical-note edits vet/admin only |
| Clients (profiles, search, register) | ✓ | ✓ | ✓ |
| Triage: confirm assessment | ✓ | ✓ | read-only |
| Triage: override urgency | ✓ | ✓ | ✗ |
| Inbox: quick replies, assignment | ✓ | ✓ | ✓ |
| Orders: advance status | ✓ | ✓ | ✓ |
| Orders: cancel/refund | ✓ (admin only) | ✗ | ✗ |
| Billing (invoices, mark paid, promos, reconciliation) | ✓ | ✓ | ✗ |
| Inventory: view + manage stock | ✓ | ✓ | ✓ |
| Inventory: restricted-product sign-off | ✓ | ✓ (vet authority) | ✗ |
| Inventory: expiry watch, suppliers, purchase orders | ✓ | ✓ | ✓ |
| Availability: edit **own** hours | n/a | ✓ | ✓ |
| Availability: edit **others'** hours | ✓ | ✗ | ✗ |
| Reminders (+ message templates) | ✓ | ✓ | ✓ |
| Announcements (compose/send) | ✓ | ✓ | ✓ (settled 2026-10-18 — all roles keep the composer) |
| Analytics | ✓ | ✓ | ✗ |
| Team (view) | ✓ | ✓ | ✓ |
| Team management (invite/deactivate/change clinical role) | ✓ | ✗ | ✗ |
| Admin: role & permission editor | ✓ (clinical roles only — admin itself is fixed) | ✗ | ✗ |
| Admin: activity/audit log, leave approvals, CSV exports, branches | ✓ | ✗ | ✗ |
| Settings: appearance, notifications, profile, security | ✓ self | ✓ self | ✓ self |
| Settings: clinic profile + booking prefs + access & roles | ✓ | ✗ | ✗ |

\* Staff & Groomer decides (confirm/decline/reschedule) **grooming appointments only** — their own service line. Clinical bookings stay vet/admin; if a booking's service type is ambiguous, the UI shows "Vet decision required" and the decision buttons stay hidden. Implementation: gate on the booking's service category in the data model (builder to confirm the field; escalate if the seed has no service-type distinction).

**Sidebar behavior:** unauthorized routes are hidden from `SideNav`/`BottomNav` per role. If a non-admin manually enters an admin URL, render an "Admin only" notice card (not a redirect loop) with a button back to Overview. All gating logic lives in `lib/access.ts` so pages, nav, and actions share one source of truth; every server action that mutates admin-scoped data re-checks the demo role and throws `Admin only` otherwise (cheap unit tests).

### 1.3 Resolved decisions (Joanne)

- **Doctor self-availability: doctors edit their own hours directly** (2026-10-16; no approval flow). Only the admin edits other staff's hours.
- **Groomer booking decisions** (2026-10-16, delegated to my judgment): the merged Staff & Groomer role confirms/declines/reschedules their own grooming appointments (footnote \* above); clinical bookings remain vet/admin only.
- **Groomer reminders** (2026-10-16, delegated): allowed; the merged role can send grooming reminders.
- **Roles merged** (2026-10-17): Staff + Groomer → one "Staff & Groomer" access role (union of both feature sets). No standalone groomer login.
- **Doctor gets the full staff feature set** (2026-10-17): orders, inventory, reminders, grooming tools on top of clinical tools.
- **Announcements composer for all three roles** (2026-10-18): Joanne chose to leave it as is — Doctor and Staff & Groomer keep the full Announcements composer (draft/send, not just view). §3 `/admin/announcements` therefore ships the composer for every role; admin-only restriction does NOT apply.
- **Login = account chooser** (2026-10-18): the `/login` route shows three account cards (Admin/Joanne, Doctor/Dr. Rafael Alvarez, Staff & Groomer/Miguel Cruz). No Switch-user control in Settings or the top bar; switching accounts happens by signing out → back to `/login`. Sign out lives in the sidebar and Settings → Session. Theme stays in Settings → Appearance (Light/Dark/System).

---

## 2. Data-seam changes (`lib/data.ts`, `lib/actions.ts`, new `lib/access.ts`)

**New types (data.ts):**
- `AccessRole = 'admin' | 'vet' | 'staffGroomer'` (3-role model, re-spec'd 2026-10-18)
- `DemoUser = { role: AccessRole; staffId: string | null; name: string }`
- `TeamMember` extends `StaffMember` with `status: 'active' | 'invited' | 'deactivated'`, `invitedAt?: string`, `deactivatedAt?: string`, `loginEmail?: string` (demo login email for the future login page)
- `AuditEntry = { id, at, actor, action, target, detail }`
- `Announcement = { id, title, body, audience: 'all' | 'app-users', status: 'draft' | 'scheduled' | 'sent', createdAt, sentAt?, scheduledFor? }`

**New state + getters (data.ts):**
- `getCurrentUser(): DemoUser` — returns the seeded demo user; default seed = Admin (Joanne) so the admin surface is demoable on first load. A comment marks this as the seam a backend replaces.
- `setCurrentUserSeed(u: DemoUser)` (seed-only switcher; consumed by a demo "Switch role" control in dev/preview — never shipped as a user feature).
- `getTeamMembers(): TeamMember[]`, `getAuditLog(): AuditEntry[]`, `getAnnouncements(): Announcement[]`
- `__store` gains `teamMembers`, `auditLog`, `announcements`, `currentUser`

**New actions (actions.ts):** every admin action (a) verifies `getCurrentUser().role === 'admin'` and throws otherwise, (b) writes an `AuditEntry`, (c) refreshes the affected path, (d) is reversible where consequential (5-second Undo via `UndoToast`):
- `inviteStaffMember(input)`, `deactivateStaffMember(id)` (throws on self-deactivation of the single admin; admin has no TeamMember row, so this is enforced by the guard), `reactivateStaffMember(id)`, `updateStaffClinicalRole(id, role)` (vet/vetAssistant/groomer only — never 'admin')
- `setPermission(permissionKey, allowedRoles)` (admin cannot edit the fixed Admin row of the matrix)
- `saveAnnouncementDraft`, `sendAnnouncement(id)` (confirm + Undo), `scheduleAnnouncement(id, at)`
- `logAudit(actor, action, target, detail)` internal helper called by all of the above

---

## 3. Screen-by-screen spec

### `/admin` — Admin home (new)
- Purpose: single entry point for "manage the website"; visible only to Admin (Joanne).
- UI: overview cards linking to each admin section with counts (3 team members, 1 pending invite, 5 announcements, 42 audit entries this week) using `StatStrip`; reuse `SoftCard` + `SectionHeader`.
- Nav: add "Admin" item (icon `shield`) to `nav.tsx` ITEMS, hidden unless role is admin. Mobile bottom nav: replace "Analytics" slot? No — keep all items; bottom nav already scrolls horizontally.

### `/admin/team` — Team management (new; extends `/team`)
- Purpose: invite, deactivate/reactivate, change clinical role. `/team` (existing) stays read-only for everyone.
- UI: `DataRow` list with status Badge (text+color: Active / Invited / Deactivated); invite form (name, email, clinical role select, send invite → status Invited, Undo); per-member menu: Change role, Deactivate (confirm dialog + 5s Undo), Reactivate.
- Edge: deactivating a member with assigned inbox threads → prompt to reassign first (action blocked until reassigned). Deactivated members vanish from inbox assignee lists and availability.
- Reuses: `DataRow`, `RowList`, `Badge`, `UndoToast`, icons `person`, `mail`.

### `/admin/roles` — Role & permission editor (new)
- Purpose: view/edit the permission matrix for clinical roles.
- UI: read-only table (rows = capabilities from §1.2, columns = Vet / Assistant / Groomer) with checkboxes for the editable cells; the Admin column is shown but locked (lock icon + "Single admin — fixed"). Save → confirm + Undo. Non-editable cells explain why in a footnote ("Clinical authority: vet only").
- Edge: unchecking the last role with a critical permission (e.g. nobody can override triage urgency) → blocking warning naming the permission; cannot save until at least one role holds it.

### `/admin/activity` — Activity / audit log (new)
- Purpose: who did what, when. Read-only.
- UI: reverse-chronological `RowList` of `DataRow` (icon by action type): actor, action, target, timestamp (Asia/Manila). Filter chips: All / Bookings / Triage / Orders / Team / Settings / Announcements. Search by actor/target name. Empty state: "No activity yet."
- Seed: ~20 entries covering recent demo actions.

### `/announcements` — Announcements (shared route, all three roles)
- Purpose: Joanne asked for an Announcements page so staff can send announcements to app users; on 2026-10-18 she confirmed Doctor and Staff & Groomer keep the full composer too.
- UI: list of announcements with status Badge (Draft / Scheduled / Sent, text+color); composer (title, body, audience select: All app users / Pet owners with upcoming appointments); Save draft / Schedule (datetime) / Send now (confirm dialog + 5s Undo); sent announcements show sent-at time and audience count (seeded). The Admin home links to it; it is NOT under `/admin/*` since all roles use it.
- Note: demo only — no push delivery exists; the UI says "Demo: announcements are recorded, not delivered" in a footnote.

### Settings — extend, don't duplicate
- Admin reuses the existing `/settings` sections for Clinic profile, Team, Booking preferences, About (they already exist). `/admin` links deep into them. Do NOT build a second settings page.
- Add one admin-only section to `/settings`: "Access & roles" — shows the single-admin notice ("Admin: Joanne — this role cannot be transferred") + link to `/admin/roles`.
- Appearance stays per-device for every role (personal preference, not admin-scoped).

### Login page connection (re-spec'd 2026-10-18)
- The Next.js app gets a `/login` route with an **account chooser**: three account cards (Admin/Joanne, Doctor/Dr. Rafael Alvarez, Staff & Groomer/Miguel Cruz), each with photo, name, and role label. Selecting one calls the demo sign-in action (`setCurrentUserSeed`) and navigates to `/`.
- The standalone login preview (`~/workspace/carepaws-web/login-page/login.html`) remains a separate design deliverable; the Next.js `/login` follows the same CarePaws styling.
- Demo credential note: `carepaws@test.com` → Admin (Joanne), documented as the demo credential.
- Sidebar/topbar show a role chip ("Admin · Joanne" / "Dr. Rafael Alvarez · Doctor" / "Miguel Cruz · Staff & Groomer") with text+color; non-admin roles see the gated nav from §1.2. Sign out (sidebar + Settings → Session) returns to `/login`. All of this is frontend state, labeled "Demo" in the UI.

---

## 4. Edge cases

1. **Single admin cannot demote/deactivate herself:** there is no "admin" assignable role and the admin has no TeamMember row; `deactivateStaffMember`/`updateStaffClinicalRole` throw if the target is the admin identity. The `/admin/team` UI never lists Joanne as a row.
2. **Permission changes mid-session:** after `setPermission` saves, revalidate the layout paths so nav re-renders on next navigation; a banner confirms "Permissions updated — takes effect immediately."
3. **Last-role-holds-permission:** §3 `/admin/roles` edge — cannot remove the final holder of a critical permission.
4. **Deactivating staff with assigned threads:** blocked until threads are reassigned (action throws; UI prompts reassignment first).
5. **Deactivated staff in availability:** their availability rows are hidden and `getWeeklyHours` callers filter to active members; seeded availability for a deactivated member is ignored, not deleted.
6. **Audit log is append-only in the demo:** no delete action exists; note the seed resets on redeploy.
7. **Non-admin deep-links to `/admin/*`:** "Admin only" notice card + back-to-Overview button, never a redirect loop.
8. **Undo windows:** invite, deactivate, role change, permission save, announcement send — all 5s Undo via `UndoToast`; undoing restores prior state and writes an audit entry ("undid X").

---

## 5. Phased build order (bite-sized)

### Phase A — Role model + data seam (no UI yet)
- [ ] Task A1: `lib/access.ts` — `AccessRole`, permission matrix constant, `can(role, capability)`, `visibleNav(role)`, `requireAdmin(demoUser)`. Unit tests: matrix spot-checks (groomer can't override urgency; only admin can refund; admin-only routes hidden for vet).
- [ ] Task A2: `lib/data.ts` — `DemoUser`, `TeamMember`, `AuditEntry`, `Announcement` types; seed `currentUser` (Admin/Joanne), team members with statuses, ~20 audit entries, 3 announcements; getters; `__store` extension.
- [ ] Task A3: `lib/actions.ts` — admin actions with admin guard + audit writes; `setCurrentUserSeed` demo switcher. Unit tests: non-admin call throws; deactivate-then-undo restores; last-permission-holder block.

### Phase B — Nav gating + Admin home
- [ ] Task B1: `components/nav.tsx` — role-aware ITEMS (hide unauthorized; add Admin section for admin only); role chip in sidebar/topbar. Playwright: vet login-seed sees no Admin nav; admin sees it; 375 + 1440.
- [ ] Task B2: `app/admin/page.tsx` — Admin home cards with counts. Playwright: non-admin deep-link shows "Admin only" notice.

### Phase C — Team management + roles editor
- [ ] Task C1: `app/admin/team/page.tsx` — list, invite form, deactivate/reactivate with confirm + Undo. Tests: invite→Invited; deactivate blocked with assigned threads; 5s undo restores.
- [ ] Task C2: `app/admin/roles/page.tsx` — matrix table, editable clinical-role cells, locked Admin column, last-holder guard. Playwright: attempt to uncheck final holder → blocking warning.

### Phase D — Activity log + announcements
- [ ] Task D1: `app/admin/activity/page.tsx` — list, filter chips, search, empty state. Playwright: filter + search behave; 375 no overflow.
- [ ] Task D2: `app/announcements/page.tsx` — **shared route, all three roles** (not under `/admin/*`): list, composer, draft/schedule/send with confirm + Undo, demo footnote. Tests: send→Sent; undo→Draft. Playwright: visible in nav for admin, doctor, and staffGroomer.

### Phase E — Settings integration + polish
- [ ] Task E1: `/settings` — admin-only "Access & roles" section + deep links from `/admin` into existing Clinic profile / Booking preferences. Playwright: non-admin sees no admin section.
- [ ] Task E2: Full pass — `npm run build`, `lint`, `vitest`, Playwright all admin routes × 375/1440 × light/dark, zero console errors, no horizontal overflow; checker runs the impeccable craft-floor list; LEARNING.md entry.

## 6. Port phases — preview → Next.js (from `2026-10-17-admin-resume-brief.md`)

Phases A–E above are the admin skeleton. The full port adds these phases, in order,
each verified per the loop rules before the next begins:

### Phase F — Login + access model + nav gating (do first)
- [ ] Task F1: `lib/access.ts` — 3-role model (`AccessRole`, matrix, `can()`, `visibleNav()`, `requireAdmin()`); unit tests per Review Focus.
- [ ] Task F2: data seam — `DemoUser`, `TeamMember`, `AuditEntry`, `Announcement` types; seed currentUser; getters; `__store` extension.
- [ ] Task F3: `app/login/page.tsx` — account chooser (3 cards with photos); demo sign-in action; sign-out returns to `/login`.
- [ ] Task F4: `components/nav.tsx` — role-aware nav (hide unauthorized; Admin section for admin only); role chip; "Admin only" notice card for deep-links.

### Phase G — Admin workspace
- [ ] Task G1: `app/admin/page.tsx` — admin home cards with counts.
- [ ] Task G2: `app/admin/team/page.tsx` — invite/deactivate/reactivate + Undo.
- [ ] Task G3: `app/admin/roles/page.tsx` — permission editor, locked Admin column, last-holder guard.
- [ ] Task G4: `app/admin/activity/page.tsx` — audit log, filters, search.

### Phase H — Announcements + My Work + notifications
- [ ] Task H1: `app/announcements/page.tsx` (shared, all roles) — composer + list + Undo.
- [ ] Task H2: My Work queue (role-aware task list) — new route or Today section per role.
- [ ] Task H3: Notification center — read controls, role-scoped types.

### Phase I — Per-role settings + profile/security
- [ ] Task I1: `/settings` per-role sections — appearance, role-scoped notification prefs, profile/contact, account/security; admin-only clinic profile / booking prefs / access & roles.

### Phase J — New pages: check-in, clients, billing
- [ ] Task J1: `app/checkin/page.tsx` — arrivals check-in, waiting-room board with queue numbers, waitlist.
- [ ] Task J2: `app/clients/page.tsx` — owner profiles, search (name/pet/phone), register-client form.
- [ ] Task J3: `app/billing/page.tsx` — invoices, Mark paid, promo codes, refund history, end-of-day reconciliation.

### Phase K — Expansions
- [ ] Task K1: Pet medical records — extend `app/patients/[id]`: SOAP visit history, vaccinations (+ "Set reminder" → reminders), lab results, prescriptions, weight chart (native SVG/divs), allergy/chronic flags surfaced in triage/booking.
- [ ] Task K2: Recurring appointments (pause/resume) in schedule data + UI.
- [ ] Task K3: Inventory — expiry watch, suppliers, purchase orders (Mark received adds stock); category filter already exists — verify.
- [ ] Task K4: Reminder message templates (two-way SMS/push, demo-labeled).
- [ ] Task K5: Analytics additions — demand forecast, per-client no-show tracking, AI-vs-vet triage agreement, client feedback ratings.
- [ ] Task K6: Admin — leave & shift-swap approvals (+ activity log), CSV exports (clients, revenue, inventory — generate client-side Blob download), Branches card.

### Phase L — Design-system port
- [ ] Task L1: Typography — rounded display stack (`ui-rounded, "SF Pro Rounded", "Avenir Next Rounded", …`) in `globals.css`; verify headings render.
- [ ] Task L2: Gradient tokens — `--grad-brand: linear-gradient(135deg, #E4843E, #D4621A)` + supporting tint washes; apply to buttons, sidebar, stat cards, analytics bars; dark variants.
- [ ] Task L3: Glassmorphism — glass tokens (`--glass-blur: blur(16px) saturate(1.5)` etc.), backdrop-blur utilities on cards/sidebar/topbar; dark variants; keep text contrast ≥4.5:1.
- [ ] Task L4: Photos — download license-safe images into `public/` (pets, products, user portraits); verify each returns 200 before use; tasteful gradient/initial fallback if any fail; `npm run build` must pass with zero 404s.

### Phase M — Final verification + ship
- [ ] Task M1: full `npm run build` / `lint` / `vitest`; Playwright sweep all routes × 375/1440 × light/dark; checker runs impeccable craft-floor list.
- [ ] Task M2: commit; build download zip at `~/workspace/your_files/carepaws-dashboard-nextjs/carepaws-dashboard-nextjs.zip` (no `node_modules/`, `.next/`, `.git`) + `README-RUN.md` at zip root.

## Verification steps per screen

- `npm run build` exit 0; `npm run lint` clean; `npx vitest run` green (new tests in `tests/admin-access.test.ts`, `tests/admin-actions.test.ts`).
- Playwright per new route at 375px and 1440px, light and dark: no console/page errors, no page-level horizontal overflow (`document.documentElement.scrollWidth <= innerWidth`), screenshots saved under `/tmp/carepaws-admin/`.
- Permission spot-checks: seed `currentUser` as vet → Admin nav hidden, `/admin` shows notice; as admin → full surface.
- Undo flows: invite, deactivate, role change, permission save, announcement send — trigger, tap Undo within 5s, assert state restored.
- Edge probes: deactivate member with assigned thread → blocked with reassignment prompt; uncheck last permission holder → blocking warning; admin row in roles editor is locked.
- Manual keyboard tab-through of `/admin/team` and `/admin/announcements` forms (visible focus, labeled inputs) — still outstanding if no checker covers it; record as skipped.

## Review Focus (for the checker)

1. Admin guard bypass: call each admin action with a non-admin demo user — all must throw.
2. Single-admin invariant: no UI path and no action can create, assign, or transfer the admin role.
3. Undo correctness: after Undo, audit log shows the reversal entry and counts match.
4. Dark-mode tokens: audit/activity/announcement pages use exact dark tokens (spot-check body background `rgb(25, 18, 16)`).
5. Mobile: permission matrix table must not overflow at 375px (horizontal scroll within the card is acceptable; page-level overflow is not).
