/*
 * Crystal Clear — prototype inspector overlay.
 * Hover any element on a live site to see its real styles matched against the
 * site's own design tokens (CSS custom properties). Click to select, write a note,
 * and copy all notes as compact, agent-ready markdown.
 *
 * Runs as a bookmarklet or pasted into the DevTools console. Notes are shared through the
 * Crystal Clear API when a project bookmarklet set window.__CRYSTALCLEAR_CONFIG, otherwise kept in localStorage.
 */
(() => {
  'use strict';
  if (window.__crystalclear) { window.__crystalclear.toggle(); return; }

  const LOGO = '__LOGO__'; // filled in by build.mjs
  const doc = document;
  const root = doc.documentElement;
  // In the viewer the address is ours, so notes are saved under the prototype's own address.
  const pageUrl = () => (window.__CRYSTALCLEAR_CONFIG?.site || location.origin) + location.pathname;
  let PAGE = pageUrl(); // updated on client-side navigation
  const LS_CUSTOM = 'crystalclear:custom-tokens';
  const LS_SIDE = 'crystalclear:side';
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked */ } },
  };
  const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)).replace(/[^A-Za-z0-9-]/g, '');

  /* ------------------------------------------------------------------ notes backend */

  // Who is commenting: a random per-browser id (not an account) + a display name.
  const me = { id: store.get('crystalclear:author-id', ''), name: store.get('crystalclear:author-name', '') };
  if (!me.id) { me.id = newId(); store.set('crystalclear:author-id', me.id); }

  // Shared mode when the project bookmarklet set a config; otherwise notes stay in this browser.
  const CFG = window.__CRYSTALCLEAR_CONFIG && window.__CRYSTALCLEAR_CONFIG.api && window.__CRYSTALCLEAR_CONFIG.key ? window.__CRYSTALCLEAR_CONFIG : null;

  const remoteBackend = CFG && (() => {
    const base = `${CFG.api.replace(/\/$/, '')}/api/p/${encodeURIComponent(CFG.key)}`;
    async function req(path, opts = {}) {
      const r = await fetch(base + path, { ...opts, headers: { 'Content-Type': 'application/json', 'X-CC-Author': me.id } });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
      return data;
    }
    const send = (method, data) => ({ method, body: JSON.stringify(data) });
    return {
      shared: true,
      list: () => req(`/notes?page=${encodeURIComponent(PAGE)}`).then(d => { backendInfo.pages = d.pages || []; return d.notes; }),
      add: n => req('/notes', send('POST', { ...n, page_url: PAGE, author_name: me.name })).then(d => d.note),
      update: (id, patch) => req(`/notes/${id}`, send('PATCH', patch)).then(d => d.note),
      remove: id => req(`/notes/${id}`, { method: 'DELETE' }),
      reply: (id, body) => req(`/notes/${id}/replies`, send('POST', { body, author_name: me.name })).then(d => d.note),
    };
  })();

  const localBackend = (() => {
    const storeKey = () => 'crystalclear:notes2:' + PAGE;
    const all = () => store.get(storeKey(), []);
    const save = list => store.set(storeKey(), list);
    const edit = (id, fn) => { const list = all(); const n = list.find(x => x.id === id); if (n) { fn(n); n.updated_at = new Date().toISOString(); save(list); } return n; };
    return {
      shared: false,
      list: async () => all(),
      add: async n => { const note = { ...n, id: newId(), page_url: PAGE, author_name: me.name || 'You', author_kind: 'human', status: 'open', replies: [], mine: true, created_at: new Date().toISOString() }; save([...all(), note]); return note; },
      update: async (id, patch) => edit(id, n => Object.assign(n, patch)),
      remove: async id => save(all().filter(n => n.id !== id)),
      reply: async (id, body) => edit(id, n => n.replies.push({ id: newId(), body, author_name: me.name || 'You', author_kind: 'human', mine: true, created_at: new Date().toISOString() })),
    };
  })();

  const backend = remoteBackend || localBackend;
  const backendInfo = { project: '', error: '' };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const round = n => Math.round(n * 100) / 100;
  const px = n => (n === 0 ? '0' : round(n) + 'px');

  /* ------------------------------------------------------------------ values */

  const canvas = doc.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const colorCache = new Map();
  const HSL_TRIPLET = /^-?[\d.]+(deg)?\s+[\d.]+%\s+[\d.]+%(\s*\/\s*[\d.]+%?)?$/; // shadcn-style "222 47% 11%"
  const NOT_COLOR = /^(inherit|initial|unset|revert|currentcolor|none|auto|normal)$/i;

  function toRGBA(raw) {
    if (raw == null) return null;
    const v = String(raw).trim();
    if (!v) return null;
    if (colorCache.has(v)) return colorCache.get(v);
    const s = HSL_TRIPLET.test(v) ? `hsl(${v})` : v;
    let out = null;
    if (!NOT_COLOR.test(s) && !/^-?[\d.]+[a-z%]*$/i.test(s) && CSS.supports('color', s)) {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#010203';
      ctx.fillStyle = s;
      ctx.fillRect(0, 0, 1, 1);
      if (ctx.fillStyle === '#010203' && s.toLowerCase() !== '#010203') {
        // Canvas didn't understand the syntax; let the CSS engine resolve it instead.
        ensureProbe();
        probe.style.color = s;
        const m = getComputedStyle(probe).color.match(/rgba?\(([^)]+)\)/);
        if (m) { const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); out = (p[3] ?? 1) === 0 ? null : [p[0], p[1], p[2], p[3] ?? 1]; }
      } else {
        const d = ctx.getImageData(0, 0, 1, 1).data;
        out = d[3] === 0 ? null : [d[0], d[1], d[2], Math.round(d[3] / 2.55) / 100];
      }
    }
    colorCache.set(v, out);
    return out;
  }
  const hex = c => '#' + c.slice(0, 3).map(n => n.toString(16).padStart(2, '0')).join('') + (c[3] < 1 ? ` @${Math.round(c[3] * 100)}%` : '');
  const cssColor = c => `rgba(${c[0]},${c[1]},${c[2]},${c[3]})`;
  function colorDist(a, b) {
    const rm = (a[0] + b[0]) / 2, dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
    return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db) + Math.abs(a[3] - b[3]) * 255;
  }

  const probe = doc.createElement('div');
  probe.style.cssText = 'position:absolute!important;visibility:hidden!important;pointer-events:none!important;left:-99999px;top:0;height:0;padding:0;border:0;margin:0;box-sizing:content-box;';
  const ensureProbe = () => { if (!probe.isConnected) (doc.body || root).appendChild(probe); };
  const pxCache = new Map();
  function toPx(raw) {
    const v = String(raw).trim();
    if (pxCache.has(v)) return pxCache.get(v);
    let out = null;
    if (v && !v.includes('%') && /\d/.test(v) && CSS.supports('width', v)) {
      ensureProbe();
      probe.style.width = '0px';
      probe.style.width = v;
      const w = parseFloat(getComputedStyle(probe).width);
      if (Number.isFinite(w)) out = w;
    }
    pxCache.set(v, out);
    return out;
  }
  const TRANSPARENT_LAYER = /rgba\(0, 0, 0, 0\) 0px 0px( 0px)?( 0px)?( inset)?/g;
  function normShadow(raw) {
    ensureProbe();
    probe.style.boxShadow = 'none';
    probe.style.boxShadow = raw;
    return cleanShadow(getComputedStyle(probe).boxShadow);
  }
  const cleanShadow = s => (s || 'none').replace(TRANSPARENT_LAYER, '').split(/,(?![^(]*\))/).map(x => x.trim()).filter(Boolean).join(', ') || 'none';
  const firstFamily = f => String(f).split(',')[0].trim().replace(/^["']|["']$/g, '').toLowerCase();

  /* ------------------------------------------------------------------ tokens */

  let T; // { all, color, spacing, radius, fontSize, font, shadow, unit }

  function classify(name, raw, source) {
    const n = name.toLowerCase();
    const base = { name, raw, source };
    if (/shadow/.test(n)) {
      const norm = normShadow(raw);
      return norm !== 'none' ? { ...base, kind: 'shadow', norm } : null;
    }
    if (/font|family/.test(n) && !/size|weight|leading|tracking|line|feature|variation/.test(n) && /[a-z]/i.test(raw) && toPx(raw) == null && !toRGBA(raw)) {
      return { ...base, kind: 'font', family: firstFamily(raw) };
    }
    const rgba = toRGBA(raw);
    if (rgba) return { ...base, kind: 'color', rgba };
    const p = toPx(raw);
    if (p == null) return null;
    if (n === '--spacing') return { ...base, kind: 'unit', px: p };
    if (/radius|rounded/.test(n)) return { ...base, kind: 'radius', px: p };
    if (/line-height|leading|tracking|letter/.test(n)) return null;
    if (/^--(text|font-size|fs)(-|$)|font-size/.test(n)) return { ...base, kind: 'fontSize', px: p };
    if (/spac|gap|gutter|pad|margin|inset|^--space|^--size-|^--sp-|^--s-/.test(n)) return { ...base, kind: 'spacing', px: p };
    return null; // breakpoints, container widths, blur, etc. — not used for matching
  }

  function collectTokens() {
    const names = new Set();
    const rootCS = getComputedStyle(root);
    for (let i = 0; i < rootCS.length; i++) if (rootCS[i].startsWith('--')) names.add(rootCS[i]);
    const walk = rules => {
      for (const r of rules) {
        try {
          if (r.style) for (let i = 0; i < r.style.length; i++) { const p = r.style[i]; if (p.startsWith('--')) names.add(p); }
          if (r.cssRules) walk(r.cssRules);
        } catch { /* ignore */ }
      }
    };
    for (const sh of doc.styleSheets) { try { walk(sh.cssRules); } catch { /* cross-origin sheet */ } }

    const all = [];
    for (const name of names) {
      if (/^--tw-/.test(name)) continue; // Tailwind internals, not design tokens
      const raw = rootCS.getPropertyValue(name).trim();
      if (!raw) continue; // defined on a non-root scope
      const t = classify(name, raw, 'site');
      if (t) all.push(t);
    }
    for (const [name, raw] of Object.entries(store.get(LS_CUSTOM, {}))) {
      const t = classify(name, raw, 'pasted');
      if (t) all.push(t);
    }
    const by = k => all.filter(t => t.kind === k);
    T = { all, color: by('color'), spacing: by('spacing'), radius: by('radius'), fontSize: by('fontSize'), font: by('font'), shadow: by('shadow'), unit: by('unit')[0] || null };
  }

  // Semantic names (--primary, --border) before palette names (--blue-500).
  const rankNames = ts => [...new Set(ts.map(t => t.name))]
    .sort((a, b) => (/\d/.test(a) - /\d/.test(b)) || a.length - b.length)
    .slice(0, 3);

  /* ------------------------------------------------------------------ matching */

  // finding: { prop, value, swatch?, status: 'ok'|'off'|'info', match }
  function matchColor(prop, c) {
    const f = { prop, value: hex(c), swatch: cssColor(c) };
    if (!T.color.length) return { ...f, status: 'info', match: 'no color tokens found' };
    let best = null, bestD = Infinity;
    const exact = [];
    for (const t of T.color) {
      const d = colorDist(c, t.rgba);
      if (d <= 3) exact.push(t);
      if (d < bestD) { bestD = d; best = t; }
    }
    if (exact.length) return { ...f, status: 'ok', match: rankNames(exact).join(' · ') };
    const sameValue = T.color.filter(t => colorDist(t.rgba, best.rgba) <= 3);
    return { ...f, status: 'off', match: `nearest ${rankNames(sameValue).join(' · ')} ${hex(best.rgba)}`, nearSwatch: cssColor(best.rgba) };
  }

  function matchLen(prop, value, kind) {
    const f = { prop, value: px(value) };
    if (value === 0) return { ...f, status: 'info', match: '' };
    const cands = T[kind] || [];
    const exact = cands.filter(t => Math.abs(t.px - value) < 0.5);
    if (exact.length) return { ...f, status: 'ok', match: rankNames(exact).join(' · ') };
    if (kind === 'spacing' && T.unit && T.unit.px > 0) {
      const n = value / T.unit.px;
      // Whole steps are on-scale; half steps only at the small end (Tailwind's 0.5/1.5/2.5).
      const whole = Math.abs(n - Math.round(n)) < 0.02;
      const smallHalf = n < 3 && Math.abs(n * 2 - Math.round(n * 2)) < 0.02;
      if (whole || smallHalf) return { ...f, status: 'ok', match: `${T.unit.name} × ${round(n)}` };
      const near = Math.max(1, Math.round(n));
      return { ...f, status: 'off', match: `off-scale · nearest ${T.unit.name} × ${near} = ${px(near * T.unit.px)}` };
    }
    if (!cands.length) {
      if (kind === 'spacing' || kind === 'radius') {
        const ok = Math.abs(value % 4) < 0.5 || Math.abs((value % 4) - 4) < 0.5;
        return { ...f, status: ok ? 'ok' : 'off', match: ok ? 'on 4px grid (no tokens found)' : 'off 4px grid (no tokens found)' };
      }
      return { ...f, status: 'info', match: `no ${kind === 'fontSize' ? 'type-scale' : kind} tokens found` };
    }
    const best = cands.reduce((a, t) => (Math.abs(t.px - value) < Math.abs(a.px - value) ? t : a));
    return { ...f, status: 'off', match: `nearest ${rankNames(cands.filter(t => t.px === best.px)).join(' · ')} = ${px(best.px)}` };
  }

  // Collapse 4 sides into the CSS shorthand and match each distinct value.
  function sides(prop, vals, kind) {
    if (vals.every(v => v === 0)) return [];
    const [t, r, b, l] = vals;
    const label = t === b && r === l ? (t === r ? [t] : [t, r]) : [t, r, b, l];
    const uniq = [...new Set(vals)].filter(v => v !== 0);
    const matches = uniq.map(v => matchLen(prop, v, kind));
    const off = matches.filter(m => m.status === 'off');
    const ok = matches.filter(m => m.status === 'ok');
    return [{
      prop,
      value: label.map(px).join(' '),
      status: off.length ? 'off' : ok.length ? 'ok' : 'info',
      match: (off.length ? off : ok.length ? ok : matches).map(m => (uniq.length > 1 ? `${m.value} ${m.match}` : m.match)).filter(Boolean).join('; '),
    }];
  }

  const TEXT_TAGS = /^(INPUT|TEXTAREA|SELECT|BUTTON|svg|path|LABEL)$/;
  const hasText = el => TEXT_TAGS.test(el.tagName) || [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());

  function analyze(el) {
    const cs = getComputedStyle(el);
    const F = [];
    const n = p => parseFloat(cs.getPropertyValue(p)) || 0;
    const text = hasText(el);

    if (text) {
      const c = toRGBA(cs.color);
      if (c) F.push(matchColor('color', c));
    }
    const bg = toRGBA(cs.backgroundColor);
    if (bg) F.push(matchColor('background', bg));
    if (/gradient/.test(cs.backgroundImage)) F.push({ prop: 'background', value: 'gradient', status: 'info', match: cs.backgroundImage.slice(0, 80) });

    const bw = ['top', 'right', 'bottom', 'left'].map(s => n(`border-${s}-width`));
    if (bw.some(w => w > 0)) {
      const side = ['top', 'right', 'bottom', 'left'][bw.findIndex(w => w > 0)];
      const bc = toRGBA(cs.getPropertyValue(`border-${side}-color`));
      if (bc) F.push({ ...matchColor('border', bc), value: `${px(Math.max(...bw))} ${hex(bc)}` });
    }

    const radii = ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map(c => n(`border-${c}-radius`));
    const box = el.getBoundingClientRect();
    if (radii.every(r => r > 0 && r >= Math.min(box.width, box.height) / 2 - 0.5)) {
      F.push({ prop: 'radius', value: 'full', status: 'ok', match: 'fully rounded (pill / circle)' });
    } else {
      F.push(...sides('radius', radii, 'radius'));
    }
    F.push(...sides('padding', ['top', 'right', 'bottom', 'left'].map(s => n(`padding-${s}`)), 'spacing'));

    const m = ['top', 'right', 'bottom', 'left'].map(s => n(`margin-${s}`));
    if (Math.abs(m[1] - m[3]) < 1 && m[1] > 32) { m[1] = 0; m[3] = 0; } // likely `margin: auto` centering
    F.push(...sides('margin', m, 'spacing'));

    if (/flex|grid/.test(cs.display)) {
      const rg = parseFloat(cs.rowGap), cg = parseFloat(cs.columnGap);
      const gaps = [...new Set([rg, cg].filter(v => v > 0))];
      if (gaps.length) {
        const ms = gaps.map(v => matchLen('gap', v, 'spacing'));
        const off = ms.find(x => x.status === 'off');
        F.push({ prop: 'gap', value: gaps.map(px).join(' '), status: off ? 'off' : ms.some(x => x.status === 'ok') ? 'ok' : 'info', match: (off || ms[0]).match });
      }
    }

    if (text) {
      F.push(matchLen('font-size', n('font-size'), 'fontSize'));
      const fam = firstFamily(cs.fontFamily);
      if (T.font.length) {
        const hit = T.font.filter(t => t.family === fam);
        F.push({ prop: 'font', value: cs.fontFamily.split(',')[0].replace(/["']/g, ''), status: hit.length ? 'ok' : 'off', match: hit.length ? rankNames(hit).join(' · ') : `not a font token (${rankNames(T.font).join(', ')})` });
      } else {
        F.push({ prop: 'font', value: cs.fontFamily.split(',')[0].replace(/["']/g, ''), status: 'info', match: '' });
      }
      F.push({ prop: 'weight / leading', value: `${cs.fontWeight} / ${cs.lineHeight === 'normal' ? 'normal' : px(n('line-height'))}`, status: 'info', match: '' });
    }

    const sh = cleanShadow(cs.boxShadow);
    if (sh !== 'none') {
      const hit = T.shadow.filter(t => t.norm === sh);
      F.push({ prop: 'shadow', value: sh.length > 48 ? sh.slice(0, 46) + '…' : sh, status: hit.length ? 'ok' : T.shadow.length ? 'off' : 'info', match: hit.length ? rankNames(hit).join(' · ') : T.shadow.length ? 'not a shadow token' : '' });
    }
    return F;
  }

  /* ------------------------------------------------------------------ element identity */

  function selectorFor(el) {
    if (el.id && doc.querySelectorAll('#' + CSS.escape(el.id)).length === 1) return '#' + CSS.escape(el.id);
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== doc.body && cur !== root && parts.length < 5) {
      if (cur.id) { parts.unshift('#' + CSS.escape(cur.id)); break; }
      let part = cur.tagName.toLowerCase();
      const tid = cur.getAttribute('data-testid');
      if (tid) part += `[data-testid="${tid}"]`;
      else {
        const cls = [...cur.classList].filter(c => /^[a-zA-Z][\w-]*$/.test(c) && c.length < 30).slice(0, 2);
        if (cls.length) part += '.' + cls.join('.');
        const p = cur.parentElement;
        if (p) {
          const same = [...p.children].filter(s => s.tagName === cur.tagName);
          if (same.length > 1) part += `:nth-of-type(${same.indexOf(cur) + 1})`;
        }
      }
      parts.unshift(part);
      cur = cur.parentElement;
    }
    return parts.join(' > ');
  }

  const textOf = el => String(el.getAttribute('aria-label') || el.value || el.alt || el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 60);

  function componentOf(el) {
    const key = Object.keys(el).find(k => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
    let source = null;
    const tagged = el.closest('[data-source],[data-loc],[data-inspector-relative-path],[data-component-file]');
    if (tagged) source = tagged.getAttribute('data-source') || tagged.getAttribute('data-loc') || tagged.getAttribute('data-inspector-relative-path') || tagged.getAttribute('data-component-file');
    if (!key) return { name: null, source };
    let f = el[key];
    const names = [];
    while (f && names.length < 2) {
      if (!source && f._debugSource) source = `${f._debugSource.fileName.split('/').slice(-2).join('/')}:${f._debugSource.lineNumber}`;
      const t = f.type;
      if (t && typeof t !== 'string') {
        const nm = t.displayName || t.name || (t.render && (t.render.displayName || t.render.name));
        if (nm && /^[A-Z]/.test(nm) && nm.length > 2 && !/^(Fragment|Suspense|Provider|Consumer|Context|ForwardRef|Memo|Link|Slot)/.test(nm)) names.push(nm);
      }
      f = f.return;
    }
    return { name: names.join(' ‹ ') || null, source };
  }

  const classesOf = el => (typeof el.className === 'string' ? el.className : el.getAttribute('class') || '').trim().replace(/\s+/g, ' ');

  /* ------------------------------------------------------------------ UI */

  const STYLE = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  .layer { position: fixed; inset: 0; pointer-events: none; font: 14px/1.45 'CC Sans', ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--fg); }
  .layer { --bg: #170d12; --line: #3b2430; --fg: #f7eaf0; --muted: #c0a9b5; --dim: #a8929e; --btn: #2a1820; --btn-line: #55404b; --chip: #2a1820; --chip-fg: #d9c2ce; --row: #2f1d26; --input: #0c0609; --active: #2a1820; --thread: #1f1218; --sel: #ffb3d6; --off-dot: #8a7580; --ok: #34d399; --warn: #fbbf24; --blue: #ff9acb; --sw-line: rgba(255,255,255,.25); --field: #5b1238; --field-fg: #ffe9f3; --ink: #ffe9f3; --on-ink: #5b1238; }
  .layer.light { --bg: #ffffff; --line: #eadde4; --fg: #1b1016; --muted: #5d4d56; --dim: #75636d; --btn: #ffffff; --btn-line: #b79fab; --chip: #f8eef3; --chip-fg: #4a3a43; --row: #f0e6eb; --input: #ffffff; --active: #ffe9f3; --thread: #fff7fb; --sel: #a8185f; --off-dot: #8a7580; --ok: #047857; --warn: #9a3d00; --blue: #a8185f; --sw-line: rgba(0,0,0,.2); --field: #ff8ac3; --field-fg: #1b1016; --ink: #1b1016; --on-ink: #ff8ac3; }
  .mbox, .pbox, .label { position: fixed; display: none; pointer-events: none; }
  .mbox { border: 0 solid rgba(246, 178, 107, .35); }
  .pbox { border: 0 solid rgba(147, 196, 125, .45); outline: 2px solid #1b1016; background-clip: padding-box; }
  .pbox.locked { outline: 2px solid #e0287d; }
  .label { background: #1b1016; color: #fff; font-weight: 600; padding: 2px 8px; border-radius: 6px; white-space: nowrap; font-size: 13.5px; }
  .label.locked { background: #e0287d; color: #fff; }
  .dim { position: fixed; inset: 0; background: rgba(27,16,22,.62); opacity: 0; transition: opacity .2s; } .dim.on { opacity: 1; }
  .pbox.b.hot { outline: 4px solid #6d28d9; outline-offset: 3px; box-shadow: 0 0 0 9px rgba(255,255,255,.9), 0 12px 36px 6px rgba(0,0,0,.45); }
  @media (prefers-reduced-motion: reduce) { .dim { transition: none; } }
  .pbox.b { outline: 2px solid #6d28d9; } .label.b { background: #6d28d9; color: #fff; }
  .hl { position: fixed; pointer-events: none; background: rgba(250,204,21,.35); border-bottom: 2px solid #eab308; } .hl.on { background: rgba(224,40,125,.3); border-color: #e0287d; }
  .quote { margin-top: 8px; padding-left: 10px; border-left: 2px solid #e0287d; color: var(--muted); word-break: break-word; } .quote mark { background: rgba(224,40,125,.25); color: var(--fg); font-weight: 600; border-radius: 2px; }
  .seg { display: flex; background: var(--bg); border-radius: 12px; padding: 4px; }
  .seg button { flex: 1; border: 0; background: transparent; color: var(--fg); padding: 7px 12px; } .seg button:hover { background: transparent; } .seg button[aria-pressed=true] { background: var(--ink); color: var(--on-ink); font-weight: 600; }
  button.page { display: flex; width: 100%; gap: 8px; text-align: left; background: transparent; border: 0; border-top: 1px solid var(--row); border-radius: 0; padding: 8px 0; } button.page:first-of-type { border-top: 0; margin-top: 2px; }
  button.page:hover { background: transparent; } button.page:hover .nm { text-decoration: underline; }
  .page .nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ab { flex: none; display: inline-grid; place-items: center; width: 18px; height: 18px; border-radius: 4px; background: #e0287d; color: #fff; font-weight: 700; font-size: 13px; }
  .ab.b { background: #6d28d9; }
  .abrow { margin-top: 8px; } .abrow .d { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  table.plain td.v, table.plain .m { font-family: inherit; font-size: 13.5px; white-space: normal; } table.plain .m { font-size: 13px; } table.plain td.k { width: 96px; }
  .try { display: grid; gap: 6px; margin: 8px 0 4px; white-space: normal; font: 13px/1.4 'CC Sans', ui-sans-serif, system-ui, sans-serif; color: var(--fg); } .sws { display: flex; flex-wrap: wrap; gap: 8px; }
  .sws button { width: 28px; height: 28px; padding: 0; border: 1.5px solid var(--btn-line); border-radius: 50%; } .sws button[aria-pressed=true] { outline: 3px solid var(--ink); outline-offset: 2px; }
  .tips b { color: var(--fg); } .tips > div + div { margin-top: 10px; }
  .tip { display: grid; grid-template-columns: 104px 1fr; gap: 12px; align-items: center; } .tip b { background: var(--field); color: var(--field-fg); font-size: 13px; padding: 5px 0; text-align: center; border-radius: 9px 9px 9px 2px; }
  .act { position: fixed; display: none; align-items: center; gap: 4px; pointer-events: auto; padding: 4px; background: #1b1016; color: #fff; border-radius: 13px 13px 13px 3px; box-shadow: 0 6px 20px rgba(27,16,22,.35); font-size: 14px; white-space: nowrap; }
  .act button { border: 0; background: #ff8ac3; color: #1b1016; font-weight: 600; min-height: 32px; } .act button:hover { background: #ffb3d6; } .act span { padding: 0 6px 0 10px; } .act button.quiet { background: transparent; color: #fff; text-decoration: underline; }
  .act.pop { animation: pop .3s ease-out; } @keyframes pop { from { transform: scale(.6); } 60% { transform: scale(1.1); } } @media (prefers-reduced-motion: reduce) { .act.pop { animation: none; } }
  table.cmp { table-layout: fixed; } table.cmp th { text-align: left; padding: 0 6px 4px 0; } table.cmp th:first-child { width: 88px; }
  table.cmp td.v { white-space: normal; word-break: break-word; padding-right: 6px; } table.cmp td.k { width: 88px; }
  .pin { position: fixed; pointer-events: auto; min-width: 22px; padding: 0 3px; height: 22px; margin: -11px 0 0 -11px; border-radius: 11px 11px 11px 2px; background: #e0287d; color: #fff; font-weight: 700; font-size: 13px; display: grid; place-items: center; cursor: pointer; box-shadow: 0 2px 6px rgba(0,0,0,.35); border: 2px solid #fff; }
  .panel { position: fixed; top: 0; right: 0; bottom: 0; width: 384px; overflow: auto; pointer-events: auto; background: var(--bg); border-left: 1px solid var(--line); container-type: size; }
  .panel.left { right: auto; left: 0; border-left: 0; border-right: 1px solid var(--line); }
  .panel.bottom { top: auto; left: 0; width: auto; height: 45vh; border: 0; border-top: 1px solid var(--line); }
  .layer.side { position: absolute; }
  .layer.side .panel { position: absolute; inset: 0; width: auto; height: auto; }
  .launcher { position: fixed; right: 16px; bottom: 16px; pointer-events: auto; background: #1b1016; border-color: #1b1016; color: #ff8ac3; font: 600 14px/1.4 'CC Sans', ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; border-radius: 999px; padding: 6px 14px 6px 10px; display: flex; align-items: center; gap: 6px; box-shadow: 0 4px 16px rgba(0,0,0,.25); }
  .launcher:hover { background: #3b2430; }
  [hidden] { display: none !important; }
  header { position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; align-items: center; gap: 2px; padding: 12px 14px 14px; background: var(--field); color: var(--field-fg); }
  header .seg { order: 9; flex: 1 0 100%; margin-top: 10px; } header button.ghost { color: var(--field-fg); min-width: 34px; min-height: 34px; } header button.ghost:hover { background: rgba(0,0,0,.1); color: var(--field-fg); }
  @container (max-height: 430px) { header { padding: 8px 10px; } header .brand span { display: none; } header .brand { flex: none; } header .seg { order: 0; flex: 1; margin: 0 6px; } }
  .brand { font: 400 27px/1 'CC Brush', 'CC Sans', ui-sans-serif, system-ui, sans-serif; flex: 1; white-space: nowrap; min-width: 0; display: flex; align-items: center; gap: 6px; }
  .logo { flex: none; width: 38px; height: 38px; } .launcher .logo { width: 26px; height: 26px; }
  button { font: inherit; color: var(--fg); background: var(--btn); border: 1.5px solid var(--btn-line); border-radius: 10px; padding: 6px 12px; cursor: pointer; }
  button:focus-visible, a:focus-visible { outline: 3px solid #2563eb; outline-offset: 1px; }
  button:hover { background: var(--active); }
  button.primary { background: var(--ink); border-color: var(--ink); color: var(--on-ink); font-weight: 600; }
  button.primary:hover { background: var(--ink); opacity: .88; }
  button.ghost { background: transparent; border-color: transparent; color: var(--muted); }
  button.ghost:hover { color: var(--fg); background: var(--btn); }
  section { padding: 14px; border-bottom: 1px solid var(--line); }
  section:last-child { border-bottom: 0; }
  .muted { color: var(--muted); }
  .small { font-size: 13px; }
  .row { display: flex; align-items: center; gap: 6px; }
  .between { justify-content: space-between; }
  .sel { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; color: var(--sel); word-break: break-all; }
  .chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
  .chip { font-family: ui-monospace, Menlo, monospace; font-size: 12px; background: var(--chip); color: var(--chip-fg); border-radius: 4px; padding: 1px 5px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  td { padding: 5px 0; vertical-align: top; border-top: 1px solid var(--row); }
  td.k { color: var(--muted); width: 78px; padding-right: 8px; }
  td.v { font-family: ui-monospace, Menlo, monospace; font-size: 12.5px; white-space: nowrap; }
  .sw { display: inline-block; width: 11px; height: 11px; border-radius: 3px; vertical-align: -1px; margin-right: 5px; border: 1px solid var(--sw-line); }
  .m { display: block; font-family: ui-monospace, Menlo, monospace; font-size: 12px; margin-top: 2px; white-space: normal; word-break: break-word; }
  .ok .m { color: var(--ok); } .off .m { color: var(--warn); } .info .m { color: var(--dim); }
  .ok .m::before { content: '✓ '; } .off .m::before { content: '⚠ '; }
  .summary { margin-top: 8px; font-size: 13px; }
  .summary b.off { color: var(--warn); } .summary b.ok { color: var(--ok); }
  textarea { width: 100%; min-height: 56px; resize: vertical; font: inherit; color: var(--fg); background: var(--input); border: 1px solid var(--btn-line); border-radius: 10px; padding: 10px 12px; margin-top: 10px; border-width: 1.5px; }
  textarea:focus { outline: 2px solid var(--blue); outline-offset: -1px; }
  .note { display: flex; gap: 8px; padding: 6px 0; border-top: 1px solid var(--row); cursor: pointer; }
  .note:first-of-type { border-top: 0; }
  .note .n { flex: none; width: 20px; height: 20px; border-radius: 10px 10px 10px 2px; background: #e0287d; color: #fff; font-weight: 700; font-size: 12px; display: grid; place-items: center; }
  .note .body { flex: 1; min-width: 0; }
  .note .t { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tok { display: flex; align-items: center; gap: 6px; font-family: ui-monospace, Menlo, monospace; font-size: 12px; padding: 2px 0; }
  .plain .tok { font-family: inherit; font-size: 13.5px; }
  .tok .nm { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tok .val { color: var(--muted); }
  h4 { margin: 10px 0 4px; font-size: 13px; text-transform: uppercase; letter-spacing: .06em; color: var(--dim); }
  .toast { position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%); background: #1b1016; color: #fff; font-weight: 600; padding: 8px 14px; border-radius: 8px; pointer-events: none; opacity: 0; transition: opacity .2s; }
  .toast.show { opacity: 1; }
  .note.active { background: var(--active); margin: 0 -14px; padding: 6px 14px; }
  .note.resolved .n { background: var(--off-dot); }
  .note.resolved .t { opacity: .6; }
  .thread { background: var(--thread); }
  .npin { width: 20px; height: 20px; border-radius: 10px 10px 10px 2px; background: #e0287d; color: #fff; font-weight: 700; font-size: 12px; display: grid; place-items: center; }
  .npin.resolved { background: var(--off-dot); }
  .nbody { margin-top: 8px; white-space: pre-wrap; word-break: break-word; }
  .reply { margin-top: 10px; padding-left: 10px; border-left: 2px solid var(--btn-line); white-space: pre-wrap; word-break: break-word; }
  .badge { font-size: 12px; font-weight: 600; color: var(--blue); border: 1px solid var(--blue); border-radius: 999px; padding: 0 5px; }
  .spec { font-family: ui-monospace, Menlo, monospace; font-size: 12px; color: var(--muted); margin-top: 4px; }
  input.name { width: 100%; font: inherit; color: var(--fg); background: var(--input); border: 1px solid #e0287d; border-radius: 10px; padding: 9px 12px; margin-top: 10px; }
  input.name:focus { outline: 2px solid var(--blue); outline-offset: -1px; }
  .mode.on { color: var(--ok); font-weight: 600; }
  .btnlink { color: var(--blue); padding: 4px 8px; }
  button.link, button.link:hover { background: none; border: 0; padding: 0; color: var(--blue); text-decoration: underline; }
  button:disabled { opacity: .5; cursor: default; }
  kbd { font-family: ui-monospace, Menlo, monospace; font-size: 12px; background: var(--btn); border: 1px solid var(--btn-line); border-radius: 4px; padding: 0 4px; }
  `;

  const host = doc.createElement('crystalclear-root');
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;display:block!important;';
  const sr = host.attachShadow({ mode: 'open' });
  sr.innerHTML = `<style>${STYLE}</style>
    <div class="layer">
      <div class="dim"></div><div class="mbox"></div><div class="pbox"></div><div class="label"></div>
      <div class="pbox b"></div><div class="label b"></div>
      <div class="hls"></div><div class="pins"></div><div class="act"></div>
      <aside class="panel"></aside>
      <div class="toast"></div>
    </div>
    <button class="launcher" hidden><img class="logo" src="${LOGO}" alt="">Comments</button>`;
  const $ = s => sr.querySelector(s);

  // In the viewer the prototype runs in a frame and the panel lives beside it, in the outer page.
  const shell = CFG?.shell ? window.parent : null;
  let sideLayer = null;
  if (shell) {
    const sideHost = shell.document.createElement('crystalclear-panel');
    sideHost.attachShadow({ mode: 'open' }).innerHTML = `<style>${STYLE}</style><div class="layer side"></div>`;
    sideLayer = sideHost.shadowRoot.querySelector('.layer');
    sideLayer.appendChild($('.panel'));
    shell.document.getElementById('cc-side').replaceChildren(sideHost);
  }
  const hlsEl = $('.hls'), actEl = $('.act'), dimEl = $('.dim'), pboxB = $('.pbox.b'), labelB = $('.label.b');
  const mbox = $('.mbox'), pbox = $('.pbox'), label = $('.label'), pinsEl = $('.pins'), panel = (sideLayer || sr).querySelector('.panel'), toastEl = $('.toast'), launcher = $('.launcher');
  launcher.addEventListener('click', () => api.toggle());
  root.appendChild(host);

  // Same lettering as the website. Without it (or if the site blocks fonts) the system font is used.
  if (CFG?.api) for (const d of new Set([doc, shell?.document || doc])) {
    for (const [name, file, weight] of [['CC Sans', 'hanken-grotesk', '100 900'], ['CC Brush', 'caveat-brush', '400']]) {
      new d.defaultView.FontFace(name, `url(${CFG.api}/fonts/${file}.woff2)`, { weight }).load().then(face => d.fonts.add(face)).catch(() => {});
    }
  }

  // The page and the panel sit side by side: the page gets narrower instead of being covered.
  function layout() {
    const left = store.get(LS_SIDE, 'right') === 'left';
    if (shell) {
      shell.document.body.classList.toggle('left', left);
      shell.document.body.classList.toggle('no-side', !state.visible);
      panel.classList.toggle('left', left);
      return;
    }
    const narrow = innerWidth < 760; // phones: dock along the bottom
    panel.classList.toggle('bottom', narrow);
    panel.classList.toggle('left', left && !narrow);
    const edge = !state.visible ? '' : narrow ? 'margin-bottom' : left ? 'margin-left' : 'margin-right';
    for (const m of ['margin-left', 'margin-right', 'margin-bottom']) {
      if (m === edge) root.style.setProperty(m, narrow ? '45vh' : '384px', 'important'); else root.style.removeProperty(m);
    }
  }

  // Panel theme: light by default; the header toggle switches to dark and remembers it.
  const LS_THEME = 'crystalclear:theme';
  const layerEl = $('.layer');
  const panelTheme = () => (store.get(LS_THEME, '') === 'dark' ? 'dark' : 'light');
  const applyTheme = () => [layerEl, sideLayer].forEach(l => l?.classList.toggle('light', panelTheme() === 'light'));
  applyTheme();

  // Comment mode: clicks select things. Browse mode: the page works as usual. Remembered for this tab,
  // so moving to another page doesn't switch modes.
  const MODE_KEY = 'crystalclear:mode';
  const savedMode = () => { try { return sessionStorage.getItem(MODE_KEY); } catch { return null; } };

  const state = {
    visible: true,
    inspecting: savedMode() !== 'browse',
    hovered: null,
    locked: null,       // the selected element (A when comparing)
    compare: null,      // B, the element it is compared with
    quote: null,        // highlighted words inside the selected element: { text, before, after }
    range: null,        // where those words are on the page
    tech: store.get('crystalclear:tech', false), // show code names instead of everyday words
    picking: false,     // choosing B: hovering previews the comparison
    openNote: null,     // id of the note whose thread is open
    view: 'inspect',    // 'inspect' | 'tokens'
    notes: [],
    showResolved: false,
    draft: '',
    replyDraft: '',
    nameDraft: '',
    pasteDraft: null,
    busy: false,
  };
  const noteEls = new Map();  // note id -> element (A)
  const noteElsB = new Map(); // note id -> second element, for comparison notes

  function findEl({ selector, element_text: text }) {
    let el = null;
    try { el = doc.querySelector(selector); } catch { /* bad selector */ }
    if (el && text && textOf(el) !== text) {
      try { el = [...doc.querySelectorAll(selector)].find(e => textOf(e) === text) || el; } catch { /* ignore */ }
    }
    return el;
  }
  function resolveNotes() {
    const keep = (map, id, target) => {
      if (map.get(id)?.isConnected) return;
      const el = findEl(target);
      if (el) map.set(id, el); else map.delete(id);
    };
    for (const note of state.notes) {
      keep(noteEls, note.id, note);
      if (note.compare) keep(noteElsB, note.id, note.compare);
      if (note.quote && !liveRange(noteRanges.get(note.id))) {
        const r = findQuote(noteEls.get(note.id), note.quote);
        if (r) noteRanges.set(note.id, r); else noteRanges.delete(note.id);
      }
    }
  }
  /* Highlighted text. It is stored with a few characters either side, so it can be found again. */
  const noteRanges = new Map(); // note id -> Range
  const liveRange = r => !!r && !r.collapsed && r.startContainer.isConnected;
  function rangeAt(el, start, end) {
    const walk = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT), r = doc.createRange();
    let pos = 0, begun = false;
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      const next = pos + t.data.length;
      if (!begun && start < next) { r.setStart(t, start - pos); begun = true; }
      if (begun && end <= next) { r.setEnd(t, end - pos); return r; }
      pos = next;
    }
    return null;
  }
  function findQuote(el, q) {
    if (!el) return null;
    const full = el.textContent;
    let i = full.indexOf(q.before + q.text + q.after);
    if (i < 0 && q.before.trim()) i = full.indexOf(q.before + q.text);
    if (i >= 0) i += q.before.length; else if (q.after.trim()) i = full.indexOf(q.text + q.after);
    return i < 0 ? null : rangeAt(el, i, i + q.text.length);
  }
  function quoteFrom(range) {
    const node = range.commonAncestorContainer, el = node.nodeType === 1 ? node : node.parentElement;
    if (!el || host.contains(el)) return null;
    const lead = doc.createRange();
    lead.setStart(el, 0); lead.setEnd(range.startContainer, range.startOffset);
    const raw = range.toString(), full = el.textContent;
    const text = raw.trim().slice(0, 500);
    if (!text) return null;
    const start = lead.toString().length + raw.indexOf(raw.trim());
    return { el, range: rangeAt(el, start, start + text.length), quote: { text, before: full.slice(Math.max(0, start - 30), start), after: full.slice(start + text.length, start + text.length + 30) } };
  }
  // The word under the pointer. Also works on links and buttons, where text can't be dragged over.
  function wordAt(x, y) {
    const p = doc.caretPositionFromPoint?.(x, y), c = p ? null : doc.caretRangeFromPoint?.(x, y);
    const node = p ? p.offsetNode : c?.startContainer;
    let a = p ? p.offset : c?.startOffset, b = a;
    if (node?.nodeType !== 3) return null;
    const isWord = ch => !!ch && /[\p{L}\p{N}'’_-]/u.test(ch);
    while (isWord(node.data[a - 1])) a--;
    while (isWord(node.data[b])) b++;
    if (a === b) return null;
    const r = doc.createRange(); r.setStart(node, a); r.setEnd(node, b);
    return r;
  }
  const quoteHtml = q => `<div class="quote">${q.before.trim() ? '…' : ''}${esc(q.before)}<mark>${esc(q.text)}</mark>${esc(q.after)}${q.after.trim() ? '…' : ''}</div>`;

  const textGone = n => !!n.quote && !!noteEls.get(n.id)?.isConnected && !liveRange(noteRanges.get(n.id));
  const missing = n => textGone(n) || !noteEls.get(n.id)?.isConnected || (!!n.compare && !noteElsB.get(n.id)?.isConnected);

  // Pull notes from the backend; only re-render when something changed.
  let lastSig = '';
  async function refresh(force) {
    const page = PAGE;
    try {
      const notes = await backend.list();
      if (page !== PAGE) return; // navigated while loading
      const hadError = !!backendInfo.error;
      backendInfo.error = '';
      const sig = JSON.stringify([notes, backendInfo.pages]);
      if (!force && !hadError && sig === lastSig) return;
      lastSig = sig;
      state.notes = notes;
      if (state.openNote && !notes.some(n => n.id === state.openNote)) state.openNote = null;
      resolveNotes();
      render();
    } catch (e) {
      const msg = `Can't load comments (${e.message}). Trying again.`;
      if (backendInfo.error !== msg) { backendInfo.error = msg; render(); }
    }
  }
  function upsert(note) {
    if (!note || note.page_url !== PAGE) return; // navigated while saving
    const i = state.notes.findIndex(n => n.id === note.id);
    if (i >= 0) state.notes[i] = note; else state.notes.push(note);
    lastSig = '';
    resolveNotes();
  }

  // A crosshair over the whole page shows that a click will comment, not press things.
  const cursorSheet = new CSSStyleSheet();
  cursorSheet.replaceSync('*, *::before, *::after { cursor: crosshair !important; }');
  doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, cursorSheet];
  const syncCursor = () => { cursorSheet.disabled = !state.visible || !state.inspecting; };

  function setMode(commenting) {
    state.inspecting = commenting;
    if (!commenting) Object.assign(state, { hovered: null, picking: false, ...(state.openNote ? {} : { locked: null, compare: null, quote: null, range: null }) });
    try { sessionStorage.setItem(MODE_KEY, commenting ? 'comment' : 'browse'); } catch { /* storage blocked */ }
    syncCursor();
    render();
  }

  // Follow a link without leaving comment mode.
  let letThrough = false;
  const linkOf = el => { const a = el?.closest?.('a[href]'); return a && /^https?:$/.test(a.protocol) ? a : null; };
  const okToLeave = () => !(state.draft.trim() || state.replyDraft.trim()) || confirm('Leave this page without posting your comment?');
  function follow() {
    const a = linkOf(state.locked);
    if (!a || !okToLeave()) return;
    state.locked = null; state.draft = '';
    render();
    letThrough = true;
    try { a.click(); } finally { letThrough = false; }
  }

  let toastTimer;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1800);
  }

  // Single-page apps change the URL without reloading: switch to the new page's notes.
  function onPageChange() {
    PAGE = pageUrl();
    Object.assign(state, { notes: [], hovered: null, locked: null, compare: null, quote: null, range: null, picking: false, openNote: null, draft: '', replyDraft: '' });
    noteEls.clear(); noteRanges.clear(); noteElsB.clear(); lastSig = '';
    render();
    refresh(true);
  }

  const current = () => state.locked || state.hovered;
  const comparing = () => !!state.locked && (state.picking || !!state.compare);
  const elementB = () => state.compare || (state.picking ? state.hovered : null);
  const numberOf = n => state.notes.indexOf(n) + 1;
  const ago = d => {
    const s = (Date.now() - new Date(d).getTime()) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    return new Date(d).toLocaleDateString();
  };
  const who = (name, kind) => `<b>${esc(name)}</b>${kind === 'agent' ? '<span class="badge">agent</span>' : ''}`;

  function tokenSummary() {
    const c = k => T[k].length;
    const parts = [`${c('color')} colors`, `${c('spacing') + (T.unit ? 1 : 0)} spacing`, `${c('radius')} radius`, `${c('fontSize')} type`, `${c('font')} fonts`, `${c('shadow')} shadows`];
    return `${T.all.length} tokens · ` + parts.join(' · ');
  }

  /* ------------------------------------------------------------------ everyday words
   * The panel is for everyone, so it avoids code terms. The technical names are still one click away
   * ("Show code details"), and the text copied for AI tools always uses them. */
  const LABEL = {
    color: 'Text color', background: 'Background', border: 'Outline', radius: 'Corner roundness', padding: 'Space inside', margin: 'Space around',
    gap: 'Space between items', 'font-size': 'Text size', font: 'Font', 'weight / leading': 'Text style', shadow: 'Shadow', height: 'Height',
  };
  const NOUN = { color: 'colors', background: 'colors', border: 'colors', font: 'fonts', shadow: 'shadows' };
  const labelOf = prop => LABEL[prop] || LABEL[prop.replace(/ \d+$/, '')] || prop;

  function kindOf(el) {
    const t = el.tagName.toLowerCase();
    if (t === 'button' || el.getAttribute('role') === 'button') return 'Button';
    if (t === 'a') return 'Link';
    if (/^h[1-6]$/.test(t)) return 'Heading';
    if (/^(img|picture)$/.test(t)) return 'Image';
    if (t === 'svg' || el.closest('svg')) return 'Icon';
    if (t === 'video') return 'Video';
    if (/^(input|textarea|select)$/.test(t)) return 'Form field';
    if (t === 'nav') return 'Menu';
    return hasText(el) ? 'Text' : 'Group';
  }

  function plainValue(prop, value) {
    if (value === 'none') return 'none';
    if (/^(padding|margin)/.test(prop)) {
      const v = value.split(' ');
      if (v.length === 1) return `${v[0]} on every side`;
      if (v.length === 2) return `${v[0]} top and bottom, ${v[1]} left and right`;
      return v.map((x, i) => (x === '0' ? '' : `${x} ${['above', 'right', 'below', 'left'][i]}`)).filter(Boolean).join(', ');
    }
    if (prop.startsWith('radius')) return value === 'full' ? 'fully round' : value.includes(' ') ? `${value} (varies by corner)` : value;
    if (prop.startsWith('weight')) {
      const [w, lead] = value.split(' / '), n = +w;
      const name = n < 350 ? 'Light' : n < 450 ? 'Regular' : n < 550 ? 'Medium' : n < 650 ? 'Semi-bold' : n < 750 ? 'Bold' : 'Extra bold';
      return lead && lead !== 'normal' ? `${name}, lines ${Math.round(parseFloat(lead))}px apart` : name;
    }
    if (prop.startsWith('shadow')) return 'has a shadow';
    return value;
  }

  // Compared with the styles the site reuses. No verdict when the site doesn't define any.
  function verdict(f) {
    if (f.status === 'info' || /no [\w -]*tokens found/.test(f.match || '') || f.value === 'full') return { status: 'info', text: '' };
    if (f.status === 'ok') return { status: 'ok', text: 'one of the site’s styles' };
    // A "closest" color is only worth naming when it looks similar.
    const far = f.nearSwatch && colorDist(toRGBA(f.swatch), toRGBA(f.nearSwatch)) > 40;
    const closest = far ? '' : /= (-?[\d.]+px)/.exec(f.match || '')?.[1] || /(#[0-9a-f]{3,8})\b[^#]*$/i.exec(f.match || '')?.[1];
    return { status: 'off', near: far ? '' : f.nearSwatch, text: `not one of the site’s ${NOUN[f.prop] || 'sizes'}${closest ? `, closest is ${closest}` : ''}` };
  }
  const swatch = c => (c ? `<span class="sw" style="background:${c}"></span>` : '');
  /* Trying one of the site's colors: painted on this screen only, and undone as soon as the selection moves on. */
  const TRY = { color: 'color', background: 'background-color', border: 'border-color' };
  let trying = null; // { el, attr, set: { background: { from, to, css, name } } }
  function paint(on) {
    const { el, attr, set } = trying;
    if (attr == null) el.removeAttribute('style'); else el.setAttribute('style', attr);
    if (on === null) return;
    el.style.setProperty('transition', 'none', 'important');
    if (on) for (const [prop, t] of Object.entries(set)) el.style.setProperty(TRY[prop], t.css, 'important');
  }
  function stopTrying() { if (trying) { paint(null); trying = null; } }
  // Measure the page as it really is, not as it looks while trying a color.
  function asIs(fn) {
    if (!trying) return fn();
    paint(false);
    try { return fn(); } finally { paint(true); }
  }
  function tryColor(prop, css, name, to) {
    const el = state.locked;
    if (!el) return;
    if (!trying) trying = { el, attr: el.getAttribute('style'), set: {} };
    const from = trying.set[prop]?.from || analyze(el).find(f => f.prop === prop && f.swatch)?.value.replace(/^\S+px /, '');
    if (css) trying.set[prop] = { from, to, css, name }; else delete trying.set[prop];
    if (Object.keys(trying.set).length) paint(true); else stopTrying();
    render();
    panel.querySelector(`[data-act="try"][data-prop="${prop}"]${css ? '[aria-pressed="true"]' : ''}`)?.focus({ preventScroll: true });
  }
  const colorName = names => names[0].replace(/^--/, '').replace(/^colou?r-/, '').replace(/-/g, ' ');
  function siteColors(near) {
    const out = [];
    for (const t of T.color) if (!out.some(o => colorDist(o.rgba, t.rgba) <= 3)) out.push(t);
    return out.sort((a, b) => colorDist(near, a.rgba) - colorDist(near, b.rgba)).slice(0, 10)
      .map(t => ({ css: cssColor(t.rgba), hex: hex(t.rgba), name: colorName(rankNames(T.color.filter(o => colorDist(o.rgba, t.rgba) <= 3))) }));
  }
  function tryHtml(f) {
    const now = trying?.set[f.prop];
    if (!state.locked || state.openNote || state.compare || !TRY[f.prop] || !f.swatch || !T.color.length || (!now && f.status !== 'off')) return '';
    const list = siteColors(toRGBA(now ? now.from.split(' ')[0] : f.swatch));
    return `<div class="try"><span class="muted">Try the site’s colors</span><span class="sws">${list.map(c => `<button data-act="try" data-prop="${f.prop}" data-css="${c.css}" data-name="${esc(c.name)}" data-hex="${c.hex}" aria-pressed="${now?.css === c.css}" aria-label="Try ${esc(c.name)}" title="${esc(c.name)} ${c.hex}" style="background:${c.css}"></button>`).join('')}</span>
      ${now ? `<span><b>Trying ${esc(now.name)}</b>, was ${esc(now.from)}. <button class="link" data-act="untry" data-prop="${f.prop}">Put it back</button></span><span class="muted">Only on your screen. Press Comment to suggest it.</span>` : ''}</div>`;
  }
  const suggestion = () => Object.entries(trying?.set || {}).map(([prop, t]) => `Change the ${labelOf(prop).toLowerCase()} to ${t.name} (${t.to})`).join('\n');

  function plainRows(F) {
    return F.map(f => {
      const v = verdict(f);
      return `<tr class="${v.status}"><td class="k">${esc(labelOf(f.prop))}</td><td class="v">${swatch(f.swatch)}${esc(plainValue(f.prop, f.value))}${v.text ? `<span class="m">${esc(v.text)}${v.near ? ` ${swatch(v.near)}` : ''}</span>` : ''}${tryHtml(f)}</td></tr>`;
    }).join('');
  }
  const styleName = name => (state.tech ? name : name.replace(/^--/, '').replace(/-/g, ' '));
  const techToggle = () => `<button class="link small" data-act="tech" style="margin-top:8px">${state.tech ? 'Hide' : 'Show'} code details</button>`;

  function findingRows(F) {
    return F.map(f => `<tr class="${f.status}"><td class="k">${esc(f.prop)}</td><td class="v">${f.swatch ? `<span class="sw" style="background:${f.swatch}"></span>` : ''}${esc(f.value)}${f.match ? `<span class="m">${f.nearSwatch ? `<span class="sw" style="background:${f.nearSwatch}"></span>` : ''}${esc(f.match)}</span>` : ''}${tryHtml(f)}</td></tr>`).join('');
  }

  // Shared mode needs a display name before you can post.
  const nameField = () => (me.name || !backend.shared ? '' : `<input data-field="name" class="name" maxlength="60" placeholder="Your name (shown to collaborators)" value="${esc(state.nameDraft)}">`);
  function ensureName() {
    if (me.name) return true;
    const v = state.nameDraft.trim().slice(0, 60);
    if (!v) {
      if (!backend.shared) return true;
      toast('Add your name first');
      panel.querySelector('[data-field="name"]')?.focus();
      return false;
    }
    me.name = v;
    store.set('crystalclear:author-name', v);
    return true;
  }

  function renderThread(n) {
    const found = !missing(n);
    return `<section class="thread">
      <div class="row between">
        <span class="row"><span class="npin ${n.status}">${numberOf(n)}</span>${who(n.author_name, n.author_kind)}<span class="muted small">${ago(n.created_at)}${n.status === 'resolved' ? ' · done' : ''}</span></span>
        <button class="ghost" data-act="close-thread" title="Close (Esc)">✕</button>
      </div>
      <div class="nbody">${n.body ? esc(n.body) : '<span class="muted">(no comment)</span>'}</div>
      ${n.replies.map(r => `<div class="reply"><div class="row">${who(r.author_name, r.author_kind)}<span class="muted small">${ago(r.created_at)}</span></div><div>${esc(r.body)}</div></div>`).join('')}
      <textarea data-field="reply" placeholder="Reply…">${esc(state.replyDraft)}</textarea>
      ${nameField()}
      <div class="row between" style="margin-top:8px">
        <span class="row"><button data-act="status">${n.status === 'open' ? '✓ Mark as done' : 'Reopen'}</button>${n.mine ? `<button class="ghost" data-act="del" data-id="${n.id}">Delete</button>` : ''}</span>
        <button class="primary" data-act="reply" ${state.busy ? 'disabled' : ''}>Reply</button>
      </div>
      ${n.quote ? quoteHtml(n.quote) : ''}
      ${found ? '' : textGone(n) ? '<div class="small" style="color:var(--warn);margin-top:10px">This text has changed since the comment was made, so it may already be fixed.</div>' : `<div class="small" style="color:var(--warn);margin-top:10px">${n.compare ? 'One of these parts isn’t' : 'This part isn’t'} on the page anymore.</div>
        ${state.tech ? `<div class="spec">${n.spec.map(s => `<div>${esc(s)}</div>`).join('')}</div>` : ''}${techToggle()}`}
    </section>`;
  }

  // Line up two elements' measured values, property by property.
  function diff(a, b) {
    const index = el => {
      const map = new Map();
      for (const f of analyze(el)) { let k = f.prop, i = 2; while (map.has(k)) k = `${f.prop} ${i++}`; map.set(k, f); }
      map.set('height', { prop: 'height', value: px(Math.round(el.getBoundingClientRect().height)), status: 'info', match: '' });
      return map;
    };
    const A = index(a), B = index(b), none = { value: 'none', status: 'info', match: '' };
    const rows = [...new Set([...A.keys(), ...B.keys()])].map(prop => ({ prop, a: A.get(prop) || none, b: B.get(prop) || none }));
    return { different: rows.filter(r => r.a.value !== r.b.value), same: rows.filter(r => r.a.value === r.b.value) };
  }

  // The 4px-grid fallback is noise when two values are already next to each other.
  const matchNote = f => (/no [\w -]*tokens found/.test(f.match || '') ? '' : f.match);

  function renderCompare(open) {
    const a = state.locked, b = elementB();
    const who2 = (letter, el) => `<div class="row abrow"><span class="ab ${letter === 'B' ? 'b' : ''}">${letter}</span>
      <span class="d">${el ? `<b>${kindOf(el)}</b> <span class="muted">${esc(textOf(el).slice(0, 40))}</span>` : '<span class="muted">Click something else on the page</span>'}</span>
      ${!open && el && (letter === 'A' || state.compare) ? `<button class="ghost" data-act="parent${letter === 'B' ? '-b' : ''}" title="Select the bigger area around this">Select bigger</button>` : ''}</div>`;
    const cell = (f, prop, other) => {
      const v = state.tech ? { status: f.status, text: matchNote(f) } : verdict(f);
      let value = state.tech ? f.value : plainValue(prop, f.value);
      if (!state.tech && prop === 'shadow' && other && f.value !== 'none' && other.value !== 'none') value = 'a different shadow';
      return `<td class="v ${v.status}">${swatch(f.swatch)}${esc(value)}${v.text ? `<span class="m">${esc(v.text)}</span>` : ''}</td>`;
    };
    const name = prop => (state.tech ? prop : labelOf(prop));
    let html = `<section>
      <div class="row between"><b>${state.compare ? 'Comparing two things' : 'Compare with…'}</b>
        ${open ? '' : `<span class="row">${state.compare ? '<button class="ghost" data-act="swap">Swap</button>' : ''}<button class="ghost" data-act="stop-compare">${state.compare ? 'Stop comparing' : 'Cancel'}</button></span>`}</div>
      ${who2('A', a)}${who2('B', b)}`;
    if (b) {
      const { different, same } = diff(a, b);
      html += different.length
        ? `<table class="cmp ${state.tech ? '' : 'plain'}"><thead><tr><th class="muted small">${different.length} different</th><th><span class="ab">A</span></th><th><span class="ab b">B</span></th></tr></thead><tbody>${different.map(r => `<tr><td class="k">${esc(name(r.prop))}</td>${cell(r.a, r.prop)}${cell(r.b, r.prop, r.a)}</tr>`).join('')}</tbody></table>`
        : '<div style="margin-top:10px;color:var(--ok);font-weight:600">✓ These two look the same</div>';
      if (same.length) html += `<div class="muted small" style="margin-top:8px"><b>Same:</b> ${state.tech ? same.map(r => `${esc(r.prop)} ${esc(r.a.value)}`).join(' · ') : esc(same.map(r => labelOf(r.prop).toLowerCase()).join(', '))}</div>`;
      html += techToggle();
    }
    if (state.compare && !open) html += `<textarea data-field="draft" placeholder="Say what should change, like “make B match A”">${esc(state.draft)}</textarea>${nameField()}
      <div class="row between" style="margin-top:8px"><button data-act="copy-one" title="Copies the exact differences to paste into your AI coding tool">Copy for AI</button><button class="primary" data-act="add" ${state.busy ? 'disabled' : ''}>Comment</button></div>`;
    return html + '</section>';
  }

  // "/project-patagonia.html" -> "Project patagonia"
  function pageName(path) {
    let last = path.split('/').filter(Boolean).pop() || '';
    try { last = decodeURIComponent(last); } catch { /* keep it as is */ }
    last = last.replace(/\.\w+$/, '').replace(/[-_]+/g, ' ').trim();
    return !last || last === 'index' ? 'Home' : last[0].toUpperCase() + last.slice(1);
  }
  // Only where the panel comes along: with the bookmark, a new page would open without it.
  function otherPages() {
    if (!CFG?.embed) return [];
    const here = new URL(PAGE);
    return (backendInfo.pages || []).flatMap(p => {
      let u; try { u = new URL(p.page_url); } catch { return []; }
      return u.origin === here.origin && u.pathname !== here.pathname ? [{ url: u.pathname, path: u.pathname, name: pageName(u.pathname), open: p.open }] : [];
    });
  }

  function renderInspect() {
    const el = current();
    const open = state.openNote ? state.notes.find(n => n.id === state.openNote) : null;
    let html = open ? renderThread(open) : '';
    if (state.quote && el) {
      if (!open) html += `<section>
        <div class="row between"><b>Highlighted text</b><button class="ghost" data-act="unlock">Cancel</button></div>
        ${quoteHtml(state.quote)}
        <textarea data-field="draft" placeholder="Say what should change, like “typo, should be …”">${esc(state.draft)}</textarea>${nameField()}
        <div class="row between" style="margin-top:8px"><button data-act="copy-one" title="Copies this to paste into your AI coding tool">Copy for AI</button><button class="primary" data-act="add" ${state.busy ? 'disabled' : ''}>Comment</button></div>
      </section>`;
    } else if (comparing()) {
      html += renderCompare(open);
    } else if (!el) {
      if (!open) html += `<section class="tips muted">${state.inspecting
        ? `<div class="tip"><b>Click</b><span>anything on the page to comment on it</span></div>
          <div class="tip"><b>Double-click</b><span>a word in a sentence to point out a typo</span></div>
          <div class="tip"><b>⇄ Compare</b><span>shows up beside whatever you click, to compare it with something else</span></div>
          <div class="small">Want to move around the site? Switch to <b>Browse</b> above, or press <kbd>Esc</kbd>.</div>`
        : '<div><b>You’re browsing.</b> Links, menus and buttons work as usual.</div><div>Found something? Switch to <b>Comment</b> above.</div>'}</section>`;
    } else {
      const F = analyze(el);
      const V = F.map(verdict), count = s => V.filter(v => v.status === s).length;
      const off = count('off'), ok = count('ok');
      const r = el.getBoundingClientRect();
      const heading = open ? 'How it looks now' : state.locked ? 'Selected' : 'Click to comment on this';
      let code = '';
      if (state.tech) {
        const comp = componentOf(el), cls = classesOf(el);
        code = `<div class="sel" style="margin-top:8px">${esc(selectorFor(el))}</div>
          <div class="muted small" style="margin-top:2px">${Math.round(r.width)}×${Math.round(r.height)}${comp.name ? ` · &lt;${esc(comp.name)}&gt;` : ''}${comp.source ? ` · ${esc(comp.source)}` : ''}</div>
          ${cls ? `<div class="chips">${cls.split(' ').slice(0, 14).map(c => `<span class="chip">${esc(c)}</span>`).join('')}</div>` : ''}`;
      }
      html += `<section>
        <div class="row between"><span class="muted small">${heading}</span>
          ${state.locked && !open ? '<span class="row"><button class="ghost" data-act="parent" title="Select the bigger area around this (↑)">Select bigger</button><button class="ghost" data-act="unlock">Cancel</button></span>' : ''}</div>
        <div style="margin-top:4px"><b>${kindOf(el)}</b> <span class="muted">${esc(textOf(el).slice(0, 60))}</span></div>
        ${state.locked && !open && linkOf(el) ? '<div class="row between small" style="margin-top:6px"><span class="muted">This is a link.</span><button data-act="follow">Go to that page →</button></div>' : ''}
        ${state.locked && !open ? `<textarea data-field="draft" placeholder="Say what should change, like “this feels cramped”">${esc(state.draft)}</textarea>${nameField()}
        <div class="row between" style="margin-top:8px"><span class="row"><button data-act="compare" title="Or Shift-click something else">Compare…</button><button class="ghost" data-act="copy-one" title="Copies this to paste into your AI coding tool">Copy for AI</button></span><button class="primary" data-act="add" ${state.busy ? 'disabled' : ''}>Comment</button></div>` : ''}
        ${code}
        <table class="${state.tech ? '' : 'plain'}">${state.tech ? findingRows(F) : plainRows(F)}</table>
        ${ok || off ? `<div class="summary">${ok ? `<b class="ok">${ok} match${ok === 1 ? 'es' : ''} the site’s styles</b>` : ''}${ok && off ? ' · ' : ''}${off ? `<b class="off">${off} ${off === 1 ? 'doesn’t' : 'don’t'}${ok ? '' : ' match the site’s styles'}</b>` : ''}</div>` : ''}
        ${techToggle()}
      </section>`;
    }

    const openNotes = state.notes.filter(n => n.status === 'open');
    const resolved = state.notes.filter(n => n.status !== 'open');
    const row = n => `
      <div class="note ${n.status} ${n.id === state.openNote ? 'active' : ''}" data-note="${n.id}"><span class="n">${numberOf(n)}</span><span class="body">
        <div class="t">${n.quote ? `<b>“${esc(n.quote.text.slice(0, 40))}”</b> ` : ''}${esc(n.body || (n.quote ? '' : '(no comment)'))}</div>
        <div class="muted small t">${esc(n.author_name)} · ${ago(n.created_at)}${n.replies.length ? ` · 💬 ${n.replies.length}` : ''}${n.compare ? ' · compares two things' : ''}${!missing(n) ? '' : ` · <span style="color:var(--warn)">${textGone(n) ? 'text changed' : 'not on this page anymore'}</span>`}</div>
      </span></div>`;
    const elsewhere = otherPages();
    html += `<section>
      <div class="row between"><b>Comments (${openNotes.length})</b>
        <button class="primary" data-act="copy" title="Copies the open comments on this page with exact details, to paste into your AI coding tool" ${state.notes.length ? '' : 'disabled'}>Copy for AI</button></div>
      ${state.notes.length ? '<div style="margin-top:6px">' + openNotes.map(row).join('') + '</div>'
        : `<div class="muted small" style="margin-top:4px">None on this page yet. ${backend.shared ? 'Everyone with the link will see what you add.' : 'Only you will see what you add.'}</div>`}
      ${resolved.length ? `<button class="link" data-act="toggle-resolved" style="margin-top:6px">${state.showResolved ? 'Hide' : 'Show'} ${resolved.length} done</button>${state.showResolved ? resolved.map(row).join('') : ''}` : ''}
    </section>${elsewhere.length ? `<section>
      <b>On other pages</b>
      ${elsewhere.map(p => `<button class="page" data-act="page" data-url="${esc(p.url)}" title="${esc(p.path)}"><span class="nm">${esc(p.name)}</span><span class="muted">${p.open} →</span></button>`).join('')}
    </section>` : ''}`;
    return html;
  }

  function renderTokens() {
    const group = (title, list, fmt) => list.length ? `<h4>${title} (${list.length})</h4>` + list.slice(0, 400).map(fmt).join('') : '';
    const lenRow = t => `<div class="tok"><span class="nm">${esc(styleName(t.name))}</span><span class="val">${px(t.px)}</span></div>`;
    return `<section class="${state.tech ? '' : 'plain'}">
      <b>Styles this site reuses</b>
      <div class="muted small" style="margin-top:4px">When you click something, Crystal Clear checks whether it uses these. That’s how it spots things that look slightly off.</div>
      <div class="muted small" ${state.tech ? '' : 'hidden'}>Read live from this page's CSS custom properties${T.unit ? ` · spacing scale: <b style="color:var(--fg)">${esc(T.unit.name)} = ${px(T.unit.px)}</b>` : ''}. Tokens on a theme class (e.g. <code>.dark</code>) are read for the theme currently active.</div>
      ${group('Colors', T.color, t => `<div class="tok"><span class="sw" style="background:${cssColor(t.rgba)}"></span><span class="nm">${esc(styleName(t.name))}</span><span class="val">${hex(t.rgba)}</span></div>`)}
      ${group('Spacing', T.spacing, lenRow)}
      ${group('Corner roundness', T.radius, lenRow)}
      ${group('Text sizes', T.fontSize, lenRow)}
      ${group('Fonts', T.font, t => `<div class="tok"><span class="nm">${esc(styleName(t.name))}</span><span class="val">${esc(t.family)}</span></div>`)}
      ${group('Shadows', T.shadow, t => `<div class="tok"><span class="nm">${esc(styleName(t.name))}</span></div>`)}
      ${T.all.length ? '' : '<div style="margin-top:8px;color:var(--warn)">This site doesn’t list its styles, so nothing can be checked against them. A designer or developer can add them below.</div>'}
    </section>
    <section>
      <b>Add more styles</b>
      <div class="muted small">For designers and developers. Paste design tokens as CSS (<code>--brand: #3b82f6;</code>) or JSON (<code>{"color":{"brand":"#3b82f6"}}</code>). Saved in this browser.</div>
      <textarea class="paste" data-field="paste" placeholder="--brand: #3b82f6;&#10;--radius-card: 12px;&#10;--space-4: 16px;">${esc(state.pasteDraft ?? Object.entries(store.get(LS_CUSTOM, {})).map(([k, v]) => `${k}: ${v};`).join('\n'))}</textarea>
      <div class="row between" style="margin-top:8px"><button class="ghost" data-act="rescan">Check page again</button><button class="primary" data-act="save-tokens">Save</button></div>
    </section>`;
  }

  // Our own practice site has a link back to the start, which works even while clicks make comments.
  const onExample = () => !!CFG?.api && PAGE.startsWith(`${CFG.api}/example/`);

  function render() {
    if (trying && (trying.el !== state.locked || state.openNote || state.compare || state.picking || state.quote)) stopTrying();
    const keepScroll = panel.scrollTop;
    const a = panel.getRootNode().activeElement;
    const field = a && a.dataset ? a.dataset.field : null;
    const sel = field ? [a.selectionStart, a.selectionEnd] : null;
    const mode = backend.shared
      ? `<span class="mode on">● Shared</span>${me.name ? ` <span class="muted">· You’re ${esc(me.name)}</span> <button class="link" data-act="rename">change</button>` : ''}`
      : '<span class="mode">Only you can see these comments</span>';
    panel.innerHTML = `<header>
        <span class="brand"><img class="logo" src="${LOGO}" alt=""><span>Crystal Clear</span></span>
        <span class="seg" role="group" aria-label="What clicking the page does"><button data-act="comment-mode" aria-pressed="${state.inspecting}" title="Click things on the page to comment on them">Comment</button><button data-act="browse-mode" aria-pressed="${!state.inspecting}" title="Use the page as usual: follow links, open menus">Browse</button></span>
        <button class="ghost" data-act="theme" title="Switch to ${panelTheme() === 'dark' ? 'light' : 'dark'} mode">${panelTheme() === 'dark' ? '☾' : '☀'}</button>
        <button class="ghost" data-act="side" title="Move panel">⇆</button>
        <button class="ghost" data-act="close" title="${CFG?.embed ? 'Hide' : 'Close (click the bookmark again to reopen)'}">✕</button>
      </header>
      <section class="muted small">
        <div>${mode}</div>
        <div class="row" style="margin-top:8px;flex-wrap:wrap">${CFG?.embed ? `<button data-act="share">Copy link to share</button><a class="btnlink" href="${esc(`${CFG.api}/p/${CFG.key}`)}" target="_blank" rel="noreferrer">All comments ↗</a>` : ''}<button class="ghost" data-act="view">${state.view === 'tokens' ? '← Back' : 'Site styles'}</button></div>
        ${backendInfo.error ? `<div style="color:var(--warn)">${esc(backendInfo.error)}</div>` : ''}
      </section>
      ${state.view === 'tokens' ? renderTokens() : renderInspect()}`;
    panel.scrollTop = keepScroll;
    if (field) {
      const t = panel.querySelector(`[data-field="${field}"]`);
      if (t) { t.focus({ preventScroll: true }); try { t.setSelectionRange(sel[0], sel[1]); } catch { /* not a text field */ } }
    }
  }

  /* ------------------------------------------------------------------ agent export */

  function exportElement(el, note) {
    const F = analyze(el);
    const comp = componentOf(el);
    const lines = [];
    lines.push(`- selector: \`${selectorFor(el)}\``);
    const txt = textOf(el);
    if (txt) lines.push(`- text: "${txt}"`);
    if (comp.name || comp.source) lines.push(`- component: ${[comp.name && `<${comp.name}>`, comp.source].filter(Boolean).join(' ')}`);
    const cls = classesOf(el);
    if (cls) lines.push(`- classes: \`${cls.length > 160 ? cls.slice(0, 160) + '…' : cls}\``);
    for (const f of F) {
      if (f.status === 'info' && !f.match && !/font|weight/.test(f.prop)) continue;
      const mark = f.status === 'ok' ? '✓' : f.status === 'off' ? '⚠' : '';
      lines.push(`- ${f.prop}: ${f.value}${mark ? ` ${mark}` : ''}${f.match ? ` ${f.match}` : ''}`);
    }
    return { lines, offCount: F.filter(f => f.status === 'off').length, note };
  }

  // Two elements: only what an agent needs to make them match.
  function exportCompare(a, b, note) {
    const { different, same } = diff(a, b);
    const describe = (letter, el) => {
      const comp = componentOf(el), txt = textOf(el), cls = classesOf(el);
      return `- ${letter}: \`${selectorFor(el)}\`${txt ? ` "${txt}"` : ''}${comp.name || comp.source ? ` (${[comp.name && `<${comp.name}>`, comp.source].filter(Boolean).join(' ')})` : ''}${cls ? ` classes: \`${cls.slice(0, 160)}\`` : ''}`;
    };
    const val = f => `${f.value}${f.status === 'ok' ? ' ✓' : f.status === 'off' ? ' ⚠' : ''}${matchNote(f) ? ` ${matchNote(f)}` : ''}`;
    const lines = [describe('A', a), describe('B', b)];
    different.forEach(r => lines.push(`- ${r.prop}: A ${val(r.a)} | B ${val(r.b)}`));
    if (!different.length) lines.push('- no measured differences');
    if (same.length) lines.push(`- same: ${same.map(r => `${r.prop} ${r.a.value}`).join(', ')}`);
    return { lines, offCount: different.reduce((n, r) => n + (r.a.status === 'off') + (r.b.status === 'off'), 0), note };
  }
  // Highlighted text: the words and where they are. Styles would only cost tokens here.
  function exportQuote(el, q, note) {
    const comp = componentOf(el), flat = s => s.replace(/\s+/g, ' ');
    const lines = [`- highlighted text: "${flat(q.text)}"`, `- in context: "${flat(q.before)}[${flat(q.text)}]${flat(q.after)}"`, `- selector: \`${selectorFor(el)}\``];
    if (comp.name || comp.source) lines.push(`- component: ${[comp.name && `<${comp.name}>`, comp.source].filter(Boolean).join(' ')}`);
    return { lines, offCount: 0, note };
  }
  const exportSelection = draft => asIs(() => {
    const ex = measureSelection([draft, suggestion()].filter(Boolean).join('\n'));
    for (const [prop, t] of Object.entries(trying?.set || {})) ex.lines.push(`- change ${prop}: ${t.from} → ${t.to} (${T.color.filter(c => cssColor(c.rgba) === t.css).map(c => c.name).slice(0, 2).join(' · ')})`);
    return ex;
  });
  const measureSelection = note => state.quote ? exportQuote(state.locked, state.quote, note) : (state.compare ? exportCompare(state.locked, state.compare, note) : exportElement(state.locked, note));

  // Re-measure live elements so the export reflects the current deploy.
  const noteExport = n => asIs(() => measureNote(n));
  function measureNote(n) {
    const el = noteEls.get(n.id), b = noteElsB.get(n.id);
    const base = !missing(n) ? (n.quote ? exportQuote(el, n.quote, n.body) : n.compare ? exportCompare(el, b, n.body) : exportElement(el, n.body)) : { lines: [...n.spec, textGone(n) ? '- (this text has changed since the note was made; it may already be fixed)' : '- (element not found on current page; values from when the note was made)'], note: n.body };
    return { ...base, id: n.id, author: n.author_name, status: n.status, replies: n.replies };
  }

  function exportMarkdown(items) {
    const out = [`## UI feedback — ${PAGE} (viewport ${innerWidth}×${innerHeight})`, `Tokens detected: ${tokenSummary()}. ✓ = matches a token, ⚠ = off-token.`, ''];
    items.forEach((it, i) => {
      out.push(`### ${i + 1}. ${it.note || '(no comment)'}${it.author ? ` — ${it.author}` : ''}${it.id ? ` [note ${it.id.slice(0, 8)}]` : ''}`);
      out.push(...it.lines);
      if (it.replies?.length) {
        out.push('- thread:');
        it.replies.forEach(r => out.push(`  - ${r.author_name}${r.author_kind === 'agent' ? ' (agent)' : ''}: ${r.body}`));
      }
      out.push('');
    });
    return out.join('\n').trim() + '\n';
  }

  async function copy(text) {
    try { await (shell || window).navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
    const ta = doc.createElement('textarea');
    ta.value = text; ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
    root.appendChild(ta); ta.select();
    let ok = false;
    try { ok = doc.execCommand('copy'); } catch { /* ignore */ }
    ta.remove();
    return ok;
  }

  /* ------------------------------------------------------------------ actions */

  function lock(el) {
    if (state.locked !== el) state.draft = '';
    state.locked = el;
    state.compare = null; state.picking = false; state.quote = null; state.range = null;
    state.openNote = null;
    state.view = 'inspect';
    render();
    focusDraft();
  }
  function highlight(range) {
    const q = quoteFrom(range);
    getSelection()?.removeAllRanges(); // we draw our own
    if (!q?.range) return false;
    lock(q.el);
    state.quote = q.quote; state.range = q.range;
    render();
    focusDraft();
    return true;
  }
  // Focus synchronously; mousedown's default was prevented, so focus won't be pulled back to the page.
  const focusDraft = () => panel.querySelector('[data-field="draft"]')?.focus({ preventScroll: true });

  function compareWith(el) {
    state.quote = null; state.range = null;
    getSelection()?.removeAllRanges();
    if (el === state.locked) { toast('Pick something else to compare'); return; }
    state.compare = el; state.picking = false; state.hovered = null; state.view = 'inspect';
    render();
    focusDraft();
  }
  function pickSecond() {
    setMode(true);
    lastHover = null;
    Object.assign(state, { picking: true, compare: null, hovered: null, quote: null, range: null });
    render();
  }
  actEl.addEventListener('click', e => {
    const act = e.target.closest('button')?.dataset.act;
    if (act === 'compare') pickSecond(); else if (act === 'cancel') stopCompare();
  });
  const stopCompare = () => { state.compare = null; state.picking = false; state.hovered = null; render(); };
  const parentOf = el => (el?.parentElement && el.parentElement !== root ? el.parentElement : null);
  function selectParent(isB) {
    const p = parentOf(isB ? state.compare : state.locked);
    if (!p) return;
    if (!comparing()) { lock(p); return; }
    if (p === (isB ? state.locked : state.compare)) { toast('That’s already the other one'); return; }
    if (isB) state.compare = p; else state.locked = p;
    render();
  }

  function openThread(id) {
    const n = state.notes.find(x => x.id === id);
    if (!n) return;
    const el = noteEls.get(id) || null;
    if (state.openNote !== id) state.replyDraft = '';
    state.openNote = id;
    state.locked = el;
    state.compare = (el && noteElsB.get(id)) || null; state.picking = false;
    state.quote = (el && n.quote) || null; state.range = noteRanges.get(id) || null;
    state.view = 'inspect';
    if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    render();
  }

  const closeThread = () => { state.openNote = null; state.locked = null; state.compare = null; state.quote = null; state.range = null; state.replyDraft = ''; render(); };

  async function run(fn, failMsg) {
    state.busy = true; render();
    try { return await fn(); } catch (e) { toast(`${failMsg}: ${e.message}`); return undefined; } finally { state.busy = false; render(); }
  }

  const FIELDS = { draft: 'draft', reply: 'replyDraft', name: 'nameDraft', paste: 'pasteDraft' };
  panel.addEventListener('input', e => { const f = e.target.dataset?.field; if (f && FIELDS[f]) state[FIELDS[f]] = e.target.value; });
  panel.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      const f = e.target.dataset?.field;
      if (f === 'draft' || (f === 'name' && state.locked && !state.openNote)) { e.preventDefault(); panel.querySelector('[data-act="add"]')?.click(); }
      if (f === 'reply' || (f === 'name' && state.openNote)) { e.preventDefault(); panel.querySelector('[data-act="reply"]')?.click(); }
    }
    if (e.key === 'Escape' && state.openNote) { e.preventDefault(); closeThread(); }
    e.stopPropagation(); // don't let the site's shortcuts fire while typing
  });
  panel.addEventListener('click', async e => {
    const noteRow = e.target.closest('[data-note]');
    const btn = e.target.closest('[data-act]');
    const act = btn?.dataset.act;
    if (!act && noteRow) { openThread(noteRow.dataset.note); return; }
    if (btn?.disabled) return;
    switch (act) {
      case 'comment-mode': setMode(true); break;
      case 'browse-mode': setMode(false); break;
      case 'follow': follow(); break;
      case 'page': if (okToLeave()) location.assign(location.origin + btn.dataset.url); break; // joined, not resolved: "//other.com" must stay on this site
      case 'view': state.view = state.view === 'tokens' ? 'inspect' : 'tokens'; render(); break;
      case 'theme': store.set(LS_THEME, panelTheme() === 'dark' ? 'light' : 'dark'); applyTheme(); render(); break;
      case 'side': store.set(LS_SIDE, store.get(LS_SIDE, 'right') === 'left' ? 'right' : 'left'); layout(); break;
      case 'share': toast((await copy(CFG.share)) ? 'Link copied. Anyone with it can comment' : 'Copy failed'); break;
      case 'close': api.toggle(); break;
      case 'parent': selectParent(false); break;
      case 'parent-b': selectParent(true); break;
      case 'compare': pickSecond(); break;
      case 'tech': state.tech = !state.tech; store.set('crystalclear:tech', state.tech); render(); break;
      case 'swap': [state.locked, state.compare] = [state.compare, state.locked]; render(); break;
      case 'stop-compare': stopCompare(); break;
      case 'try': tryColor(btn.dataset.prop, btn.getAttribute('aria-pressed') === 'true' ? '' : btn.dataset.css, btn.dataset.name, btn.dataset.hex); break;
      case 'untry': tryColor(btn.dataset.prop, ''); break;
      case 'unlock': state.locked = null; state.quote = null; state.range = null; render(); break;
      case 'close-thread': closeThread(); break;
      case 'toggle-resolved': state.showResolved = !state.showResolved; render(); break;
      case 'rename': {
        const v = prompt('Your name (shown to collaborators)', me.name);
        if (v && v.trim()) { me.name = v.trim().slice(0, 60); store.set('crystalclear:author-name', me.name); render(); }
        break;
      }
      case 'add': {
        const el = state.locked;
        if (!el || !ensureName()) break;
        const b = state.compare, quote = state.quote, range = state.range;
        const tried = !!trying, ex = exportSelection(state.draft.trim());
        const note = await run(() => backend.add({
          selector: selectorFor(el), element_text: textOf(el), body: ex.note, spec: ex.lines,
          compare: b ? { selector: selectorFor(b), element_text: textOf(b) } : null,
          quote,
          off_count: ex.offCount, viewport: `${innerWidth}×${innerHeight}`,
        }), 'Could not save your comment');
        if (!note) break;
        upsert(note);
        noteEls.set(note.id, el);
        if (b) noteElsB.set(note.id, b);
        if (quote) noteRanges.set(note.id, range);
        state.locked = null; state.compare = null; state.quote = null; state.range = null; state.draft = '';
        render();
        toast(`Comment ${numberOf(note)} added${tried ? '. The page is back to how it was' : ''}`);
        break;
      }
      case 'reply': {
        const id = state.openNote, text = state.replyDraft.trim();
        if (!id || !text || !ensureName()) break;
        const note = await run(() => backend.reply(id, text), 'Could not send reply');
        if (!note) break;
        upsert(note); state.replyDraft = ''; render();
        break;
      }
      case 'status': {
        const n = state.notes.find(x => x.id === state.openNote);
        if (!n) break;
        const note = await run(() => backend.update(n.id, { status: n.status === 'open' ? 'resolved' : 'open' }), 'Could not update');
        if (!note) break;
        upsert(note);
        if (note.status === 'resolved') { closeThread(); toast(`Comment ${numberOf(note)} marked as done`); } else render();
        break;
      }
      case 'del': {
        const id = btn.dataset.id;
        if (!confirm(backend.shared ? 'Delete this comment for everyone?' : 'Delete this comment?')) break;
        const ok = await run(() => backend.remove(id).then(() => true), 'Could not delete');
        if (!ok) break;
        state.notes = state.notes.filter(n => n.id !== id); noteEls.delete(id); noteElsB.delete(id); noteRanges.delete(id); lastSig = '';
        if (state.openNote === id) closeThread(); else render();
        break;
      }
      case 'copy-one': {
        if (!state.locked) break;
        toast((await copy(exportMarkdown([exportSelection(state.draft.trim())]))) ? 'Copied. Paste it into your AI tool' : 'Copy failed');
        break;
      }
      case 'copy': {
        const open = state.notes.filter(n => n.status === 'open');
        const items = (open.length ? open : state.notes).map(noteExport);
        toast((await copy(exportMarkdown(items))) ? `Copied ${items.length} comment${items.length > 1 ? 's' : ''}. Paste into your AI tool` : 'Copy failed');
        break;
      }
      case 'rescan': colorCache.clear(); pxCache.clear(); collectTokens(); render(); toast(`Found ${T.all.length} styles`); break;
      case 'save-tokens': {
        const txt = panel.querySelector('textarea.paste').value.trim();
        const parsed = {};
        if (txt.startsWith('{')) {
          try {
            const flat = (o, pre) => { for (const [k, v] of Object.entries(o)) { const name = pre ? `${pre}-${k}` : k; if (v && typeof v === 'object') { if ('value' in v || '$value' in v) parsed['--' + name] = String(v.$value ?? v.value); else flat(v, name); } else parsed['--' + name] = String(v); } };
            flat(JSON.parse(txt), '');
          } catch { toast('Could not read that. Check the format'); break; }
        } else {
          for (const m of txt.matchAll(/(--[\w-]+)\s*:\s*([^;\n]+);?/g)) parsed[m[1]] = m[2].trim();
        }
        store.set(LS_CUSTOM, parsed);
        state.pasteDraft = null;
        collectTokens(); render();
        toast(`Saved ${Object.keys(parsed).length} styles`);
        break;
      }
    }
  });

  pinsEl.addEventListener('click', e => {
    const pin = e.target.closest('[data-pin]');
    if (pin) openThread(pin.dataset.pin);
  });

  /* ------------------------------------------------------------------ page events */

  const ours = e => e.composedPath().includes(host);
  const targetOf = e => { const t = e.composedPath()[0]; return t && t.nodeType === 1 ? t : e.target; };
  const itemOf = t => {
    const el = t.closest?.('button,a,[role=button],img,picture,video,svg');
    return el && !(el.tagName === 'A' && getComputedStyle(el).display === 'inline') ? el : null;
  };
  let lastHover = null;

  function onMove(e) {
    if (!state.visible || !state.inspecting || (state.locked && !state.picking) || state.openNote || ours(e)) return;
    const t = homeLink(e) ? null : targetOf(e);
    if (t === lastHover) return;
    lastHover = t;
    state.hovered = t === root || t === doc.body || t === state.locked ? null : t;
    if (state.view === 'inspect') render(); // don't clobber the token paste box
  }
  const homeLink = e => onExample() && targetOf(e).closest?.('[data-cc-home]');
  function block(e) {
    if (!ours(e) && homeLink(e)) {
      e.stopImmediatePropagation(); e.preventDefault();
      if (e.type === 'click' && okToLeave()) (shell || window).location.assign(`${CFG.api}/`);
      return;
    }
    if (!state.visible || !state.inspecting || letThrough || ours(e)) return;
    e.stopImmediatePropagation();
    // Let the browser select text by dragging, except where pressing does something else.
    const press = e.type === 'pointerdown' || e.type === 'mousedown';
    if (!press || e.button !== 0 || e.shiftKey || state.picking || targetOf(e).closest?.('input,select,textarea,button,summary,label,video,audio,[contenteditable]')) e.preventDefault();
    // Double-clicking a button, menu link or picture means the whole thing; in running text it means the word.
    const item = e.detail > 1 && !state.picking && itemOf(targetOf(e));
    if (item && (e.type === 'dblclick' || e.type === 'click')) {
      getSelection()?.removeAllRanges();
      if (state.locked !== item || state.quote) lock(item);
      actEl.classList.remove('pop'); void actEl.offsetWidth; actEl.classList.add('pop');
      return;
    }
    if (e.type === 'dblclick' && !state.quote) { const w = wordAt(e.clientX, e.clientY); if (w) highlight(w); return; }
    if (e.type !== 'click') return;
    const sel = getSelection();
    if (!e.shiftKey && !state.picking && sel?.rangeCount && !sel.isCollapsed && highlight(sel.getRangeAt(0))) return;
    if (state.locked && !state.openNote && (state.picking || e.shiftKey)) compareWith(targetOf(e)); else lock(targetOf(e));
  }
  function onKey(e) {
    if (!state.visible || ours(e)) return;
    if (e.key === 'Escape' && !state.inspecting && !state.openNote) return; // the page's own Esc, e.g. closing a menu
    if (e.key === 'Escape') {
      if (state.openNote) { closeThread(); return; }
      if (comparing()) { stopCompare(); return; }
      if (state.locked) { state.locked = null; state.quote = null; state.range = null; }
      else { setMode(false); return; }
      render();
    } else if (e.key === 'ArrowUp' && state.locked && state.inspecting) {
      e.preventDefault();
      selectParent(!!state.compare);
    }
  }
  const BLOCKED = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'auxclick'];
  const noDrag = e => { if (state.visible && state.inspecting && !ours(e)) e.preventDefault(); }; // links and images
  addEventListener('dragstart', noDrag, true);
  addEventListener('pointermove', onMove, true);
  BLOCKED.forEach(t => addEventListener(t, block, true));
  addEventListener('keydown', onKey, true);
  addEventListener('resize', layout);
  if (shell) {
    shell.addEventListener('keydown', onKey); // Esc still works after clicking in the panel
    addEventListener('pagehide', () => shell.removeEventListener('keydown', onKey));
  }

  /* ------------------------------------------------------------------ overlay loop */

  let raf;
  function frame() {
    raf = requestAnimationFrame(frame);
    if (!state.visible) return;
    if (!host.isConnected) root.appendChild(host); // a framework re-rendered the whole document
    if (pageUrl() !== PAGE) onPageChange();
    if (shell && shell.location.href !== location.href) shell.history.replaceState(null, '', location.href); // keep the address bar in step
    if (shell && shell.document.title !== doc.title) shell.document.title = doc.title;
    const el = state.quote ? null : current(); // highlighted words get a marker instead of a box
    if (el && el.isConnected) {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const g = p => parseFloat(cs.getPropertyValue(p)) || 0;
      const [mt, mr, mb, ml] = ['top', 'right', 'bottom', 'left'].map(s => (state.tech ? Math.max(0, g('margin-' + s)) : 0));
      const [pt, pr, pb, pl] = ['top', 'right', 'bottom', 'left'].map(s => (state.tech ? g('padding-' + s) + g(`border-${s}-width`) : 0));
      Object.assign(mbox.style, { display: 'block', left: r.left - ml + 'px', top: r.top - mt + 'px', width: r.width + ml + mr + 'px', height: r.height + mt + mb + 'px', borderWidth: `${mt}px ${mr}px ${mb}px ${ml}px` });
      Object.assign(pbox.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', borderWidth: `${pt}px ${pr}px ${pb}px ${pl}px` });
      pbox.classList.toggle('locked', !!state.locked);
      label.classList.toggle('locked', !!state.locked);
      const tag = el.tagName.toLowerCase() + (el.classList[0] && /^[\w-]+$/.test(el.classList[0]) ? '.' + el.classList[0] : '');
      const txt = `${comparing() ? 'A  ' : ''}${state.tech ? tag : kindOf(el)}  ${Math.round(r.width)}×${Math.round(r.height)}`;
      if (label.textContent !== txt) label.textContent = txt;
      const top = r.top - 22 < 0 ? r.bottom + 4 : r.top - 22;
      Object.assign(label.style, { display: 'block', left: Math.max(4, r.left) + 'px', top: top + 'px' });
    } else {
      mbox.style.display = pbox.style.display = label.style.display = 'none';
    }
    const b = comparing() ? elementB() : null;
    if (b?.isConnected && el?.isConnected) {
      const r = b.getBoundingClientRect();
      Object.assign(pboxB.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
      const txt = `B  ${state.tech ? b.tagName.toLowerCase() : kindOf(b)}  ${Math.round(r.width)}×${Math.round(r.height)}`;
      if (labelB.textContent !== txt) labelB.textContent = txt;
      // The upper element is labeled above and the lower one below, so the labels never collide.
      const a = el.getBoundingClientRect(), bUpper = r.top < a.top;
      const put = (node, box, above) => Object.assign(node.style, { display: 'block', left: Math.max(4, box.left) + 'px', top: Math.max(2, Math.min(innerHeight - 22, above ? box.top - 22 : box.bottom + 4)) + 'px' });
      put(labelB, r, bUpper);
      put(label, a, !bUpper);
    } else { pboxB.style.display = labelB.style.display = 'none'; }
    // Picking the second thing: the page dims, and only the first pick and whatever is hovered stay lit.
    dimEl.classList.toggle('on', state.picking && !!el);
    pinsEl.style.opacity = state.picking ? '.25' : '';
    let hot = false;
    if (state.picking && el) {
      const hole = (node, grow) => {
        const r = node.getBoundingClientRect(), x = r.left - grow, y = r.top - grow, w = r.width + grow * 2, h = r.height + grow * 2;
        const c = Math.min(w / 2, h / 2, (parseFloat(getComputedStyle(node).borderTopLeftRadius) || 0) + grow);
        return `M${x + c} ${y}h${w - 2 * c}a${c} ${c} 0 0 1 ${c} ${c}v${h - 2 * c}a${c} ${c} 0 0 1 ${-c} ${c}h${2 * c - w}a${c} ${c} 0 0 1 ${-c} ${-c}v${2 * c - h}a${c} ${c} 0 0 1 ${c} ${-c}z`;
      };
      let path = `M0 0H${innerWidth}V${innerHeight}H0Z`;
      const rb = b?.isConnected && b.getBoundingClientRect();
      // Lighting up a whole section would undo the dimming, so big areas only get the outline.
      hot = !!rb && rb.width * rb.height < innerWidth * innerHeight * .4;
      const nested = hot && (el.contains(b) || b.contains(el)); // overlapping holes would cancel out
      if (!nested || !b.contains(el)) path += hole(el, 4);
      if (hot && !(nested && el.contains(b))) path += hole(b, 4);
      const clip = `path(evenodd, "${path}")`;
      if (dimEl._last !== clip) { dimEl.style.clipPath = clip; dimEl._last = clip; }
      if (hot) pboxB.style.borderRadius = getComputedStyle(b).borderRadius;
    }
    if (!hot) pboxB.style.borderRadius = '';
    pboxB.classList.toggle('hot', hot);
    // the Compare button, right under what is selected
    const near = state.locked?.isConnected && !state.compare && !state.openNote && !state.quote ? state.locked.getBoundingClientRect() : null;
    const say = !near ? '' : state.picking ? `<span>${state.hovered ? 'Click to compare with this' : 'Now click the other one'}</span><button class="quiet" data-act="cancel">Cancel</button>` : '<button data-act="compare">⇄ Compare</button>';
    if (actEl._last !== say) { actEl.innerHTML = say; actEl._last = say; }
    if (near) {
      const gap = state.picking ? 32 : 10; // leaves room for the A label
      const y = near.bottom + gap + 40 < innerHeight ? near.bottom + gap : Math.max(8, Math.min(innerHeight - 48, near.top - 72));
      Object.assign(actEl.style, { display: 'flex', left: Math.max(6, Math.min(innerWidth - actEl.offsetWidth - 6, near.left)) + 'px', top: Math.max(8, y) + 'px' });
    } else actEl.style.display = 'none';
    // highlighted words
    const marks = state.notes.filter(n => n.quote && n.status === 'open' && n.id !== state.openNote).map(n => [noteRanges.get(n.id), '']);
    if (state.quote) marks.push([state.range, ' on']);
    const hl = marks.filter(([r]) => liveRange(r)).flatMap(([r, on]) => [...r.getClientRects()].filter(b => b.width && b.bottom > 0 && b.top < innerHeight).map(b => `<div class="hl${on}" style="left:${b.left}px;top:${b.top}px;width:${b.width}px;height:${b.height}px"></div>`)).join('');
    if (hlsEl._last !== hl) { hlsEl.innerHTML = hl; hlsEl._last = hl; }
    // pins
    const html = [];
    state.notes.forEach((n, i) => {
      if (n.status !== 'open' && n.id !== state.openNote) return;
      for (const [pel, letter] of [[noteEls.get(n.id), n.compare ? 'A' : ''], [noteElsB.get(n.id), 'B']]) {
        if (!pel || !pel.isConnected) continue;
        const words = noteRanges.get(n.id);
        const r = n.quote && liveRange(words) ? [...words.getClientRects()].pop() || pel.getBoundingClientRect() : pel.getBoundingClientRect();
        if (r.bottom < 0 || r.top > innerHeight || (r.width === 0 && r.height === 0)) continue;
        html.push(`<div class="pin" data-pin="${n.id}" style="left:${Math.max(12, Math.min(innerWidth - 12, r.right))}px;top:${Math.max(12, r.top)}px" title="${esc(n.body)}">${i + 1}${letter}</div>`);
      }
    });
    const s = html.join('');
    if (pinsEl._last !== s) { pinsEl.innerHTML = s; pinsEl._last = s; }
  }

  // Re-find pinned elements after client-side navigation / re-renders.
  const mo = new MutationObserver(() => { if (state.notes.some(missing)) resolveNotes(); });
  mo.observe(doc.body || root, { childList: true, characterData: true, subtree: true });

  /* ------------------------------------------------------------------ boot */

  const api = {
    toggle() {
      state.visible = !state.visible;
      if (!state.visible) stopTrying();
      // Installed on the site: leave a button to reopen. Bookmark: hide everything, clicking it again reopens.
      if (CFG?.embed) { layerEl.hidden = !state.visible; launcher.hidden = state.visible; }
      else host.style.setProperty('display', state.visible ? 'block' : 'none', 'important');
      layout();
      syncCursor();
      if (state.visible) { collectTokens(); resolveNotes(); render(); refresh(true); }
      else { state.hovered = null; state.locked = null; state.compare = null; state.quote = null; state.range = null; state.picking = false; state.openNote = null; }
    },
    destroy() {
      stopTrying();
      cancelAnimationFrame(raf); mo.disconnect(); clearInterval(poll);
      removeEventListener('dragstart', noDrag, true);
      removeEventListener('pointermove', onMove, true);
      BLOCKED.forEach(t => removeEventListener(t, block, true));
      removeEventListener('keydown', onKey, true);
      removeEventListener('resize', layout);
      state.visible = false; layout();
      doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter(x => x !== cursorSheet);
      host.remove(); probe.remove();
      delete window.__crystalclear;
    },
    get tokens() { return T; },
    analyze: el => analyze(el),
    exportMarkdown: () => exportMarkdown(state.notes.filter(n => n.status === 'open').map(noteExport)),
    refresh: () => refresh(true),
    get notes() { return state.notes; },
  };
  window.__crystalclear = api;

  layout();
  syncCursor();
  collectTokens();
  render();
  frame();
  refresh(true);
  // Shared mode: pick up collaborators' notes and replies (simple polling for now).
  const poll = backend.shared ? setInterval(() => { if (state.visible && !doc.hidden) refresh(); }, 4000) : 0;
})();
