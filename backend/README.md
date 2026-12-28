# CarePaws backend (NestJS API)

Phase 1 + missing-creation-features Slices A+B+C: auth + staff +
services/suppliers catalog CRUD (admin-only; booking snapshots derived
server-side from the live catalog) + appointments full lifecycle (staff
booking create/delete-undo, promo redemption, reschedule/undo,
check-in/queue, waitlist, recurring create/delete, no-show/undo,
availability, client counters) + patients/clients (register/edit/undo,
patient record aggregate, visit notes, medical-record creation —
vaccinations/labs/prescriptions/weight/allergy/timeline — reminders +
due-date generation) + triage (case creation/delete-undo,
verdict/override/escalate/undo, agreement) and inbox threads
(create/delete-undo, reply/delete/restore, assign/unassign/restore) +
commerce (products/batches/suppliers, purchase orders, order
create/payment/delete-undo with promo redemption, pickup-code handoff
and admin-only cancel/refund, billing invoices/refunds/day close) +
comms/admin (announcements with channel + awaiting-pickup audience,
notifications + prefs, message templates, team invite/clinical role,
roles-editor permission overrides enforced live by the capability
guard, own leave/shift-swap creation + decisions, audit-log read,
feedback, branches, clinic settings, own profile incl. appearance
sync, change password). Remaining disabled: SMS/email/push delivery
(announcement channel is recorded state only) and product photo
upload.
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

Super admin (optional): set `SUPER_ADMIN_EMAIL` + `SUPER_ADMIN_PASSWORD`
(≥12 chars; `SUPER_ADMIN_NAME` optional, default "Super Admin") in the
Render dashboard / `.env` to seed the single `SUPER_ADMIN` account. It
holds every capability (incl. `availabilityOwn`), passes any `@Roles`
list, sees all notifications (incl. `recipientRole: ADMIN` rows), and is
the only actor who may deactivate/reactivate or change the clinical
role of the single admin. It is created **only** by this env-gated seed
— invites refuse `admin`/`superAdmin` on every spelling, and nobody
(including the super admin) can deactivate/reactivate it or change its
clinical role. Exactly one admin still exists; there is never more than
one super admin. Leave both vars blank to skip; exactly one set, a weak
password, an email already owned by another account, or a different
existing super admin logs an error and skips without failing the deploy.
Re-seeding with the same email resets its password to the env value.

Login bot check (Cloudflare Turnstile): set `TURNSTILE_SECRET_KEY` here
(Render) and `NEXT_PUBLIC_TURNSTILE_SITE_KEY` on the frontend (Vercel).
Until the secret is set, `POST /auth/login` skips verification and logs
a startup warning; once set, a missing/invalid token is rejected before
the password check. Accept-invite has no captcha (the one-time link is
the credential).

## Database (once Lester provides the Supabase project)

```bash
npx prisma migrate dev --name phase1_core
npm run seed        # exactly one admin (Joanne) + optional env super admin
                    # + doctor + staff/groomer,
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
| POST | `/clients` | authenticated, throttled 30/min; duplicate phone (digits) rejected, optional first pet |
| PATCH | `/clients/:id` | clients capability; name/phone/email/address, digits phone uniqueness excluding self, pet owner snapshots move with the edit, audited |
| POST | `/clients/:id/undo-register` | authenticated; refused once pets have appointments |
| GET/POST | `/reminders` | authenticated; `sendNow` sends instantly (in-app state) |
| POST | `/reminders/generate` | authenticated; generates due-date reminders from vaccination/visit data (deduped) |
| POST/DELETE | `/pets/:id/vaccinations` · `/lab-results` · `/prescriptions` · `/weight-entries` · `/allergy-flags` · `/timeline-entries` (+ `/:recordId`) | Admin/Doctor only (patientsMedicalEdit); create + delete-undo per record kind |
| POST | `/reminders/:id/send` · `/reopen`, DELETE `/reminders/:id`, POST `/reminders/restore` | authenticated |
| GET | `/services` | authenticated; catalog in sort order, peso + centavos + derived kind; non-admin sees active only, admin also sees inactive |
| POST | `/services`, PATCH/DELETE `/services/:id` | **Admin only** (locked `settingsClinic`); create throttled 30/min, ids minted `sv-<hex>` (never `sv1`–`sv7`), price whole pesos 0–₱100,000, duration 5–480 min, duplicate names rejected; DELETE soft-deactivates, PATCH `active:true` reactivates |
| GET | `/appointments`, `/appointments/:id` | authenticated |
| POST | `/appointments` | authenticated, throttled 30/min; creates REQUEST_PENDING, overlap-checked; name/kind/duration/price derived from the catalog `serviceId` (client-sent values rejected); optional `promoCode` redeemed server-side (see Promo below) |
| DELETE | `/appointments/:id` | authenticated; undo-of-create for pending requests, releases any promo use |
| POST | `/appointments/:id/no-show` · `/undo-no-show` | decision rights as confirm/decline; client no-show counter moves with it |
| POST | `/appointments/:id/confirm` · `/decline` · `/undo-decision` | Admin/Doctor any; Staff & Groomer own grooming only |
| POST | `/appointments/:id/reschedule` · `/undo-reschedule` | same decision rights; request-pending only |
| POST | `/appointments/:id/check-in` · `/undo-check-in` | authenticated (checkin capability, all roles) |
| GET | `/appointments/queue` | authenticated |
| POST | `/appointments/queue/:entryId/advance` · `/undo-advance` | authenticated; Done auto-creates invoice |
| GET/POST | `/appointments/waitlist` | authenticated; notify is in-app state only |
| POST | `/appointments/waitlist/:id/notify` · `/unnotify`, DELETE `/waitlist/:id`, POST `/waitlist/restore` | authenticated |
| GET | `/appointments/recurring-rules` | authenticated |
| POST | `/appointments/recurring-rules`, DELETE `/appointments/recurring-rules/:id` | authenticated, create throttled 30/min; Staff & Groomer grooming schedules only; inactive services refused |
| POST | `/appointments/recurring-rules/:id/pause` · `/resume` | Staff & Groomer grooming schedules only |
| GET | `/staff` | teamView capability (all roles; override-aware) |
| GET | `/staff/:id/availability` | authenticated |
| PUT | `/staff/:id/availability`, POST `/staff/:id/availability/restore` | own hours: Doctor/Staff; others': Admin only; Super Admin edits anyone's, nobody else edits the Super Admin's |
| POST | `/staff/:id/deactivate` · `/reactivate` | Admin/Super Admin (teamManage); Super Admin target always refused; Admin target only by Super Admin |
| GET | `/triage` (`?reviewStatus=NEW\|REVIEWED`), `/triage/:id`, `/triage/agreement` | Admin/Doctor only; queue sorted unreviewed-by-urgency then reviewed newest |
| POST | `/triage`, DELETE `/triage/:id` | Admin/Doctor only, create throttled 30/min; staff-entered case, delete is undo-of-create |
| POST | `/triage/:id/verdict` · `/override-urgency` · `/escalate` · `/undo-verdict` | Admin/Doctor only; one review per case, undo restores urgency + removes escalation booking |
| GET | `/inbox`, `/inbox/:id` | authenticated (inbox capability, all roles, no assignee scoping) |
| POST | `/inbox`, DELETE `/inbox/:id` | authenticated, create throttled 30/min; new thread for a client/pet, delete is undo-of-create |
| GET | `/inbox/assigned/:staffId` | Admin/Super Admin only |
| POST | `/inbox/:id/replies`, DELETE `/inbox/:id/replies/:messageId`, POST `/inbox/:id/replies/restore` | authenticated; author derived from caller's clinical role |
| POST | `/inbox/:id/assign` · `/unassign` · `/restore-assignment` | authenticated; assignee must be active clinical staff |
| GET | `/products`, `/products/:id`, `/products/batches` | authenticated (inventoryManage, all roles); low-stock/out-of-stock + batch expiry derived |
| POST | `/products`, PATCH/DELETE `/products/:id`, POST `/products/:id/adjust-stock` | authenticated; optional expiry creates first batch; delete refused while on orders |
| POST | `/products/:id/sign-off` · `/undo-sign-off` | Admin/Doctor only; signer must be a vet |
| GET | `/suppliers`, `/suppliers/:id` | authenticated (inventoryManage, all roles) |
| POST | `/suppliers`, PATCH/DELETE `/suppliers/:id` | **Admin only** (locked `settingsClinic`); create throttled 30/min, optional `productIds` links (validated, replace-on-edit), DELETE soft-deactivates — deactivated suppliers take no new/restored POs |
| GET/POST | `/purchase-orders`, GET `/purchase-orders/:id`, POST `/purchase-orders/restore` | authenticated; create starts DRAFT |
| POST | `/purchase-orders/:id/send` · `/unsend` · `/mark-received` · `/unmark-received`, DELETE `/purchase-orders/:id` | authenticated; receipt adds stock, un-receipt subtracts (floor 0), delete draft-only |
| GET | `/orders`, `/orders/:id` | authenticated (ordersAdvance, all roles) |
| POST | `/orders` | authenticated, throttled 30/min; lines priced from inventory, optional client, optional `promoCode` redeemed server-side; stored payable `totalCentavos` |
| POST | `/orders/:id/record-payment` · `/unrecord-payment`, DELETE `/orders/:id` | authenticated; payment records the payable total; delete is undo-of-create for unpaid orders and releases any promo use |
| POST | `/orders/:id/advance` · `/step-back` · `/verify-pickup` · `/undo-pickup` | authenticated; stock deducts at pickup, restocks on undo |
| POST | `/orders/:id/cancel` · `/undo-cancel` | **Admin only**; refund posted, picked-up orders restock |
| GET | `/billing/invoices`, `/billing/invoices/:id`, `/billing/refunds`, `/billing/summary`, `/billing/day-close` | Admin/Doctor only (billing) |
| GET | `/billing/promo-codes` | Admin/Doctor only (billing); active codes with discount terms (type/value/scope/once-per-pet/limit/remaining/expiry) |
| POST | `/billing/invoices/:id/mark-paid` · `/unmark-paid` | Admin/Doctor only |
| POST | `/billing/day-close/close` · `/reopen` | Admin/Doctor only; marker + derived totals, locks nothing |
| GET/POST | `/announcements`, GET `/announcements/:id`, POST `/announcements/restore` | announcements capability (all roles, full composer); create throttled 30/min; `audience` incl. `awaiting-pickup`, `channel` in-app/sms/email/push recorded state |
| GET | `/announcements/audience-count?audience=…` | announcements capability; live recipient count (awaiting-pickup = distinct clients with ready-for-pickup orders) |
| POST | `/announcements/:id/schedule` · `/unschedule` · `/send` · `/undo-send`, DELETE `/announcements/:id` | all roles; sent cannot delete; send stamps the resolved audience count; only in-app is delivered — other channels are labelled "recorded in-app; delivery provider not connected" |
| GET | `/notifications`, `/notifications/unread-count` | recipient/role/actor-scoped visibility + own prefs filter, newest first; rows are generated by backend mutations (see below) |
| POST | `/notifications/:id/read` · `/:id/unread`, `/notifications/mark-all-read`, `/notifications/restore-unread` | visible-to-role only |
| GET/PATCH | `/notifications/prefs`, POST `/notifications/prefs/reset` · `/prefs/restore` | own per-user prefs (settingsSelf) |
| GET/POST | `/message-templates`, PATCH/DELETE `/message-templates/:id`, POST `/message-templates/restore` | reminders capability (all roles); `{{petName}}` required, `{ok:false}` contract |
| POST | `/admin/staff/invite`, `/admin/staff/:id/resend-invite`, `/admin/staff/:id/revoke-invite` | Admin/Super Admin (teamManage); Doctor/Staff & Groomer only, never admin/super admin (env-seeded only); resend/revoke refuse admin/super-admin targets; groomer direct via `clinicalRole: 'groomer'`; invite/resend return the one-time accept token once |
| PATCH | `/admin/staff/:id/clinical-role` | Admin/Super Admin; super admin target always refused, admin target only by super admin |
| GET/PUT | `/admin/permissions` | Admin only (rolesEditor); editable cells only, last-holder guard, returns previous for undo |
| GET | `/admin/leave-requests` | Admin only; pending first |
| POST | `/admin/leave-requests`, DELETE `/admin/leave-requests/:id` | authenticated own leave/shift-swap creation (throttled 30/min), delete is undo-of-create |
| POST | `/admin/leave-requests/:id/decide` · `/restore` | Admin only |
| GET | `/admin/audit-log?limit&offset&actorId&action&target` | Admin only (auditLog); newest first, paginated |
| GET | `/admin/feedback` | analytics capability; list + summary |
| GET | `/admin/branches` | authenticated |
| PATCH | `/admin/branches/:id`, POST `/admin/branches/:id/restore` | Admin only (settingsClinic) |
| GET | `/admin/settings` | authenticated; clinic + booking + legacy notification toggles |
| PATCH | `/admin/settings/clinic` · `/settings/booking` · `/settings/notifications` | Admin only (settingsClinic) |
| GET/PATCH | `/admin/settings/profile` | own profile only (settingsSelf, actor id only — no client-sent user id); includes `appearance` (system/light/dark) synced across devices, appearance-only writes skip profile validation |

No appointment cancel/complete endpoint exists — decline is the cancel
path and queue Done completes a visit; no-show/undo-no-show exist
(Slice B). Vaccinations, labs, prescriptions, weight history, allergy
flags and timeline entries are creatable/deletable (Slice A,
patientsMedicalEdit). Reminder "sent" and announcement channels other
than in-app are recorded state until an SMS/email/push provider is
connected; product photo upload remains disabled.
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
and invoice amounts stay whole pesos). Catalog edits therefore apply to
new bookings only; existing bookings keep their snapshot.
Promo redemption (Slice C): `POST /appointments` and `POST /orders`
accept an optional `promoCode`; the client sends only the code and the
discount is computed server-side from the stored terms (percent or
fixed centavos, optional service scope, once-per-pet, usage limit,
expiry, active flag). A use is claimed with one conditional decrement
inside the creation transaction (race-safe against the limit; unlimited
codes keep `remainingUses = NULL`), a `PromoRedemption` row records the
discount and before/after totals (unique per appointment/order, partial
unique index for once-per-pet), and invalid/expired/used-up codes reject
the whole creation. Booking discounts floor to whole pesos; order
discounts are exact centavos with the payable total stored. Undo-delete
releases the use; paid-order cancel refunds the payable total and keeps
the use consumed. Seed codes: `PAWELCOME10` 10% once-per-pet (booking
only in practice), `GROOM15` 15% Full Grooming, `VETFREE` 100% Vet
Consultation (its "with any paid vaccination" condition is staff
discretion, not API-verified). Reseeding never resets usage counters.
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
every guarded request, applying frontend `can()` semantics — super admin
row full (every capability) and admin row fixed, overrides never apply
to either; locked cells (admin-only / vet-only) ignore stored overrides.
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
via `emitSafe` (log-and-swallow). Visibility: super admin and admin see all
(including own actions and `recipientRole: ADMIN` rows — oversight); `recipientUserId` = that user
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
the assignee; staff replies notify nobody). Creation endpoints from
Slices A+B+C emit through the same patterns where a recipient exists;
there is still no scheduler, so reminder due-date rows are generated
on demand (`POST /reminders/generate`), not by a clock.

Migrations are additive; latest: `20261227000000_order_client_payment`
(Slice A), `20261227010000_creation_slice_b`,
`20261227020000_creation_slice_c` (catalog active flags, promo terms +
`PromoRedemption`, announcement channel/awaiting-pickup, user
appearance), `20261229000000_super_admin` (`AccessRole` += `SUPER_ADMIN`). The frontend runs against this API (module 7 swap done);
seed mode remains for tests/demo.
