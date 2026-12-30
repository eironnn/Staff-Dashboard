# Phase 4 live-apply checklist — write RPCs (Slices A + B + C)

Status: **APPLIED LIVE 2026-12-30** with Lester's approval, same route as Phases 2–3.
Verified after: 128 authenticated-executable public functions (122 Phase 4 +
Phase 2/3), anon denied (42501), row counts unchanged
(User 5/Client 6/Pet 6/Appointment 18/Order 7/Invoice 13), RLS 45/46 tables,
NestJS health 200, /services 401, login 200. Rollback SQL below retained. Frontend flag stays
**unset** (NestJS writes) until Phase 5 Supabase Auth login exists —
the RPCs need a Supabase Auth session token, which only the Phase 5
login swap issues. Applying the migrations early is safe (additive
functions only; NestJS/Prisma bypasses RLS as table owner and never
calls them), but nothing changes for users until the flag flips.

## What it adds (additive only)

Three migrations, **122 public RPCs** total, every one
`SECURITY DEFINER` + pinned `search_path` + `can(capability)` guard
first + anon/public revoked + authenticated granted, with audit +
notification emit/retract inside the same transaction:

| Slice | Migration | RPCs | Proof (PGlite) |
|---|---|---|---|
| A appointments | `20261230040000_phase4a_appointments.sql` | 23 | `phase4a-appointments.test.mjs` 207/207 |
| B clinical/comms | `20261230041000_phase4b_clinical_comms.sql` | 45 | `phase4b-clinical-comms.test.mjs` 234/234 |
| C commerce/admin | `20261230042000_phase4c_commerce_admin.sql` | 54 | `phase4c-commerce-admin.test.mjs` 379/379 |

Phase 4 total: **820 PGlite assertions**, plus Phase 2 (137) and
Phase 3 (69) regressions re-run green against the full stack.
Frontend: `lib/supabase-write.ts` maps **all 121** `lib/api-actions.ts`
actions (appointment/clinical/commerce/admin descriptors) behind
`CAREPAWS_BACKEND=supabase`; default `nest` is byte-identical
behavior, undo descriptors shared by both paths. Vitest 411/411,
tsc clean, lint 0 errors, build clean.

Only schema change: `profiles.notification_prefs jsonb` (additive
column, Slice C). No existing table/column altered, no data changes,
RLS policies unchanged.

Coverage: appointments/queue/waitlist/recurring/availability (A);
triage/inbox/clients/pets-medical/reminders/templates/announcements/
notification read-state (B); orders/promo/inventory/purchase-orders/
suppliers/services/billing/day-close/notification-prefs/settings/
own-profile+appearance/team deactivate-reactivate-clinical-role/
invite record-resend-revoke/permissions bulk-save/leave/branches/
CSV audit gate (C). Feedback has no mutation anywhere (analytics
read, already in bootstrap). CSV export itself is read-side
(frontend builds it from hydrated rows); `audit_log_access()` is the
capability probe replacing the NestJS audit-log GET.

Dual-write during transition (rollback safety): team/profile/prefs
writes update legacy `User` **and** linked `profiles`;
`save_permissions` writes `permission_overrides` (the `can()` store)
**and** `ClinicSettings.permissionOverrides` JSON (the NestJS store).
Flipping back to NestJS sees the same state.

## Before applying

1. Phases 2 + 3 live (verified 2026-12-29). ✅
2. Read-only sanity via Management API SQL endpoint:
   - `select proname from pg_proc where pronamespace='public'::regnamespace and proname in ('bootstrap','can','create_order','create_appointment');`
     → `bootstrap`/`can` present, Phase 4 RPCs absent.
   - Row counts snapshot (User/Client/Pet/Appointment/Order/Invoice)
     for after-compare.
3. Lester approves applying to the same live DB
   (project ref `lxhwaeehwvwwadsvfblg`).

## Apply — order matters

Apply in filename order, one transaction each (files already wrap
`begin; … commit;`), recording each in
`public.supabase_pure_migrations` like Phases 2–3:

1. `20261230040000_phase4a_appointments.sql` — defines the shared
   `audit_write` / `notify_emit` / `notify_retract` helpers B and C
   reuse. **Must go first.**
2. `20261230041000_phase4b_clinical_comms.sql`
3. `20261230042000_phase4c_commerce_admin.sql`

Route: Management API
`POST https://api.supabase.com/v1/projects/lxhwaeehwvwwadsvfblg/database/query`
with the migration SQL as the query body.

## Verify after

```sql
-- 122 Phase 4 RPCs exist, anon denied, authenticated granted:
select count(*) from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and has_function_privilege('authenticated', p.oid, 'execute')
   and not has_function_privilege('anon', p.oid, 'execute')
   and p.proname not like '\_%';
-- spot-check the seam functions:
select has_function_privilege('anon', 'public.create_order(jsonb)', 'execute'),
       has_function_privilege('authenticated', 'public.create_order(jsonb)', 'execute'),
       has_function_privilege('anon', 'public.audit_write(text,text,text)', 'execute'),
       has_function_privilege('authenticated', 'public.audit_write(text,text,text)', 'execute');
-- expect: false, true, false, false (helpers are internal)
```

- Anon RPC call denied; row counts unchanged vs snapshot.
- NestJS health 200, frontend login 200 (live system untouched).
- Frontend flag remains unset until Phase 5.

## Rollback

Frontend rollback is just the flag (unset = NestJS). To also remove
the database objects (reverse order; helpers last):

```sql
begin;
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in (
         -- Slice C
         'create_order','record_order_payment','unrecord_order_payment',
         'delete_order','advance_order','step_back_order',
         'verify_pickup_code','undo_pickup_order','cancel_order',
         'undo_cancel_order','add_product','update_product',
         'adjust_stock','delete_product','sign_off_product',
         'undo_sign_off_product','create_purchase_order',
         'send_purchase_order','unsend_purchase_order',
         'mark_purchase_order_received','unmark_purchase_order_received',
         'delete_purchase_order','restore_purchase_order',
         'create_supplier','update_supplier','deactivate_supplier',
         'create_service','update_service','deactivate_service',
         'mark_invoice_paid','unmark_invoice_paid','close_day',
         'reopen_day','update_notification_pref',
         'reset_notification_prefs','restore_notification_prefs',
         'update_clinic_profile','update_booking_prefs',
         'update_clinic_notification','update_own_profile',
         'deactivate_staff_member','reactivate_staff_member',
         'update_staff_clinical_role','create_invite_record',
         'resend_invite','revoke_invite','save_permissions',
         'create_leave_request','delete_leave_request',
         'decide_leave_request','restore_leave_request',
         'update_branch','restore_branch','audit_log_access',
         -- Slice B
         'create_triage_case','delete_triage_case',
         'record_triage_verdict','override_triage_urgency',
         'escalate_triage','undo_triage_verdict','create_thread',
         'delete_thread','send_thread_reply','delete_thread_reply',
         'restore_thread_reply','assign_thread','unassign_thread',
         'restore_thread_assignment','assigned_threads',
         'register_client','update_client','undo_register_client',
         'add_visit_note','update_visit_note','delete_visit_note',
         'add_medical_record','delete_medical_record','create_reminder',
         'send_reminder','reopen_reminder','delete_reminder',
         'restore_reminder','generate_reminders',
         'create_message_template','update_message_template',
         'delete_message_template','restore_message_template',
         'announcement_audience_count','save_announcement_draft',
         'schedule_announcement','unschedule_announcement',
         'send_announcement','undo_send_announcement',
         'delete_announcement','restore_announcement',
         'mark_notification_read','unmark_notification_read',
         'mark_all_notifications_read','restore_notifications_unread',
         -- Slice A
         'create_appointment','delete_appointment',
         'confirm_appointment','decline_appointment',
         'undo_appointment_decision','reschedule_appointment',
         'undo_reschedule_appointment','mark_no_show','undo_no_show',
         'check_in_appointment','undo_check_in','advance_queue',
         'undo_queue_advance','join_waitlist','notify_waitlist',
         'unnotify_waitlist','remove_waitlist_entry',
         'restore_waitlist_entry','create_recurring_rule',
         'pause_recurring_rule','resume_recurring_rule',
         'delete_recurring_rule','update_staff_availability',
         -- shared helpers
         'audit_write','notify_emit','notify_retract')
  loop
    execute 'drop function if exists ' || f.sig || ' cascade';
  end loop;
end $$;
alter table public.profiles drop column if exists notification_prefs;
delete from public.supabase_pure_migrations
 where name like '2026123004%';
commit;
```

(Cascade also drops the `_`-prefixed internal helpers the RPCs call.
Phase 2/3 objects — `can`, `bootstrap`, RLS — are untouched.)

## Risks / known boundaries

- **No live effect until Phase 5.** RPCs require a Supabase Auth JWT
  + ACTIVE profile; the current frontend login is NestJS. Do not flip
  `CAREPAWS_BACKEND=supabase` before the login swap.
- **Invite Auth boundary.** `create_invite_record`/`resend_invite`
  mint the NestJS-parity hashed-token record (SHA-256 hash only,
  7-day expiry, plaintext once, no email). Creating the Supabase Auth
  user + invite link needs `service_role` — the Phase 5
  `invite-staff` Edge Function. A profile-only invite (no legacy
  row) cannot be resent from SQL and raises that boundary.
  `revoke_invite` deletes legacy + profile rows; orphan `auth.users`
  cleanup is also Edge (access is already dead: no profile =
  `can()` false). Bootstrap's staff list still reads legacy `User`,
  so profile-only invitees won't appear until Phase 5 read wiring.
- **Sessions.** Deactivate flips `profiles.status` (can() denies at
  once) and revokes legacy refresh tokens; killing the Supabase Auth
  refresh session (admin ban) is Phase 5 Edge.
- **Own-profile email** updates `User` + `profiles`; the Supabase
  Auth email itself is Phase 5. Until then they can diverge if the
  flag flips first — another reason the flag waits for Phase 5.
- **Notification prefs** dual-write legacy + profile column, but
  bootstrap still reads the legacy row; profile-only accounts'
  prefs persist yet won't show in bootstrap until Phase 5.
- **`can()` override hardening.** Foundation `can()` honors any
  stored override row, including locked cells; the write paths
  (`save_permissions`, Phase 2 `set_permission_override`) refuse to
  create locked rows, so this is defense-in-depth only. Consider
  teaching `can()` the editable table in Phase 5.
- **Announcement delete snapshot** (Slice B leftover):
  `deleteAnnouncement` falls back to a NestJS GET when the store is
  cold; under the supabase flag with a cold store that read would
  fail. Warm-store path (normal UI) is unaffected. Phase 5 cleanup.
- **Stronger-than-NestJS transactions.** Notification/audit failures
  roll the mutation back instead of NestJS `emitSafe` swallowing
  them. Intentional; a failing notification now surfaces as an
  action error rather than silent loss.
- **Concurrency** is handled with row/advisory locks + conditional
  promo decrement, proven sequentially in PGlite; true parallel
  claim races should be re-proven against a disposable Supabase
  branch before cutover (plan §8).
