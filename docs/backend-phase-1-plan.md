# CarePaws backend — Phase 1 plan (thin slice)

Decided 2026-12-22 by Lester (Senior Programmer): **NestJS + Supabase
Postgres, custom JWT auth, thin slice first** (auth + staff + pets +
appointments). The frontend seed mode stays until each module reaches parity;
nothing is deployed publicly before real auth is verified.

## Why NestJS (not Supabase-direct)

- CarePaws is multi-client (staff dashboard, pet-owner mobile, Flutter
  customer app); one `/api/v1` contract serves all of them.
- Business rules (exactly one admin, permission overrides, undo, grooming vs
  clinical booking rights) belong in a testable service layer, not RLS alone.
- It matches the thesis stack (NestJS + JWT + Supabase) and the Oct 2026 auth
  spec (`carepaws-nestjs-auth-spec.md`), adapted to the transferred
  dashboard's 3-role model: Admin (Joanne, exactly one), Doctor,
  Staff & Groomer.

## Architecture

```
Next.js dashboard (seed mode until parity) ─┐
Android / Flutter clients (later) ──────────┼─► NestJS API  /api/v1  (port 3001)
                                            │     ├─ Auth (bcrypt + JWT)
                                            │     ├─ Staff / Pets / Appointments
                                            │     └─ Audit log on mutations
                                            └─► Prisma ORM ─► Supabase Postgres (Singapore)
```

- **ORM:** Prisma; schema in `backend/prisma/schema.prisma`, migrations via
  `prisma migrate` once a database exists.
- **Auth:** bcrypt password hashing (cost 12); access JWT 15 min
  (`sub`, `email`, `role`); opaque refresh token (64 random bytes), only its
  SHA-256 hash stored, rotated on every use, family-revoked on reuse
  (theft detection), 30-day TTL. Logout revokes the presented refresh token's
  family. Login is rate-limited (10/min/IP).
- **Authorization:** global JWT guard (`@Public()` only on login/refresh) +
  `@Roles()` role guard. Deny by default.
- **Hardening:** helmet, CORS restricted via `CORS_ORIGINS` env, global
  validation pipe (whitelist + forbid unknown fields), generic login error
  (no account enumeration), no password hash ever serialized.

## Thin-slice scope (this branch)

Models (thin slice): `User` (staff member + login; role `ADMIN`/`DOCTOR`/`STAFF_GROOMER`,
clinical role, status `ACTIVE`/`INVITED`/`DEACTIVATED`, permission-overrides
JSON), `RefreshToken` (hashed, family id, rotation/revocation), `Pet`
(+ owner fields), `Appointment` (status enum mirroring frontend `ApptStatus`,
service kind clinical/grooming, staff assignment), `AuditEntry`.

Endpoints:

| Method | Path | Who |
|---|---|---|
| POST | `/api/v1/auth/login` | public (rate-limited) |
| POST | `/api/v1/auth/accept-invite` | public (rate-limited; one-time invite token) |
| POST | `/api/v1/auth/refresh` | public (rotation + reuse detection) |
| POST | `/api/v1/auth/logout` | authenticated |
| GET | `/api/v1/auth/me` | authenticated |
| GET | `/api/v1/pets`, `/pets/:id` | authenticated |
| GET | `/api/v1/appointments` | authenticated |
| POST | `/api/v1/appointments/:id/confirm` `/decline` | role rules below |
| GET | `/api/v1/staff` | Admin, Doctor |
| POST | `/api/v1/staff/:id/deactivate` `/reactivate` | Admin only |

## Security rules (server-enforced, tested)

1. **Exactly one admin** (Joanne). Seed refuses a second admin; the admin
   cannot be deactivated (including by herself) or demoted — there is no
   endpoint that changes role in Phase 1.
2. **Staff & Groomer cannot confirm/decline clinical bookings** — clinical
   decisions are Doctor/Admin.
3. **Groomers decide only their own grooming appointments** (assigned to
   themselves); another groomer's grooming booking is refused.
4. Deactivated/invited accounts cannot log in or use existing access tokens.
5. Every mutation writes an `AuditEntry`.
6. **No public deploy** of dashboard or API before real auth is verified
   against a live database; the frontend demo cookie defaults to Admin
   (`lib/session.ts`) until the login swap lands.

## Module migration order (remaining ~70 frontend actions)

1. **Phase 1 (this branch):** auth, staff, pets (read), appointments
   (read + confirm/decline). ✅ done (`e0fc92a`)
2. Appointments full lifecycle: create booking (overlap-checked,
   REQUEST_PENDING), reschedule + undo, decision undo, check-in/queue
   (+ undo; Done auto-creates the visit invoice, undo refused while
   paid), waitlist (join/notify/unnotify/remove/restore), recurring
   pause/resume, weekly-hours availability (self-only vs admin).
   ✅ done — models added: `WaitingEntry`, `WaitlistEntry`,
   `StaffAvailability`, `RecurringRule`, `Invoice` (pulled forward from
   commerce for queue-Done parity); `Appointment.previousStart` stores
   the pre-reschedule start. No cancel/no-show/complete endpoint: the
   frontend lifecycle has none.
3. Patients/clients write paths: register client + first pet + undo
   (duplicate-phone rejected by digits), patient record aggregate,
   visit notes add/update/delete (Admin/Doctor only), reminders
   create/send-now/send/reopen/delete/restore. ✅ done — models added:
   `Client` (Pet/Invoice `ownerId` links; denormalized owner snapshots
   kept), `VisitNote`, `Vaccination`, `LabResult`, `Prescription`,
   `WeightEntry`, `AllergyFlag`, `TimelineEntry`, `Reminder`.
   Vaccinations/labs/prescriptions/weight/allergies/timeline are
   model + aggregate-read only: the frontend has no write actions for
   them. Reminder "sent" is in-app state until real SMS/push.
4. Triage + inbox threads (AI service integration point). ✅ done —
   models added: `TriageCase` (route/urgency/review-status/verdict enums,
   `previousUrgency` snapshot for undo, escalation-booking link),
   `Thread`, `ThreadMessage` (author/kind enums, `sentByMe` customer
   flag, `authorUserId` staff identity). Triage endpoints are
   Admin/Doctor only (Staff & Groomer denied server-side); verdict /
   override-urgency / escalate (booking = tomorrow-10:00 Manila vet
   consult, callback = note only) / undo mirror the frontend actions,
   plus the agreement read. Inbox is all-role with no assignee scoping
   (frontend parity); reply author derives from the caller's clinical
   role, delete/restore and assign/unassign/restore-assignment keep
   undo parity, assigned-threads read is Admin-only.
5. Commerce: products/batches, purchase orders, orders (cancel/refund
   admin-only), invoices/billing, day close. ✅ done — models added:
   `Product` (vet sign-off fields), `ProductBatch`, `Supplier` +
   `SupplierProduct`, `PurchaseOrder`/`PurchaseOrderLine`, `Order`/
   `OrderLine` (pre-pickup and pre-cancel snapshots persisted for undo),
   `Refund`, `DayClose` (singleton marker). Money: commerce tables store
   integer centavos; the API converts peso amounts at the boundary
   (centavo-exact validation, responses carry peso + `*Centavos` fields);
   earlier whole-peso fields (`Invoice.amount`, `Appointment.price`)
   unchanged. Stock deducts only at pickup (advance or pickup code,
   floored at 0, unknown products skipped); undo-pickup / picked-up
   cancel restock in full; PO receipt adds stock and un-receipt
   subtracts — all transactional with audit. Cancel/refund Admin only;
   billing Admin/Doctor only; sign-off Admin/Doctor with a vet signer;
   inventory/orders-advance all-role. Invoice `effectiveStatus` derives
   OVERDUE past `dueAt`; day close locks nothing (frontend parity) and
   returns derived outstanding/collected/payment-split totals.
6. Comms/admin: announcements, notifications, templates, leave requests,
   permission overrides editor, clinic settings, audit-log read API.
   ✅ done — models added: `Announcement`, `ClinicNotification`,
   `MessageTemplate`, `LeaveRequest`, `Feedback`, `Branch`,
   `ClinicSettings` (singleton: clinic profile, booking prefs, legacy
   notification toggles, permission overrides JSON); per-user
   `User.notificationPrefs`. Permission overrides now enforce live:
   `CapabilityGuard` + capability-aware service asserts read the
   singleton per request with frontend `can()` semantics (admin row
   fixed; locked admin-only/vet-only cells ignore overrides), wired
   into triage, billing, sign-off, cancel/refund, visit notes, team,
   announcements, notifications, templates, settings, roles editor,
   audit log, analytics. Invite creates INVITED Doctor/Staff & Groomer
   only (never admin, unusable random password until accept-invite);
   change-password verifies current and revokes all refresh families.
   No leave-create or feedback-write endpoint: the frontend has none.
7. Frontend swap: ✅ done 2026-12-23 (local commits, not pushed/deployed).
   Real email+password login (`POST /auth/login`), httpOnly access (15m) +
   refresh (30d, rotating) cookies, `/auth/me` session, logout revoking the
   refresh family; unauthenticated visitors redirect to `/login` (no demo
   Admin default). Server-side API client (`lib/api.ts`,
   `CAREPAWS_API_URL` default `https://carepaws-api.onrender.com`) — the
   browser never calls the API, so Render `CORS_ORIGINS` does not gate the
   frontend deploy. Reads hydrate per request (`lib/remote.ts` +
   `lib/mappers.ts`) into the existing sync getters; all 98 mutations have
   API implementations (`lib/api-actions.ts`) behind the same signatures,
   return shapes, undo descriptors and revalidation paths. Seed action
   bodies remain only under `CAREPAWS_DATA_MODE=seed` (Vitest) so the 277
   seed tests keep running; production default is the API.
   Known gaps (documented, not fabricated): pet record N+1 fetch;
   owner counters never maintained server-side; thin live seed means
   most screens show empty states until real data exists.
   (Invited users signing in was closed by slice B below.)
8. Services catalog + promo codes (slice A, local commit, migration not
   applied live): `Service` (sv1–sv7, integer `priceCentavos`, clinical
   role, active, sortOrder) and `PromoCode` models; migration
   `20261223010000_services_catalog` creates both tables and inserts the
   7 services + 3 promo codes idempotently; seed upserts keep them
   canonical. Read-only endpoints (no frontend write actions):
   `GET /services` (all authenticated, active, catalog order, peso +
   centavos + derived serviceKind) and `GET /billing/promo-codes`
   (billing capability, active, catalog order). Booking create no longer
   trusts client serviceName/serviceKind/durationMinutes/price — the DTO
   accepts only serviceId and the snapshot columns are derived from the
   active catalog row (unknown/inactive rejected; a non-whole-peso
   catalog price is rejected, never rounded, to protect invoice totals).
   Triage escalation derives its sv1 booking from the catalog instead of
   hard-coded constants and fails if sv1 is missing/inactive. Hydration
   reads both endpoints (services fall back to the seed catalog only on
   fetch error/empty so the UI never renders serviceless; promo codes
   hydrate empty on 403/error). Still out of scope: promo-code
   redemption/discount application (display/copy only, as in the
   frontend) and any catalog CRUD UI.

9. Invite accept flow + direct groomer invite (slice B, local commit,
   migration not applied live): `User.inviteTokenHash` (unique,
   SHA-256 only) + `inviteExpiresAt`, migration
   `20261223020000_invite_tokens`. Invite/resend mint a 32-byte token,
   return the plaintext once, expire in 7 days; **no email is sent** —
   the admin copies the `/accept-invite?token=…` link from the Team
   screen and shares it manually. Resend
   (`POST /admin/staff/:id/resend-invite`, teamManage) rotates the
   token; revoke still deletes the pending row. Accept
   (`POST /auth/accept-invite`, public, throttled 10/min) is
   race-safe single-use (conditional update on id + hash + INVITED +
   unexpired), sets the password (bcrypt 12), activates, clears the
   token and auto-logs in; every bad token gets one generic error,
   and login gives pending invites the generic credential error.
   Groomers can be invited directly (`staffGroomer` +
   `clinicalRole: 'groomer'`, or `accessRole: 'groomer'` alias);
   admin refused on every path; reactivate/deactivate refuse pending
   invites. Frontend: `/accept-invite` page (outside the app group,
   like `/login`), Team screen Groomer option + copyable link panel +
   Resend/Revoke on invited rows; seed mode returns no token.

10. Backend-generated notifications (slice C, local commit, migration
   not applied live): `ClinicNotification` gains `actorId`,
   `recipientUserId`, `recipientRole`, `sourceRef` ("<entity>:<id>"),
   `event`, and a unique `dedupeKey` (migration
   `20261223030000_notification_generation`, additive only; actor /
   recipient are plain strings with no FK so rows survive account
   deletion). `NotificationsService.emit(input, client?)` upserts on
   the dedupe key (repeat emit is a no-op preserving read state);
   `retract(selector, client?)` deletes rows on undo paths so a
   re-do emits fresh/unread. `CommsModule` is now `@Global` exporting
   `NotificationsService` (AuditModule precedent, no import cycles).
   Transactional mutations pass their tx client (emit commits/rolls
   back with the mutation, errors propagate); non-transactional ones
   emit after mutation + audit via `emitSafe`/`retractSafe`
   (log-and-swallow, so a notification failure cannot fail an
   already-committed user action). Visibility: admin sees everything
   including their own actions (single-admin oversight — leave
   decisions, order cancels and announcements are admin actions);
   `recipientUserId` narrows to that user + admin (leave decision to
   the requester, thread assignment to the assignee);
   `recipientRole` narrows to that role + admin instead of the kind
   table (grooming booking requests now reach Staff & Groomer);
   otherwise the legacy kind table; a non-admin actor never sees
   their own action echoed unless they are the recipient. Per-user
   kind prefs still filter at read. The legacy clinic toggles now
   gate generation: `notifBookingRequests` (booking needs-decision),
   `notifTriageAlerts` (all triage rows), `notifPickupReady`
   (order ready-for-pickup); absent settings row = all on.
   Wired: booking create/confirm/decline/reschedule + undos (decide
   retracts needs-decision, undo-decision retracts the decision and
   re-emits needs-decision, undo-reschedule retracts that target
   time's row; triage escalate-to-booking emits the same
   needs-decision dedupe key as booking create); triage
   verdict/override (urgent = HIGH/URGENT)/escalate booking+callback,
   undo retracts them and re-emits awaiting-review when the restored
   urgency is urgent; order preparing/ready (step-back retracts the
   status left), picked-up (undo-pickup retracts, re-emits the
   restored status), cancelled/restored; inventory low/out stock on
   level crossing only (ok->low, ->out replacing low, out->low
   partial restock, back to ok retracts) at adjust/update/add,
   order pickup deduct and restocks, PO receive/unreceive,
   undo-cancel re-deduct, product delete retracts; team invite
   pending (actor null so the inviting admin sees the open item;
   resend refreshes it, revoke/accept retracts), clinical-role,
   deactivate/reactivate, leave decide (to requester, href `/team`
   since `/admin/leave` is admin-only) and restore (pending to
   admin); announcement send/undo-send; reminder send/sendNow
   (scope grooming vs clinical by type), reopen/delete retract,
   restore-of-sent re-emits; inbox assign (to assignee,
   reassignment replaces), unassign/restore-assignment. Staff
   replies generate nothing (outbound). Frontend mirrors the rules:
   `ClinicNotification` carries the new fields, the mapper passes
   them through (recipientRole mapped to the frontend role), and
   `notificationVisible(role, n, viewerId)` in lib/access.ts applies
   the same recipient/actor/role logic so the client filter never
   hides a row the API sent; page/layout/actions pass the viewer's
   staff id.
   Still unwired, because no backend trigger exists (documented, not
   invented): triage case creation (awaiting-review rows only appear
   via undo-verdict), order creation/payment (paid/needs-preparation
   seed row has no endpoint), inbound inbox messages from owners
   (only assignment notifies), leave-request creation (pending rows
   only appear via restore), and reminder due-date generation (no
   scheduler; only send notifies). Queue/waitlist/billing events
   also generate nothing — no seed notification kind covers them.

## What Lester must provide (blocked on him)

- A **Supabase project** (Singapore region) and its `DATABASE_URL`
  (pooled connection string) — entered via secure credential entry /
  local `.env`, **never pasted in chat**.
- `JWT_SECRET` (32+ random bytes) and seed passwords via env
  (`SEED_ADMIN_PASSWORD`, `SEED_DOCTOR_PASSWORD`, `SEED_STAFF_PASSWORD`).
- Then: `prisma migrate dev` + `npm run seed` against the live DB, and a
  live auth verification pass before any deploy decision.

Until then the backend is verified DB-free: unit tests with mocked Prisma,
`prisma validate` with a dummy `DATABASE_URL`, TypeScript build clean.
