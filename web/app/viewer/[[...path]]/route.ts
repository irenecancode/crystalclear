import type { NextRequest } from 'next/server';
import { projectByKey, type Project } from '@/lib/db';
import { APP_ORIGIN, EXAMPLE_URL, VIEW_ORIGIN, canView, inBounds, viewUrl } from '@/lib/view';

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
      'Set-Cookie': `${COOKIE}=${key}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax${VIEW_ORIGIN.startsWith('https:') ? '; Secure' : ''}`,
    },
  });
}

// Marks the frame's own request: browsers may refuse a frame with the same address as the page around it.
const FRAME = '__cc_frame=1';

/** The split view. It shows right away, while the prototype is still loading. */
function splitView(path: string, search: string, name: string, example: boolean, readonly: boolean) {
  const src = path + (search ? search + '&' : '?') + FRAME;
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(name)} · Crystal Clear</title>` +
    `<style>html,body{height:100%}body{margin:0;display:flex;background:#fff;font:13px/1.5 ui-sans-serif,system-ui,sans-serif;color:#52525b}#cc-main{display:flex;flex-direction:column;flex:1;min-width:0;min-height:0}#cc-top{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 24px;padding:12px 20px;background:#2a1a10;color:#fffaf0;font:15px/1.5 'CC Sans',ui-sans-serif,system-ui,sans-serif}#cc-top a{color:#ffd45e;font-weight:600}#cc-top a:focus-visible{outline:3px solid #ffd45e;outline-offset:3px}#cc-work{display:flex;flex:1;min-height:0;min-width:0}#cc-tools{position:relative;z-index:2;flex:0 0 66px;background:#f0e6eb}.no-side #cc-tools{display:none}#cc-stage{position:relative;flex:1;min-width:0;min-height:0;overflow:hidden}#cc-pan{height:100%;overflow:hidden}#cc-device{width:100%;height:100%}#cc-frame{display:block;width:100%;height:100%;border:0;background:#fff}#cc-bar,#cc-status,#cc-device>b{display:none}#cc-side{position:relative;flex:0 0 384px;box-sizing:border-box}#cc-side p{margin:0;padding:22px 16px;background:#ff8ac3;color:#1b1016;font-size:15px;font-weight:600}.left,.left #cc-work{flex-direction:row-reverse}.no-side #cc-side{display:none}` +
    // A device around the prototype (picked in the panel, see DEVICES in crystalclear.js). The black edge is its border.
    `.on{background:#f0e6eb}.on #cc-pan{position:absolute;inset:0 0 56px;height:auto}.on #cc-room{position:absolute;width:1px;height:1px}.on #cc-device{position:absolute;transform-origin:0 0;box-sizing:content-box;border:solid #1b1016;border-radius:66px;box-shadow:0 0 0 2px #6b5862,0 24px 60px rgba(27,16,22,.3)}.on #cc-frame{border-radius:0 0 54px 54px}` +
    `.on #cc-status{display:flex;align-items:center;justify-content:space-between;position:absolute;left:0;right:0;top:0;box-sizing:border-box;padding:4px 30px 0 46px;font:600 17px/1 -apple-system,system-ui,sans-serif}.on .dot #cc-status{padding:0 20px;font-size:14px}.on .home #cc-status,.on .pad #cc-status{padding:0 8px;font-size:12px}.on .pad #cc-status{padding:0 24px}.on .notch #cc-status{padding:0 22px 0 34px}.on .home #cc-status svg,.on .pad #cc-status svg,.on .dot #cc-status svg{height:12px;width:54px}` +
    `.on #cc-device>b{display:block;position:absolute;left:50%;transform:translateX(-50%);background:#1b1016}.on .island>b{top:13px;width:120px;height:34px;border-radius:17px}.on .notch>b{top:-1px;width:162px;height:33px;border-radius:0 0 20px 20px}.on .dot{border-radius:44px!important}.on .dot>b{top:9px;width:18px;height:18px;border-radius:50%}.on .dot #cc-frame{border-radius:0 0 34px 34px}` +
    `.on .home{border-radius:54px!important}.on .home #cc-frame{border-radius:0}.on .home>b{bottom:-70px;width:52px;height:52px;border-radius:50%;box-shadow:0 0 0 3px #6b5862}.on .pad{border-radius:46px!important}.on .pad>b{display:none!important}.on .pad #cc-frame{border-radius:0 0 22px 22px}` +
    `.on #cc-bar{display:flex;align-items:center;justify-content:center;gap:14px;position:absolute;left:0;right:0;bottom:0;height:56px;font-size:13px;color:#5d4d56;white-space:nowrap}#cc-size{margin:0}#cc-zoom{display:flex;background:#fff;border-radius:999px;box-shadow:0 0 0 1px #b79fab}#cc-zoom button{min-width:36px;height:34px;padding:0;border:0;border-radius:999px;background:none;color:#1b1016;font-family:inherit;font-size:13px;font-weight:600;cursor:pointer}#cc-zoom button:nth-child(2){min-width:48px}#cc-zoom svg{display:block;margin:auto}#cc-zoom button:hover{background:#ffe9f3}#cc-zoom button[aria-disabled=true]{opacity:.35;cursor:default;background:none}#cc-zoom button:focus-visible{outline:3px solid #a8185f;outline-offset:1px}` +
    `@media(max-width:759px){body,.left{flex-direction:column}#cc-side{flex-basis:45%}#cc-work,.left #cc-work{flex-direction:column-reverse}#cc-tools{flex-basis:52px}}</style>` +
    `<body><div id="cc-main">${example ? `<div id="cc-top"><span><b>Practice site.</b> Five things are wrong on the Cakes page. Click one and say what should change.</span><a href="${esc(APP_ORIGIN)}/">← Back to Crystal Clear</a></div>` : ''}<div id="cc-work">${readonly ? '' : '<div id="cc-tools"></div>'}<div id="cc-stage"><div id="cc-pan"><div id="cc-device"><div id="cc-status" aria-hidden="true"><span>9:41</span><svg width="72" height="16" viewBox="0 0 72 16" fill="currentColor"><rect x="1" y="9" width="3" height="5" rx="1"/><rect x="6" y="7" width="3" height="7" rx="1"/><rect x="11" y="4.500" width="3" height="9.500" rx="1"/><rect x="16" y="2" width="3" height="12" rx="1"/><path d="M33 14l2.600-3a3.900 3.900 0 0 0-5.200 0z"/><path d="M28.200 8.400a7 7 0 0 1 9.600 0M25.400 5.300a11.200 11.200 0 0 1 15.200 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><rect x="46.600" y="2.600" width="21.800" height="10.800" rx="3.400" fill="none" stroke="currentColor" stroke-width="1.200" opacity=".5"/><rect x="48.500" y="4.500" width="18" height="7" rx="1.800"/><path d="M70 6v4a2.200 2.200 0 0 0 0-4z" opacity=".5"/></svg></div><b></b><iframe id="cc-frame" title="Prototype" allow="clipboard-write; fullscreen" src="${esc(src)}"></iframe></div><i id="cc-room"></i></div><div id="cc-bar"><p id="cc-size"></p><div id="cc-zoom" role="group" aria-label="Zoom"><button type="button" aria-label="Zoom out" title="Zoom out"><svg width="14" height="14" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M2 7h10"/></svg></button><button type="button" title="Fit to window"></button><button type="button" aria-label="Zoom in" title="Zoom in"><svg width="14" height="14" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M2 7h10M7 2v10"/></svg></button></div></div></div></div></div><div id="cc-side"><p role="status">Opening your prototype…</p></div></body></html>`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } },
  );
}

/**
 * Runs first in <head> and removes itself so the framework never sees it. The overlay starts shortly after
 * the page is readable (a moment for the framework to hydrate), without waiting for slow images.
 */
function overlayTag(key: string, site: string, example: boolean, readonly: boolean) {
  const cfg = JSON.stringify({ api: APP_ORIGIN, key, embed: true, site, share: viewUrl(key), readonly }).replace(/</g, '\\u003c');
  // The practice site's own banner is shown above the frame instead, so it isn't part of the phone's screen.
  return `${example ? '<style>.practice{display:none!important}</style>' : ''}<script>(()=>{document.currentScript.remove();const f=window.frameElement;if(window!==parent&&f?.id!=='cc-frame')return;` + // the prototype's own frames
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
  if (dest === 'document' && req.method === 'GET') return splitView(path, here.search, project.name, project.site_url === EXAMPLE_URL, !project.can_comment);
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
    : isPage && /text\/html/i.test(res.headers.get('content-type') ?? '') ? inject(await res.text(), overlayTag(key, site.origin, project.site_url === EXAMPLE_URL, !project.can_comment))
    : res.body;
  return new Response(body, { status: res.status, headers: out });
}

export { handle as GET, handle as HEAD, handle as POST, handle as PUT, handle as PATCH, handle as DELETE, handle as OPTIONS };
