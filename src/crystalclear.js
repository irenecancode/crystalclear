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

  const doc = document;
  const root = doc.documentElement;
  const PAGE = location.origin + location.pathname;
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
      list: () => req(`/notes?page=${encodeURIComponent(PAGE)}`).then(d => { backendInfo.project = d.project?.name || ''; return d.notes; }),
      add: n => req('/notes', send('POST', { ...n, page_url: PAGE, author_name: me.name })).then(d => d.note),
      update: (id, patch) => req(`/notes/${id}`, send('PATCH', patch)).then(d => d.note),
      remove: id => req(`/notes/${id}`, { method: 'DELETE' }),
      reply: (id, body) => req(`/notes/${id}/replies`, send('POST', { body, author_name: me.name })).then(d => d.note),
    };
  })();

  const localBackend = (() => {
    const KEY = 'crystalclear:notes2:' + PAGE;
    const all = () => store.get(KEY, []);
    const save = list => store.set(KEY, list);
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
  .layer { position: fixed; inset: 0; pointer-events: none; font: 12px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--fg); }
  .layer { --bg: #15171b; --line: #2c3038; --fg: #e8eaed; --muted: #9aa0aa; --dim: #7d838d; --btn: #23262d; --btn-line: #343944; --chip: #20232a; --chip-fg: #b9bec7; --row: #22252c; --input: #0f1114; --active: #1d2027; --thread: #1a1d22; --sel: #c5d6ff; --off-dot: #555b66; --ok: #34d399; --warn: #fbbf24; --blue: #6ea8fe; --sw-line: rgba(255,255,255,.25); --shadow: 0 12px 40px rgba(0,0,0,.45); }
  .layer.light { --bg: #ffffff; --line: #e4e4e7; --fg: #18181b; --muted: #52525b; --dim: #71717a; --btn: #f4f4f5; --btn-line: #d4d4d8; --chip: #f4f4f5; --chip-fg: #3f3f46; --row: #ececee; --input: #fafafa; --active: #f4f4f5; --thread: #fafafa; --sel: #1d4ed8; --off-dot: #a1a1aa; --ok: #047857; --warn: #b45309; --blue: #2563eb; --sw-line: rgba(0,0,0,.2); --shadow: 0 12px 40px rgba(0,0,0,.18); }
  .mbox, .pbox, .label { position: fixed; display: none; pointer-events: none; }
  .mbox { border: 0 solid rgba(246, 178, 107, .35); }
  .pbox { border: 0 solid rgba(147, 196, 125, .45); outline: 1.5px solid #6ea8fe; background-clip: padding-box; }
  .pbox.locked { outline: 2px solid #ff5ca8; }
  .label { background: #6ea8fe; color: #0b1220; font-weight: 600; padding: 2px 6px; border-radius: 4px; white-space: nowrap; font-size: 11px; }
  .label.locked { background: #ff5ca8; }
  .pin { position: fixed; pointer-events: auto; width: 22px; height: 22px; margin: -11px 0 0 -11px; border-radius: 11px 11px 11px 2px; background: #ff5ca8; color: #fff; font-weight: 700; font-size: 11px; display: grid; place-items: center; cursor: pointer; box-shadow: 0 2px 6px rgba(0,0,0,.35); border: 2px solid #fff; }
  .panel { position: fixed; top: 12px; right: 12px; width: 360px; max-height: calc(100vh - 24px); overflow: auto; pointer-events: auto; background: var(--bg); border: 1px solid var(--line); border-radius: 12px; box-shadow: var(--shadow); }
  .panel.left { right: auto; left: 12px; }
  header { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; gap: 4px; padding: 10px 10px 10px 12px; background: var(--bg); border-bottom: 1px solid var(--line); }
  .brand { font-weight: 700; flex: 1; white-space: nowrap; min-width: 0; display: flex; align-items: center; gap: 6px; }
  .dot { width: 8px; height: 8px; border-radius: 4px; background: var(--off-dot); }
  .dot.on { background: var(--ok); box-shadow: 0 0 0 3px rgba(52,211,153,.2); }
  button { font: inherit; color: var(--fg); background: var(--btn); border: 1px solid var(--btn-line); border-radius: 6px; padding: 4px 8px; cursor: pointer; }
  button:hover { background: var(--line); }
  button.primary { background: #ff5ca8; border-color: #ff5ca8; color: #fff; font-weight: 600; }
  button.primary:hover { background: #ff74b6; }
  button.ghost { background: transparent; border-color: transparent; color: var(--muted); }
  button.ghost:hover { color: var(--fg); background: var(--btn); }
  section { padding: 10px 12px; border-bottom: 1px solid var(--line); }
  section:last-child { border-bottom: 0; }
  .muted { color: var(--muted); }
  .small { font-size: 11px; }
  .row { display: flex; align-items: center; gap: 6px; }
  .between { justify-content: space-between; }
  .sel { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; color: var(--sel); word-break: break-all; }
  .chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
  .chip { font-family: ui-monospace, Menlo, monospace; font-size: 10.5px; background: var(--chip); color: var(--chip-fg); border-radius: 4px; padding: 1px 5px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  td { padding: 5px 0; vertical-align: top; border-top: 1px solid var(--row); }
  td.k { color: var(--muted); width: 78px; padding-right: 8px; }
  td.v { font-family: ui-monospace, Menlo, monospace; font-size: 11.5px; white-space: nowrap; }
  .sw { display: inline-block; width: 11px; height: 11px; border-radius: 3px; vertical-align: -1px; margin-right: 5px; border: 1px solid var(--sw-line); }
  .m { display: block; font-family: ui-monospace, Menlo, monospace; font-size: 10.5px; margin-top: 2px; white-space: normal; word-break: break-word; }
  .ok .m { color: var(--ok); } .off .m { color: var(--warn); } .info .m { color: var(--dim); }
  .ok .m::before { content: '✓ '; } .off .m::before { content: '⚠ '; }
  .summary { margin-top: 8px; font-size: 11px; }
  .summary b.off { color: var(--warn); } .summary b.ok { color: var(--ok); }
  textarea { width: 100%; min-height: 56px; resize: vertical; font: inherit; color: var(--fg); background: var(--input); border: 1px solid var(--btn-line); border-radius: 8px; padding: 8px; margin-top: 8px; }
  textarea:focus { outline: 2px solid var(--blue); outline-offset: -1px; }
  .note { display: flex; gap: 8px; padding: 6px 0; border-top: 1px solid var(--row); cursor: pointer; }
  .note:first-of-type { border-top: 0; }
  .note .n { flex: none; width: 20px; height: 20px; border-radius: 10px 10px 10px 2px; background: #ff5ca8; color: #fff; font-weight: 700; font-size: 10.5px; display: grid; place-items: center; }
  .note .body { flex: 1; min-width: 0; }
  .note .t { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tok { display: flex; align-items: center; gap: 6px; font-family: ui-monospace, Menlo, monospace; font-size: 10.5px; padding: 2px 0; }
  .tok .nm { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tok .val { color: var(--muted); }
  h4 { margin: 10px 0 4px; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--dim); }
  .toast { position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%); background: #34d399; color: #062b1d; font-weight: 600; padding: 8px 14px; border-radius: 8px; pointer-events: none; opacity: 0; transition: opacity .2s; }
  .toast.show { opacity: 1; }
  .note.active { background: var(--active); margin: 0 -12px; padding: 6px 12px; }
  .note.resolved .n { background: var(--off-dot); }
  .note.resolved .t { opacity: .6; }
  .thread { background: var(--thread); }
  .npin { width: 20px; height: 20px; border-radius: 10px 10px 10px 2px; background: #ff5ca8; color: #fff; font-weight: 700; font-size: 10.5px; display: grid; place-items: center; }
  .npin.resolved { background: var(--off-dot); }
  .nbody { margin-top: 8px; white-space: pre-wrap; word-break: break-word; }
  .reply { margin-top: 10px; padding-left: 10px; border-left: 2px solid var(--btn-line); white-space: pre-wrap; word-break: break-word; }
  .badge { font-size: 10px; font-weight: 600; color: var(--blue); border: 1px solid var(--blue); border-radius: 999px; padding: 0 5px; }
  .spec { font-family: ui-monospace, Menlo, monospace; font-size: 10.5px; color: var(--muted); margin-top: 4px; }
  input.name { width: 100%; font: inherit; color: var(--fg); background: var(--input); border: 1px solid #ff5ca8; border-radius: 8px; padding: 7px 8px; margin-top: 10px; }
  input.name:focus { outline: 2px solid var(--blue); outline-offset: -1px; }
  .mode.on { color: var(--ok); font-weight: 600; }
  button.link { background: none; border: 0; padding: 0; color: var(--blue); text-decoration: underline; }
  button:disabled { opacity: .5; cursor: default; }
  kbd { font-family: ui-monospace, Menlo, monospace; font-size: 10.5px; background: var(--btn); border: 1px solid var(--btn-line); border-radius: 4px; padding: 0 4px; }
  `;

  const host = doc.createElement('crystalclear-root');
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;display:block!important;';
  const sr = host.attachShadow({ mode: 'open' });
  sr.innerHTML = `<style>${STYLE}</style>
    <div class="layer">
      <div class="mbox"></div><div class="pbox"></div><div class="label"></div>
      <div class="pins"></div>
      <aside class="panel"></aside>
      <div class="toast"></div>
    </div>`;
  const $ = s => sr.querySelector(s);
  const mbox = $('.mbox'), pbox = $('.pbox'), label = $('.label'), pinsEl = $('.pins'), panel = $('.panel'), toastEl = $('.toast');
  root.appendChild(host);
  if (store.get(LS_SIDE, 'right') === 'left') panel.classList.add('left');

  // Panel theme: follows the system until the person picks one with the header toggle.
  const LS_THEME = 'crystalclear:theme';
  const layerEl = $('.layer');
  const darkQuery = matchMedia('(prefers-color-scheme: dark)');
  const panelTheme = () => { const t = store.get(LS_THEME, ''); return t === 'light' || t === 'dark' ? t : (darkQuery.matches ? 'dark' : 'light'); };
  const applyTheme = () => layerEl.classList.toggle('light', panelTheme() === 'light');
  applyTheme();
  const onSchemeChange = () => { applyTheme(); render(); };
  darkQuery.addEventListener('change', onSchemeChange);

  const state = {
    visible: true,
    inspecting: true,
    hovered: null,
    locked: null,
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
  const noteEls = new Map(); // note id -> element

  function resolveNotes() {
    for (const note of state.notes) {
      if (noteEls.get(note.id)?.isConnected) continue;
      let el = null;
      try { el = doc.querySelector(note.selector); } catch { /* bad selector */ }
      if (el && note.element_text && textOf(el) !== note.element_text) {
        try { el = [...doc.querySelectorAll(note.selector)].find(e => textOf(e) === note.element_text) || el; } catch { /* ignore */ }
      }
      if (el) noteEls.set(note.id, el); else noteEls.delete(note.id);
    }
  }

  // Pull notes from the backend; only re-render when something changed.
  let lastSig = '';
  async function refresh(force) {
    try {
      const notes = await backend.list();
      const hadError = !!backendInfo.error;
      backendInfo.error = '';
      const sig = JSON.stringify(notes);
      if (!force && !hadError && sig === lastSig) return;
      lastSig = sig;
      state.notes = notes;
      if (state.openNote && !notes.some(n => n.id === state.openNote)) state.openNote = null;
      resolveNotes();
      render();
    } catch (e) {
      const msg = `Can't reach the notes server (${e.message}).`;
      if (backendInfo.error !== msg) { backendInfo.error = msg; render(); }
    }
  }
  function upsert(note) {
    if (!note) return;
    const i = state.notes.findIndex(n => n.id === note.id);
    if (i >= 0) state.notes[i] = note; else state.notes.push(note);
    lastSig = '';
    resolveNotes();
  }

  let toastTimer;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1800);
  }

  const current = () => state.locked || state.hovered;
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

  function findingRows(F) {
    return F.map(f => `<tr class="${f.status}"><td class="k">${esc(f.prop)}</td><td class="v">${f.swatch ? `<span class="sw" style="background:${f.swatch}"></span>` : ''}${esc(f.value)}${f.match ? `<span class="m">${f.nearSwatch ? `<span class="sw" style="background:${f.nearSwatch}"></span>` : ''}${esc(f.match)}</span>` : ''}</td></tr>`).join('');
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
    const found = !!noteEls.get(n.id);
    return `<section class="thread">
      <div class="row between">
        <span class="row"><span class="npin ${n.status}">${numberOf(n)}</span>${who(n.author_name, n.author_kind)}<span class="muted small">${ago(n.created_at)}${n.status === 'resolved' ? ' · resolved' : ''}</span></span>
        <button class="ghost" data-act="close-thread" title="Close thread (Esc)">✕</button>
      </div>
      <div class="nbody">${n.body ? esc(n.body) : '<span class="muted">(no comment)</span>'}</div>
      ${n.replies.map(r => `<div class="reply"><div class="row">${who(r.author_name, r.author_kind)}<span class="muted small">${ago(r.created_at)}</span></div><div>${esc(r.body)}</div></div>`).join('')}
      ${nameField()}
      <textarea data-field="reply" placeholder="Reply…">${esc(state.replyDraft)}</textarea>
      <div class="row between" style="margin-top:8px">
        <span class="row"><button data-act="status">${n.status === 'open' ? '✓ Resolve' : 'Reopen'}</button>${n.mine ? `<button class="ghost" data-act="del" data-id="${n.id}">Delete</button>` : ''}</span>
        <button class="primary" data-act="reply" ${state.busy ? 'disabled' : ''}>Reply</button>
      </div>
      ${found ? '' : `<div class="small" style="color:var(--warn);margin-top:10px">This element isn't on the page anymore. Values from when the note was made:</div>
        <div class="spec">${n.spec.map(s => `<div>${esc(s)}</div>`).join('')}</div>`}
    </section>`;
  }

  function renderInspect() {
    const el = current();
    const open = state.openNote ? state.notes.find(n => n.id === state.openNote) : null;
    let html = open ? renderThread(open) : '';
    if (!el) {
      if (!open) html += `<section><div class="muted">${state.inspecting
        ? 'Hover any element to see its live styles matched against this site\'s tokens. <b style="color:var(--fg)">Click</b> to select and leave a note.'
        : 'Inspect is off, so the page works normally (open menus, modals, etc.). Turn it back on to select.'}</div>
        <div class="muted small" style="margin-top:6px"><kbd>Esc</kbd> unselect / pause · <kbd>↑</kbd> parent when selected</div></section>`;
    } else {
      const F = analyze(el);
      const off = F.filter(f => f.status === 'off').length, ok = F.filter(f => f.status === 'ok').length;
      const comp = componentOf(el);
      const r = el.getBoundingClientRect();
      const cls = classesOf(el);
      const heading = open ? 'Element, live values' : state.locked ? 'Selected' : 'Hovering · click to select';
      html += `<section>
        <div class="row between"><span class="muted small">${heading}</span>
          ${state.locked && !open ? '<span class="row"><button class="ghost" data-act="parent" title="Select parent (↑)">↑ Parent</button><button class="ghost" data-act="unlock">Unselect</button></span>' : ''}</div>
        <div class="sel" style="margin-top:4px">${esc(selectorFor(el))}</div>
        <div class="muted small" style="margin-top:2px">${Math.round(r.width)}×${Math.round(r.height)}${textOf(el) ? ` · “${esc(textOf(el).slice(0, 40))}”` : ''}${comp.name ? ` · &lt;${esc(comp.name)}&gt;` : ''}${comp.source ? ` · ${esc(comp.source)}` : ''}</div>
        ${cls ? `<div class="chips">${cls.split(' ').slice(0, 14).map(c => `<span class="chip">${esc(c)}</span>`).join('')}</div>` : ''}
        <table>${findingRows(F)}</table>
        <div class="summary">${ok ? `<b class="ok">${ok} on-token</b>` : ''}${ok && off ? ' · ' : ''}${off ? `<b class="off">${off} off-token</b>` : ''}${!ok && !off ? '<span class="muted">nothing to match</span>' : ''}</div>
        ${state.locked && !open ? `${nameField()}<textarea data-field="draft" placeholder="What should change? e.g. “padding feels cramped — use spacing×4”">${esc(state.draft)}</textarea>
        <div class="row between" style="margin-top:8px"><button data-act="copy-one">Copy this element</button><button class="primary" data-act="add" ${state.busy ? 'disabled' : ''}>Add note</button></div>` : ''}
      </section>`;
    }

    const openNotes = state.notes.filter(n => n.status === 'open');
    const resolved = state.notes.filter(n => n.status !== 'open');
    const row = n => `
      <div class="note ${n.status} ${n.id === state.openNote ? 'active' : ''}" data-note="${n.id}"><span class="n">${numberOf(n)}</span><span class="body">
        <div class="t">${esc(n.body || '(no comment)')}</div>
        <div class="muted small t">${esc(n.author_name)} · ${ago(n.created_at)}${n.replies.length ? ` · 💬 ${n.replies.length}` : ''}${n.off_count ? ` · <span style="color:var(--warn)">⚠ ${n.off_count}</span>` : ''}${noteEls.get(n.id) ? '' : ' · <span style="color:var(--warn)">not on page</span>'}</div>
      </span></div>`;
    html += `<section>
      <div class="row between"><b>Notes (${openNotes.length} open)</b>
        <button class="primary" data-act="copy" ${state.notes.length ? '' : 'disabled'}>Copy for agent</button></div>
      ${state.notes.length ? '<div style="margin-top:6px">' + openNotes.map(row).join('') + '</div>'
        : `<div class="muted small" style="margin-top:4px">Select an element and add a note. ${backend.shared ? 'Everyone with the project link will see it.' : 'Notes are saved in this browser for this page.'}</div>`}
      ${resolved.length ? `<button class="link" data-act="toggle-resolved" style="margin-top:6px">${state.showResolved ? 'Hide' : 'Show'} ${resolved.length} resolved</button>${state.showResolved ? resolved.map(row).join('') : ''}` : ''}
    </section>`;
    return html;
  }

  function renderTokens() {
    const group = (title, list, fmt) => list.length ? `<h4>${title} (${list.length})</h4>` + list.slice(0, 400).map(fmt).join('') : '';
    const lenRow = t => `<div class="tok"><span class="nm">${esc(t.name)}</span><span class="val">${px(t.px)}</span></div>`;
    return `<section>
      <div class="muted small">Read live from this page's CSS custom properties${T.unit ? ` · spacing scale: <b style="color:var(--fg)">${esc(T.unit.name)} = ${px(T.unit.px)}</b>` : ''}. Tokens on a theme class (e.g. <code>.dark</code>) are read for the theme currently active.</div>
      ${group('Colors', T.color, t => `<div class="tok"><span class="sw" style="background:${cssColor(t.rgba)}"></span><span class="nm">${esc(t.name)}</span><span class="val">${hex(t.rgba)}</span></div>`)}
      ${group('Spacing', T.spacing, lenRow)}
      ${group('Radius', T.radius, lenRow)}
      ${group('Type scale', T.fontSize, lenRow)}
      ${group('Fonts', T.font, t => `<div class="tok"><span class="nm">${esc(t.name)}</span><span class="val">${esc(t.family)}</span></div>`)}
      ${group('Shadows', T.shadow, t => `<div class="tok"><span class="nm">${esc(t.name)}</span></div>`)}
      ${T.all.length ? '' : '<div style="margin-top:8px;color:var(--warn)">No design tokens found in this page\'s CSS. Paste yours below (e.g. from Figma variables or your tokens file).</div>'}
    </section>
    <section>
      <b>Paste extra tokens</b>
      <div class="muted small">CSS (<code>--brand: #3b82f6;</code>) or JSON (<code>{"color":{"brand":"#3b82f6"}}</code>). Saved in this browser.</div>
      <textarea class="paste" data-field="paste" placeholder="--brand: #3b82f6;&#10;--radius-card: 12px;&#10;--space-4: 16px;">${esc(state.pasteDraft ?? Object.entries(store.get(LS_CUSTOM, {})).map(([k, v]) => `${k}: ${v};`).join('\n'))}</textarea>
      <div class="row between" style="margin-top:8px"><button class="ghost" data-act="rescan">Rescan page</button><button class="primary" data-act="save-tokens">Save tokens</button></div>
    </section>`;
  }

  function render() {
    const keepScroll = panel.scrollTop;
    const a = sr.activeElement;
    const field = a && a.dataset ? a.dataset.field : null;
    const sel = field ? [a.selectionStart, a.selectionEnd] : null;
    const mode = backend.shared
      ? `<span class="mode on">● Shared${backendInfo.project ? ' · ' + esc(backendInfo.project) : ''}</span>${me.name ? ` <span class="muted">as ${esc(me.name)}</span> <button class="link" data-act="rename">change</button>` : ''}`
      : '<span class="mode">Local only: notes stay in this browser</span>';
    panel.innerHTML = `<header>
        <span class="brand"><span class="dot ${state.inspecting ? 'on' : ''}"></span>Crystal Clear</span>
        <button data-act="inspect" title="Toggle inspect (Esc)">${state.inspecting ? 'Inspecting' : 'Paused'}</button>
        <button data-act="view">${state.view === 'tokens' ? '← Inspect' : 'Tokens'}</button>
        <button class="ghost" data-act="theme" title="Switch to ${panelTheme() === 'dark' ? 'light' : 'dark'} mode">${panelTheme() === 'dark' ? '☀' : '☾'}</button>
        <button class="ghost" data-act="side" title="Move panel">⇆</button>
        <button class="ghost" data-act="close" title="Close (run the bookmarklet again to reopen)">✕</button>
      </header>
      <section class="muted small" style="padding-top:6px;padding-bottom:6px">
        <div>${mode}</div>
        ${backendInfo.error ? `<div style="color:var(--warn)">${esc(backendInfo.error)}</div>` : ''}
        <div>${esc(tokenSummary())}</div>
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

  // Re-measure live elements so the export reflects the current deploy.
  function noteExport(n) {
    const el = noteEls.get(n.id);
    const base = el ? exportElement(el, n.body) : { lines: [...n.spec, '- (element not found on current page; values from when the note was made)'], note: n.body };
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
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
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
    state.openNote = null;
    state.view = 'inspect';
    render();
    // Focus synchronously; mousedown's default was prevented, so focus won't be pulled back to the page.
    panel.querySelector('[data-field="name"]:placeholder-shown, [data-field="draft"]')?.focus({ preventScroll: true });
  }

  function openThread(id) {
    const n = state.notes.find(x => x.id === id);
    if (!n) return;
    const el = noteEls.get(id) || null;
    if (state.openNote !== id) state.replyDraft = '';
    state.openNote = id;
    state.locked = el;
    state.view = 'inspect';
    if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    render();
  }

  const closeThread = () => { state.openNote = null; state.locked = null; state.replyDraft = ''; render(); };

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
      case 'inspect': state.inspecting = !state.inspecting; if (!state.inspecting) state.hovered = null; render(); break;
      case 'view': state.view = state.view === 'tokens' ? 'inspect' : 'tokens'; render(); break;
      case 'theme': store.set(LS_THEME, panelTheme() === 'dark' ? 'light' : 'dark'); applyTheme(); render(); break;
      case 'side': panel.classList.toggle('left'); store.set(LS_SIDE, panel.classList.contains('left') ? 'left' : 'right'); break;
      case 'close': api.toggle(); break;
      case 'parent': if (state.locked?.parentElement && state.locked.parentElement !== root) lock(state.locked.parentElement); break;
      case 'unlock': state.locked = null; render(); break;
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
        const ex = exportElement(el, state.draft.trim());
        const note = await run(() => backend.add({
          selector: selectorFor(el), element_text: textOf(el), body: ex.note, spec: ex.lines,
          off_count: ex.offCount, viewport: `${innerWidth}×${innerHeight}`,
        }), 'Could not save note');
        if (!note) break;
        upsert(note);
        noteEls.set(note.id, el);
        state.locked = null; state.draft = '';
        render();
        toast(`Note ${numberOf(note)} added${backend.shared ? ' · shared' : ''}`);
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
        if (note.status === 'resolved') { closeThread(); toast(`Note ${numberOf(note)} resolved`); } else render();
        break;
      }
      case 'del': {
        const id = btn.dataset.id;
        if (!confirm(backend.shared ? 'Delete this note for everyone?' : 'Delete this note?')) break;
        const ok = await run(() => backend.remove(id).then(() => true), 'Could not delete');
        if (!ok) break;
        state.notes = state.notes.filter(n => n.id !== id); noteEls.delete(id); lastSig = '';
        if (state.openNote === id) closeThread(); else render();
        break;
      }
      case 'copy-one': {
        const el = state.locked; if (!el) break;
        toast((await copy(exportMarkdown([exportElement(el, state.draft.trim())]))) ? 'Copied element spec' : 'Copy failed');
        break;
      }
      case 'copy': {
        const open = state.notes.filter(n => n.status === 'open');
        const items = (open.length ? open : state.notes).map(noteExport);
        toast((await copy(exportMarkdown(items))) ? `Copied ${items.length} note${items.length > 1 ? 's' : ''}, paste into your agent` : 'Copy failed');
        break;
      }
      case 'rescan': colorCache.clear(); pxCache.clear(); collectTokens(); render(); toast(`${T.all.length} tokens`); break;
      case 'save-tokens': {
        const txt = panel.querySelector('textarea.paste').value.trim();
        const parsed = {};
        if (txt.startsWith('{')) {
          try {
            const flat = (o, pre) => { for (const [k, v] of Object.entries(o)) { const name = pre ? `${pre}-${k}` : k; if (v && typeof v === 'object') { if ('value' in v || '$value' in v) parsed['--' + name] = String(v.$value ?? v.value); else flat(v, name); } else parsed['--' + name] = String(v); } };
            flat(JSON.parse(txt), '');
          } catch { toast('Could not parse JSON'); break; }
        } else {
          for (const m of txt.matchAll(/(--[\w-]+)\s*:\s*([^;\n]+);?/g)) parsed[m[1]] = m[2].trim();
        }
        store.set(LS_CUSTOM, parsed);
        state.pasteDraft = null;
        collectTokens(); render();
        toast(`Saved ${Object.keys(parsed).length} pasted tokens`);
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
  let lastHover = null;

  function onMove(e) {
    if (!state.visible || !state.inspecting || state.locked || state.openNote || ours(e)) return;
    const t = targetOf(e);
    if (t === lastHover) return;
    lastHover = t;
    state.hovered = t === root || t === doc.body ? null : t;
    if (state.view === 'inspect') render(); // don't clobber the token paste box
  }
  function block(e) {
    if (!state.visible || !state.inspecting || ours(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type === 'click') lock(targetOf(e));
  }
  function onKey(e) {
    if (!state.visible || ours(e)) return;
    if (e.key === 'Escape') {
      if (state.openNote) { closeThread(); return; }
      if (state.locked) state.locked = null;
      else { state.inspecting = !state.inspecting; state.hovered = null; }
      render();
    } else if (e.key === 'ArrowUp' && state.locked && state.inspecting) {
      e.preventDefault();
      if (state.locked.parentElement && state.locked.parentElement !== root) lock(state.locked.parentElement);
    }
  }
  const BLOCKED = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'auxclick'];
  addEventListener('pointermove', onMove, true);
  BLOCKED.forEach(t => addEventListener(t, block, true));
  addEventListener('keydown', onKey, true);

  /* ------------------------------------------------------------------ overlay loop */

  let raf;
  function frame() {
    raf = requestAnimationFrame(frame);
    if (!state.visible) return;
    const el = current();
    if (el && el.isConnected) {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const g = p => parseFloat(cs.getPropertyValue(p)) || 0;
      const [mt, mr, mb, ml] = ['top', 'right', 'bottom', 'left'].map(s => Math.max(0, g('margin-' + s)));
      const [pt, pr, pb, pl] = ['top', 'right', 'bottom', 'left'].map(s => g('padding-' + s) + g(`border-${s}-width`));
      Object.assign(mbox.style, { display: 'block', left: r.left - ml + 'px', top: r.top - mt + 'px', width: r.width + ml + mr + 'px', height: r.height + mt + mb + 'px', borderWidth: `${mt}px ${mr}px ${mb}px ${ml}px` });
      Object.assign(pbox.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', borderWidth: `${pt}px ${pr}px ${pb}px ${pl}px` });
      pbox.classList.toggle('locked', !!state.locked);
      label.classList.toggle('locked', !!state.locked);
      const tag = el.tagName.toLowerCase() + (el.classList[0] && /^[\w-]+$/.test(el.classList[0]) ? '.' + el.classList[0] : '');
      const txt = `${tag}  ${Math.round(r.width)}×${Math.round(r.height)}`;
      if (label.textContent !== txt) label.textContent = txt;
      const top = r.top - 22 < 0 ? r.bottom + 4 : r.top - 22;
      Object.assign(label.style, { display: 'block', left: Math.max(4, r.left) + 'px', top: top + 'px' });
    } else {
      mbox.style.display = pbox.style.display = label.style.display = 'none';
    }
    // pins
    const html = [];
    state.notes.forEach((n, i) => {
      if (n.status !== 'open' && n.id !== state.openNote) return;
      const pel = noteEls.get(n.id);
      if (!pel || !pel.isConnected) return;
      const r = pel.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight || (r.width === 0 && r.height === 0)) return;
      html.push(`<div class="pin" data-pin="${n.id}" style="left:${Math.max(12, Math.min(innerWidth - 12, r.right))}px;top:${Math.max(12, r.top)}px" title="${esc(n.body)}">${i + 1}</div>`);
    });
    const s = html.join('');
    if (pinsEl._last !== s) { pinsEl.innerHTML = s; pinsEl._last = s; }
  }

  // Re-find pinned elements after client-side navigation / re-renders.
  const mo = new MutationObserver(() => { if (state.notes.some(n => !noteEls.get(n.id)?.isConnected)) resolveNotes(); });
  mo.observe(doc.body || root, { childList: true, subtree: true });

  /* ------------------------------------------------------------------ boot */

  const api = {
    toggle() {
      state.visible = !state.visible;
      host.style.setProperty('display', state.visible ? 'block' : 'none', 'important');
      if (state.visible) { state.inspecting = true; collectTokens(); resolveNotes(); render(); refresh(true); }
      else { state.hovered = null; state.locked = null; state.openNote = null; }
    },
    destroy() {
      cancelAnimationFrame(raf); mo.disconnect(); darkQuery.removeEventListener('change', onSchemeChange); clearInterval(poll);
      removeEventListener('pointermove', onMove, true);
      BLOCKED.forEach(t => removeEventListener(t, block, true));
      removeEventListener('keydown', onKey, true);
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

  collectTokens();
  render();
  frame();
  refresh(true);
  // Shared mode: pick up collaborators' notes and replies (simple polling for now).
  const poll = backend.shared ? setInterval(() => { if (state.visible && !doc.hidden) refresh(); }, 4000) : 0;
})();
