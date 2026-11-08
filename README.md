# TokenLens (prototype)

Hover any element on a live site to see its real color, radius, spacing and type, checked against that site's own design tokens (CSS custom properties). Click an element to leave a note, then **Copy for agent** to get a compact markdown spec you can paste into Claude Code or Cursor. No screenshots needed.

## Run

```bash
node build.mjs          # writes dist/index.html (install page + bookmarklet) and dist/tokenlens.js
python3 -m http.server 4477 --directory dist
```

Open http://localhost:4477, drag **◎ TokenLens** to the bookmarks bar, then click it on any site. If the site blocks the bookmark, paste `dist/tokenlens.js` into the DevTools console instead.

## What it detects

- **Tokens:** every `--*` variable on `:root` (skipping Tailwind's internal `--tw-*` variables), classified by name and value into colors, spacing, radius, type scale, fonts and shadows. Tailwind v4's `--spacing` is treated as a scale. shadcn-style raw HSL values and `oklch()`/`lab()` colors are supported.
- **Per element:** text color, background, border, radius, padding, margin, gap, font size and family, and shadow. Each value shows ✓ with the token name, or ⚠ with the nearest token.
- **No tokens on the page?** Paste them (as CSS variables or JSON) in the Tokens tab, or it falls back to checking a 4px grid.

## Limits (prototype)

- Notes live in `localStorage` for that page in that browser, so nothing is shared yet.
- Source file / component name only shows in dev builds, or on elements tagged with `data-source`.
- Margins that look like `auto` centering are ignored.
