# CarePaws Staff Dashboard

Next.js App Router project adapted from the supplied standalone dashboard.

## Run locally

Requires Node.js 20.9 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:3000.

## Structure

- `app/` contains the Next.js route, root layout, and dashboard styles.
- `components/dashboard.tsx` loads the dashboard view and starts its browser-side interactions after the markup is mounted.
- `public/dashboard.html` contains the screen markup and embedded image assets.
- `public/dashboard.js` contains the original dashboard interactions.

The supplied dashboard is a front-end prototype. Its sample sign-in and dashboard data remain client-side; this project does not add authentication or a server/database connection.
