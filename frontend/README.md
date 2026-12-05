# Resource Navigator: frontend

React (Vite) and Tailwind CSS interface for the Community Resource Navigator. It talks to
the Express backend only through JSON requests. All calls live in `src/api/client.js`, so
the AI integration can change what the backend returns without touching the pages.

## Run locally

Start the backend first (see [`../backend/README.md`](../backend/README.md)) on port 3000. Then:

```bash
cd frontend
npm install
npm run dev        # http://localhost:5173
```

In development, Vite proxies `/api` and `/health` to `http://localhost:3000`, so no CORS setup
is needed. To use a backend on another port: `BACKEND_URL=http://localhost:4000 npm run dev`.

## Structure

```
src/
  api/client.js        every backend call (search, resources, cities, service types)
  context/             app state: selected city and the latest search (memory only)
  components/          Header, SearchBar, ResourceCard, badges, status messages, search progress
  pages/               Home (search), Resources (browse), ResourceDetail, About (incl. privacy)
  admin/               staff sign-in (/admin/login) and dashboard (/admin)
  lib/                 formatting, category colours, sorting, useApi hook
```

Privacy (FR12): the search text is kept in memory only. It is never put in the URL,
localStorage or analytics.

## Admin

Staff sign in at `/admin/login`. Create an account first with `npm run admin:create` in
`backend/server` (see the backend README). The session is an httpOnly cookie set by the
backend; the frontend never sees or stores the token.

## Checks

```bash
npm run lint           # ESLint, including jsx-a11y accessibility rules
npm run format:check
npm test               # Vitest + Testing Library
npm run build
```

## Deploying (Vercel)

Set the project root to `frontend` and add two environment variables in Vercel:

- `BACKEND_URL`: the backend's address, e.g. `https://your-app.up.railway.app` (no trailing slash)
- `PROXY_SECRET`: the same secret as the backend's `PROXY_SECRET`

`vercel.json` forwards `/api/*` to `BACKEND_URL` and adds the secret as an `x-proxy-secret`
header. The backend refuses `/api` requests without it, so nobody can call the backend directly
and fake their IP address to get around rate limits. The browser only talks to the Vercel
domain, so there is no CORS setup and the admin cookie works. Leave `VITE_API_URL` empty.
Every other route is sent to `index.html`, so refreshing on `/resources/8` works.
