# CarePaws backend (NestJS API)

Phase 1: auth + staff + services catalog (read-only; booking snapshots
derived server-side) + appointments full lifecycle (booking
create/reschedule/undo, check-in/queue, waitlist, recurring, availability)
+ patients/clients (register/undo, patient record aggregate, visit notes,
reminders) + triage (verdict/override/escalate/undo, agreement) and inbox
threads (reply/delete/restore, assign/unassign/restore) + commerce
(products/batches/suppliers, purchase orders, orders with pickup-code
handoff and admin-only cancel/refund, billing invoices/refunds/day close)
+ comms/admin (announcements, notifications + prefs, message templates,
team invite/clinical role, roles-editor permission overrides enforced
live by the capability guard, leave decisions, audit-log read,
feedback, branches, clinic settings, change password).
Plan and security
rules: [`../docs/backend-phase-1-plan.md`](../docs/backend-phase-1-plan.md).

Stack: NestJS 11 · Prisma 6 · Supabase Postgres · bcrypt + JWT
(access 15 min, rotating refresh tokens with reuse detection).

## Setup

```bash
cd backend
npm install
cp .env.example .env   # fill in real values locally; never commit .env
```

Required env: `DATABASE_URL` + `DIRECT_URL` (Supabase), `JWT_SECRET`
(32+ chars, `openssl rand -base64 48`), `SEED_*_PASSWORD` for seeding.
Secrets go in `.env` / secure credential entry only — never in chat or git.

Login bot check (Cloudflare Turnstile): set `TURNSTILE_SECRET_KEY` here
(Render) and `NEXT_PUBLIC_TURNSTILE_SITE_KEY` on the frontend (Vercel).
Until the secret is set, `POST /auth/login` skips verification and logs
a startup warning; once set, a missing/invalid token is rejected before
the password check. Accept-invite has no captcha (the one-time link is
the credential).

## Database (once Lester provides the Supabase project)

```bash
npx prisma migrate dev --name phase1_core
npm run seed        # exactly one admin (Joanne) + doctor + staff/groomer,
                    # invited groomer (Ana), services/promos, and the full
                    # demo dataset mirroring every frontend screen
```

The demo dataset (`prisma/demo-seed.ts` + generated `prisma/demo-data.ts`)
mirrors the `lib/data.ts` seed collections so all frontend screens display
populated database data. It is idempotent (stable ids, upserts; re-seed
refreshes only demo dates relative to Asia/Manila today, never content or
status edits), so it is safe in the Render start command on every deploy.
Ana Reyes is seeded INVITED with an unusable password hash — resend her
invite from the Team screen to activate her login.

## Run

```bash
npm run build && npm start     # http://localhost:3001/api/v1
# or, for development:
npm run start:dev
```

## Verify (no live DB needed)

```bash
npm test                                   # Jest, mocked Prisma
npm run build                              # tsc clean
DATABASE_URL=postgresql://u:p@localhost:5432/db \
DIRECT_URL=postgresql://u:p@localhost:5432/db \
  npx prisma validate
```

## Endpoints (`/api/v1`)

| Method | Path | Who |
|---|---|---|
| POST | `/auth/login` | public, rate-limited 10/min/IP |
| POST | `/auth/accept-invite` | public, rate-limited 10/min/IP; one-time invite token + password → ACTIVE + session |
| POST | `/auth/refresh` | public; rotates, reuse revokes the family |
| POST | `/auth/logout` | authenticated; optional `{ refreshToken }` |
| POST | `/auth/change-password` | authenticated; verifies current, revokes all sessions |
| GET | `/auth/me` | authenticated |
| GET | `/pets`, `/pets/:id` | authenticated |
| GET | `/pets/:id/record` | authenticated; full aggregate (owner, visits, vaccinations, labs, prescriptions, weight, allergies, timeline, reminders) |
| POST | `/pets/:id/visit-notes` | Admin/Doctor only (patientsMedicalEdit) |
| PATCH/DELETE | `/pets/:id/visit-notes/:noteId` | Admin/Doctor only; delete returns snapshot |
| GET | `/clients`, `/clients/:id` | authenticated (clients capability, all roles) |
| POST | `/clients` | authenticated; duplicate phone (digits) rejected, optional first pet |
| POST | `/clients/:id/undo-register` | authenticated; refused once pets have appointments |
| GET/POST | `/reminders` | authenticated; `sendNow` sends instantly (in-app state) |
| POST | `/reminders/:id/send` · `/reopen`, DELETE `/reminders/:id`, POST `/reminders/restore` | authenticated |
| GET | `/services` | authenticated; active catalog in sort order, peso + centavos + derived kind; read-only |
| GET | `/appointments`, `/appointments/:id` | authenticated |
| POST | `/appointments` | authenticated; creates REQUEST_PENDING, overlap-checked; name/kind/duration/price derived from the catalog `serviceId` (client-sent values rejected) |
| POST | `/appointments/:id/confirm` · `/decline` · `/undo-decision` | Admin/Doctor any; Staff & Groomer own grooming only |
| POST | `/appointments/:id/reschedule` · `/undo-reschedule` | same decision rights; request-pending only |
| POST | `/appointments/:id/check-in` · `/undo-check-in` | authenticated (checkin capability, all roles) |
| GET | `/appointments/queue` | authenticated |
| POST | `/appointments/queue/:entryId/advance` · `/undo-advance` | authenticated; Done auto-creates invoice |
| GET/POST | `/appointments/waitlist` | authenticated; notify is in-app state only |
| POST | `/appointments/waitlist/:id/notify` · `/unnotify`, DELETE `/waitlist/:id`, POST `/waitlist/restore` | authenticated |
| GET | `/appointments/recurring-rules` | authenticated |
| POST | `/appointments/recurring-rules/:id/pause` · `/resume` | Staff & Groomer grooming schedules only |
| GET | `/staff` | teamView capability (all roles; override-aware) |
| GET | `/staff/:id/availability` | authenticated |
| PUT | `/staff/:id/availability`, POST `/staff/:id/availability/restore` | own hours: Doctor/Staff; others': Admin only |
| POST | `/staff/:id/deactivate` · `/reactivate` | Admin only; admin cannot be deactivated |
| GET | `/triage` (`?reviewStatus=NEW\|REVIEWED`), `/triage/:id`, `/triage/agreement` | Admin/Doctor only; queue sorted unreviewed-by-urgency then reviewed newest |
| POST | `/triage/:id/verdict` · `/override-urgency` · `/escalate` · `/undo-verdict` | Admin/Doctor only; one review per case, undo restores urgency + removes escalation booking |
| GET | `/inbox`, `/inbox/:id` | authenticated (inbox capability, all roles, no assignee scoping) |
| GET | `/inbox/assigned/:staffId` | Admin only |
| POST | `/inbox/:id/replies`, DELETE `/inbox/:id/replies/:messageId`, POST `/inbox/:id/replies/restore` | authenticated; author derived from caller's clinical role |
| POST | `/inbox/:id/assign` · `/unassign` · `/restore-assignment` | authenticated; assignee must be active clinical staff |
| GET | `/products`, `/products/:id`, `/products/batches` | authenticated (inventoryManage, all roles); low-stock/out-of-stock + batch expiry derived |
| POST | `/products`, PATCH/DELETE `/products/:id`, POST `/products/:id/adjust-stock` | authenticated; optional expiry creates first batch; delete refused while on orders |
| POST | `/products/:id/sign-off` · `/undo-sign-off` | Admin/Doctor only; signer must be a vet |
| GET | `/suppliers`, `/suppliers/:id` | authenticated; read-only (no frontend writes) |
| GET/POST | `/purchase-orders`, GET `/purchase-orders/:id`, POST `/purchase-orders/restore` | authenticated; create starts DRAFT |
| POST | `/purchase-orders/:id/send` · `/unsend` · `/mark-received` · `/unmark-received`, DELETE `/purchase-orders/:id` | authenticated; receipt adds stock, un-receipt subtracts (floor 0), delete draft-only |
| GET | `/orders`, `/orders/:id` | authenticated (ordersAdvance, all roles) |
| POST | `/orders/:id/advance` · `/step-back` · `/verify-pickup` · `/undo-pickup` | authenticated; stock deducts at pickup, restocks on undo |
| POST | `/orders/:id/cancel` · `/undo-cancel` | **Admin only**; refund posted, picked-up orders restock |
| GET | `/billing/invoices`, `/billing/invoices/:id`, `/billing/refunds`, `/billing/summary`, `/billing/day-close` | Admin/Doctor only (billing) |
| GET | `/billing/promo-codes` | Admin/Doctor only (billing); active codes, display/copy only — no redemption |
| POST | `/billing/invoices/:id/mark-paid` · `/unmark-paid` | Admin/Doctor only |
| POST | `/billing/day-close/close` · `/reopen` | Admin/Doctor only; marker + derived totals, locks nothing |
| GET/POST | `/announcements`, GET `/announcements/:id`, POST `/announcements/restore` | announcements capability (all roles, full composer) |
| POST | `/announcements/:id/schedule` · `/unschedule` · `/send` · `/undo-send`, DELETE `/announcements/:id` | all roles; sent cannot delete, send is in-app state |
| GET | `/notifications`, `/notifications/unread-count` | recipient/role/actor-scoped visibility + own prefs filter, newest first; rows are generated by backend mutations (see below) |
| POST | `/notifications/:id/read` · `/:id/unread`, `/notifications/mark-all-read`, `/notifications/restore-unread` | visible-to-role only |
| GET/PATCH | `/notifications/prefs`, POST `/notifications/prefs/reset` · `/prefs/restore` | own per-user prefs (settingsSelf) |
| GET/POST | `/message-templates`, PATCH/DELETE `/message-templates/:id`, POST `/message-templates/restore` | reminders capability (all roles); `{{petName}}` required, `{ok:false}` contract |
| POST | `/admin/staff/invite`, `/admin/staff/:id/resend-invite`, `/admin/staff/:id/revoke-invite` | Admin only (teamManage); Doctor/Staff & Groomer only, never admin; groomer direct via `clinicalRole: 'groomer'`; invite/resend return the one-time accept token once |
| PATCH | `/admin/staff/:id/clinical-role` | Admin only; single admin target refused |
| GET/PUT | `/admin/permissions` | Admin only (rolesEditor); editable cells only, last-holder guard, returns previous for undo |
| GET | `/admin/leave-requests` | Admin only; pending first |
| POST | `/admin/leave-requests/:id/decide` · `/restore` | Admin only; no create action in frontend |
| GET | `/admin/audit-log?limit&offset&actorId&action&target` | Admin only (auditLog); newest first, paginated |
| GET | `/admin/feedback` | analytics capability; list + summary |
| GET | `/admin/branches` | authenticated |
| PATCH | `/admin/branches/:id`, POST `/admin/branches/:id/restore` | Admin only (settingsClinic) |
| GET | `/admin/settings` | authenticated; clinic + booking + legacy notification toggles |
| PATCH | `/admin/settings/clinic` · `/settings/booking` · `/settings/notifications` | Admin only (settingsClinic) |
| GET/PATCH | `/admin/settings/profile` | own profile only (settingsSelf) |

No cancel/no-show/complete endpoint exists — the frontend lifecycle has
none (decline is the cancel path; queue Done completes a visit).
Vaccinations, labs, prescriptions, weight history, allergy flags and
timeline are model + record-aggregate read only: the frontend has no
write actions for them (the vaccination write path is "Send reminder").
Reminder "sent" is in-app state until real SMS/push lands.
Triage AI output is a suggestion only — the recorded verdict is the
authority; triage endpoints deny Staff & Groomer server-side. Inbox
assignment is a work-routing label, not an access boundary (frontend
parity); reply authorship is derived from the caller's clinical role,
with the admin replying as the clinic-team voice (VET_ASSISTANT) while
`authorUserId` records the actual account.
Services catalog: `Service.priceCentavos` is integer centavos; booking
create and triage escalation snapshot name/kind/duration/price from the
active catalog row, rejecting unknown/inactive services and any price
that is not a whole number of pesos (never rounded — `Appointment.price`
and invoice amounts stay whole pesos). Promo codes are display/copy
only; redemption is not implemented.
Commerce money: new tables store integer centavos (`*Centavos` fields);
requests take peso amounts (validated centavo-exact, max 2 decimals) and
responses carry both the frontend peso field (`price`, `unitPrice`,
`amount`, `total`) and the explicit centavo integer — totals/refunds are
computed on centavos, never floats. `Invoice.amount` /
`Appointment.price` remain whole pesos from earlier modules; billing
adds `amountCentavos` alongside. Stock deducts only at order pickup
(floored at 0, unknown products skipped/reported); undo-pickup and
picked-up cancel restock full quantities (frontend asymmetry kept).
Multi-row changes (pickup, cancel, PO receipt, day close) run in one
Prisma transaction with their audit entry. Invoice `effectiveStatus`
derives OVERDUE at read time past `dueAt`; batch expiry derives against
the real Asia/Manila today. Day close is a reconciliation marker that
locks nothing, exactly as in the frontend.

Permission overrides (roles editor) enforce live: the capability guard
and capability-aware service asserts read the ClinicSettings singleton on
every guarded request, applying frontend `can()` semantics — admin row
fixed, locked cells (admin-only / vet-only) ignore stored overrides.
Guarded capabilities wired so far: triageConfirm/triageOverride,
billing, inventorySignoff, ordersCancelRefund, patientsMedicalEdit,
teamView/teamManage, announcements, notifications, reminders
(templates), settingsSelf/settingsClinic, rolesEditor, auditLog,
analytics. Invite accept flow: inviting (or resending) mints a
one-time token — 32 random bytes, only its SHA-256 hash stored
(`User.inviteTokenHash`, migration `20261223020000_invite_tokens`),
7-day expiry — and returns the plaintext once for the admin to share
as an `/accept-invite?token=…` link. **No email is sent** (there is
no mail infrastructure); the Team screen shows the copyable link
once and says so. Resend rotates the token (old link dies), revoke
deletes the pending row, and `POST /auth/accept-invite` (public,
throttled) sets the password (bcrypt 12), flips INVITED → ACTIVE,
clears the token and auto-logs in; unknown/expired/reused tokens all
get one generic error. Invited accounts keep an unusable random
password, login answers them with the generic credential error, and
reactivate/deactivate refuse pending invites.
Notification generation (slice C): backend mutations create
`ClinicNotification` rows through `NotificationsService.emit`
(`CommsModule` is `@Global`, AuditModule-style). Each row carries
`actorId`, optional `recipientUserId` / `recipientRole`, `sourceRef`
("<entity>:<id>"), `event`, and a unique `dedupeKey` emit upserts on
(repeat emit = no-op, read state preserved); undo paths `retract`
(delete) the row so re-doing the action emits it fresh. Dedupe keys
are "<kind>:<event>:<entityId>" plus a discriminator only where a
repeat is a new event no undo retracts (reschedule target time, team
status flips). Transactional mutations pass their tx client (errors
propagate, rollback together); others emit after mutation + audit
via `emitSafe` (log-and-swallow). Visibility: admin sees all
(including own actions — oversight); `recipientUserId` = that user
+ admin; `recipientRole` = that role + admin (grooming bookings
reach Staff & Groomer); else the legacy kind table (doctor booking
+ urgent triage + inbox + clinical reminders; staff inbox + order +
inventory + grooming reminders; announcements all; team admin);
non-admin actors never see their own echo unless they are the
recipient. `read` is the shared frontend flag; kind prefs are
per-user and filter at read. Legacy clinic toggles gate generation:
`notifBookingRequests` (booking needs-decision), `notifTriageAlerts`
(triage rows), `notifPickupReady` (order ready); no settings row =
all on. Wired events: booking request/confirmed/declined/
rescheduled + undos; triage verdict/override/escalate + undo
(awaiting-review re-emitted when urgent); order preparing/ready/
picked-up/cancelled/restored + step-back/undo retracts; low/out
stock on level crossing only (adjust/update/add, pickup deduct,
restocks, PO receive/unreceive); invite pending (retracted on
revoke/accept), clinical-role, deactivate/reactivate, leave
decision (to the requester) / pending (to admin); announcement
sent; reminder sent (scoped by type); inbox thread assigned (to
the assignee; staff replies notify nobody). No trigger exists yet
for triage-case creation, order creation/payment, inbound owner
messages, leave-request creation, or reminder due dates (no
scheduler) — those seed-style rows are not generated until the
endpoints/scheduler exist.

The frontend still runs in seed mode until module parity (module 7,
the frontend swap, needs the live database); do not deploy publicly
before real auth is verified against the live database.
