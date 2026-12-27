import { randomBytes } from 'node:crypto';
import { db } from '@/lib/db';
import { EXAMPLE_URL, canView, viewUrl } from '@/lib/view';
import { body, err, json, preflight, str } from '@/lib/http';

export const OPTIONS = preflight;

/** Accepts "my-app.vercel.app" or a full URL; returns a normalized http(s) URL or null. */
function normalizeUrl(input: string): URL | null {
  const raw = input.trim();
  if (!raw) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!/^https?:$/.test(u.protocol) || (!u.hostname.includes('.') && u.hostname !== 'localhost')) return null;
    u.hash = '';
    return u;
  } catch {
    return null;
  }
}

/** "checkout-proto-abc123.vercel.app" -> "checkout-proto-abc123" */
const nameFrom = (u: URL) => u.hostname.replace(/^www\./, '').replace(/\.(vercel\.app|netlify\.app|pages\.dev|github\.io)$/, '');

// POST /api/projects { url, name? } or { example: true } -> { project }
// No accounts yet: whoever holds the share_key can read and write the project's notes.
export async function POST(req: Request) {
  const b = await body(req);
  const example = b?.example === true; // our practice site; everyone gets their own copy of the comments
  const site = example ? normalizeUrl(EXAMPLE_URL) : normalizeUrl(str(b?.url, 2000));
  if (!site) return err('Paste a link to your prototype, like my-app.vercel.app');
  const name = example ? 'Good Dog Bakery (example)' : str(b?.name, 120) || nameFrom(site);
  const shareKey = randomBytes(16).toString('base64url');
  const [project] = await db()`
    insert into projects (name, share_key, site_url) values (${name}, ${shareKey}, ${site.toString()})
    returning id, name, share_key, site_url, created_at`;
  // comment_url opens the prototype with the overlay already on it; null when the site needs manual setup.
  return json({ project, comment_url: canView(site) ? viewUrl(shareKey) : null }, 201);
}
