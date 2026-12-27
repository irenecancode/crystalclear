// The viewer: opens a pasted prototype link through our own (separate) address with the overlay added,
// so nobody has to install anything.

export const VIEW_ORIGIN = (process.env.VIEW_ORIGIN ?? '').replace(/\/$/, '');
export const APP_ORIGIN = (process.env.APP_ORIGIN ?? '').replace(/\/$/, '');

// Only prototype hosting. Projects need no account, so proxying any site would let anyone
// put a copy of, say, a bank's login page on our address.
const HOSTS = [
  'vercel.app', 'netlify.app', 'pages.dev', 'workers.dev', 'github.io', 'lovable.app', 'bolt.host',
  'replit.app', 'web.app', 'firebaseapp.com', 'onrender.com', 'surge.sh', 'fly.dev', 'up.railway.app', 'figma.site',
];

// Our own practice site for people without a link. The only part of this app the viewer may open.
const EXAMPLE = '/example/';
export const EXAMPLE_URL = `${APP_ORIGIN}${EXAMPLE}index.html`;
/** False when a project on our own address asks for anything outside the practice site. */
export const inBounds = (target: URL) => target.origin !== APP_ORIGIN || target.pathname.startsWith(EXAMPLE);

export function canView(url: string | URL | null | undefined): boolean {
  if (!VIEW_ORIGIN || !APP_ORIGIN || !url) return false;
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.href === EXAMPLE_URL) return true;
  if (u.origin === VIEW_ORIGIN || u.origin === APP_ORIGIN || u.username || u.password) return false;
  if (process.env.NODE_ENV === 'development' && u.hostname === 'localhost') return true;
  return u.protocol === 'https:' && !u.port && HOSTS.some(h => u.hostname.endsWith('.' + h));
}

/** The link collaborators open. `to` is an optional path on the prototype. */
export const viewUrl = (key: string, to?: string) => `${VIEW_ORIGIN}/__cc/${key}${to ? `?to=${encodeURIComponent(to)}` : ''}`;
