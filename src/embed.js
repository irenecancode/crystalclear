/*
 * Crystal Clear — one-line install.
 * <script src="https://<crystal-clear-app>/embed.js" async></script>
 * Does nothing for regular visitors. When the page is opened with ?cc=<project key>, it loads the
 * overlay in shared mode and remembers the key for this tab, so it survives page changes.
 */
(() => {
  'use strict';
  if (window.__CRYSTALCLEAR_EMBED) return;
  const tag = document.currentScript || document.querySelector('script[src*="/embed.js"]');
  if (!tag) return;
  const api = new URL(tag.src).origin;
  const STORE = 'crystalclear:key';
  let key = new URLSearchParams(location.search).get('cc');
  try { if (key) sessionStorage.setItem(STORE, key); else key = sessionStorage.getItem(STORE); } catch { /* storage blocked */ }
  if (!key) return;
  window.__CRYSTALCLEAR_EMBED = true;

  let started = false;
  const start = () => {
    if (started || window.__crystalclear) return; // the bookmark may have opened it already
    started = true;
    const share = new URL(location.origin + location.pathname);
    share.searchParams.set('cc', key);
    window.__CRYSTALCLEAR_CONFIG = { api, key, embed: true, share: share.toString() };
    const s = document.createElement('script');
    s.src = api + '/cc.js';
    s.onerror = () => alert('Crystal Clear could not load. This site may block outside scripts.');
    document.head.appendChild(s);
  };
  // Give the framework a moment to hydrate, but don't wait for slow images.
  const soon = () => setTimeout(start, 500);
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', soon, { once: true }); else soon();
})();
