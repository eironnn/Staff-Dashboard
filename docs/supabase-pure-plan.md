# CarePaws — Pure Supabase Rewrite Plan

**Decision (Lester, 2026-12-29):** rewrite the backend to pure Supabase
(Auth + RLS + Postgres functions + Edge Functions) because the Render
free-tier API feels slow. **Same database**: the existing Supabase project
(Tokyo, ref `lxhwaeehwvwwadsvfblg`) and its tables/data are reused in place.
No new project, no Singapore move.

**Safety contract for the whole migration:**

- The live system (Vercel frontend → Render NestJS → Supabase Postgres)
  keeps running untouched until parity is proven.
- All database changes are **additive migrations** (new tables, functions,
  policies). Existing Prisma tables are not renamed, dropped, or altered
  in ways that break NestJS.
- **Cutover = frontend swap** (point the Next.js app at Supabase instead
  of the NestJS API). **Rollback = frontend back to NestJS.** The Render
  service stays deployed until Lester says retire it.
- Nothing in this phase is applied to the live DB. Plan + local files only.

---

## 1. Why this should be faster (and its limits)

Today: Philippines → Vercel (US) → Render Oregon (free CPU) → Supabase
Tokyo. A no-database health check takes ~0.56s — that is pure distance.

After: Philippines → Vercel → Supabase Tokyo (PostgREST/Auth/Edge).
The Oregon hop and free-CPU NestJS process disappear; reads become
PostgREST queries and writes become RPC calls executed inside Postgres,
next to the data.

Honest limits:

- Vercel functions still run in the US region unless changed; moving
  Vercel to Singapore (`sin1`) is a separate, compatible win.
- Supabase free tier can pause after idle — same class of cold start as
  Render, mitigated by daily use / keep-warm.
- Speed gain is real but bounded by Tokyo distance (~60–90ms RTT from PH).

## 2. Architecture

```
Staff browser
    │
    ▼
Next.js frontend (Vercel)
    │  @supabase/supabase-js (anon key + user JWT; RLS decides everything)
    ├──► Supabase Auth        email/password, Turnstile captcha, sessions
    ├──► PostgREST            table reads/writes allowed by RLS policies
    ├──► Postgres RPC         SECURITY DEFINER functions = business rules
    └──► Edge Functions       invite links, anything needing service_role
              │
              ▼
    Supabase PostgreSQL (Tokyo) — EXISTING tables + additive objects
              ▲
              │  (during transition only; direct connection, bypasses RLS)
    NestJS API (Render) — rollback path, retired after parity + Lester's go
```

Rules that replace the NestJS guard layer:

1. **Deny by default.** RLS enabled on every table; `anon` gets no
   policies and no grants — an unauthenticated request reads nothing.
2. **Capability function.** `public.can('capability')` mirrors the
   28-cell matrix in `lib/access.ts` + roles-editor overrides.
   Every policy and RPC guard calls it. (Foundation migration, §7.)
3. **Business rules live in RPC functions**, not table policies, wherever
   a write is transactional or multi-row (booking, queue Done, promo,
   counters, undo). Functions are `SECURITY DEFINER` with pinned
   `search_path`, validate inputs with the same bounds as the NestJS DTOs,
   check `can(...)` first, and write audit rows in the same transaction.
4. **Direct table writes stay narrow** — only simple, single-row,
   capability-gated updates get INSERT/UPDATE policies. Everything else
   is RPC-only (no policy = no direct access).
5. **`service_role` key never reaches the frontend.** It exists only in
   Edge Function secrets. The browser gets the anon key + user JWT.
6. **NestJS coexistence:** Prisma connects as the table-owner role, which
   bypasses RLS (we will NOT use `FORCE ROW LEVEL SECURITY` during
   transition). So enabling RLS + policies does not break the live API.
   This is also the rollback guarantee.

## 3. What NestJS enforces today → Supabase equivalent

| # | NestJS today | Pure-Supabase equivalent |
|---|---|---|
| 1 | bcrypt passwords, 15-min JWT, refresh rotation + reuse revocation, login lockout, timing parity | Supabase Auth owns passwords (bcrypt), JWT sessions, refresh rotation, rate limits. Lockout semantics differ slightly (Auth rate limits vs our 10/15min) — acceptable, document it. |
| 2 | Turnstile verified in `AuthService.login`, fail-closed | Supabase Auth captcha support (Turnstile provider) — token passed on sign-in, verified by Auth server-side. Same Cloudflare widget/keys. |
| 3 | Roles SUPER_ADMIN / ADMIN / DOCTOR / STAFF_GROOMER + clinical roles | `profiles.access_role` + `clinical_role`, linked to `auth.users`. |
| 4 | Exactly-one Admin / at-most-one Super Admin (service checks) | Partial unique indexes on `profiles` — enforced by the DB itself, stronger than today. |
| 5 | Super Admin protection (no deactivate/demote by anyone; only SA manages Admin) | RPCs `deactivate_profile` / `set_clinical_role` with actor checks + no direct UPDATE policy on role/status columns. |
| 6 | Invite flow (hashed single-use token, 7-day expiry, accept page, no email sent, copyable link) | Edge Function `invite-staff` (service_role): checks caller `can('teamManage')`, refuses ADMIN/SUPER_ADMIN grants, creates Auth user via `generateLink` (invite type) + `profiles` row INVITED, returns one-time link to copy — same UX, still no email provider needed. Accept = set password via Supabase recovery/invite session, then RPC marks profile ACTIVE. |
| 7 | 28-capability matrix + live overrides, locked cells | `public.can()` + `permission_overrides` table (DOCTOR/STAFF_GROOMER only, CHECK constraint). |
| 8 | Appointments lifecycle, overlap conflicts, back-to-back allowed, decision undo, reschedule | RPCs `create_appointment` (server-derived service snapshot/price, conflict check with `SELECT … FOR UPDATE` / exclusion constraint on staff+time range), `decide_appointment`, `undo_appointment_decision`, `reschedule_appointment`, `mark_no_show` (+undo). Exclusion constraint (`btree_gist`) makes double-booking impossible even under concurrency. |
| 9 | Check-in queue Waiting→In room→Done, Done auto-invoice, undo-Done deletes unpaid invoice | RPC `advance_queue` / `undo_queue_done`, one transaction, exactly-once markers already in schema. |
| 10 | Triage (Admin/Doctor only, verdict/override/escalate/undo, AI suggestion-only) | RLS select/insert via `can('triageConfirm')`; RPCs for verdict/escalate (creates Vet Consultation booking next day 10:00 Asia/Manila). No LLM call — unchanged. |
| 11 | Inbox threads/replies/assignment, assigned-read Admin oversight | RLS on Thread/ThreadMessage via `can('inbox')`; assignment RPC; SA/Admin oversight in policy. |
| 12 | Commerce: centavos, server-derived prices, stock deduct at pickup, sign-off vet-only, PO stock movements, cancel/refund Admin-only | RPCs `create_order`, `record_order_payment`, `advance_order`, `cancel_order`, `receive_purchase_order`; CHECK constraints for bounds (qty/price/stock ≥ 0 ceilings mirror DTO bounds). |
| 13 | Promo redemption race-safe (conditional decrement + unique redemption rows) | Same pattern in SQL: `UPDATE … SET remaining_uses = remaining_uses - 1 WHERE remaining_uses > 0` + unique `PromoRedemption` insert, one transaction. Undo releases exactly once. |
| 14 | Notifications generation, dedupe keys, retract on undo, role/user targeting, clinic toggles | Trigger/RPC helper `emit_notification(...)` with `ON CONFLICT (dedupe_key) DO UPDATE`, `retract_notification(...)`; RLS visibility policy mirrors current rules. |
| 15 | Audit on every mutation | `audit(...)` helper called inside every RPC; audit table insert-only via functions, select via `can('auditLog')`. |
| 16 | Client counters (visits, lifetime spend, no-shows) exactly-once | Same marker columns, updated inside queue-Done / invoice-paid / no-show RPCs. |
| 17 | Reminder generation (vaccinations ≤30d, appointments ≤7d, dedupe) | RPC `generate_reminders()`; optional `pg_cron` daily run later. |
| 18 | `/bootstrap` aggregation (35 collections, capability parity) | One RPC `bootstrap()` returning JSONB with the same shape `lib/remote.ts` hydrates today — or direct PostgREST selects per collection under RLS. RPC first (exact parity, one round trip); split later if needed. |
| 19 | DTO validation, numeric bounds, whitelist (client price rejected) | RPC parameter validation + CHECK constraints; PostgREST only exposes granted columns. |
| 20 | Throttling (login 10/min, triage 30/min…) | Auth rate limits for login; RPC-level rate check table for creation endpoints if needed (lower risk inside RLS). |
| 21 | CSV exports | Frontend builds CSV from RLS-scoped reads (already does); formula-injection guard stays. |
| 22 | Theme/appearance sync, profile, change password | `profiles.appearance` narrow UPDATE policy; Auth password update. |

## 4. Table-by-table RLS matrix

Existing 42 Prisma models stay as-is (quoted PascalCase names). RLS is
enabled additively; Prisma/NestJS bypasses it during transition.
`S` = select, `I/U/D` = direct write policy, `RPC` = write only via
function, `—` = no access. All rows: `anon` = nothing.

| Table | SELECT | INSERT | UPDATE | DELETE | Notes |
|---|---|---|---|---|---|
| profiles (new) | can(teamView) | — (Edge Fn) | own name/appearance | — | §7 foundation |
| permission_overrides (new) | any ACTIVE profile | RPC | RPC | RPC | rolesEditor |
| User (legacy) | — | — | — | — | NestJS-only during transition; retired at cutover |
| RefreshToken | — | — | — | — | Auth replaces it |
| Client | can(clients) | RPC | RPC (edit) | — | counters via RPC |
| Pet | can(patients) | RPC | RPC | — | |
| VisitNote, Vaccination, LabResult, Prescription, WeightEntry, AllergyFlag, TimelineEntry | can(patients) | RPC | — | RPC | writes can(patientsMedicalEdit) |
| Service | any ACTIVE | RPC | RPC | RPC (soft) | writes can(settingsClinic) |
| PromoCode | can(billing) | RPC | RPC | RPC | redemption inside booking/order RPC |
| PromoRedemption | can(billing) | RPC | — | RPC (undo) | unique constraints stay |
| Appointment | can(bookings/schedule) | RPC | RPC | RPC (undo-create) | groomer-own-grooming rule in RPC |
| WaitingEntry | can(checkin) | RPC | RPC | RPC | queue RPCs |
| WaitlistEntry | can(bookings) | RPC | RPC | RPC | |
| StaffAvailability | can(schedule) | RPC | RPC | RPC | own vs others capability in RPC |
| RecurringRule | can(bookings) | RPC | RPC | RPC | |
| Invoice | can(billing) | RPC | RPC (pay) | RPC (undo-Done) | |
| Reminder | can(reminders) | RPC | RPC | RPC | generate RPC |
| TriageCase | can(triageConfirm) | RPC | RPC | RPC (undo) | Staff sees nothing |
| Thread, ThreadMessage | can(inbox) + oversight | RPC | RPC | RPC (undo) | |
| Product, ProductBatch | can(inventoryManage) | RPC | RPC | RPC | sign-off can(inventorySignoff) |
| Supplier, SupplierProduct | can(inventoryManage) | RPC | RPC | RPC (soft) | |
| PurchaseOrder, PurchaseOrderLine | can(inventoryManage) | RPC | RPC | RPC | receive = stock txn |
| Order, OrderLine | can(ordersAdvance) | RPC | RPC | RPC (undo unpaid) | cancel/refund can(ordersCancelRefund) |
| Refund | can(billing) | RPC | — | RPC (undo) | |
| DayClose | can(billing) | RPC | RPC | RPC | |
| Announcement | any ACTIVE | RPC | RPC | RPC | channel/audience fields stay |
| ClinicNotification | recipient/role/oversight policy | RPC (emit) | own read-state | RPC (retract) | |
| MessageTemplate | can(reminders) | RPC | RPC | RPC | `{{petName}}` validation in RPC |
| LeaveRequest | own or can(teamManage) | RPC (own) | RPC (decide) | RPC (withdraw) | |
| Feedback | can(auditLog)/admin oversight | — (customer app later) | — | — | |
| Branch | any ACTIVE | RPC | RPC | RPC | writes can(settingsClinic) |
| ClinicSettings | any ACTIVE | — | RPC | — | singleton |
| AuditEntry | can(auditLog) | RPC only | — | — | insert-only |

Identity mapping problem to solve in Phase 2: existing rows reference
`User.id` (cuid text) — appointments' staff, audit actor, notification
recipient, availability owner, leave member. `profiles` gets
`legacy_user_id text unique` pointing at `User.id`, and RPCs translate
`auth.uid()` → profile → legacy id, so **no existing foreign keys change**.
After cutover + a soak period, a later cleanup migration can re-key to
uuids — or never; the mapping column is harmless to keep.

## 5. Auth, invite, Super Admin design

- **Sign-in:** `supabase.auth.signInWithPassword({ email, password,
  options: { captchaToken } })`. Turnstile widget stays; secret key moves
  to Supabase Auth captcha settings (Lester pastes it in the dashboard —
  never in chat). Failed-login friendly errors already handled in the
  frontend mapper; adapt messages to Auth error codes.
- **Existing accounts:** bcrypt hashes in `User.passwordHash` are
  technically importable into `auth.users.encrypted_password`, but doing
  raw writes into the auth schema is fragile. Cleaner: create Auth users
  for Joanne/Doctor/Staff/Ana + Super Admin and have each person set a
  password via invite/recovery link once (4–5 people, one-time). Demo
  seed passwords in Render env stop mattering at cutover.
- **Super Admin:** created once via Edge Function / dashboard with
  `profiles` row SUPER_ADMIN + ACTIVE; partial unique index prevents a
  second. The pending Render env-var activation becomes moot if cutover
  happens first — decide order with Lester (recommend: still activate on
  NestJS now so the live system is complete during the rewrite).
- **Sessions:** Supabase Auth cookies via `@supabase/ssr` in Next.js
  server components/actions; middleware refreshes session; no-cookie →
  `/login` preserved.
- **Deactivation:** profile status DEACTIVATED → `current_role()` returns
  null → every policy denies; plus Auth admin ban via Edge Function to
  kill refresh. Same effect as today's session revocation.

## 6. Frontend swap plan

The seam already exists: `lib/actions.ts` → `lib/api-actions.ts`
(103 actions) + `lib/remote.ts` hydration + `lib/session.ts`.

1. Add `lib/supabase-actions.ts` implementing the same action signatures
   with supabase-js (PostgREST + RPC), and `lib/supabase-remote.ts`
   hydrating from `bootstrap()` RPC into the same store shape.
2. Switch by env flag `CAREPAWS_BACKEND=nest|supabase` so both paths ship
   in one build; flip in Vercel env = cutover, flip back = rollback.
3. Login/accept-invite pages swap to Supabase Auth; Turnstile widget
   unchanged; exact-HTML UI untouched.
4. Seed mode (tests) unchanged.
5. After soak: delete NestJS client path, retire Render, archive
   `backend/` (keep in repo history for the thesis record).

## 7. Foundation proof (this phase, local only)

`supabase/migrations/20261230000000_foundation_profiles_rls.sql`:

- `access_role` / `clinical_role` / `profile_status` enums
- `profiles` table (uuid → `auth.users`) with **partial unique indexes**
  enforcing exactly-one Admin and at-most-one Super Admin in the DB
- `permission_overrides` table (DOCTOR/STAFF_GROOMER only)
- `current_profile()` / `current_role()` / `is_super_admin()` /
  `is_admin_or_super()` helpers (SECURITY DEFINER, pinned search_path)
- `can(capability)` — full 28-cell matrix + override consultation,
  deny-by-default, Super Admin bypass, Admin fixed
- RLS enabled, anon revoked, narrow grants, team-directory select policy,
  own-profile update policy; no insert/delete policies

Validated locally by parsing with pglast (PostgreSQL grammar): **24
statements, parse OK**. Not applied anywhere. Note: the migration
assumes a fresh `profiles`; Phase 2 adds `legacy_user_id` and the
existing-table RLS enablement as separate additive migrations.

## 8. Test strategy

The 313 NestJS tests are the parity spec. Replacement layers:

1. **SQL/RLS harness** (pgTAP or plain SQL asserts run against a local
   Postgres / Supabase branch): for each role × capability, assert
   select/insert/update/delete allowed or denied per §4 matrix; anon
   denied everywhere; exactly-one indexes reject second Admin/SA;
   `can()` truth table vs `lib/access.ts` (generate cases from the TS
   matrix so they can't drift).
2. **RPC behavior tests:** port the critical NestJS specs as SQL/TS
   integration tests against a disposable Supabase branch — booking
   conflict, queue Done invoice + undo, promo race (parallel claims,
   exactly one wins), counters exactly-once, invite cannot grant Admin,
   SA protection, notification dedupe/retract.
3. **Frontend:** existing 386 Vitest stay; add supabase-actions contract
   tests with mocked client; seed mode untouched.
4. **Parity checklist:** every NestJS endpoint → RPC/policy row in a
   tracking table; cutover blocked until every row is green.
5. **Security re-audit:** rerun `docs/SECURITY-AUDIT.md` 14-point
   checklist against the Supabase build (IDOR via PostgREST filters,
   price editing via direct insert attempts, anon key abuse, RPC
   parameter fuzzing) before cutover.

## 9. Phases and effort

Estimates are focused build sessions, not calendar promises.

| Phase | Work | Est. |
|---|---|---|
| 1 | This plan + foundation migration | done |
| 2 | Identity: profiles+legacy mapping, Auth config (Turnstile captcha), invite Edge Function, account provisioning, RLS enablement on existing tables (additive, NestJS unaffected), `can()` live | **built + proven locally 2026-12-29 (137/137 RLS proof tests, PGlite); applied live 2026-12-29, NestJS verified unaffected — see docs/supabase-pure-phase2-preapply.md** |
| 3 | Read path: `bootstrap()` RPC + policies for all selects; frontend supabase-remote behind flag; compare hydration vs NestJS | **built + proven locally 2026-12-29 (69/69 bootstrap proof tests, PGlite; frontend adapter behind `CAREPAWS_BACKEND` flag, default nest); APPLIED LIVE 2026-12-29 at Lester approval: bootstrap/pet_record/thread_detail/staff_availability present, anon execute false / authenticated true, counts unchanged, NestJS health 200 — see docs/supabase-pure-phase3-preapply.md** |
| 4 | Write path RPCs: appointments/queue, commerce/promo, triage/inbox, clients/pets/medical, comms/admin/settings — with audit + notifications | **COMPLETE locally 2026-12-29: Slice A appointments (23 RPCs, 207/207 PGlite), Slice B clinical/comms (45 RPCs, 234/234), Slice C commerce/admin (54 RPCs: orders/promo/inventory/PO/suppliers/services/billing/prefs/settings/team+invite/permissions/leave/branches/CSV gate, 379/379) — 122 RPCs, 820 assertions, Phase 2/3 regressions green, all 121 api-actions mapped behind `CAREPAWS_BACKEND` flag default nest, Vitest 411/411 + tsc/lint/build clean; **applied live 2026-12-30** (4a→4b→4c, recorded in supabase_pure_migrations, anon denied, counts unchanged, NestJS verified unaffected, flag still unset — see docs/supabase-pure-phase4-preapply.md)** |
| 5 | Frontend action swap complete behind flag; login/invite swap; full test parity + security re-audit | **BUILT + PROVEN LOCALLY 2026-12-30; Phase 5 migration APPLIED LIVE 2026-12-30 at Lester approval (rate limiting + prefs-to-profiles + bootstrap profiles-primary; recorded as 8th row in supabase_pure_migrations, anon denied, counts unchanged, NestJS health/services/login verified, flag still unset). Frontend/Auth/Edge/provisioning not deployed yet: Supabase Auth login/refresh/sign-out/change-password/accept-invite behind flag (default nest), invite Edge Function complete (teamManage gate, ADMIN/SUPER_ADMIN refused all spellings, dual-record invite, resend/revoke/deactivate-ban, orphan rollback), provisioning script dry-run-default (Super Admin superadmin@example.com, Lester sets same Render password via local env or link — never chat), 14-point security re-audit in docs/SECURITY-AUDIT.md, RPC rate limiting (19 creation @30/min, 3 auth-adjacent @10/min; failed attempts not counted — documented residual), promo race truly proven parallel on real Postgres 14/14, deleteAnnouncement cold-store fixed, prefs migrated to profiles. See docs/supabase-pure-phase6-cutover.md** |
| 6 | Cutover (flip flag), soak, retire Render, docs/thesis update | checklist ready: docs/supabase-pure-phase6-cutover.md; Lester manual steps: Auth settings (sign-ups off, Turnstile secret, require-current-password), Edge Function deploy, provisioning, Vercel env, flag flip, soak, rollback = unset flag |

## 10. Risks

1. **RLS mistake = data leak or lockout.** Mitigation: deny-by-default,
   matrix-generated tests, security re-audit gate before cutover,
   NestJS rollback one env flip away.
2. **Enabling RLS while NestJS live:** safe only because Prisma's role
   bypasses RLS. Must verify the exact Render DB role has BYPASSRLS /
   table ownership before applying, and never add FORCE RLS in transition.
3. **Auth behavior differences:** lockout/rate-limit semantics, session
   lifetime, error messages — small UX changes; document for the panel.
4. **Password migration:** one-time password set per person (§5); demo
   accounts need coordination so nobody is locked out mid-demo.
5. **Thesis narrative:** stack story changes from "NestJS + Supabase
   Postgres" (chosen Dec 22) to "Supabase Auth + RLS + Edge Functions".
   Lester/team should align the manuscript + defense answers.
6. **Free-tier pause** remains possible; keep-warm ping can target the
   Supabase REST health endpoint instead of Render.
7. **PascalCase quoted tables** in PostgREST: workable but ugly URLs;
   the `bootstrap()` RPC hides most of it. Renaming tables is explicitly
   out of scope (would break NestJS rollback).

## 11. Decisions for Lester

1. ✅ Same database/project (Tokyo) — decided.
2. Activate Super Admin on NestJS now (Render env vars) while the rewrite
   proceeds, or wait and create it directly in Supabase Auth? (Recommend:
   now — live system complete during transition.)
3. Vercel region move to Singapore (`sin1`) as part of cutover for extra
   speed? (Recommend yes; independent of this rewrite.)
4. Password reset for the 4–5 existing accounts at cutover — okay, or
   attempt bcrypt hash import? (Recommend reset links.)
5. Keep `backend/` NestJS code in the repo after retirement for the
   thesis record? (Recommend yes, archived.)
