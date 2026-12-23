# perwaani-app

Perwaani's cargo, ticketing, bookings, money transfer and invoicing app. React with Vite; data in Supabase.

## Commands

| Command | What it does |
|---|---|
| `npm install` | Install dependencies (once, and after pulling changes to `package.json`) |
| `npm run dev` | Run the app at http://localhost:3000, reloading on changes |
| `npm test` | Run the tests (`npx vitest run` to run once) |
| `npm run lint` | Check the code with ESLint |
| `npm run build` | Build the site into `build/` |
| `npm run preview` | Serve the built site to check it before deploying |

`node --test supabase/functions/admin-users/handler.test.ts` runs the admin-users function's tests.

## Where things are

- `src/App.jsx`: the shell, navigation and sign-in state
- `src/pages/`: one file per screen
- `src/components/`: shared UI pieces and the global search
- `src/lib/`: Supabase access, formatting, validation, hooks and transfer rules
- `src/print/`: the printed invoice, ticket and transfer receipt
- `supabase/`: database scripts and the admin-users Edge Function. `AUDIT.md` lists the scripts in the order to run them on a new database
- `vercel.json`: the build settings and the browser security headers. A new outside service (fonts, APIs) must be added to its `Content-Security-Policy`, or the browser blocks it

Pushing to `main` deploys to Vercel.
