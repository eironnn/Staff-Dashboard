# CarePaws Staff Dashboard — Run it

## Start

```bash
npm install
npm run dev
```

Open http://localhost:3000.

## Sign in

Choose an account on the sign-in screen — no password is needed for the
account chooser:

- **Admin (Joanne)** — clinic owner, full access including admin tools.
- **Doctor** — clinical tools plus the full staff feature set, Analytics,
  and Announcements.
- **Staff & Groomer** — front desk + grooming tools and Announcements
  (Analytics, Triage, and Admin are hidden for this role).


## What it does

Daily-flow navigation (Today → Appointments → Check-in → Triage → Inbox →
Orders → My work), global search across pets, clients, products, orders,
invoices, and pages, connected flows (pickup deducts inventory, a completed
visit creates a Billing invoice), undo layers for changing actions, role
workspaces, admin tools, medical records, clients, billing, check-in,
inventory, and analytics.

## Please note

This build is seed-backed with sample data and has no backend yet: data
resets on server restart, and there is no real authentication, payment,
or SMS sending yet. The sample pets, clients, orders, invoices, inventory,
and the three role accounts are kept in place so the system stays usable
until the backend is built.
