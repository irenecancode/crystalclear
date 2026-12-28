# Crystal Clear (prototype)

Hover any element on a live site to see its real color, radius, spacing and type, checked against that site's own design tokens (CSS custom properties). Click an element to leave a note, press **Compare** beside it to compare it with another, try the site's own colors on it live, or double-click a word (or drag across a phrase) to comment on the text itself. Everyone with the project link sees the same notes and threads. The **⋯** button exports in two formats: a PDF for people (pictures of the page with each comment marked) and compact text for Claude Code or Cursor, which costs far fewer tokens than the PDF.

## Repo layout

| Path | What |
|---|---|
| `src/crystalclear.js` | The overlay (hover inspector, token matching, notes UI). Plain JS, no dependencies. |
| `src/embed.js` | One-line install. Loads the overlay only when the page is opened with `?cc=<project key>`. |
| `build.mjs` | Builds the overlay into `web/public/` (`cc.js`, `embed.js`) and `dist/` (a standalone bookmarklet with local-only notes). |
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
2. The prototype opens in the viewer with the overlay on. Select an element and add a note.
3. **Share** in the panel gives collaborators the same view.

### Three ways to open the overlay

| Way | Setup | Use when |
|---|---|---|
| Viewer (default) | None | The prototype is public and on a known prototype host (list in `web/lib/view.ts`) |
| One line, `embed.js` | Owner adds a script tag, then shares `?cc=<key>` links | The prototype needs a login or uses a custom domain |
| Bookmarklet | Each person adds a bookmark | Nobody can edit the site |

### The viewer

`VIEW_ORIGIN` is a second address pointing at the same app. Requests to it are fetched from the prototype and returned with the overlay added (`web/app/viewer`). A page visit gets a split view: the prototype in a frame, and the comments panel beside it. It must be a different address from `APP_ORIGIN`, because prototype code runs there. Without both variables the viewer is off and projects fall back to the other two ways.

- Cookies are never passed through, so prototypes with cookie logins don't work in it.
- All prototypes share one address: one prototype at a time per browser, and they share `localStorage`. A custom domain with a subdomain per project would fix both.
- Links hard-coded to the prototype's full address leave the viewer. WebSockets aren't supported.

## How sharing works (for now)

- **No accounts.** The project's `share_key` (in its URL) is the password. Anyone holding it can read, add, reply to and resolve notes.
- **View-only link.** Each project also has a `view_key`. It opens the same prototype and notes, but every write returns 403 and `share_key` is never sent to it.
- **Drawings and stickers** are notes with a `mark`. Positions are fractions of the element they sit on, so they follow it across layouts. Stickers (`web/public/stickers`, each with a `-dark` version) never count as comments; only their author can move, resize or remove them.
- **Agents.** `GET /api/p/:key/agent` is every open note as short plain text (`?all=1` adds the done ones), with the commands to reply. Share > Invite an AI agent copies a message pointing to it.
- The install line never contains the key, so it is safe to commit. The key only travels in the comment link, and is kept in `sessionStorage` for that tab. It is visible to the prototype's own scripts and analytics.
- Each browser gets a random author id and a display name. Only the author can edit or delete their own note.
- Shared notes refresh about every 4 seconds (polling, not real-time yet).
- API: `GET/POST /api/p/:key/notes?page=`, `GET/PATCH/DELETE /api/p/:key/notes/:id`, `POST /api/p/:key/notes/:id/replies`. Replies take `author_kind: "agent"`, so an agent can post into a thread as itself.

## Deploying

The app needs a Postgres `DATABASE_URL`. On Vercel, add Neon from the project's **Storage** tab and it sets the variable for you. Migrations run automatically during `npm run build` whenever a database is configured.

The install line and the bookmarklet load `cc.js` from wherever the app runs. A deployed (https) prototype can't reliably load from `localhost`, so test on your real Vercel site after the app is deployed.

## Limits

- No sign-in, rate limiting or spam protection yet. Keep share links private.
- Source file / component name only shows in dev builds, or on elements tagged with `data-source`.
- Margins that look like `auto` centering are ignored.
