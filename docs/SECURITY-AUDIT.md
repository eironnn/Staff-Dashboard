# CarePaws security audit — hacker checklist + publish checklist

Date: 2026-12-27, updated 2026-12-28 for the missing-creation-features
build (Slices A+B+C), 2026-12-29 for the super admin role. Scope: staff dashboard (Next.js on Vercel) + NestJS API
(Render) + Supabase Postgres. Method: code audit of every controller/DTO/
guard, grep scans (secrets, raw SQL, uploads, AI calls, `NEXT_PUBLIC_*`),
regression tests for every fix. Suites after this pass: backend Jest,
frontend Vitest, tsc, lint, builds (see commit messages for counts).

## Table 1 — "What a hacker tries on your vibe-coded app" (14)

| # | Attack | Verdict | Evidence |
|---|--------|---------|----------|
| 1 | Type /admin | Already safe + fixed | Global JWT guard; no-cookie → /login (no Admin default). Capability guard on admin routes. **Fixed:** roles-editor denials now enforce on clients/pets/inbox/reminders/inventory/orders/appointments controllers + bootstrap (previously nav-only for those). |
| 2 | Change the ID in the URL (IDOR) | Already safe + fixed | Capability/ownership checks server-side (groomer own bookings, availability self-vs-admin, billing/triage gated). IDs are `cuid()` (unguessable); seed-* IDs are demo data only. Bootstrap collections capability-gated to match endpoints. |
| 3 | API key in the browser | Already safe | Only `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (public by design). API client is server-only (`lib/api.ts`); no DB/JWT/seed secrets client-side. Regression test asserts this. |
| 4 | Edit the price | Already safe | Booking price/duration/kind derived server-side from service catalog; client price fields rejected by DTO whitelist (`forbidNonWhitelisted`). Order/invoice totals recomputed from stored centavo lines; mark-paid accepts no amount. PO unit price is staff-entered procurement data (inventoryManage role), bounded now. Catalog writes (services/suppliers, Slice C) are admin-only via the locked `settingsClinic` capability (roles editor cannot grant them), price bounded 0–₱100,000 whole pesos, duration 5–480 min, audited; booking derivation reads the live catalog row. Promo discounts are server-computed from the stored code terms — the client sends only the code. |
| 5 | Order -1 items | Fixed | Service checks existed; **added** DTO hard bounds (price/stock/qty/delta ceilings, PO lines ≤100, audienceCount bounds) and restore-PO now validates positive qty in service (undo path skipped it). Stock floors at 0, never negative. |
| 6 | Fake a payment | Already safe | Billing capability (Admin/Doctor) gates mark-paid/unmark; already-paid rejected; method allowlisted in service; audit entry per transition. No client-set amount/status fields accepted. |
| 7 | Redeem it 100 times | Already safe + built race-safe | Invite tokens: SHA-256 hash stored, single-use conditional update (race-safe), 7-day expiry. Refresh tokens rotate with reuse = whole family revoked. Promo redemption (Slice C) claims a use with one conditional decrement (`remainingUses IS NULL OR > 0`) inside the booking/order creation transaction, writes a `PromoRedemption` row (unique per appointment/order; partial unique index enforces once-per-pet), and checks active/expiry/service scope before claiming; invalid or used-up codes reject the whole creation (no silent full-price fallback). Creation endpoints throttled 30/min. Undo-delete releases the use exactly once; paid-order cancel keeps it consumed and refunds the payable total. |
| 8 | Admin at signup | Already safe | No public signup. Invite flow cannot grant ADMIN or SUPER_ADMIN on any path/spelling (`admin`, `superAdmin`, `SUPER_ADMIN` refused explicitly); accept-invite cannot change role; exactly-one-admin invariant (admin cannot demote/deactivate self or another admin, seed refuses second admin). The single SUPER_ADMIN is created only by the env-gated seed (`SUPER_ADMIN_EMAIL`/`SUPER_ADMIN_PASSWORD` ≥12 chars, Render `sync: false`); misconfiguration (one var set, weak password, email owned by another account, different existing super admin) logs and skips without failing the deploy, and it never hijacks an existing account. Nobody — including the super admin — can deactivate/reactivate it or change its clinical role; only the super admin may deactivate/reactivate/change the clinical role of the single admin (refresh tokens revoked on deactivate). Overrides never apply to SUPER_ADMIN/ADMIN; SUPER_ADMIN holds every capability and passes any `@Roles` list. |
| 9 | Guess the login code | Fixed + already safe | Turnstile verified server-side before password check (env-gated), IP throttle 10/min, generic errors, bcrypt cost 12. **Added:** dummy bcrypt compare for unknown emails (timing parity) and per email+IP lockout (10 failures → 15 min, generic error). Password policy ≥8 on invite-accept/change. |
| 10 | Prompt-inject your AI | N/A, seam guarded | No live LLM call exists in frontend or backend (grep-verified). Triage "AI" fields are stored suggestions; vet verdict is authority; no action executes from AI output. When a real model is added: treat symptoms/inbox text as data, cap lengths (DTOs already cap), never let model output call actions directly. |
| 11 | Script in your username (XSS) | Fixed + already safe | React escaping everywhere; only `dangerouslySetInnerHTML` is the static theme script (no user data). **Fixed:** CSV export formula-injection guard (`= + - @` prefixed). CSP + nosniff headers added (below). |
| 12 | Upload a non-photo | N/A, verified | No upload endpoint or file input exists (grep-verified); product photo upload is disabled in UI. When uploads are built: validate by content sniffing, size cap, re-encode, no SVG. |
| 13 | .env in Git | Already safe | `.gitignore` covers `.env*` (example files whitelisted, placeholders only — verified). History scan for key patterns: only `.env.example`/README placeholder matches. No secret values found. |
| 14 | Query your database | Already safe | Prisma parameterized everywhere; zero `$queryRawUnsafe`/interpolated raw SQL. orderBy fields are hardcoded allowlists; audit pagination capped. Frontend never talks to Supabase directly (no anon key in bundle); DB reachable only via API with server-side guards. |

Creation features (Slices A+B+C) are now connected end to end — medical
records, orders/payments, triage cases, leave/shift-swaps, staff booking
creation + recurring rules + no-show, inbox threads, reminder generation,
services/suppliers catalog CRUD, promo redemption, announcement
channel/audiences, appearance sync, client edit — each behind its
capability guard (roles-editor denials enforced server-side), DTO
whitelists/bounds, audit entries, and 30/min creation throttles.
Announcement channel is recorded state: only the in-app banner is
delivered; SMS/email/push are labelled "recorded in-app; delivery
provider not connected" in UI and audit copy. Client edit enforces
digits-only phone uniqueness (excluding self); appearance writes target
the actor's own profile only (no client-sent user id).

General: API helmet + env-locked CORS; frontend now sends CSP (Turnstile
allowlisted), HSTS, X-Frame-Options DENY, nosniff, Referrer-Policy,
Permissions-Policy, X-Robots-Tag; `poweredByHeader` off. Auth cookies
httpOnly + SameSite=Lax + Secure in production.

## Table 2 — Publish checklist (Padilla HelpDesk), adapted for internal staff app

| Item | Verdict | Evidence |
|------|---------|----------|
| HTTPS everywhere | Done | Vercel + Render automatic TLS; HSTS header added. |
| No frontend-only security | Done | All decisions re-checked in NestJS guards/services (Table 1 #1/#2). |
| Form validation client+server+DB | Done | DTO whitelist + bounds server-side; Prisma constraints/enums/unique keys in DB; client mirrors messages. |
| Spam protection | Done | Turnstile server-verified (env-gated; keys set by Lester, deploy verifies). |
| Privacy Policy + Terms | **Added** | `/privacy`, `/terms` (PH Data Privacy Act RA 10173), linked from login + 404. |
| Cookie notice | Documented, no banner | Only essential httpOnly auth cookies + theme preference; no analytics/tracking. Cookie note inside Privacy Policy. |
| Title/description metadata | Done | Root metadata + per-page titles for legal/404. |
| Social preview (OG) image | **Added** | OpenGraph/Twitter card with login photo (900×600 WebP). |
| Favicon | Exists | `app/favicon.ico` (verified in repo). |
| robots.txt / indexing | **Added, inverted** | Internal system must NOT be indexed: `robots.ts` disallows all, metadata noindex, X-Robots-Tag header, sitemap intentionally omitted. |
| Alt text | Done | Login/accept-invite photo alt; Photo component alt/decorative handling. |
| Compressed images | Done | Login photo WebP 34KB; all `public/img` ≈ 492KB total. |
| Contrast ≥4.5:1 | Done | Existing contrast tests (brand gradient AA) still green. |
| Loading performance | Done earlier | Bootstrap single request, skeleton, gzip, keep-warm. |
| Custom 404 | **Added** | Exact-HTML glass-card design, one main button. |
| Broken links | Checked | All internal hrefs resolve to real routes (scripted check, 0 broken). |
| One clear main button | Done | Login "Open workspace"; 404 same. |
| Tablet/PC + phone | Done earlier | PC/laptop/tablet primary, phone working. |

## Residual risks / decisions for Lester

1. **SMS/email/push delivery** — announcement channel is recorded state
   only; no delivery provider is connected. Wiring one needs provider
   credentials, per-channel consent/opt-out handling, and send-rate caps.
2. **Photo uploads** — product photo upload still disabled/not built;
   needs content-type sniffing + size caps + re-encode before launch (#12).
   Promo note: `VETFREE` enforces free Vet Consultation scope only; its
   "with any paid vaccination" condition is staff discretion, not verified
   by the API.
3. **Login lockout is in-memory** — correct for the single Render instance;
   move to Redis/DB if the API ever scales horizontally.
4. **Supabase RLS** — frontend has no direct DB access, so RLS is defense in
   depth only; enabling deny-all RLS on public schema is a cheap extra lock
   if the anon key ever leaks (needs a migration decision).
5. **CSP `unsafe-inline` scripts** — required by Next inline bootstrap +
   theme script; nonce-based CSP is a future hardening step.
6. Turnstile enforcement depends on both keys being set in Vercel/Render
   (done by Lester 2026-12-27; parent verifies live 403 flip after deploy).

---

# Pure-Supabase re-audit (Phase 5, 2026-12-30)

Scope: the pure-Supabase design/code at `feat/supabase-pure` — foundation
+ Phase 2 RLS + Phase 3 `bootstrap()` + Phase 4 write RPCs (122) +
Phase 5 Slice C migration
(`supabase/migrations/20261230050000_phase5_security_parity.sql`, local
only, not applied live). Method: same 14-point checklist re-run against
the Supabase surface (PostgREST + RLS + SECURITY DEFINER RPCs + Auth),
grep scans, and the PGlite/real-Postgres proof harnesses. The NestJS
verdicts above remain the production truth until cutover; this section
is the cutover gate.

**The one structural change:** the browser/server now holds the anon
key and talks to PostgREST directly, so **RLS + RPC capability checks
are the security boundary** (previously the NestJS guard layer was, and
the DB was unreachable). Everything below follows from that. The
`service_role` key bypasses RLS entirely — it must exist only in Edge
Function secrets (`supabase/functions/invite-staff`), never in the
frontend, repo, or chat; leaking it is equivalent to leaking the
database.

## Table 3 — 14-point checklist vs pure Supabase

| # | Attack | Verdict | Evidence |
|---|--------|---------|----------|
| 1 | Type /admin | Safe by design | No anon policies/grants anywhere (0 `grant … to anon` in migrations); `can()` returns false with no ACTIVE profile (foundation migration); `bootstrap()` raises 42501 for missing/DEACTIVATED profile. Every write RPC checks `_require_cap(...)` first; direct table INSERT/UPDATE/DELETE has no policies (RPC-only writes). Proof: phase2 harness (137), phase4 anon-denied lists per slice. |
| 2 | Change the ID in the URL (IDOR) | Safe, same shape | PostgREST filters are constrained by select policies mirroring the capability matrix (phase2 migration, 44 policies); row-level rules (own leave, notification visibility, groomer-own-grooming, assigned-thread oversight) live in policies/RPCs, not the client. IDs remain cuid. Residual: any ACTIVE staff with a capability sees that whole collection — same as NestJS bootstrap parity, by design for a single clinic. |
| 3 | API key in the browser | Safe, changed meaning | `NEXT_PUBLIC_SUPABASE_ANON_KEY` is public by design and safe **only because** RLS denies anon everything; treat it as an identifier, not a secret. The real secrets are `service_role` (Edge Function secrets only, grep-verified absent from `lib/`/`app/`) and the Turnstile secret (dashboard). Regression risk: a future migration granting anon anything silently arms this key — review every `grant` in migration diffs. |
| 4 | Edit the price | Safe | No direct table writes exist to edit prices through; booking/order prices are derived server-side inside RPCs from catalog rows, payload whitelists (`_reject_unknown_keys`) reject client price/total fields, promo discount computed from stored terms. Catalog writes gated by locked `settingsClinic`. Proof: phase4a/4c price-rejection assertions. |
| 5 | Order -1 items | Safe | `_payload_int` bounds + CHECK constraints mirror DTO ceilings; stock floors at 0 in RPCs; PO line/qty validation in `_po_lines_validated`. Proof: phase4b/4c bounds assertions. |
| 6 | Fake a payment | Safe | `record_order_payment`/invoice pay are capability-gated (`billing`) RPCs, accept no client amount, already-paid rejected, audit row in the same transaction. No direct UPDATE policy on Invoice/Order to flip status with. |
| 7 | Redeem it 100 times | Safe + now parallel-proven | Promo claim is one conditional decrement (`remainingUses IS NULL OR > 0`) + unique redemption row in the creation transaction (phase4a/4c). **Re-proven under true parallel sessions** 2026-12-30 (`supabase/tests/phase5-promo-race.test.mjs`, real PostgreSQL 19 via embedded-postgres, 14/14): 12 parallel bookings racing `remainingUses=1` → exactly 1 winner, 11 "used up", counter ends 0, 1 redemption, loser bookings rolled back; 8 parallel once-per-pet → 1 winner; 8 parallel orders → 1 winner. Invite tokens remain SHA-256-hashed, single-use, 7-day (phase4c); Auth invite links are single-use by platform. |
| 8 | Admin at signup | Safe in code, **live config pending** | No insert policy on `profiles`; invite RPCs refuse ADMIN/SUPER_ADMIN grants; partial unique indexes make a second Admin/Super Admin impossible at the DB level (stronger than NestJS); Super Admin row protected in team RPCs; overrides cannot touch ADMIN/SUPER_ADMIN or locked cells. **Pending before cutover:** disable public sign-ups + set password policy in Supabase Auth dashboard (`supabase/config-notes.md`) — until then an Auth user could self-register, though with no profile row `can()` denies them everything (defense in depth, not a hole). |
| 9 | Guess the login code | Platform-owned, **live config pending** | Supabase Auth owns password hashing, refresh rotation, and sign-in rate limits; Turnstile captcha must be enabled in Auth settings with the secret pasted by Lester (`supabase/config-notes.md`), then verified with a token-less sign-in rejection. Semantics differ from NestJS lockout (10/15min per email+IP) — Auth per-IP limits apply; documented in plan §10. Creation/auth-adjacent RPC throttling, lost with NestJS, is restored by the Phase 5 Postgres rate limiter (below). |
| 10 | Prompt-inject your AI | N/A, seam guarded | Still no LLM call anywhere (grep-verified 2026-12-30); triage suggestion fields are data, vet verdict is authority, no action executes from model output. Unchanged from NestJS audit. |
| 11 | Script in your username (XSS) | Safe | React escaping unchanged; only `dangerouslySetInnerHTML` is the static theme script; CSV formula-injection guard stays in `lib/data.ts` `rowsToCsv`; CSP/HSTS/nosniff headers in `next.config.ts` unchanged by the backend swap. Announcement/thread text is stored and rendered as text, never HTML. |
| 12 | Upload a non-photo | N/A, verified | Still no upload endpoint, file input, or Storage bucket in use. If Supabase Storage is adopted later: private bucket + RLS policies + content sniffing + size caps + no SVG, decided before launch. |
| 13 | .env in Git | Safe | `.gitignore` covers `.env*`; anon key in `NEXT_PUBLIC_*` is not a secret (see #3); `service_role`/Turnstile secrets live in dashboards only. New risk is process, not repo: never paste `service_role` into chat, issues, or migration files. |
| 14 | Query your database | **Now the main surface — safe by RLS, verify at apply** | PostgREST exposes every table/RPC to anyone holding the anon key + a user JWT; safety rests entirely on: RLS enabled on all tables, anon revoked, select-only grants, capability policies, RPC-only writes, every SECURITY DEFINER function pinning `search_path` (grep-verified: none missing), helpers/`_impl` functions revoked from `authenticated`. During transition Prisma/NestJS connects as table owner and bypasses RLS (no FORCE RLS) — that is the rollback guarantee, and it means the direct DB connection string is a full-access secret until NestJS retires. Before cutover, re-verify on the live project: RLS on every public table, no anon grants, `bootstrap`/RPC execute = authenticated only. |

## Phase 5 Slice C additions

- **RPC rate limiting** (`20261230050000_phase5_security_parity.sql`):
  `rpc_rate_limits` table (RLS on, no policies/grants) + atomic
  fixed-window `_rate_limit(actor, bucket, limit)` upsert, wired by
  wrapper into 19 creation RPCs at 30/min and 3 auth-adjacent RPCs
  (`create_invite_record`, `resend_invite`, `verify_pickup_code`) at
  10/min — NestJS `@Throttle` parity, keyed per staff account (SQL
  cannot reliably see client IP). Original RPCs renamed `*_impl` with
  execute revoked; public name/signature unchanged. Proof:
  `phase5-security-parity.test.mjs` (31/31) — 30 allowed/31st limited,
  per-actor, per-bucket, window expiry, impl/table/anon denied.
  **Honest limit:** the hit is counted in the caller's transaction, so
  a call whose impl raises rolls its hit back — only successful calls
  consume budget. That fully bounds resource creation, but failed
  pickup-code guesses are not counted (the code is visible to
  `ordersAdvance` staff in bootstrap anyway; it is a handoff check,
  not a staff secret). Counting failed attempts needs an autonomous
  transaction (Edge Function front door or an error-envelope contract
  change) — residual risk, accepted for cutover, revisit if pickup
  codes ever become customer-facing secrets. Fixed-window boundary
  bursts can reach 2× across a boundary; same class as the NestJS
  in-memory throttler.
- **Prefs/profile migration:** `profiles` is now the primary store for
  notification prefs, appearance, and contact phone
  (`profiles.contact` added; `notification_prefs` from Phase 4c);
  idempotent backfill from legacy `"User"` fills only empty fields and
  never overwrites profiles; `bootstrap()`/`_own_prefs()` read profiles
  first with legacy fallback; writes still dual-write legacy so the
  NestJS rollback path sees the same state. `profiles` SELECT grant
  narrowed to directory columns so prefs/contact are not readable by
  direct PostgREST select. Proof: phase5 harness backfill/idempotence/
  profiles-win/profile-only assertions; phase3 bootstrap harness still
  69/69.
- **`deleteAnnouncement` cold store:** under `CAREPAWS_BACKEND=supabase`
  a cold store no longer falls back to a NestJS GET (which would not
  exist after cutover); the delete RPC returns the deleted row, used as
  the undo snapshot. Nest path unchanged. It was the only unguarded
  cold-store `apiGet` in `lib/api-actions.ts` (others sit inside Nest
  fallback closures or behind the flag check).

## Residual risks / cutover gates (Supabase)

1. **Dashboard config is part of the security boundary now:** public
   sign-ups OFF, Turnstile captcha ON + verified, password policy,
   Auth rate limits reviewed (`supabase/config-notes.md`). None of this
   is in code; all of it must be checked on the live project before
   the flag flips, and after any project restore/branch merge.
2. **`service_role` key** = full database access bypassing RLS. Edge
   Function secrets only; rotate immediately if it ever appears in
   chat, a commit, or a screenshot.
3. **Migration review discipline:** any future `grant … to anon`, new
   table without RLS, or SECURITY DEFINER function without pinned
   `search_path`/capability check reopens #3/#14. The proof harnesses
   (phase2–5) should run on every migration change; they apply all
   migrations from scratch, so a bad grant fails loudly.
4. **Failed-attempt rate limiting** (pickup code, invalid promo codes)
   is not counted — see Phase 5 note above. Login guessing is covered
   by Auth limits + Turnstile once configured.
5. **Transition bypass:** while NestJS lives, its DB role bypasses RLS
   and legacy `"User"`/`RefreshToken` remain credential stores. Retire
   Render + rotate DB password + consider FORCE RLS only after soak,
   as a deliberate post-cutover step.
6. **Free-tier pause / Auth availability** is now on the login path;
   keep-warm should target Supabase after cutover (plan §10).
7. SMS/email/push delivery and photo uploads remain unbuilt (unchanged
   from the NestJS audit); wiring either reopens its checklist row.
