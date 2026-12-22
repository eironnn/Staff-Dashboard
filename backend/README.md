# CarePaws backend (NestJS API)

Phase 1: auth + staff + pets + appointments full lifecycle (booking
create/reschedule/undo, check-in/queue, waitlist, recurring, availability).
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

## Database (once Lester provides the Supabase project)

```bash
npx prisma migrate dev --name phase1_core
npm run seed        # exactly one admin (Joanne) + doctor + staff/groomer
```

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
| POST | `/auth/refresh` | public; rotates, reuse revokes the family |
| POST | `/auth/logout` | authenticated; optional `{ refreshToken }` |
| GET | `/auth/me` | authenticated |
| GET | `/pets`, `/pets/:id` | authenticated |
| GET | `/appointments`, `/appointments/:id` | authenticated |
| POST | `/appointments` | authenticated; creates REQUEST_PENDING, overlap-checked |
| POST | `/appointments/:id/confirm` · `/decline` · `/undo-decision` | Admin/Doctor any; Staff & Groomer own grooming only |
| POST | `/appointments/:id/reschedule` · `/undo-reschedule` | same decision rights; request-pending only |
| POST | `/appointments/:id/check-in` · `/undo-check-in` | authenticated (checkin capability, all roles) |
| GET | `/appointments/queue` | authenticated |
| POST | `/appointments/queue/:entryId/advance` · `/undo-advance` | authenticated; Done auto-creates invoice |
| GET/POST | `/appointments/waitlist` | authenticated; notify is in-app state only |
| POST | `/appointments/waitlist/:id/notify` · `/unnotify`, DELETE `/waitlist/:id`, POST `/waitlist/restore` | authenticated |
| GET | `/appointments/recurring-rules` | authenticated |
| POST | `/appointments/recurring-rules/:id/pause` · `/resume` | Staff & Groomer grooming schedules only |
| GET | `/staff` | Admin, Doctor |
| GET | `/staff/:id/availability` | authenticated |
| PUT | `/staff/:id/availability`, POST `/staff/:id/availability/restore` | own hours: Doctor/Staff; others': Admin only |
| POST | `/staff/:id/deactivate` · `/reactivate` | Admin only; admin cannot be deactivated |

No cancel/no-show/complete endpoint exists — the frontend lifecycle has
none (decline is the cancel path; queue Done completes a visit).

The frontend still runs in seed mode until module parity; do not deploy
publicly before real auth is verified against the live database.
