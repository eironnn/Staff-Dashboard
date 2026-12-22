# CarePaws backend (NestJS API)

Phase 1 thin slice: auth + staff + pets + appointments. Plan and security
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
| GET | `/appointments` | authenticated |
| POST | `/appointments/:id/confirm` · `/decline` | Admin/Doctor any; Staff & Groomer own grooming only |
| GET | `/staff` | Admin, Doctor |
| POST | `/staff/:id/deactivate` · `/reactivate` | Admin only; admin cannot be deactivated |

The frontend still runs in seed mode until module parity; do not deploy
publicly before real auth is verified against the live database.
