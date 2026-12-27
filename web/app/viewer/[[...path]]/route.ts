import type { NextRequest } from 'next/server';
import { projectByKey, type Project } from '@/lib/db';
import { APP_ORIGIN, VIEW_ORIGIN, canView, inBounds, viewUrl } from '@/lib/view';

// Every request to VIEW_ORIGIN is rewritten here (see next.config.mjs).
//   /__cc/<key>    remembers the project in a cookie, then opens the prototype
//   a page visit   gets a split view: the prototype in a frame, the comments panel beside it
//   anything else  is fetched from that project's prototype
export const dynamic = 'force-dynamic';

const COOKIE = 'cc_view';
const esc = (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

function message(title: string, text: string, key = '', status = 502) {
  const link = key ? `<p><a target="_top" href="${esc(`${APP_ORIGIN}/p/${key}`)}">See other ways to comment</a></p>` : `<p><a target="_top" href="${esc(APP_ORIGIN)}">Go to Crystal Clear</a></p>`;
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title>` +
    `<style>body{margin:0;background:#f7f7f5;color:#17181c;font:15px/1.5 ui-sans-serif,system-ui,sans-serif}main{max-width:520px;margin:0 auto;padding:96px 16px}h1{font-size:24px;line-height:1.2;margin:0 0 8px}p{color:#5f636b;margin:0 0 12px}a{color:inherit}</style>` +
    `<script>try{parent.document.body.classList.add('no-side')}catch{}</script><main><h1>${esc(title)}</h1><p>${esc(text)}</p>${link}</main></html>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } },
  );
}

// Every file on a page comes through here, so remember projects briefly instead of asking the database each time.
const seen = new Map<string, { at: number; project: Project }>();
async function cachedProject(key: string) {
  const hit = seen.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.project;
  const project = await projectByKey(key);
  if (seen.size > 500) seen.clear();
  if (project) seen.set(key, { at: Date.now(), project });
  return project;
}

async function open(key: string, to: string | null) {
  const project = await projectByKey(key);
  if (!project) return message('Project not found', 'Check that you copied the whole link.', '', 404);
  if (!canView(project.site_url)) return message('This site can’t be opened here', 'It needs one of the other ways to comment.', key, 400);
  const site = new URL(project.site_url!);
  let dest = new URL(site.pathname + site.search, VIEW_ORIGIN);
  if (to) {
    try { const t = new URL(to, VIEW_ORIGIN); if (t.origin === VIEW_ORIGIN) dest = t; } catch { /* keep the default page */ }
  }
  return new Response(null, {
    status: 302,
    headers: {
      Location: dest.toString(),
      'Cache-Control': 'no-store',
      'Set-Cookie': `${COOKIE}=${project.share_key}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax${VIEW_ORIGIN.startsWith('https:') ? '; Secure' : ''}`,
    },
  });
}

// Marks the frame's own request: browsers may refuse a frame with the same address as the page around it.
const FRAME = '__cc_frame=1';

/** The split view. It shows right away, while the prototype is still loading. */
function splitView(path: string, search: string, name: string) {
  const src = path + (search ? search + '&' : '?') + FRAME;
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(name)} · Crystal Clear</title>` +
    `<style>html,body{height:100%}body{margin:0;display:flex;background:#fff;font:13px/1.5 ui-sans-serif,system-ui,sans-serif;color:#52525b}#cc-frame{flex:1;min-width:0;min-height:0;border:0;background:#fff}#cc-side{position:relative;flex:0 0 384px;box-sizing:border-box}#cc-side p{margin:0;padding:22px 16px;background:#ff8ac3;color:#1b1016;font-size:15px;font-weight:600}.left{flex-direction:row-reverse}.no-side #cc-side{display:none}` +
    `@media(max-width:759px){body,.left{flex-direction:column}#cc-side{flex-basis:45%}}</style>` +
    `<body><iframe id="cc-frame" title="Prototype" allow="clipboard-write; fullscreen" src="${esc(src)}"></iframe><div id="cc-side"><p role="status">Opening your prototype…</p></div></body></html>`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } },
  );
}

/**
 * Runs first in <head> and removes itself so the framework never sees it. The overlay starts shortly after
 * the page is readable (a moment for the framework to hydrate), without waiting for slow images.
 */
function overlayTag(key: string, site: string) {
  const cfg = JSON.stringify({ api: APP_ORIGIN, key, embed: true, site, share: viewUrl(key) }).replace(/</g, '\\u003c');
  return `<script>(()=>{document.currentScript.remove();const f=window.frameElement;if(window!==parent&&f?.id!=='cc-frame')return;` + // the prototype's own frames
    `const c=${cfg};c.shell=!!f;const q=location.search.replace(/[?&]${FRAME}/,'');if(q!==location.search)history.replaceState(history.state,'',location.pathname+q+location.hash);` +
    // Other sites can't be commented on (and often refuse to be framed), so open them in a new tab.
    `addEventListener('click',e=>{const a=e.target.closest?.('a[href]');if(a&&/^http/.test(a.protocol)&&a.origin!==location.origin&&!a.target){a.target='_blank';a.rel='noopener'}},true);` +
    `let on=0;const go=()=>{if(on)return;on=1;window.__CRYSTALCLEAR_CONFIG=c;` +
    `const s=document.createElement('script');s.src=c.api+'/cc.js';document.head.appendChild(s)};addEventListener('load',go);addEventListener('DOMContentLoaded',()=>setTimeout(go,500))})()</script>`;
}

function inject(html: string, tag: string) {
  const m = /<head(\s[^>]*)?>/i.exec(html) ?? /<html(\s[^>]*)?>/i.exec(html) ?? /<!doctype[^>]*>/i.exec(html);
  const at = m ? m.index + m[0].length : 0;
  return html.slice(0, at) + tag + html.slice(at);
}

// Cookies are never passed either way: all prototypes share this address, so one could read another's.
const DROP_REQ = /^(host|cookie|connection|content-length|accept-encoding|forwarded|x-forwarded-.*|x-real-ip|x-vercel-.*|x-middleware-.*|x-invoke-.*|x-matched-path|transfer-encoding|upgrade|keep-alive|te|expect)$/;
const DROP_RES = /^(set-cookie|content-security-policy.*|x-frame-options|strict-transport-security|content-encoding|content-length|transfer-encoding|connection|keep-alive|clear-site-data|cache-control|cdn-cache-control|vercel-cdn-cache-control|expires|age|vary|alt-svc|link|report-to|nel|cross-origin-.*|x-vercel-.*|x-matched-path|x-robots-tag)$/;

async function handle(req: NextRequest) {
  const here = new URL(req.url);
  const path = here.pathname.replace(/^\/viewer(?=\/|$)/, '') || '/';
  const entry = /^\/__cc\/([\w-]+)\/?$/.exec(path);
  if (entry) return open(entry[1], here.searchParams.get('to'));

  const key = req.cookies.get(COOKIE)?.value;
  const project = key ? await cachedProject(key) : null;
  if (!key || !project || !canView(project.site_url)) return message('Open your comment link again', 'This browser no longer knows which prototype to show.', '', 400);
  // A service worker would stay behind and take over the next prototype opened here.
  if (req.headers.get('service-worker')) return new Response(null, { status: 403 });

  const site = new URL(project.site_url!);
  // Set path and search separately: resolving "//host" as a URL would leave the prototype.
  const target = new URL(site.origin);
  target.pathname = path;
  target.search = here.search.replace(new RegExp(`[?&]${FRAME}`), '');

  if (!inBounds(target)) return message('Page not found', 'The practice site only has a few pages.', key, 404);

  const headers = new Headers();
  req.headers.forEach((v, k) => { if (!DROP_REQ.test(k)) headers.set(k, v); });
  if (headers.has('origin')) headers.set('origin', site.origin);
  if (headers.has('referer')) headers.set('referer', headers.get('referer')!.replace(VIEW_ORIGIN, site.origin).replace(new RegExp(`[?&]${FRAME}`), ''));
  const dest = req.headers.get('sec-fetch-dest');
  if (dest === 'document' && req.method === 'GET') return splitView(path, here.search, project.name);
  const isPage = dest === 'iframe' || (!dest && req.method === 'GET');
  if (isPage) { headers.delete('if-none-match'); headers.delete('if-modified-since'); }

  let res: Response;
  try {
    res = await fetch(target, {
      method: req.method, headers, redirect: 'manual', cache: 'no-store',
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : await req.arrayBuffer(),
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    return message('The prototype didn’t respond', `Check that ${site.host} opens in a normal tab.`, key);
  }

  const out = new Headers({ 'X-Robots-Tag': 'noindex' });
  res.headers.forEach((v, k) => { if (!DROP_RES.test(k)) out.set(k, v); });
  // Files keep the prototype's own caching, in this browser only. Vary: Cookie keeps two prototypes
  // with the same file names apart, since the cookie says which one is open.
  const cache = res.headers.get('cache-control');
  out.set('Vary', ['Cookie', res.headers.get('vary')].filter(Boolean).join(', '));
  if (isPage || !cache || res.status >= 400) {
    out.set('Cache-Control', 'private, no-store');
    out.delete('etag'); out.delete('last-modified');
  } else {
    out.set('Cache-Control', 'private, ' + cache.split(',').map(d => d.trim()).filter(d => !/^(public|private|s-maxage=.*)$/i.test(d)).join(', '));
  }

  const location = res.headers.get('location');
  if (location) {
    const to = new URL(location, target);
    if (to.origin === site.origin) out.set('location', to.pathname + to.search + to.hash);
    else if (isPage) return message('This page leaves the prototype', `It sends visitors to ${to.host}, usually to sign in. If this is a protected Vercel preview, use your public production link instead.`, key, 200);
  }
  if (isPage && res.status === 401) return message('This prototype is private', 'It asks for a login. If it’s a protected Vercel preview, use your public production link instead.', key, 200);

  const body = [204, 205, 304].includes(res.status) || req.method === 'HEAD' ? null
    : isPage && /text\/html/i.test(res.headers.get('content-type') ?? '') ? inject(await res.text(), overlayTag(key, site.origin))
    : res.body;
  return new Response(body, { status: res.status, headers: out });
}

export { handle as GET, handle as HEAD, handle as POST, handle as PUT, handle as PATCH, handle as DELETE, handle as OPTIONS };
