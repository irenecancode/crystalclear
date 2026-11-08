# Crystal Clear (prototype)

Hover any element on a live site to see its real color, radius, spacing and type, checked against that site's own design tokens (CSS custom properties). Click an element to leave a note. Everyone with the project link sees the same notes and threads, and **Copy for agent** gives you a compact markdown spec to paste into Claude Code or Cursor.

## Repo layout

| Path | What |
|---|---|
| `src/crystalclear.js` | The overlay (hover inspector, token matching, notes UI). Plain JS, no dependencies. |
| `build.mjs` | Builds the overlay into `web/public/cc.js` and `dist/` (a standalone bookmarklet with local-only notes). |
| `web/` | Next.js app: notes API, project pages, and hosting for `cc.js`. |
| `web/db/migrations/` | Postgres schema (projects → notes → replies). |
| `docker-compose.yml` | Local Postgres for development. |

## Run locally

```bash
docker compose up -d                       # Postgres on :54329
cd web && cp .env.example .env.local
npm install && npm run db:migrate
PORT=3077 npm run dev                      # also rebuilds the overlay
```

1. Open http://localhost:3077 and create a project.
2. On the project page, drag the pink bookmarklet to your bookmarks bar.
3. Open a page, click the bookmark, select an element and add a note. It shows up on the project page and for anyone else using the same bookmarklet.

## How sharing works (for now)

- **No accounts.** The project's `share_key` (in its URL) is the password. Anyone holding it can read, add, reply to and resolve notes.
- Each browser gets a random author id and a display name. Only the author can edit or delete their own note.
- Shared notes refresh about every 4 seconds (polling, not real-time yet).
- API: `GET/POST /api/p/:key/notes?page=`, `GET/PATCH/DELETE /api/p/:key/notes/:id`, `POST /api/p/:key/notes/:id/replies`. Replies take `author_kind: "agent"`, so an agent can post into a thread as itself.

## Deploying

The app needs a Postgres `DATABASE_URL`. On Vercel, add Neon from the project's **Storage** tab and it sets the variable for you. Migrations run automatically during `npm run build` whenever a database is configured.

A bookmarklet loads `cc.js` from wherever the app runs. A deployed (https) prototype can't reliably load from `localhost`, so test on your real Vercel site after the app is deployed.

## Limits

- No sign-in, rate limiting or spam protection yet. Keep share links private.
- Source file / component name only shows in dev builds, or on elements tagged with `data-source`.
- Margins that look like `auto` centering are ignored.
