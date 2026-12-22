# Preview → Next.js parity checklist (research, 2026-10-16 ~17:40 +08:00)

The static artifact preview accumulated several user-requested features during
Joanne's visual-QA passes that are **not yet in the Next.js plan**
(`docs/superpowers/plans/2026-10-16-staff-doctor-dashboard.md`) and **not yet in
the Next.js code**. Carry these into Phase 3 implementation so they don't get
lost. Do not implement without Joanne's say-so on open questions.

## A. Settings page — missing entirely in Next.js
- Preview has a fleshed-out Settings page: Notifications (booking requests,
  urgent triage alerts, pickup-ready), Clinic profile, Team, Booking
  preferences, About — plus Appearance: Light / Dark / System, synced with the
  header sun/moon toggle (confirmed built and verified 16:55 +08:00).
- Next.js: no `app/settings/` route exists; no theme toggle anywhere.
- **Open questions for Joanne:**
  1. Should Settings (incl. Notifications/Clinic profile/Team/Booking
     preferences/About) become Task 7b / a Phase 3 task in the code?
  2. Dark mode in code: full dark theme via the app's exact dark tokens
     (deep espresso, warm cream, amber accents) with `next-themes`-style
     persistence + a Settings Light/Dark/System selector — yes / later?
- Standing rule: dark-mode choice in the static preview resets to OS
  preference each open; the Next.js build must persist it.

## B. Per-doctor weekly availability editing — plan is clinic-wide only
- Preview now has an editable per-member Monday–Sunday schedule: day on/off
  toggles, start/end time inputs, split-shift blocks, add/remove — all verified
  live (confirmed 17:01 +08:00, at Joanne's request: "in the availability
  section put features that can input or edit the doctor time available").
- Plan Task 7 derives slots from clinic-wide `CLINIC_HOURS` + `dayOff` /
  `customHours` **overrides only**; it does not model per-staff default weekly
  hours.
- **Decision needed:** extend Task 7 with a per-staff weekly schedule model
  (e.g. `StaffMember.weeklyHours: { day, start, end }[]`) so slot derivation
  reflects each doctor's own timetable, matching the preview. Requires Joanne's
  confirmation (it changes the data model).

## C. Undo confirmation feedback — in preview, not in plan/code
- Preview: confirming a booking request or triage case shows an Undo option for
  5 seconds; tapping restores the request and the counts (verified live).
- Plan Tasks 2/4 cover confirm/decline/verdict actions but include no Undo
  feedback step.
- Low-effort addition: fold Undo toast into Tasks 5–6 wiring before the fresh
  reviewer pass. Needs Joanne's okay.

## D. Team/staff-roster placement — standing constraint
- Joanne explicitly had the Team **page** removed from the preview as
  unnecessary; the Next.js plan's Task 10 ("staff roster page", `/team`) was
  deliberately left untouched pending her explicit say-so.
- The preview's Settings now includes a "Team" section and a staff list with
  single-selection + availability editing.
- **Do not** implement or delete Task 10's `/team` route without Joanne
  explicitly resolving this: Team inside Settings vs. standalone roster page.

## E. Small polish already settled in preview (carry over as-is when touching
   these areas)
- Header: compact search bar; date/time removed from upper-right (theme control
  only) — check the Next.js header against this when building one.
- Staff rows: exactly one selected member (terracotta accent bar), centered
  initials in avatars.
- Mobile: two-line appointment rows (service never truncated), inbox rows keep
  title + "New" badge, order prices pinned right, back link on patient detail.
- Design locks: taupe `#7A6854` dividers/secondary icons; amber never carries
  text; no paw-print motifs; no emoji as icons; app code's bold Large Title is
  the source of truth (README stale).
