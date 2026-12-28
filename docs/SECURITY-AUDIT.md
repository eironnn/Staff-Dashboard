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
