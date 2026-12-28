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
      const r = await fetch(base + path, { ...opts, headers: { 'Content-Type': 'application/json', 'X-CC-Author': me.id } }).catch(() => { throw new Error('Crystal Clear isn’t answering right now'); });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || (r.status >= 500 ? 'Crystal Clear isn’t answering right now' : `HTTP ${r.status}`));
      return data;
    }
    const send = (method, data) => ({ method, body: JSON.stringify(data), keepalive: method === 'PATCH' }); // words saved while leaving the page still arrive
    return {
      shared: true,
      list: () => req(`/notes?page=${encodeURIComponent(PAGE)}`).then(d => { backendInfo.pages = d.pages || []; backendInfo.people = d.people || []; backendInfo.tags = d.tags || []; backendInfo.viewKey = d.project.view_key; backendInfo.readonly = d.project.can_comment === false; return d.notes; }),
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
  const backendInfo = { project: '', error: '', readonly: !!CFG?.readonly };
  const readonly = () => backendInfo.readonly; // opened with the view-only link; the server refuses changes too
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

  const familyOf = el => (el.closest('svg') ? 'vector' : /^(IMG|PICTURE|VIDEO|CANVAS)$/.test(el.tagName) ? 'image' : hasText(el) ? 'text' : 'box');

  // The colors a drawing is really painted with.
  function paints(svg) {
    const out = [];
    for (const x of [svg, ...svg.querySelectorAll('*')]) {
      if (!/^(path|circle|ellipse|rect|line|polyline|polygon|text|use)$/i.test(x.tagName) || x.closest('defs,clipPath,mask')) continue;
      const cs = getComputedStyle(x);
      for (const v of [cs.fill, cs.stroke]) { const c = v === 'none' ? null : toRGBA(v); if (c && !out.some(o => colorDist(o, c) <= 3)) out.push(c); }
    }
    return out;
  }

  // A picture's real pixels. With srcset the browser reports a corrected size, so the file is measured by itself.
  const files = new Map();
  function fileSize(img) {
    const src = img.currentSrc || img.src;
    if (!img.srcset && !img.closest('picture')) return img.naturalWidth ? { w: img.naturalWidth, h: img.naturalHeight } : null;
    if (!files.has(src)) {
      files.set(src, null);
      const probe = new Image();
      probe.onload = () => { files.set(src, { w: probe.naturalWidth, h: probe.naturalHeight }); if (state.locked) render(); };
      probe.src = src;
    }
    return files.get(src);
  }

  function measurePicture(el, family) {
    const r = el.getBoundingClientRect(), F = [{ prop: 'size', value: `${Math.round(r.width)} × ${Math.round(r.height)}`, status: 'info', match: '' }];
    if (family === 'vector') {
      const colors = paints(el);
      if (colors.length === 1) F.push(matchColor('fill', colors[0]));
      else if (colors.length) F.push({ prop: 'fill', value: `${colors.length} colors`, status: 'info', match: '', swatches: colors.slice(0, 8).map(cssColor) });
      F.push({ prop: 'sharpness', value: 'Sharp at any size', status: 'info', match: '' });
      return F;
    }
    const img = el.tagName === 'PICTURE' ? el.querySelector('img') : el;
    if (img?.tagName !== 'IMG' || !r.width || !r.height) return F;
    const src = img.currentSrc || img.src;
    if (/\.svg([?#]|$)|^data:image\/svg/i.test(src)) { F.push({ prop: 'sharpness', value: 'Sharp at any size', status: 'info', match: '' }); return F; }
    const file = fileSize(img);
    if (!file?.w) return F;
    const fit = getComputedStyle(img).objectFit, sx = r.width / file.w, sy = r.height / file.h;
    const per = 1 / (/contain|scale-down/.test(fit) ? Math.min(sx, sy) : Math.max(sx, sy)); // picture pixels for each pixel of layout
    const many = !!img.srcset || !!img.closest('picture'); // the site has a file for each kind of screen
    const need = many ? devicePixelRatio * .9 : 1.5;
    F.push({ prop: 'file', value: `${file.w} × ${file.h}`, status: 'info', match: '' });
    F.push(per >= need ? { prop: 'sharpness', value: 'Sharp', status: 'info', match: '' }
      : { prop: 'sharpness', value: per < .95 ? 'Blurry' : 'A little soft', status: 'off', match: `file has ${round(per)}x the pixels it is shown at, use about ${Math.round(r.width * 2)}px wide`, say: per < .95 ? 'the picture is stretched past its real size' : 'on phones and newer laptops, a bigger file would be crisper' });
    return F;
  }

  function analyze(el) {
    const cs = getComputedStyle(el);
    const family = familyOf(el);
    const F = family === 'vector' || family === 'image' ? measurePicture(el, family) : [];
    const n = p => parseFloat(cs.getPropertyValue(p)) || 0;
    const text = family === 'text';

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
  /* Pink wash, solid underline and a white edge: at least one of them shows on any background. */
  .hl { position: fixed; pointer-events: none; background: rgba(224,40,125,.24); border-bottom: 3px solid #e0287d; border-radius: 3px 3px 0 0; box-shadow: 0 0 0 1.5px #fff; } .hl.on { background: rgba(224,40,125,.42); box-shadow: 0 0 0 2px #fff, 0 0 0 3.5px #e0287d; }
  .quote { margin-top: 8px; padding-left: 10px; border-left: 2px solid #e0287d; color: var(--muted); word-break: break-word; } .quote mark { background: rgba(224,40,125,.25); color: var(--fg); font-weight: 600; border-radius: 2px; }
  .seg { display: flex; background: var(--bg); border-radius: 12px; padding: 4px; }
  @container (max-height: 430px) { .seg button { padding: 7px 8px !important; } }
  .seg.only { justify-content: center; padding: 11px; color: var(--fg); font-weight: 600; } .seg button { flex: 1; border: 0; background: transparent; color: var(--fg); padding: 7px 12px; } .seg button:hover { background: transparent; } .seg button[aria-pressed=true] { background: var(--ink); color: var(--on-ink); font-weight: 600; }
  button.page { display: flex; width: 100%; gap: 8px; text-align: left; background: transparent; border: 0; border-top: 1px solid var(--row); border-radius: 0; padding: 8px 0; } button.page:first-of-type { border-top: 0; margin-top: 2px; }
  button.page:hover { background: transparent; } button.page:hover .nm { text-decoration: underline; }
  .page .nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ab { flex: none; display: inline-grid; place-items: center; width: 18px; height: 18px; border-radius: 4px; background: #e0287d; color: #fff; font-weight: 700; font-size: 13px; }
  .ab.b { background: #6d28d9; }
  .abrow { margin-top: 8px; } .abrow .d { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  table.plain td.v, table.plain .m { font-family: inherit; font-size: 13.5px; white-space: normal; } table.plain .m { font-size: 13px; } table.plain td.k { width: 96px; }
  .try { display: grid; gap: 6px; margin: 8px 0 4px; white-space: normal; font: 13px/1.4 'CC Sans', ui-sans-serif, system-ui, sans-serif; color: var(--fg); } .sws { display: flex; flex-wrap: wrap; gap: 8px; }
  .sws button { width: 28px; height: 28px; padding: 0; border: 1.5px solid var(--btn-line); border-radius: 50%; } .sws button[aria-pressed=true] { outline: 3px solid var(--ink); outline-offset: 2px; }
  .guide i { display: grid; place-items: center; width: 20px; height: 20px; border: 1.8px solid currentColor; border-radius: 50%; font: 700 13px/1 'CC Sans', ui-sans-serif, system-ui, sans-serif; }
  .tips b { color: var(--fg); } .tips > div + div { margin-top: 10px; }
  .tip { display: grid; grid-template-columns: 104px 1fr; gap: 12px; align-items: center; } .tip b { background: var(--field); color: var(--field-fg); font-size: 13px; padding: 5px 0; text-align: center; border-radius: 9px 9px 9px 2px; }
  .act { position: fixed; display: none; align-items: center; gap: 4px; pointer-events: auto; padding: 4px; background: #1b1016; color: #fff; border-radius: 13px 13px 13px 3px; box-shadow: 0 6px 20px rgba(27,16,22,.35); font-size: 14px; white-space: nowrap; }
  .act button { border: 0; background: #ff8ac3; color: #1b1016; font-weight: 600; min-height: 32px; } .act button:hover { background: #ffb3d6; } .act span { padding: 0 6px 0 10px; } .act button.quiet { background: transparent; color: #fff; text-decoration: underline; }
  .act.pop { animation: pop .3s ease-out; } @keyframes pop { from { transform: scale(.6); } 60% { transform: scale(1.1); } } @media (prefers-reduced-motion: reduce) { .act.pop { animation: none; } }
  table.cmp { table-layout: fixed; } table.cmp th { text-align: left; padding: 0 6px 4px 0; } table.cmp th:first-child { width: 88px; }
  table.cmp td.v { white-space: normal; word-break: break-word; padding-right: 6px; } table.cmp td.k { width: 88px; }
  .layer.flow { position: absolute; inset: auto; left: 0; top: 0; overflow: hidden; transform-origin: 0 0; } .layer.flow[hidden] { display: none; }
  .ink { position: fixed; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
  .ink [data-pin] { pointer-events: stroke; cursor: pointer; } .drawing .ink [data-pin], .drawing .pin { pointer-events: none; }
  .ghostly { position: fixed; pointer-events: none; opacity: .65; transform: translate(-50%, -50%); }
  .stk { position: fixed; transform: translate(-50%, -50%); outline: 0; } .stk .turn { position: relative; width: 100%; height: 100%; pointer-events: auto; touch-action: none; border-radius: 8px; transform: rotate(var(--r, 0deg)); } .stk .turn > img { display: block; width: 100%; height: 100%; pointer-events: none; user-select: none; } .stk.mine { cursor: grab; } .stk.busy { cursor: grabbing; }
  .stk:focus-visible .turn { outline: 3px solid #a8185f; outline-offset: 3px; box-shadow: 0 0 0 3px #fff; } .stk.mine:hover .turn, .stk.busy .turn { outline: 2px dashed #e0287d; outline-offset: 3px; box-shadow: 0 0 0 3px rgba(255,255,255,.8); }
  .stk .whose { position: absolute; bottom: calc(100% + 10px + var(--up, 0px)); left: 50%; transform: translateX(-50%); display: none; align-items: center; gap: 6px; padding: 5px 10px 5px 6px; border-radius: 14px 14px 14px 3px; background: #1b1016; color: #fff; font-size: 13px; white-space: nowrap; box-shadow: 0 2px 8px rgba(0,0,0,.3); pointer-events: none; } .stk .whose .face { margin: 0; } .stk.low .whose { bottom: auto; top: calc(100% + 10px + var(--up, 0px)); }
  .stk .words { position: absolute; top: calc(100% + 6px + var(--up, 0px)); left: 50%; transform: translateX(-50%); width: max-content; max-width: 200px; padding: 4px 9px; border-radius: 10px; background: #fff; color: #1b1016; border: 1px solid #ecdfe5; font-size: 13px; line-height: 1.35; text-align: center; overflow-wrap: anywhere; box-shadow: 0 2px 6px rgba(27,16,22,.2); pointer-events: none; } .stk .words:empty { display: none; } .stk .words .at { color: #a8185f; } .stk .whose { z-index: 1; }
  .stk:hover, .stk:focus { z-index: 1; } .stk:hover .whose, .stk:focus .whose { display: flex; } .stk.busy .whose { display: none; }
  .stk button { position: absolute; display: none; width: 24px; height: 24px; padding: 0; place-items: center; border: 2px solid #fff; border-radius: 50%; background: #e0287d; color: #fff; font-size: 12px; line-height: 1; } .stk button:hover { background: #a8185f; } .stk.mine:hover button, .stk.mine:focus button, .stk.mine:focus-within button, .stk.busy button { display: grid; } .stk .rm { right: -15px; top: -15px; } .stk .rs { right: -15px; bottom: -15px; cursor: nwse-resize; touch-action: none; } .stk .rot { left: -15px; bottom: -15px; cursor: grab; touch-action: none; font-size: 15px; } .stk.busy .rot { cursor: grabbing; }
  .stk img, .ghostly, .fly.st img, .strip img { filter: drop-shadow(0 1px 1px rgba(27,16,22,.25)) drop-shadow(0 4px 5px rgba(27,16,22,.3)); }
  .toolbox { height: 100%; display: flex; align-items: center; justify-content: center; } .toolbox[hidden] { display: none; }
  .toolbox.float { position: fixed; left: 0; top: 0; bottom: 0; height: auto; pointer-events: none; } .toolbox.float .strip { border-left: 0; border-radius: 0 16px 16px 0; }
  .strip { position: relative; pointer-events: auto; display: flex; flex-direction: column; gap: 6px; padding: 6px; background: var(--bg); border: 1px solid var(--line); border-radius: 16px; box-shadow: 0 4px 16px rgba(27,16,22,.14); }
  .strip button { position: relative; display: grid; place-items: center; width: 40px; height: 40px; padding: 0; border: 0; border-radius: 11px; background: transparent; color: var(--fg); } .strip button:hover { background: var(--active); } .strip button[aria-pressed=true] { background: var(--ink); color: var(--on-ink); }
  .strip svg { width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; } .strip > button > img { width: 28px; } .strip > button > i { position: absolute; left: 12px; right: 12px; bottom: 5px; height: 3px; border-radius: 2px; box-shadow: 0 0 0 1px rgba(255,255,255,.45); } .light .strip > button > i { box-shadow: 0 0 0 1px rgba(255,255,255,.3); }
  .fly { position: absolute; left: calc(100% + 5px); top: 0; padding: 8px; background: var(--bg); border: 1px solid var(--line); border-radius: 16px; box-shadow: 0 16px 44px rgba(27,16,22,.32); animation: fly .16s ease-out; } .fly.still { animation: none; } @keyframes fly { from { opacity: 0; transform: translateX(-6px); } } @media (prefers-reduced-motion: reduce) { .fly { animation: none; } }
  .shapes, .inks { display: flex; gap: 4px; } .inks { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--line); } .inks i { width: 24px; height: 24px; border-radius: 50%; box-shadow: 0 0 0 1px var(--sw-line); } .strip .inks button[aria-pressed=true] { background: transparent; box-shadow: inset 0 0 0 2.5px var(--blue); }
  .fly.st { display: grid; grid-template-columns: repeat(3, 84px); gap: 4px; } .strip .fly.st button { width: 84px; height: 72px; } .fly.st img { max-width: 68px; max-height: 52px; } .strip .fly.st button[aria-pressed=true] { background: var(--active); box-shadow: inset 0 0 0 2.5px var(--blue); }
  /* always across from the panel */
  @media (min-width: 760px) { .toolbox.flip.float { left: auto; right: 0; } .toolbox.flip.float .strip { border-left: 1px solid var(--line); border-right: 0; border-radius: 16px 0 0 16px; } .toolbox.flip .fly { left: auto; right: calc(100% + 5px); } }
  @media (max-width: 759px) { .toolbox:not(.float) .strip { flex-direction: row; padding: 3px; } .toolbox:not(.float) .fly { left: auto; top: auto; bottom: calc(100% + 8px); left: 50%; transform: translateX(-50%); animation: none; } }
  .pin.faint, .stk.faint, .hl.faint { opacity: .25; } .pin.faint:hover, .stk.faint:hover { opacity: 1; }
  .pin { position: fixed; pointer-events: auto; min-width: 22px; padding: 0 3px; height: 22px; margin: -11px 0 0 -11px; border-radius: 11px 11px 11px 2px; background: #e0287d; color: #fff; font-weight: 700; font-size: 13px; display: grid; place-items: center; cursor: pointer; box-shadow: 0 2px 6px rgba(0,0,0,.35); border: 2px solid #fff; }
  .panel { position: fixed; top: 0; right: 0; bottom: 0; width: 384px; overflow: auto; pointer-events: auto; background: var(--bg); border-left: 1px solid var(--line); container-type: size; display: flex; flex-direction: column; }
  .panel > * { flex-shrink: 0; }
  .panel.left { right: auto; left: 0; border-left: 0; border-right: 1px solid var(--line); }
  .panel.bottom { top: auto; left: 0; width: auto; height: 45vh; border: 0; border-top: 1px solid var(--line); }
  .layer.side { position: absolute; }
  .layer.side .panel { position: absolute; inset: 0; width: auto; height: auto; }
  /* One button that never moves: it opens the panel and hides it again. The panel's footer leaves room for it. */
  .launcher { position: fixed; z-index: 3; right: 14px; bottom: 8px; width: 118px; height: 36px; pointer-events: auto; background: #1b1016; border-color: #1b1016; color: #ff8ac3; font: 600 14px/1 'CC Sans', ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; border-radius: 999px; padding: 0; display: flex; align-items: center; justify-content: center; gap: 6px; box-shadow: 0 4px 16px rgba(0,0,0,.25); }
  .launcher.left { right: auto; left: 14px; } .launcher:hover { background: #3b2430; } .launcher svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; }
  .launcher[aria-expanded=true] { background: #fff; border-color: #b79fab; color: #1b1016; box-shadow: none; } .launcher[aria-expanded=true]:hover { background: #ffe9f3; } .launcher.dark[aria-expanded=true] { background: #1b1016; border-color: #8a6a7a; color: #ffe9f3; } .launcher.dark[aria-expanded=true]:hover { background: #3b2430; }
  .docked footer { padding-right: 142px; } .docked.left footer { padding-right: 14px; padding-left: 142px; }
  [hidden] { display: none !important; }
  header { position: sticky; top: 0; z-index: 2; display: flex; flex-wrap: wrap; align-items: center; gap: 2px; padding: 12px 14px 14px; background: var(--field); color: var(--field-fg); }
  header .seg { order: 9; flex: 1 0 100%; margin-top: 10px; } header button.ghost { color: var(--field-fg); min-width: 34px; min-height: 34px; } header button.ghost:hover { background: rgba(0,0,0,.1); color: var(--field-fg); }
  header button.phone { order: 9; margin: 10px 0 0 8px; width: 44px; height: 44px; padding: 0; display: grid; place-items: center; border: 0; border-radius: 12px; background: var(--bg); color: var(--fg); } header button.phone[data-on=true] { background: var(--ink); color: var(--on-ink); } header:has(button.phone) .seg { flex: 1 0 calc(100% - 64px); }
  @container (max-height: 430px) { header button.phone { order: 0; margin: 0; } header:has(button.phone) .seg { flex: 1; } header:has(button.phone) .brand { display: none; } }
  @container (max-height: 430px) { header { padding: 8px 10px; } header .brand span { display: none; } header .brand { flex: none; } header .seg { order: 0; flex: 1; margin: 0 6px; } }
  .brand { font: 400 20px/1 'CC Brush', 'CC Sans', ui-sans-serif, system-ui, sans-serif; flex: 1; white-space: nowrap; min-width: 0; display: flex; align-items: center; gap: 6px; }
  .logo { flex: none; width: 24px; height: 24px; } .launcher .logo { width: 22px; height: 22px; }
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
  .face { flex: none; display: inline-grid; place-items: center; width: 18px; height: 18px; margin-right: 5px; border-radius: 50%; font-size: 11px; line-height: 1; font-weight: 700; vertical-align: 1px; } .row .face { margin-right: 0; }
  button.danger, button.ghost.danger { color: #c81e1e; } button.ghost.danger:hover { color: #c81e1e; background: #fdeaea; } .layer:not(.light) button.ghost.danger { color: #ff8a80; } .layer:not(.light) button.ghost.danger:hover { background: #3d1518; }
  .taken { color: var(--warn); } div.taken:empty { display: none; } div.taken { margin-top: 6px; } footer div.taken { flex: 1 0 100%; margin: 0; } footer span.taken { display: block; white-space: normal; line-height: 1.25; }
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
  .note.resolved .n { background: var(--ok); color: var(--bg); }
  .note.resolved .t { color: var(--muted); }
  .thread { background: var(--thread); }
  .npin { width: 20px; height: 20px; border-radius: 10px 10px 10px 2px; background: #e0287d; color: #fff; font-weight: 700; font-size: 12px; display: grid; place-items: center; }
  .npin.resolved { background: var(--off-dot); }
  .hello textarea { animation: hello .9s ease-out; } @keyframes hello { from { box-shadow: 0 0 0 0 var(--blue); } 40% { box-shadow: 0 0 0 5px var(--active); } } @media (prefers-reduced-motion: reduce) { .hello textarea { animation: none; } }
  .at { font-weight: 600; color: var(--blue); } .at.me { background: var(--active); border-radius: 5px; padding: 0 3px; }
  .names { margin-top: 6px; padding: 4px; border: 1px solid var(--line); border-radius: 12px; background: var(--bg); box-shadow: 0 8px 24px rgba(27,16,22,.16); } .names > div { padding: 6px 8px; } .names button { display: flex; align-items: center; gap: 8px; width: 100%; border: 0; background: none; padding: 7px 8px; text-align: left; border-radius: 9px; } .names button[aria-selected=true], .names button:hover { background: var(--active); } .names span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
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
  header button.share { display: grid; place-items: center; width: 34px; padding: 0; }
  @container (max-width: 350px) { header .brand span { display: none; } }
  .sheet { position: absolute; top: calc(100% - 4px); right: 14px; width: 308px; max-width: calc(100% - 28px); max-height: calc(100cqh - 72px); overflow: auto; padding: 6px; background: var(--bg); color: var(--fg); border: 1px solid var(--line); border-radius: 16px; box-shadow: 0 16px 44px rgba(27,16,22,.32); animation: sheet .16s ease-out; }
  .sheet [data-act=device] { padding: 9px 10px; } .sheet.wide { width: 344px; } .dev { display: flex; align-items: center; gap: 8px; white-space: nowrap; } .dev em { padding: 1px 7px; border-radius: 8px 8px 8px 2px; background: var(--field); color: var(--field-fg); font-style: normal; font-size: 12px; font-weight: 600; } .dev i { margin-left: auto; font-style: normal; font-size: 13px; color: var(--muted); } .sheet [aria-checked=true] { background: var(--active); } .sheet [aria-checked=true] i { font-size: 15px; font-weight: 700; color: var(--fg); }
  .sheet.still { animation: none; } @keyframes sheet { from { opacity: 0; transform: translateY(-6px); } } @media (prefers-reduced-motion: reduce) { .sheet { animation: none; } }
  .sheet button { display: grid; grid-template-columns: 22px 1fr; gap: 0 12px; width: 100%; padding: 10px; border: 0; border-radius: 11px; background: none; color: var(--fg); text-align: left; } .sheet button:hover:not(:disabled), .sheet button:focus-visible { background: var(--active); }
  .sheet svg { width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; } .sheet b { font-size: 15px; font-weight: 600; } .sheet small { grid-column: 2; font-size: 13px; color: var(--muted); } .sheet hr { height: 1px; margin: 6px 10px; border: 0; background: var(--line); }
  footer { position: sticky; bottom: 0; z-index: 1; margin-top: auto; display: flex; flex-wrap: wrap; align-items: center; gap: 10px; min-height: 52px; padding: 8px 14px; background: var(--bg); border-top: 1px solid var(--line); } footer .face { flex: none; width: 30px; height: 30px; display: grid; place-items: center; border-radius: 50%; margin: 0; font-size: 15px; background: var(--chip); color: var(--chip-fg); font-weight: 700; }
  footer .you { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } footer input.name { flex: 1; min-width: 0; margin: 0; padding: 6px 10px; } footer .ghost { flex: none; padding: 4px 8px; }
  .what { font-size: 16px; line-height: 1.35; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  button.disc { display: flex; align-items: center; gap: 8px; width: 100%; margin-top: 14px; padding: 10px 0 0; background: none; border: 0; border-top: 1px solid var(--row); border-radius: 0; text-align: left; } button.disc:hover { background: none; } button.disc:hover > :first-child { text-decoration: underline; }
  button.disc.fold { margin: 0; padding: 0; border: 0; color: var(--muted); }
  .fi { width: 16px; height: 16px; margin-right: 5px; vertical-align: -3px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; }
  .filter { margin: 8px 0 10px; padding: 12px; border-radius: 12px; background: var(--row); display: grid; gap: 12px; } .filter > div { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; } .filter > div > .small { flex: 1 0 100%; }
  .fchip { display: inline-flex; align-items: center; gap: 5px; min-height: 32px; padding: 3px 11px; border-radius: 999px; font-size: 14px; } .fchip .face { margin: 0 0 0 -5px; } .fchip[aria-pressed=true] { background: var(--ink); border-color: var(--ink); color: var(--on-ink); } .fchip[aria-pressed=true] .muted { color: inherit; }
  .filter label { display: inline-flex; align-items: center; gap: 7px; min-height: 28px; margin-right: 14px; cursor: pointer; } .filter input { width: 17px; height: 17px; margin: 0; accent-color: var(--sel); }
  .says { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; margin: 4px 0 6px; color: var(--muted); } .says button { flex: none; }
  button.disc.next { margin-top: 10px; } .disc .hint { flex: 1; text-align: right; font-size: 13px; color: var(--muted); } .disc .hint.off { color: var(--warn); font-weight: 600; }
  .chev { flex: none; width: 8px; height: 8px; margin: 0 3px; border: solid var(--muted); border-width: 0 2px 2px 0; transform: rotate(-45deg); } [aria-expanded=true] > .chev { transform: rotate(45deg); }
  button.note { width: 100%; text-align: left; background: none; border: 0; border-top: 1px solid var(--row); border-radius: 0; padding: 10px 0; } button.note:first-of-type { border-top: 0; } button.note:hover { background: none; } button.note:hover .t:first-child { text-decoration: underline; }
  .note .t.two { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; word-break: break-word; } .note .t { display: block; }
  .screens { position: absolute; inset: 0; overflow: auto; pointer-events: auto; display: flex; flex-direction: column; gap: 16px; padding: 20px 24px; background: #1b1016; color: #fff; font-size: 15px; } .screens .small { color: #d9c2ce; }
  .sizes { display: flex; flex-wrap: wrap; justify-content: center; gap: 32px; margin: auto 0; } .screens figure { margin: 0; } .screens figcaption { display: grid; margin-top: 10px; width: 0; min-width: 100%; } .screens figcaption span { color: #d9c2ce; font-size: 14px; } .screens figcaption .bad { color: #fbbf24; font-weight: 600; }
  .screens .sw { border-color: rgba(255,255,255,.65); } .specs { align-self: center; width: min(760px, 100%); border-collapse: collapse; font-size: 14px; } .specs th, .specs td { padding: 6px 12px 6px 0; text-align: left; vertical-align: top; font-weight: 400; border-top: 1px solid #3b2430; } .specs thead th { border: 0; color: #d9c2ce; } .specs thead th:first-child, .specs .head th { color: #fff; font-weight: 600; } .specs .head th { padding-top: 16px; border: 0; } .specs tbody th { width: 28%; color: #d9c2ce; } .specs td { width: 24%; overflow-wrap: anywhere; }
  .scr { position: relative; overflow: hidden; border-radius: 8px; background: #fff; } .scr iframe { position: absolute; left: 0; top: 0; border: 0; transform-origin: 0 0; pointer-events: none; } .scr .on { position: absolute; border: 2px solid #e0287d; border-radius: 3px; }

  `;

  const host = doc.createElement('crystalclear-root');
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;display:block!important;';
  const sr = host.attachShadow({ mode: 'open' });
  const MARKS = '<div class="hls"></div><svg class="ink" aria-hidden="true"></svg><div class="stickers"></div><div class="pins"></div>';
  // Marks on the page live in a second layer that is part of the page, so scrolling carries them along instead of
  // them catching up a moment later. What belongs to something that stays put (a fixed menu) uses the first layer.
  const host2 = doc.createElement('crystalclear-root');
  host2.style.cssText = 'all:initial!important;position:absolute!important;left:0!important;top:0!important;width:0!important;height:0!important;pointer-events:none!important;z-index:2147483646!important;display:block!important;';
  host2.attachShadow({ mode: 'open' }).innerHTML = `<style>${STYLE}</style><div class="layer flow">${MARKS}</div>`;
  const flowEl = host2.shadowRoot.querySelector('.flow');
  sr.innerHTML = `<style>${STYLE}</style>
    <div class="layer">
      <div class="dim"></div><div class="sel"><div class="mbox"></div><div class="pbox"></div><div class="label"></div>
      <div class="pbox b"></div><div class="label b"></div><div class="act"></div></div>
      ${MARKS}<img class="ghostly" alt="" hidden><div class="toolbox"></div>
      <aside class="panel"></aside>
      <div class="toast"></div>
    </div>
    <button class="launcher" hidden></button>`;
  const $ = s => sr.querySelector(s);

  // In the viewer the prototype runs in a frame and the panel lives beside it, in the outer page.
  const shell = CFG?.shell ? window.parent : null;
  let sideLayer = null, toolLayer = null;
  if (shell) {
    const sideHost = shell.document.createElement('crystalclear-panel');
    sideHost.attachShadow({ mode: 'open' }).innerHTML = `<style>${STYLE}</style><div class="layer side"></div>`;
    sideLayer = sideHost.shadowRoot.querySelector('.layer');
    sideLayer.appendChild($('.panel'));
    shell.document.getElementById('cc-side').replaceChildren(sideHost);
    const toolHost = shell.document.createElement('crystalclear-tools');
    toolHost.attachShadow({ mode: 'open' }).innerHTML = `<style>${STYLE}</style><div class="layer side"></div>`;
    toolLayer = toolHost.shadowRoot.querySelector('.layer');
    toolLayer.appendChild($('.toolbox'));
    shell.document.getElementById('cc-tools')?.replaceChildren(toolHost);
    // Out here it keeps its corner of the window, also when the site is shown inside a phone.
    shell.document.querySelector('crystalclear-toggle')?.remove();
    const openHost = shell.document.createElement('crystalclear-toggle');
    openHost.attachShadow({ mode: 'open' }).innerHTML = `<style>${STYLE}</style>`;
    openHost.shadowRoot.appendChild($('.launcher'));
    shell.document.body.appendChild(openHost);
    addEventListener('pagehide', () => openHost.remove());
  }
  const ghostEl = $('.ghostly'), selEl = $('.sel');
  const toolsEl = (toolLayer || sr).querySelector('.toolbox');
  const LAYERS = [flowEl, $('.layer')].map(l => ({ hls: l.querySelector('.hls'), ink: l.querySelector('.ink'), stickers: l.querySelector('.stickers'), pins: l.querySelector('.pins') }));
  const actEl = $('.act'), dimEl = $('.dim'), pboxB = $('.pbox.b'), labelB = $('.label.b');
  const mbox = $('.mbox'), pbox = $('.pbox'), label = $('.label'), panel = (sideLayer || sr).querySelector('.panel'), toastEl = $('.toast'), launcher = $('.launcher') || shell.document.querySelector('crystalclear-toggle').shadowRoot.querySelector('.launcher');
  launcher.addEventListener('click', () => api.toggle());
  function syncLauncher() { // with the bookmark, clicking that again reopens the panel instead
    launcher.hidden = !CFG?.embed;
    panel.classList.toggle('docked', !!CFG?.embed);
    launcher.classList.toggle('left', store.get(LS_SIDE, 'right') === 'left');
    launcher.classList.toggle('dark', store.get('crystalclear:theme', '') === 'dark');
    if (launcher.getAttribute('aria-expanded') === String(state.visible)) return;
    launcher.setAttribute('aria-expanded', state.visible);
    launcher.title = state.visible ? 'Hide the comments' : 'Show the comments';
    launcher.innerHTML = state.visible ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>Hide' : `<img class="logo" src="${LOGO}" alt="">Comments`;
  }
  root.append(host, host2);

  // Same lettering as the website. Without it (or if the site blocks fonts) the system font is used.
  if (CFG?.api) for (const d of new Set([doc, shell?.document || doc])) {
    for (const [name, file, weight] of [['CC Sans', 'hanken-grotesk', '100 900'], ['CC Brush', 'caveat-brush', '400']]) {
      new d.defaultView.FontFace(name, `url(${CFG.api}/fonts/${file}.woff2)`, { weight }).load().then(face => d.fonts.add(face)).catch(() => {});
    }
  }

  // The page and the panel sit side by side: the page gets narrower instead of being covered.
  function layout() {
    const left = store.get(LS_SIDE, 'right') === 'left';
    syncLauncher();
    toolsEl.hidden = !state.visible;
    toolsEl.classList.toggle('float', !shell); toolsEl.classList.toggle('flip', left);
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

  const INKS = { pink: '#ff8ac3', wine: '#5b1238', black: '#1b1016', white: '#ffffff' }, INK_KEY = 'crystalclear:ink'; // the pinks are the panel's own, light and dark
  const INK_NAMES = { pink: 'Pink', wine: 'Dark pink', black: 'Black', white: 'White' };
  const SHAPES = { pen: 'Pen', line: 'Line', circle: 'Circle', box: 'Rectangle' };
  const STICKERS = { love: ['Love', 130, 182 / 522], heart: ['Heart', 76, 217 / 270], star: ['Star', 68, 212 / 204], smile: ['Smile', 68, 211 / 221], arrow: ['Arrow', 54, 411 / 177], bracket: ['Bracket', 220, 150 / 778] }; // name, first width, height for each px of width

  // Devices: the prototype's frame gets the size of a real screen, so the site switches to that layout. It stays a
  // working page. The whole device is scaled down to fit, never squashed, so its shape stays true. Only in the viewer.
  const DEVICES = [ // screen size, and how much of the top the device keeps for itself
    { id: 'iphone13', name: 'iPhone 13', hint: 'Start here', also: 'Same size: 12, 14', w: 390, h: 844, top: 47, look: 'notch' },
    { id: 'iphone15', name: 'iPhone 15', also: 'Same size: 16, 14 Pro, 15 Pro', w: 393, h: 852, top: 59, look: 'island' },
    { id: 'iphone', name: 'iPhone 17', also: 'Same size: 16 Pro, 17 Pro', w: 402, h: 874, top: 59, look: 'island' },
    { id: 'max', name: 'iPhone 17 Pro Max', hint: 'Widest', also: 'Same size: 16 Pro Max', w: 440, h: 956, top: 59, look: 'island' },
    { id: 'se', name: 'iPhone SE', hint: 'Shortest', also: 'Same size: 8', w: 375, h: 667, top: 20, look: 'home' },
    { id: 'galaxy', name: 'Galaxy S24', hint: 'Narrowest', also: 'Same size: S22, S23, S25', w: 360, h: 780, top: 36, look: 'dot' },
    { id: 'ipad', name: 'iPad', w: 820, h: 1180, top: 24, look: 'pad' },
    { id: 'mini', name: 'iPad mini', w: 744, h: 1133, top: 24, look: 'pad' },
  ];
  const DEVICE_KEY = 'crystalclear:device';
  const canDevice = () => !!shell && shell.innerWidth >= 760; // a window that small is a phone already
  let device = null;
  try { device = (shell && DEVICES.find(d => d.id === sessionStorage.getItem(DEVICE_KEY))) || null; } catch { /* storage blocked */ }
  const ZOOM_KEY = 'crystalclear:zoom', ZOOMS = [.25, .33, .5, .67, .75, .9, 1, 1.25, 1.5, 2];
  let zoom = 0; // 0 fits the device to the window
  try { zoom = ZOOMS.find(z => z === Number(sessionStorage.getItem(ZOOM_KEY))) || 0; } catch { /* storage blocked */ }
  const noBars = new CSSStyleSheet(); // phones don't show scroll bars
  noBars.replaceSync('*{scrollbar-width:none!important}*::-webkit-scrollbar{display:none!important}');
  function showDevice() {
    const d = shell.document, stage = d.getElementById('cc-stage'), box = d.getElementById('cc-device');
    if (!stage || !box) return;
    const on = canDevice() ? device : null;
    noBars.disabled = !on;
    stage.className = on ? 'on' : '';
    box.className = on ? on.look : '';
    if (!on) { box.removeAttribute('style'); box.ccScale = 0; d.getElementById('cc-pan').removeAttribute('style'); d.getElementById('cc-pan').scrollTo(0, 0); return; }
    const [side, ends] = { island: [12, 12], notch: [14, 14], dot: [9, 9], home: [14, 84], pad: [24, 24] }[on.look];
    const pan = d.getElementById('cc-pan'), W = on.w + side * 2, H = on.h + ends * 2, room = [stage.clientWidth, stage.clientHeight - 56]; // the bar below takes 56
    const fit = Math.min(1, (room[0] - 40) / W, (room[1] - 28) / H), scale = zoom || fit, was = box.ccScale || scale;
    const mid = [pan.scrollLeft + pan.clientWidth / 2 - box.offsetLeft, pan.scrollTop + pan.clientHeight / 2 - box.offsetTop];
    const left = Math.max(20, (room[0] - W * scale) / 2), top = Math.max(16, (room[1] - H * scale) / 2);
    box.style.cssText = `left:${left}px;top:${top}px;width:${on.w}px;height:${on.h - on.top}px;border-width:${ends}px ${side}px;padding-top:${on.top}px;transform:scale(${scale})`;
    // Bigger than the window: leave some air around it, and keep looking at the same spot.
    const wide = W * scale + 40 > room[0], tall = H * scale + 28 > room[1] + 1;
    pan.style.overflow = wide || tall ? 'auto' : 'hidden';
    d.getElementById('cc-room').style.cssText = `left:${wide ? W * scale + 39 : 0}px;top:${tall ? H * scale + 31 : 0}px`;
    if (was !== scale) pan.scrollTo(left + mid[0] * scale / was - pan.clientWidth / 2, top + mid[1] * scale / was - pan.clientHeight / 2);
    box.ccScale = scale;
    // The strip above the page takes the page's own color, as phones do.
    const bar = d.getElementById('cc-status'), dark = !!doc.body && onDark(doc.body);
    bar.style.cssText = `height:${on.top}px;color:${dark ? '#fff' : '#111'}`;
    box.style.background = doc.body && !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(getComputedStyle(doc.body).backgroundColor) ? getComputedStyle(doc.body).backgroundColor : '#fff';
    d.getElementById('cc-size').textContent = `${on.name}, ${on.w} × ${on.h}`;
    const [less, back, more] = d.getElementById('cc-zoom').children;
    const next = { less: ZOOMS.filter(z => z < scale - .01).pop(), more: ZOOMS.find(z => z > scale + .01) };
    back.textContent = `${Math.round(scale * 100)}%`;
    back.setAttribute('aria-label', `${back.textContent}, fit to window`);
    less.setAttribute('aria-disabled', !next.less); more.setAttribute('aria-disabled', !next.more);
    less.onclick = () => next.less && setZoom(next.less);
    more.onclick = () => next.more && setZoom(next.more);
    back.onclick = () => setZoom(0);
  }
  function setZoom(z) {
    zoom = z;
    try { sessionStorage.setItem(ZOOM_KEY, z); } catch { /* storage blocked */ }
    showDevice();
  }
  function setDevice(next) {
    device = next; zoom = 0;
    try { sessionStorage.setItem(DEVICE_KEY, next ? next.id : ''); sessionStorage.setItem(ZOOM_KEY, 0); } catch { /* storage blocked */ }
    showDevice();
  }
  if (shell) {
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, noBars];
    showDevice();
    const stage = shell.document.getElementById('cc-stage');
    const fit = stage && new shell.ResizeObserver(showDevice);
    fit?.observe(stage);
    addEventListener('pagehide', () => fit?.disconnect());
  }
  // Which device a comment was made on, from the size it was saved with.
  function seenOn(n) {
    const [w, h] = String(n.viewport || '').split('×').map(Number);
    return DEVICES.find(d => d.w === w && d.h - d.top === h)?.name || (w && w <= 500 ? 'phone' : '');
  }

  // Panel theme: light by default; the header toggle switches to dark and remembers it.
  const LS_THEME = 'crystalclear:theme';
  const layerEl = $('.layer');
  const panelTheme = () => (store.get(LS_THEME, '') === 'dark' ? 'dark' : 'light');
  const applyTheme = () => [layerEl, flowEl, sideLayer, toolLayer].forEach(l => l?.classList.toggle('light', panelTheme() === 'light'));
  applyTheme();

  // Comment mode: clicks select things. Browse mode: the page works as usual. Remembered for this tab,
  // so moving to another page doesn't switch modes.
  const MODE_KEY = 'crystalclear:mode';
  const savedMode = () => { try { return sessionStorage.getItem(MODE_KEY); } catch { return null; } };

  const state = {
    visible: true,
    tool: null, // what pressing the page draws or places while in Draw: a shape, or a sticker's name
    shape: 'pen', ink: INKS[store.get(INK_KEY, '')] ? store.get(INK_KEY, '') : 'pink', fly: null, // the pen's settings, and which options are open beside the tools
    shapes: [], shapesOn: null, // the drawing being made, and the part of the page it belongs to
    only: { people: [], about: [] }, hide: { drawings: false, stickers: false }, filtering: false, // which comments to show, and what to draw on the page
    guide: false,       // "How it works", opened with the ? button
    peek: false,        // the list, opened while writing
    stickers: [],
    sticky: null,       // id of your sticker whose words are being written
    inspecting: !readonly() && savedMode() !== 'browse',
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
    menu: false,        // the open sheet in the header: 'menu' (⋯) or 'devices'
    naming: false,      // changing your name, at the bottom of the panel
    details: false,     // measured styles are shown only when asked for
    allRows: false,     // ...and first only what looks off

    draft: '',
    replyDraft: '',
    nameDraft: '',
    renameDraft: '',
    pasteDraft: null,
    busy: false,
  };
  let hidden = new Set(); // ids of comments and stickers the filter leaves out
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
    syncStickers();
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
    if (!el || host.contains(el) || host2.contains(el)) return null;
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
  // The words as people see them: separate items, like links in a menu, have no space between them in the code.
  function readable(q, range) {
    if (!liveRange(range) || range.startContainer === range.endContainer) return q.text;
    const walk = doc.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
    const apart = t => getComputedStyle(t.parentElement).display !== 'inline';
    let out = '', last = null;
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      if (!range.intersectsNode(t)) continue;
      const part = t.data.slice(t === range.startContainer ? range.startOffset : 0, t === range.endContainer ? range.endOffset : undefined);
      if (!part) continue;
      if (last && last.parentElement !== t.parentElement && (apart(last) || apart(t))) out += ' ';
      out += part; last = t;
    }
    return out.replace(/\s+/g, ' ').trim() || q.text;
  }
  const quoteHtml = (q, range) => `<div class="quote">${q.before.trim() ? '…' : ''}${esc(q.before)}<mark>${esc(readable(q, range))}</mark>${esc(q.after)}${q.after.trim() ? '…' : ''}</div>`;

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
      const sig = JSON.stringify([notes, backendInfo.pages, backendInfo.people, backendInfo.tags]);
      if (!force && !hadError && sig === lastSig) return;
      lastSig = sig;
      state.notes = notes.filter(n => !n.mark?.sticker);
      state.stickers = notes.filter(n => n.mark?.sticker);
      if (state.sticky && !state.stickers.some(n => n.id === state.sticky)) endSticky(false);
      if (readonly() && state.inspecting) { state.inspecting = false; state.locked = state.tool = null; syncCursor(); }
      if (state.openNote && !notes.some(n => n.id === state.openNote)) state.openNote = null;
      resolveNotes();
      render();
      openWanted();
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
  const syncCursor = () => {
    cursorSheet.disabled = !state.visible || !state.inspecting;
    const drawing = SHAPES[state.tool]; // a finger should draw then, not scroll
    cursorSheet.replaceSync(`*, *::before, *::after { cursor: crosshair !important; ${drawing ? 'touch-action: none !important;' : ''} }`);
    for (const l of [layerEl, flowEl]) l.classList.toggle('drawing', !!state.tool);
  };

  function setMode(commenting, tool = null) {
    if (commenting && readonly()) return;
    endSticky();
    if (state.shapes.length && !tool && !dropDrawing(true)) return;
    state.inspecting = commenting;
    if (tool) Object.assign(state, { hovered: null, picking: false, locked: null, compare: null, quote: null, range: null, openNote: null });
    state.tool = tool;
    if (tool && state.hide[SHAPES[tool] ? 'drawings' : 'stickers']) { state.hide[SHAPES[tool] ? 'drawings' : 'stickers'] = false; saveFilter(); } // see what you add
    if (!commenting) state.fly = null;
    if (!commenting) Object.assign(state, { hovered: null, picking: false, ...(state.openNote ? {} : { locked: null, compare: null, quote: null, range: null }) });
    try { sessionStorage.setItem(MODE_KEY, commenting ? 'comment' : 'browse'); } catch { /* storage blocked */ }
    syncCursor();
    render();
  }

  // Follow a link without leaving comment mode.
  let letThrough = false;
  const linkOf = el => { const a = el?.closest?.('a[href]'); return a && /^https?:$/.test(a.protocol) ? a : null; };
  // Says where a link leads. Nothing for "#" links that go nowhere, common in prototypes.
  function whereTo(el) {
    const a = linkOf(el);
    if (!a) return '';
    if (a.origin !== location.origin) return `Go to ${a.hostname.replace(/^www\./, '')}`;
    if (a.pathname === location.pathname && a.search === location.search) return a.hash.length > 1 ? 'Jump to where this link goes' : '';
    return `Go to ${pageName(a.pathname)}`;
  }
  const okToLeave = () => (endSticky(), 0) || !(state.draft.trim() || state.replyDraft.trim() || state.shapes.length) || confirm('Leave this page without posting your comment?');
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
    Object.assign(state, { notes: [], stickers: [], sticky: null, shapes: [], shapesOn: null, hovered: null, locked: null, compare: null, quote: null, range: null, picking: false, openNote: null, draft: '', replyDraft: '' });
    syncStickers();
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
  // People pick any name they like, so two can share one. Each keeps a color, and later namesakes get a number.
  const PEOPLE = ['#93d3ff', '#ffd45e', '#a6e3a1', '#c9b8ff', '#ffb27d', '#7ee0d3', '#d8c3a5', '#c3cedd'] /* no pink: that is for the numbers */;
  const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const people = () => backendInfo.people || [];
  const placeOf = id => { const i = people().findIndex(p => p.person === id); return i < 0 ? people().length : i; };
  const face = (name, color) => `<span class="face" aria-hidden="true"${color ? ` style="background:${color};color:#1b1016"` : ''}>${name.trim() ? esc([...name.trim()][0].toUpperCase()) : '<svg viewBox="0 0 22 22" width="18" height="18" fill="currentColor"><circle cx="11" cy="7.500" r="3.800"/><path d="M3.500 19a7.500 6.500 0 0 1 15 0z"/></svg>'}</span>`;
  const faceOf = x => (x.person ? face(x.author_name, PEOPLE[placeOf(x.person) % PEOPLE.length]) : '');
  function nameOf(x) {
    const before = x.person ? people().slice(0, placeOf(x.person)).filter(p => p.names.some(n => sameName(n, x.author_name))).length : 0;
    return before ? `${x.author_name} (${before + 1})` : x.author_name;
  }
  const byline = x => (x.person && x.mine ? `${x.author_name} (you)` : nameOf(x));
  // Someone who was here before you already goes by this name.
  const nameTaken = name => {
    const mine = people().findIndex(p => p.me);
    return !!name.trim() && people().slice(0, mine < 0 ? undefined : mine).some(p => p.names.some(n => sameName(n, name)));
  };
  const takenText = name => (nameTaken(name) ? `Someone here is already called ${name.trim()}` : '');
  const who = (x, kind = x.author_kind) => `${faceOf(x)}<b>${esc(byline(x))}</b>${kind === 'agent' ? '<span class="badge">AI</span>' : ''}`;

  /* Tagging: "@" in a comment lists the people here. The server works out who was tagged from the text. */
  const labelFor = p => nameOf({ author_name: p.name || p.names[0], person: p.person });
  const rx = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function bodyHtml(x) {
    const tags = [...(x.mentions || [])].sort((a, b) => b.name.length - a.name.length);
    if (!tags.length) return esc(x.body);
    const mine = people().find(p => p.me)?.person;
    return x.body.split(new RegExp(`(@(?:${tags.map(t => rx(t.name)).join('|')})(?![\\p{L}\\p{N}]))`, 'u'))
      .map((part, i) => (i % 2 ? `<span class="at${tags.find(t => t.name === part.slice(1))?.p === mine ? ' me' : ''}">${esc(part)}</span>` : esc(part))).join('');
  }
  let tagging = null; // { box, start, list, i } while the list of names is open
  function closeTagging() { tagging = null; panel.querySelector('.names')?.remove(); }
  function syncTagging(box) {
    closeTagging();
    if (!backend.shared || !/^(draft|reply)$/.test(box?.dataset?.field || '')) return;
    const m = box.value.slice(0, box.selectionStart).match(/(?:^|[\s(])@([^@\n]{0,40})$/);
    if (!m) return;
    const q = m[1].toLowerCase(), others = people().filter(p => !p.me);
    const list = others.filter(p => labelFor(p).toLowerCase().split(/\s+/).some((w, i, all) => all.slice(i).join(' ').startsWith(q))).slice(0, 6);
    if (!list.length && (q || others.length)) return;
    if (list.length === 1 && labelFor(list[0]).toLowerCase() === q) return; // the whole name is there already
    tagging = { box, start: box.selectionStart - m[1].length - 1, list, i: 0 };
    const el = doc.createElement('div');
    el.className = 'names';
    if (list.length) { el.setAttribute('role', 'listbox'); el.setAttribute('aria-label', 'Tag someone'); }
    el.innerHTML = list.length ? list.map((p, i) => `<button role="option" tabindex="-1" data-tag="${i}" aria-selected="${!i}">${face(p.name, PEOPLE[placeOf(p.person) % PEOPLE.length])}<span>${esc(labelFor(p))}</span></button>`).join('')
      : '<div class="muted small">No one to tag yet. People show up here after their first comment.</div>';
    box.after(el);
  }
  function pickTag(i) {
    const { box, start, list } = tagging, name = `@${labelFor(list[i])} `;
    box.setRangeText(name, start, box.selectionStart, 'end');
    state[FIELDS[box.dataset.field]] = box.value;
    closeTagging(); box.focus({ preventScroll: true });
  }
  function tagKey(e) { // true when the list used the key
    if (!tagging || e.isComposing || e.keyCode === 229) return false;
    if (e.key === 'Escape') { closeTagging(); return true; }
    if (!tagging.list.length) return false;
    if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { pickTag(tagging.i); return true; }
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return false;
    tagging.i = (tagging.i + step + tagging.list.length) % tagging.list.length;
    panel.querySelectorAll('.names button').forEach((b, i) => b.setAttribute('aria-selected', i === tagging.i));
    return true;
  }

  // Comments that tag you and that you haven't opened yet, on any page.
  const SEEN_KEY = `crystalclear:seen-tags:${CFG?.key || ''}`, OPEN_KEY = 'crystalclear:open';
  function newTags() {
    const seen = store.get(SEEN_KEY, []), here = new URL(PAGE), notes = new Set();
    return (backendInfo.tags || []).flatMap(t => {
      if (seen.includes(t.id) || notes.has(t.note_id)) return [];
      let u; try { u = new URL(t.page_url); } catch { return []; }
      const away = t.page_url !== PAGE;
      if (away && (!CFG?.embed || u.origin !== here.origin)) return [];
      notes.add(t.note_id);
      return [{ ...t, away: away ? u.pathname : '' }];
    });
  }
  function sawTags(id) {
    const ids = (backendInfo.tags || []).filter(t => t.note_id === id).map(t => t.id), seen = store.get(SEEN_KEY, []);
    if (ids.some(x => !seen.includes(x))) store.set(SEEN_KEY, [...new Set([...seen, ...ids])].slice(-300));
  }
  const renderTags = () => {
    const tags = newTags();
    return tags.length ? `<section class="foryou">${tags.slice(0, 3).map(t => `<button class="note" data-act="tag" data-id="${t.note_id}" data-url="${esc(t.away)}">${faceOf(t)}<span class="body"><span class="t"><b>${esc(nameOf(t))}</b> tagged you${t.away ? ` on ${esc(pageName(t.away))}` : ''}</span><span class="t muted small">${esc(t.body)}</span></span></button>`).join('')}${tags.length > 3 ? `<div class="muted small">and ${tags.length - 3} more</div>` : ''}</section>` : '';
  };
  // A comment picked on another page opens once that page is here.
  function openWanted() {
    let id; try { id = sessionStorage.getItem(OPEN_KEY); } catch { return; }
    if (!id || ![...state.notes, ...state.stickers].some(n => n.id === id)) return;
    try { sessionStorage.removeItem(OPEN_KEY); } catch { /* storage blocked */ }
    openThread(id);
  }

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
    gap: 'Space between items', 'font-size': 'Text size', font: 'Font', 'weight / leading': 'Text style', shadow: 'Shadow', height: 'Height', width: 'Width',
    size: 'Size here', file: 'Picture file', sharpness: 'Sharpness', fill: 'Color',
  };
  const NOUN = { color: 'colors', background: 'colors', border: 'colors', fill: 'colors', font: 'fonts', shadow: 'shadows' };
  const labelOf = prop => LABEL[prop] || LABEL[prop.replace(/ \d+$/, '')] || prop;

  function kindOf(el) {
    const t = el.tagName.toLowerCase();
    if (t === 'button' || el.getAttribute('role') === 'button') return 'Button';
    if (t === 'a') { // a link drawn as a button is a button to everyone but the code
      const cs = getComputedStyle(el);
      return parseFloat(cs.paddingLeft) >= 6 && parseFloat(cs.paddingTop) >= 3 && (toRGBA(cs.backgroundColor) || parseFloat(cs.borderTopWidth) > 0) ? 'Button' : 'Link';
    }
    if (/^h[1-6]$/.test(t)) return 'Heading';
    if (/^(img|picture)$/.test(t)) return 'Image';
    if (el.closest('svg')) return Math.max(el.getBoundingClientRect().width, el.getBoundingClientRect().height) <= 64 ? 'Icon' : 'Drawing';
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
    if (f.say) return { status: f.status, text: f.say };
    if (f.status === 'info' || /no [\w -]*tokens found/.test(f.match || '') || f.value === 'full') return { status: 'info', text: '' };
    if (f.status === 'ok') return { status: 'ok', text: '' }; // nothing to do, so nothing to say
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
      return `<tr class="${v.status}"><td class="k">${esc(labelOf(f.prop))}</td><td class="v">${swatch(f.swatch)}${(f.swatches || []).map(swatch).join('')}${esc(plainValue(f.prop, f.value))}${v.text ? `<span class="m">${esc(v.text)}${v.near ? ` ${swatch(v.near)}` : ''}</span>` : ''}${tryHtml(f)}</td></tr>`;
    }).join('');
  }
  const styleName = name => (state.tech ? name : name.replace(/^--/, '').replace(/-/g, ' '));
  const techToggle = () => `<button class="link small" data-act="tech" style="margin-top:8px">${state.tech ? 'Hide' : 'Show'} code names</button>`;

  function findingRows(F) {
    return F.map(f => `<tr class="${f.status}"><td class="k">${esc(f.prop)}</td><td class="v">${f.swatch ? `<span class="sw" style="background:${f.swatch}"></span>` : ''}${esc(f.value)}${f.match ? `<span class="m">${f.nearSwatch ? `<span class="sw" style="background:${f.nearSwatch}"></span>` : ''}${esc(f.match)}</span>` : ''}${tryHtml(f)}</td></tr>`).join('');
  }

  // Shared mode needs a display name before you can post.
  const nameField = () => (me.name || !backend.shared ? '' : `<input data-field="name" class="name" maxlength="60" placeholder="Your name (shown to collaborators)" value="${esc(state.nameDraft)}"><div class="taken small" role="status">${esc(takenText(state.nameDraft))}</div>`);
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
      <button class="link" data-act="close-thread" title="Esc">← All comments</button>
      <div class="row" style="margin-top:12px"><span class="npin ${n.status}">${numberOf(n)}</span>${who(n)}<span class="muted small">${ago(n.created_at)}${seenOn(n) ? ` · on ${seenOn(n)}` : ''}${n.status === 'resolved' ? ' · done' : ''}</span></div>
      ${n.quote ? quoteHtml(n.quote, noteRanges.get(n.id)) : ''}
      <div class="nbody">${n.body ? bodyHtml(n) : `<span class="muted">${n.mark ? '(a drawing)' : '(no comment)'}</span>`}</div>
      ${n.replies.map(r => `<div class="reply"><div class="row">${who(r)}<span class="muted small">${ago(r.created_at)}</span></div><div>${bodyHtml(r)}</div></div>`).join('')}
      ${readonly() ? '' : `<textarea data-field="reply" placeholder="Reply…${backend.shared ? ' Type @ to tag someone' : ''}">${esc(state.replyDraft)}</textarea>
      ${nameField()}
      <div class="row between" style="margin-top:8px">
        <span class="row"><button data-act="status">${n.status === 'open' ? '✓ Mark as done' : 'Reopen'}</button>${n.mine ? `<button class="ghost danger" data-act="del" data-id="${n.id}">Delete</button>` : ''}</span>
        <button class="primary" data-act="reply" ${state.busy ? 'disabled' : ''}>Reply</button>
      </div>`}
      ${found ? '' : textGone(n) ? '<div class="small" style="color:var(--warn);margin-top:10px">This text has changed since the comment was made, so it may already be fixed.</div>' : `<div class="small" style="color:var(--warn);margin-top:10px">${n.compare ? 'One of these parts isn’t' : 'This part isn’t'} on the page anymore.</div>
        ${state.tech ? `<div class="spec">${n.spec.map(s => `<div>${esc(s)}</div>`).join('')}</div>` : ''}${techToggle()}`}
    </section>`;
  }

  const isPicture = el => /vector|image/.test(familyOf(el));
  const unlike = (a, b) => familyOf(a) !== familyOf(b) && (isPicture(a) || isPicture(b));
  // Text is measured by its letters, since its box often runs the full width of the page.
  function inkBox(el) {
    if (familyOf(el) !== 'text' || kindOf(el) === 'Button' || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return el.getBoundingClientRect();
    const r = doc.createRange(); r.selectNodeContents(el);
    const box = r.getBoundingClientRect();
    return box.width ? box : el.getBoundingClientRect();
  }
  // How two things sit next to each other: the gap, and whether they line up.
  function placement(a, b) {
    if (a.contains(b)) return 'B is inside A';
    if (b.contains(a)) return 'A is inside B';
    const p = inkBox(a), q = inkBox(b);
    const gapX = Math.max(p.left, q.left) - Math.min(p.right, q.right), gapY = Math.max(p.top, q.top) - Math.min(p.bottom, q.bottom);
    if (gapX < 0 && gapY < 0) return 'They overlap';
    const beside = gapY < 0, gap = Math.round(beside ? gapX : gapY);
    if (gapX >= 0 && gapY >= 0) return `${Math.round(gapX)}px apart across, ${Math.round(gapY)}px down`;
    const near = d => Math.abs(d) < 1;
    const ends = beside ? [['tops', q.top - p.top], ['middles', (q.top + q.bottom - p.top - p.bottom) / 2], ['bottoms', q.bottom - p.bottom]]
      : [['left edges', q.left - p.left], ['centers', (q.left + q.right - p.left - p.right) / 2], ['right edges', q.right - p.right]];
    const hit = ends.find(([, d]) => near(d)), d = Math.round(ends[1][1]);
    return `${gap}px apart, ${beside ? 'side by side' : 'one above the other'}. ${hit ? `Their ${hit[0]} line up` : `They don’t line up: B sits ${Math.abs(d)}px ${beside ? (d > 0 ? 'lower' : 'higher') : (d > 0 ? 'further right' : 'further left')} than A, measured from the middle`}`;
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
    if (unlike(a, b)) { // a drawing and some text: only what both really have
      for (const [m, el] of [[A, a], [B, b]]) {
        if (m.get('fill')?.swatch && !m.has('color')) m.set('color', m.get('fill'));
        const r = inkBox(el);
        m.set('width', { prop: 'width', value: px(Math.round(r.width)), status: 'info', match: '' });
        m.set('height', { prop: 'height', value: px(Math.round(r.height)), status: 'info', match: '' });
      }
      for (const k of [...A.keys()]) if (!B.has(k) || /^(margin|size)/.test(k)) A.delete(k);
      for (const k of [...B.keys()]) if (!A.has(k)) B.delete(k);
    } else if (A.has('size')) { A.delete('height'); B.delete('height'); }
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
      const v = state.tech ? { status: f.status, text: matchNote(f) } : { status: 'info', text: '' };
      let value = state.tech ? f.value : plainValue(prop, f.value);
      if (!state.tech && prop === 'shadow' && other && f.value !== 'none' && other.value !== 'none') value = 'a different shadow';
      return `<td class="v ${v.status}">${swatch(f.swatch)}${esc(value)}${v.text ? `<span class="m">${esc(v.text)}</span>` : ''}</td>`;
    };
    const name = prop => (state.tech ? prop : prop === 'color' && b && unlike(a, b) ? 'Color' : labelOf(prop));
    let html = `<section>
      <div class="row between"><b>${state.compare ? 'Comparing two things' : 'Compare with…'}</b>
        ${open ? '' : `<span class="row">${state.compare ? '<button class="ghost" data-act="swap">Swap</button>' : ''}<button class="ghost" data-act="stop-compare">${state.compare ? 'Stop comparing' : 'Cancel'}</button></span>`}</div>
      ${who2('A', a)}${who2('B', b)}`;
    if (state.compare && !open) html += `<textarea data-field="draft" placeholder="Say what should change, like “make B match A”">${esc(state.draft)}</textarea>${nameField()}
      <div class="row" style="margin-top:8px;justify-content:flex-end"><button class="primary" data-act="add" ${state.busy ? 'disabled' : ''}>Comment</button></div>`;
    if (state.compare) {
      const { different, same } = diff(a, b);
      if (unlike(a, b)) html += `<div style="margin-top:12px">${esc(placement(a, b))}.</div><div class="muted small" style="margin-top:4px">These are different kinds of things, so only what they share is compared.</div>`;
      const few = state.allRows ? different : different.slice(0, 3), hidden = different.length - few.length;
      html += different.length
        ? `<table class="cmp ${state.tech ? '' : 'plain'}"><thead><tr><th class="muted small">${different.length} different</th><th><span class="ab">A</span></th><th><span class="ab b">B</span></th></tr></thead><tbody>${few.map(r => `<tr><td class="k">${esc(name(r.prop))}</td>${cell(r.a, r.prop)}${cell(r.b, r.prop, r.a)}</tr>`).join('')}</tbody></table>`
        : '<div style="margin-top:10px;color:var(--ok);font-weight:600">✓ These two look the same</div>';
      if (state.allRows) {
        if (same.length) html += `<div class="muted small" style="margin-top:8px"><b>Same:</b> ${state.tech ? same.map(r => `${esc(r.prop)} ${esc(r.a.value)}`).join(' · ') : esc(same.map(r => labelOf(r.prop).toLowerCase()).join(', '))}</div>`;
        html += detailLinks(open);
      } else html += `<button class="link small" data-act="all-rows" style="margin-top:8px">${hidden ? `Show ${hidden} more` : 'Show details'}</button>`;
    }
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
      return u.origin === here.origin && u.pathname !== here.pathname ? [{ url: u.pathname, path: u.pathname, name: pageName(u.pathname), open: p.open, done: p.done || 0 }] : [];
    });
  }

  const detailLinks = open => `<div class="row between small" style="margin-top:10px">${techToggle()}${open ? '' : '<button class="link small" data-act="copy-one" title="Copies this to paste into your AI coding tool" style="margin-top:8px">Copy this for AI</button>'}</div>`;

  // The measurements, folded away. Opened, they start with what looks off; the rest is one more click.
  function renderDetails(el, open) {
    const F = analyze(el), V = F.map(verdict);
    const off = V.filter(v => v.status === 'off').length;
    const show = state.details || !!trying; // a color being tried must stay in sight
    const hint = off ? `${off} look${off === 1 ? 's' : ''} off` : '';
    let html = `<button class="disc" data-act="screens"><span>See it on other screens</span><span class="hint"></span><i class="chev"></i></button><button class="disc next" data-act="details" aria-expanded="${show}"><span>Style details</span><span class="hint ${off ? 'off' : ''}">${hint}</span><i class="chev"></i></button>`;
    if (!show) return html;
    if (state.tech) {
      const r = el.getBoundingClientRect(), comp = componentOf(el), cls = classesOf(el);
      html += `<div class="sel" style="margin-top:8px">${esc(selectorFor(el))}</div>
        <div class="muted small" style="margin-top:2px">${Math.round(r.width)}×${Math.round(r.height)}${comp.name ? ` · &lt;${esc(comp.name)}&gt;` : ''}${comp.source ? ` · ${esc(comp.source)}` : ''}</div>
        ${cls ? `<div class="chips">${cls.split(' ').slice(0, 14).map(c => `<span class="chip">${esc(c)}</span>`).join('')}</div>` : ''}`;
    }
    const first = F.filter((f, i) => V[i].status === 'off' || trying?.set[f.prop]), rest = F.filter(f => !first.includes(f));
    const all = state.allRows || !first.length;
    const rows = state.tech ? findingRows : plainRows;
    html += `<table class="${state.tech ? '' : 'plain'}">${rows(all ? [...first, ...rest] : first)}</table>`;
    if (first.length && rest.length) html += `<button class="link small" data-act="all-rows" style="margin-top:8px">${all ? 'Show only what looks off' : `Show ${rest.length} more`}</button>`;
    if (!open && parentOf(el)) html += '<div style="margin-top:10px"><button class="link small" data-act="parent" title="↑">Select the bigger area around this</button></div>';
    return `${html}${detailLinks(open)}<div style="margin-top:10px"><button class="link small" data-act="view">See all the styles this site uses</button></div>`;
  }

  const openOnes = () => state.notes.filter(n => n.status === 'open' && !hidden.has(n.id));

  /* Busy pages: show only some people, or only comments about some kinds of things. The page follows the list. */
  const FILTER_KEY = `crystalclear:filter:${CFG?.key || ''}`;
  try { const f = JSON.parse(sessionStorage.getItem(FILTER_KEY)); if (f) { Object.assign(state.only, f.only); Object.assign(state.hide, f.hide); } } catch { /* starts with everything */ }
  const ABOUT = { text: 'Text', buttons: 'Buttons and links', pictures: 'Pictures', sections: 'Sections' };
  function aboutOf(n) {
    if (n.quote) return 'text';
    const el = noteEls.get(n.id) || stickerEls.get(n.id)?.anchor;
    if (!el) return n.element_text ? 'text' : 'sections';
    const k = kindOf(el);
    return /Heading|Text/.test(k) ? 'text' : /Button|Link|Menu|Form/.test(k) ? 'buttons' : /Image|Drawing|Icon|Video/.test(k) ? 'pictures' : 'sections';
  }
  const narrowed = () => state.only.people.length + state.only.about.length > 0;
  const fits = n => (!state.only.people.length || state.only.people.includes(n.person)) && (!state.only.about.length || state.only.about.includes(aboutOf(n)));
  function syncFilter() {
    hidden = new Set(narrowed() ? [...state.notes, ...state.stickers].filter(n => !fits(n)).map(n => n.id) : []);
  }
  function saveFilter() { try { sessionStorage.setItem(FILTER_KEY, JSON.stringify({ only: state.only, hide: state.hide })); } catch { /* storage blocked */ } }
  function showAll() { state.only = { people: [], about: [] }; saveFilter(); syncFilter(); }
  const reveal = n => { if (n && !fits(n)) showAll(); }; // never let someone's own new comment vanish
  const chip = (act, id, on, inside) => `<button class="fchip" data-act="${act}" data-id="${esc(id)}" aria-pressed="${on}">${inside}</button>`;
  function renderFilter() {
    const open = state.notes.filter(n => n.status === 'open'), from = [...state.notes, ...state.stickers];
    const names = people().filter(p => from.some(n => n.person === p.person));
    const kinds = Object.keys(ABOUT).filter(k => open.some(n => aboutOf(n) === k) || state.only.about.includes(k));
    const lines = state.notes.some(n => n.mark), stickers = state.stickers.length, count = k => (k ? ` <span class="muted">${k}</span>` : '');
    return `<div class="filter">
      ${names.length > 1 ? `<div role="group" aria-label="From"><span class="muted small">From</span>${names.map(p => chip('only-person', p.person, state.only.people.includes(p.person), `${faceOf({ author_name: p.name, person: p.person })}${esc(p.me ? `${p.name} (you)` : labelFor(p))}${count(open.filter(n => n.person === p.person).length)}`)).join('')}</div>` : ''}
      ${kinds.length > 1 ? `<div role="group" aria-label="About"><span class="muted small">About</span>${kinds.map(k => chip('only-about', k, state.only.about.includes(k), `${ABOUT[k]}${count(open.filter(n => aboutOf(n) === k).length)}`)).join('')}</div>` : ''}
      ${lines || stickers ? `<div role="group" aria-label="Show on the page"><span class="muted small">On the page</span>${lines ? `<label><input type="checkbox" data-act="show-marks" data-id="drawings" ${state.hide.drawings ? '' : 'checked'}>Drawings</label>` : ''}${stickers ? `<label><input type="checkbox" data-act="show-marks" data-id="stickers" ${state.hide.stickers ? '' : 'checked'}>Stickers</label>` : ''}</div>` : ''}
    </div>`;
  }
  // What is switched on, for when the choices are folded away.
  function filterSays() {
    const names = state.only.people.map(id => people().find(p => p.person === id)).filter(Boolean).map(p => (p.me ? 'you' : labelFor(p))), kinds = state.only.about.map(k => ABOUT[k].toLowerCase());
    const off = ['drawings', 'stickers'].filter(k => state.hide[k]);
    return [names.length || kinds.length ? `Only ${[names.length ? `from ${names.join(' and ')}` : '', kinds.length ? `about ${kinds.join(' and ')}` : ''].filter(Boolean).join(', ')}` : '', off.length ? `${off.join(' and ')} hidden` : ''].filter(Boolean).join('. ').replace(/^./, c => c.toUpperCase());
  }
  // While someone writes, only what they picked matters: the list folds and other marks fade.
  const writing = () => !state.openNote && !!(state.locked || state.shapes.length || state.sticky);
  function faded(el) {
    if (!writing()) return false;
    return ![state.locked, state.compare, state.shapes.length ? state.shapesOn : null, state.sticky ? stickerEls.get(state.sticky)?.anchor : null].includes(el);
  }
  const exported = () => { const o = openOnes(); return o.length ? o : state.notes; };

  // Two readers, two formats. A model reads a PDF page as a picture plus its text, so text alone is far lighter.
  function renderSheet() {
    const list = exported(), none = list.length ? '' : 'disabled', left = store.get(LS_SIDE, 'right') === 'left';
    let cost = 'Add a comment first';
    if (list.length) {
      const tokens = Math.max(50, Math.round(exportMarkdown(list.map(noteExport)).length / 2.4 / 50) * 50);
      const times = Math.floor(reportViews(list).length * PDF_PAGE_TOKENS / tokens);
      cost = `Exact details, about ${tokens.toLocaleString('en')} tokens${times >= 2 ? `. The PDF costs about ${times} times more` : ''}`;
    }
    return `<div class="sheet" role="menu" aria-label="More">
      <button role="menuitem" data-act="pdf" ${none}><svg viewBox="0 0 22 22"><path d="M6 2.500h7l4 4v13H6z M13 2.500v4h4 M9 11h5 M9 14.500h5"/></svg><b>Export a PDF</b><small>${list.length ? 'For people: pictures with every comment marked' : 'Add a comment first'}</small></button>
      <button role="menuitem" data-act="copy" ${none}><svg viewBox="0 0 22 22"><rect x="7.500" y="7.500" width="11" height="11" rx="2.500"/><path d="M14.500 7.500v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/></svg><b>Copy for your AI tool</b><small>${cost}</small></button>
      ${(shell || window).innerWidth < 760 ? '' : `<hr>
      <button role="menuitem" data-act="side"><svg viewBox="0 0 22 22"><rect x="2.500" y="4" width="17" height="14" rx="2.500"/><path d="${left ? 'M14 4v14' : 'M8 4v14'}"/></svg><b>Move this panel to the ${left ? 'right' : 'left'}</b></button>`}
    </div>`;
  }

  const viewLink = () => CFG.share.replace(CFG.key, backendInfo.viewKey);
  const agentInvite = () => `Please join the design feedback on my prototype. Read all the comments here:\n${CFG.api}/api/p/${CFG.key}/agent\n\n${readonly() ? 'Then tell me which ones matter most and how you would fix them.' : 'Reply to the ones where you have a question or a suggestion (the page explains how), then tell me what you would fix first. Don’t change any code or mark anything done until I say so.'}`;
  function renderShare() {
    const item = (act, icon, name, text) => `<button role="menuitem" data-act="${act}"><svg viewBox="0 0 22 22">${icon}</svg><b>${name}</b><small>${text}</small></button>`;
    return `<div class="sheet" role="menu" aria-label="Share">
      ${readonly() ? '' : item('share-edit', '<path d="M4 4.500h14a1.500 1.500 0 0 1 1.500 1.500v8a1.500 1.500 0 0 1-1.500 1.500h-7L6.500 19v-3.500H4A1.500 1.500 0 0 1 2.500 14V6A1.500 1.500 0 0 1 4 4.500z"/>', 'Copy link to comment', 'They can comment, reply and mark things done')}
      ${backendInfo.viewKey ? item('share-view', '<path d="M2 11s3.300-6 9-6 9 6 9 6-3.300 6-9 6-9-6-9-6z"/><circle cx="11" cy="11" r="2.600"/>', 'Copy link to view', 'They see every comment but can’t change anything') : ''}
      <hr>${item('share-agent', '<rect x="3.500" y="7" width="15" height="11" rx="3"/><path d="M11 7V3.500M8 12v1M14 12v1"/>', 'Invite an AI agent', `Copies a message for Claude Code or Cursor. It reads every comment${readonly() ? '' : ' and can reply'}`)}
    </div>`;
  }
  function toggleSheet(which) {
    state.menu = state.menu === which ? false : which;
    render();
    if (state.menu) (panel.querySelector('.sheet [aria-checked=true]') || panel.querySelector('.sheet button:not(:disabled)'))?.focus({ preventScroll: true });
  }
  const deviceIcon = look => `<svg viewBox="0 0 22 22" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">${{
    full: '<rect x="2" y="4" width="18" height="12" rx="2"/><path d="M8 19h6"/>', pad: '<rect x="4" y="2.500" width="14" height="17" rx="2"/><path d="M10 16.500h2"/>',
    notch: '<rect x="6" y="2" width="10" height="18" rx="2.500"/><path d="M9 2.500v1.500h4V2.500"/>', home: '<rect x="6" y="2" width="10" height="18" rx="2"/><path d="M6 5.500h10M6 15.500h10M11 17.800h0"/>', dot: '<rect x="6" y="2" width="10" height="18" rx="2"/><path d="M11 5h0"/>', island: '<rect x="6" y="2" width="10" height="18" rx="2.500"/><path d="M10 5h2"/>',
  }[look]}</svg>`;
  function renderDevices() {
    const row = (id, look, name, size, also, hint) => { const on = (device?.id || '') === id; return `<button role="menuitemradio" aria-checked="${on}" data-act="device" data-id="${id}"${also ? ` title="${also}"` : ''}>${deviceIcon(look)}<span class="dev"><b>${name}</b>${hint ? `<em>${hint}</em>` : ''}<i>${on ? '✓' : size}</i></span></button>`; };
    return `<div class="sheet wide" role="menu" aria-label="See it on">${row('', 'full', 'Full size', '')}<hr>${DEVICES.map((d, i) => `${i && d.look === 'pad' && DEVICES[i - 1].look !== 'pad' ? '<hr>' : ''}${row(d.id, d.look, d.name, `${d.w} × ${d.h}`, d.also, d.hint)}`).join('')}</div>`;
  }

  // Who you are, always in sight, since it goes on everything you write.
  function renderYou() {
    const dark = panelTheme() === 'dark', myPlace = people().findIndex(p => p.me);
    const theme = `<button class="ghost" data-act="theme" aria-label="Switch to ${dark ? 'light' : 'dark'} colors" title="Switch to ${dark ? 'light' : 'dark'} colors">${dark ? '☀' : '☾'}</button>`;
    const you = state.naming
      ? `<input data-field="rename" class="name" maxlength="60" aria-label="Your name" placeholder="Your name" value="${esc(state.renameDraft)}"><button class="primary" data-act="save-name">Save</button>`
      : `${face(me.name, myPlace < 0 ? '' : PEOPLE[myPlace % PEOPLE.length])}<span class="you">${me.name ? `<b>${esc(me.name)}</b> <span class="muted small">(you)</span>${nameTaken(me.name) ? '<span class="taken small">Someone here has this name too</span>' : ''}` : ''}</span><button class="link small" data-act="rename">${me.name ? 'Change' : 'Add your name'}</button>`;
    if (readonly()) return `<footer><span class="you muted small" style="white-space:normal">You can look, but not comment</span>${theme}</footer>`;
    return `<footer>${state.naming ? `<div class="taken small" role="status">${esc(takenText(state.renameDraft))}</div>` : ''}${you}${state.naming ? '' : theme}</footer>`;
  }

  // The same tips a first-timer sees, and the rest of the tools, whenever someone asks for them.
  function renderGuide() {
    const tip = (what, does) => `<div class="tip"><b>${what}</b><span>${does}</span></div>`, key = k => `<kbd>${k}</kbd>`;
    return `<section class="tips muted" aria-label="How it works">
      <div class="row between"><b class="what">How it works</b><button class="ghost" data-act="guide">Close</button></div>
      ${tip('Click', 'anything on the page to comment on it')}
      ${tip('Double-click', 'a word in a sentence to point out a typo')}
      ${tip('⇄ Compare', 'shows up beside whatever you click, to compare it with something else')}
      ${tip('Draw', 'a line, circle or box on the page, then type what you mean')}
      ${CFG?.api ? tip('Stickers', 'go anywhere. Drag to move them, pull a corner to resize or turn') : ''}
      ${backend.shared ? tip('@', 'in a comment tags someone') : ''}
      ${tip('Browse', 'to use the site as usual and get to its other pages')}
      <div class="small">Keys: ${key('C')} comment, ${key('D')} draw, ${CFG?.api ? `${key('S')} stickers, ` : ''}${key('B')} browse, ${key('?')} this guide</div></section>`;
  }
  function toggleGuide() { state.guide = !state.guide; state.menu = false; if (state.guide) state.view = 'inspect'; render(); if (state.guide) panel.scrollTop = 0; }

  function renderInspect() {
    const el = state.locked;
    const open = state.openNote ? state.notes.find(n => n.id === state.openNote) : null;
    let html = open ? renderThread(open) : '';
    if (state.sticky && !open) {
      html += renderSticky();
    } else if (state.tool && !open) {
      html += renderDraw();
    } else if (state.quote && el) {
      if (!open) html += `<section>
        <div class="row between"><b class="what">Highlighted text</b><button class="ghost" data-act="unlock">Cancel</button></div>
        ${quoteHtml(state.quote, state.range)}
        <textarea data-field="draft" placeholder="Say what should change, like “typo, should be …”">${esc(state.draft)}</textarea>${nameField()}
        <div class="row" style="margin-top:8px;justify-content:flex-end"><button class="primary" data-act="add" ${state.busy ? 'disabled' : ''}>Comment</button></div>
      </section>`;
    } else if (comparing()) {
      html += renderCompare(open);
    } else if (el) {
      html += open ? `<section>${renderDetails(el, open)}</section>` : `<section>
        <div class="row between"><span class="what"><b>${kindOf(el)}</b> <span class="muted">${esc(textOf(el))}</span></span><button class="ghost" data-act="unlock">Cancel</button></div>
        <textarea data-field="draft" placeholder="Say what should change, like “this feels cramped”">${esc(state.draft)}</textarea>${nameField()}
        <div class="row between" style="margin-top:8px"><span>${whereTo(el) ? `<button class="link small" data-act="follow" title="This is a link. Go where it leads">${esc(whereTo(el))} →</button>` : ''}</span><button class="primary" data-act="add" ${state.busy ? 'disabled' : ''}>Comment</button></div>
        ${renderDetails(el, open)}
      </section>`;
    } else if (!open && readonly()) {
      html += state.notes.length ? '' : '<section class="tips muted"><div>Comments will show up here as people add them.</div></section>';
    } else if (state.guide) { // it says all this already
    } else if (!open && !state.inspecting) {
      html += '<section class="tips muted"><div><b>You’re browsing.</b> Links, menus and buttons work as usual.</div><div>Found something? Switch to <b>Comment</b> above.</div></section>';
    } else if (!open && !state.notes.length) {
      html += `<section class="tips muted">
        <div class="tip"><b>Click</b><span>anything on the page to comment on it</span></div>
        <div class="tip"><b>Double-click</b><span>a word in a sentence to point out a typo</span></div>
        <div class="tip"><b>⇄ Compare</b><span>shows up beside whatever you click, to compare it with something else</span></div>
        ${backend.shared ? '<div class="tip"><b>@</b><span>in a comment tags someone</span></div>' : ''}
        <div class="small">Want to move around the site? Switch to <b>Browse</b> above, or press <kbd>Esc</kbd>.</div></section>`;
    }
    if (open) return html; // one thing at a time: the list is behind "All comments"

    const every = state.notes.filter(n => n.status === 'open').length;
    if (writing() && !state.peek) return state.notes.length ? `${html}<section><button class="disc fold" data-act="peek" aria-expanded="false"><span>${every ? `${every} comment${every === 1 ? '' : 's'}` : `${state.notes.length} done`}</span><span class="hint"></span><i class="chev"></i></button></section>` : html;
    const openNotes = openOnes(), many = state.notes.length + state.stickers.length > 3 || !!filterSays();
    const resolved = state.notes.filter(n => n.status !== 'open' && !hidden.has(n.id)).sort((a, b) => new Date(b.updated_at || b.created_at) - new Date(a.updated_at || a.created_at)); // just finished first
    const row = n => `
      <button class="note ${n.status}" data-note="${n.id}"><span class="n"${n.status === 'open' ? `>${numberOf(n)}` : ' role="img" aria-label="Done">✓'}</span><span class="body">
        <span class="t two">${n.quote ? `<b>“${esc(readable(n.quote, noteRanges.get(n.id)).slice(0, 40))}”</b> ` : ''}${n.body ? bodyHtml(n) : n.quote ? '' : n.mark ? '(a drawing)' : '(no comment)'}</span>
        <span class="muted small t">${faceOf(n)}${esc(byline(n))}${n.author_kind === 'agent' ? ' (AI)' : ''} · ${ago(n.created_at)}${seenOn(n) ? ` · on ${seenOn(n)}` : ''}${n.replies.length ? ` · 💬 ${n.replies.length}` : ''}${!missing(n) ? '' : ` · <span style="color:var(--warn)">${textGone(n) ? 'text changed' : 'not on this page anymore'}</span>`}</span>
      </span></button>`;
    const elsewhere = otherPages();
    html = renderTags() + html;
    html += `<section>
      <div class="row between"><b class="what">${narrowed() ? `${openNotes.length} of ${every} comments` : openNotes.length ? `${openNotes.length} comment${openNotes.length === 1 ? '' : 's'}` : resolved.length ? 'All done' : 'No comments yet'}</b><span class="row">${state.peek ? '<button class="ghost" data-act="peek">Hide list</button>' : ''}${many ? `<button class="ghost" data-act="filter" aria-expanded="${state.filtering}"><svg class="fi" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h12M4.500 8h7M7 12h2"/></svg>Filter</button>` : ''}</span></div>
      ${many && state.filtering ? renderFilter() : ''}${filterSays() ? `<div class="says small"><span>${esc(filterSays())}</span><button class="link small" data-act="show-all">Show everything</button></div>` : ''}

      ${state.notes.length ? `<div style="margin-top:4px">${openNotes.map(row).join('')}</div>`
        : `<div class="muted small" style="margin-top:4px">${readonly() ? '' : backend.shared ? 'Everyone with the link will see what you add.' : 'Only you will see what you add.'}</div>`}
      ${state.notes.length && state.inspecting && !state.tool && !el ? '<div class="muted small" style="margin-top:8px">Click anything on the page to add one.</div>' : ''}
    </section>${resolved.length ? `<section>
      <b>${resolved.length} done</b>
      <div style="margin-top:4px">${(state.showResolved ? resolved : resolved.slice(0, 3)).map(row).join('')}</div>
      ${resolved.length > 3 ? `<button class="link small" data-act="toggle-resolved" style="margin-top:8px">${state.showResolved ? 'Show fewer' : `Show ${resolved.length - 3} more`}</button>` : ''}
    </section>` : ''}${elsewhere.length ? `<section>
      <div class="row between"><b>On other pages</b><a class="btnlink small" style="padding:0" href="${esc(`${CFG.api}/p/${CFG.key}`)}" target="_blank" rel="noreferrer">See them all ↗</a></div>
      ${elsewhere.map(p => `<button class="page" data-act="page" data-url="${esc(p.url)}" title="${esc(p.path)}"><span class="nm">${esc(p.name)}</span><span class="muted">${p.open || `${p.done} done`} →</span></button>`).join('')}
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
    if (!writing()) state.peek = false;
    syncFilter();
    renderTools();
    if (screens && screens.el !== state.locked) closeScreens();
    if (trying && (trying.el !== state.locked || state.openNote || state.compare || state.picking || state.quote)) stopTrying();
    const keepScroll = panel.scrollTop;
    const a = panel.getRootNode().activeElement;
    const field = a && a.dataset ? a.dataset.field : null;
    const sel = field ? [a.selectionStart, a.selectionEnd] : null;
    const act = !field && a?.dataset?.act, wasOpen = !!panel.querySelector('.sheet');
    panel.innerHTML = `<header>
        <span class="brand"><img class="logo" src="${LOGO}" alt=""><span>Crystal Clear</span></span>
        ${readonly() ? '<span class="seg only">View only</span>' : `<span class="seg" role="group" aria-label="What clicking the page does"><button data-act="comment-mode" aria-pressed="${state.inspecting}" title="Click things on the page to comment on them (C)" aria-keyshortcuts="c">Comment</button><button data-act="browse-mode" aria-pressed="${!state.inspecting}" title="Use the page as usual: follow links, open menus (B)" aria-keyshortcuts="b">Browse</button></span>`}
        ${canDevice() ? `<button class="phone" data-act="devices" aria-haspopup="menu" aria-expanded="${state.menu === 'devices'}" data-on="${!!device}" aria-label="Screen: ${device ? device.name : 'full size'}" title="See it on a phone or tablet">${deviceIcon(device?.look || 'island')}</button>` : ''}
        ${CFG?.embed ? '<button class="ghost share" data-act="share" aria-haspopup="menu" aria-label="Share" title="Share"><svg viewBox="0 0 22 22" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 13.500V2.500M7.200 6L11 2.300 14.800 6M7.500 9.500H5.500a1.500 1.500 0 0 0-1.500 1.500v7a1.500 1.500 0 0 0 1.500 1.500h11a1.500 1.500 0 0 0 1.500-1.500v-7a1.500 1.500 0 0 0-1.500-1.500h-2"/></svg></button>' : ''}
        ${readonly() ? '' : `<button class="ghost guide" data-act="guide" aria-expanded="${state.guide}" aria-label="How it works" title="How it works (?)" aria-keyshortcuts="?"><i>?</i></button>`}
        <button class="ghost" data-act="menu" aria-haspopup="menu" aria-expanded="${state.menu === 'menu'}" aria-label="More" title="More" style="font-size:22px;line-height:1;padding:0">⋯</button>
        ${CFG?.embed ? '' : '<button class="ghost" data-act="close" aria-label="Close" title="Close (click the bookmark again to reopen)">✕</button>'}
        ${state.menu === 'devices' ? renderDevices() : state.menu === 'share' ? renderShare() : state.menu ? renderSheet() : ''}
      </header>
      ${backendInfo.error ? `<section class="small" style="color:var(--warn)">${esc(backendInfo.error)}</section>` : ''}
      ${state.view === 'tokens' ? `<section><button class="link" data-act="view">← Back to comments</button></section>${renderTokens()}` : (state.guide ? renderGuide() : '') + renderInspect()}
      ${renderYou()}`;
    if (state.menu && wasOpen) panel.querySelector('.sheet').classList.add('still'); // only slides in once
    panel.scrollTop = keepScroll;
    if (field) {
      const t = panel.querySelector(`[data-field="${field}"]`);
      if (t) { t.focus({ preventScroll: true }); try { t.setSelectionRange(sel[0], sel[1]); } catch { /* not a text field */ } if (tagging) syncTagging(t); }
    } else if (act) panel.querySelector(`[data-act="${act}"]`)?.focus({ preventScroll: true }); // keyboard users keep their place
  }

  /* ------------------------------------------------------------------ agent export */

  function exportDrawing(el, n) {
    const about = exportElement(el, n.body).lines.filter(l => /^- (selector|text|component):/.test(l));
    return { lines: [`- drew on the page: ${[...new Set(n.mark.shapes.map(s => SHAPES[s.t].toLowerCase()))].join(', ')}`, ...about], offCount: 0, note: n.body };
  }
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
    for (const f of F) if (f.status === 'off') lines.push(`- ${f.prop}: ${f.value} ⚠ ${f.match}`);
    const fine = F.filter(f => f.status === 'ok').map(f => `${f.prop} ${f.value}${matchNote(f) ? ` (${f.match})` : ''}`);
    if (fine.length) lines.push(`- ok: ${fine.join(', ')}`);
    const plain = F.filter(f => f.status === 'info' && (f.match || /font|weight|size|fill/.test(f.prop))).map(f => `${f.prop} ${f.value}`);
    if (plain.length) lines.push(`- also: ${plain.join(', ')}`);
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
    if (unlike(a, b)) lines.push(`- placement: ${placement(a, b)}`);
    if (!different.length) lines.push('- no measured differences');
    if (same.length) lines.push(`- same: ${same.map(r => `${r.prop} ${r.a.value}`).join(', ')}`);
    return { lines, offCount: different.reduce((n, r) => n + (r.a.status === 'off') + (r.b.status === 'off'), 0), note };
  }
  // Highlighted text: the words and where they are. Styles would only cost tokens here.
  function exportQuote(el, q, note, range) {
    const comp = componentOf(el), flat = s => s.replace(/\s+/g, ' ');
    const lines = [`- highlighted text: "${flat(readable(q, range))}"`, `- in context: "${flat(q.before)}[${flat(q.text)}]${flat(q.after)}"`, `- selector: \`${selectorFor(el)}\``];
    if (comp.name || comp.source) lines.push(`- component: ${[comp.name && `<${comp.name}>`, comp.source].filter(Boolean).join(' ')}`);
    return { lines, offCount: 0, note };
  }
  const exportSelection = draft => asIs(() => {
    const ex = measureSelection([draft, suggestion()].filter(Boolean).join('\n'));
    for (const [prop, t] of Object.entries(trying?.set || {})) ex.lines.push(`- change ${prop}: ${t.from} → ${t.to} (${T.color.filter(c => cssColor(c.rgba) === t.css).map(c => c.name).slice(0, 2).join(' · ')})`);
    return ex;
  });
  const measureSelection = note => state.quote ? exportQuote(state.locked, state.quote, note, state.range) : (state.compare ? exportCompare(state.locked, state.compare, note) : exportElement(state.locked, note));

  // Re-measure live elements so the export reflects the current deploy.
  const noteExport = n => asIs(() => measureNote(n));
  function measureNote(n) {
    const el = noteEls.get(n.id), b = noteElsB.get(n.id);
    const base = !missing(n) ? (n.mark ? exportDrawing(el, n) : n.quote ? exportQuote(el, n.quote, n.body, noteRanges.get(n.id)) : n.compare ? exportCompare(el, b, n.body) : exportElement(el, n.body)) : { lines: [...n.spec, textGone(n) ? '- (this text has changed since the note was made; it may already be fixed)' : '- (element not found on current page; values from when the note was made)'], note: n.body };
    if (seenOn(n)) base.lines.unshift(`- seen on: ${seenOn(n)} (${n.viewport})`);
    return { ...base, id: n.id, author: nameOf(n), status: n.status, replies: n.replies };
  }

  function exportMarkdown(items) {
    const out = [`## UI feedback — ${PAGE} (viewport ${innerWidth}×${innerHeight})`, `Tokens detected: ${tokenSummary()}. ✓ = matches a token, ⚠ = off-token.`, ''];
    items.forEach((it, i) => {
      out.push(`### ${i + 1}. ${it.note || '(no comment)'}${it.author ? ` — ${it.author}` : ''}${it.id ? ` [note ${it.id.slice(0, 8)}]` : ''}`);
      out.push(...it.lines);
      if (it.replies?.length) {
        out.push('- thread:');
        it.replies.forEach(r => out.push(`  - ${nameOf(r)}${r.author_kind === 'agent' ? ' (agent)' : ''}: ${r.body}`));
      }
      out.push('');
    });
    return out.join('\n').trim() + '\n';
  }

  /* ------------------------------------------------------------------ PDF for people
   * Opens a printable page: each picture shows a screenful of the prototype with its comments marked, and the
   * comments beside it. The pictures are frozen copies of the live page, so nothing is uploaded or installed. */

  const PDF_PAGE_TOKENS = 1900; // Claude reads a PDF page as a picture (up to 1,568 tokens) plus its text (estimated)

  // The scrolling area something sits in, or null when the window itself scrolls. A body only scrolls by itself
  // when <html> has its own overflow; otherwise its scrolling belongs to the window.
  function scrollerOf(el) {
    const d = el.ownerDocument, css = x => d.defaultView.getComputedStyle(x).overflowY;
    for (let x = el.parentElement; x && x !== d.documentElement; x = x.parentElement) {
      if (x === d.body && css(d.documentElement) === 'visible') return null;
      if (x.scrollHeight > x.clientHeight + 1 && /auto|scroll/.test(css(x))) return x;
    }
    return null;
  }

  // Comments close enough to fit in one screenful share a picture.
  function reportViews(list) {
    const found = list.filter(n => !missing(n)).map(n => {
      const el = noteEls.get(n.id), b = noteElsB.get(n.id), words = n.quote && noteRanges.get(n.id);
      const sc = scrollerOf(el);
      const boxes = [words || el, b].filter(Boolean).map(x => (n.mark ? drawnBox(n.mark.shapes, x.getBoundingClientRect()) : x.getBoundingClientRect()));
      const off = sc ? sc.scrollTop - sc.getBoundingClientRect().top : scrollY;
      return { n, el, b, sc, top: Math.min(...boxes.map(r => r.top)) + off, bottom: Math.max(...boxes.map(r => r.bottom)) + off, shown: boxes.every(r => r.width || r.height) };
    }).filter(f => f.shown).sort((x, y) => x.top - y.top);
    const views = [];
    for (const f of found) {
      const v = views.find(w => w.sc === f.sc && Math.max(w.bottom, f.bottom) - Math.min(w.top, f.top) <= (f.sc ? f.sc.clientHeight : innerHeight) * .8);
      if (v) { v.items.push(f); v.top = Math.min(v.top, f.top); v.bottom = Math.max(v.bottom, f.bottom); }
      else views.push({ sc: f.sc, top: f.top, bottom: f.bottom, items: [f] });
    }
    return views;
  }

  // The page as it looks right now, as plain HTML: no scripts, form values and drawings filled in.
  function snapshot(mark, anyWidth) {
    const copyRoot = root.cloneNode(true), from = [...root.querySelectorAll('*')], to = [...copyRoot.querySelectorAll('*')];
    from.forEach((el, i) => {
      const c = to[i], t = el.tagName;
      if (mark.has(el)) c.setAttribute('data-cc', mark.get(el));
      if (el.scrollTop > 0 && (el !== doc.body || getComputedStyle(root).overflowY !== 'visible')) c.setAttribute('data-cc-top', el.scrollTop);
      if (t === 'INPUT') { if (el.type !== 'password') c.setAttribute('value', el.value); c.toggleAttribute('checked', el.checked); }
      else if (t === 'TEXTAREA') c.textContent = el.value;
      else if (t === 'OPTION') c.toggleAttribute('selected', el.selected);
      else if (t === 'IMG') { if (el.currentSrc && !anyWidth) { c.setAttribute('src', el.currentSrc); c.removeAttribute('srcset'); } c.removeAttribute('loading'); }
      else if (t === 'CANVAS') { try { const img = doc.createElement('img'); img.src = el.toDataURL(); img.className = classesOf(el); img.style.cssText = `${el.style.cssText};width:${el.offsetWidth}px;height:${el.offsetHeight}px`; c.replaceWith(img); } catch { /* drawn from another site */ } }
      else if (t === 'VIDEO') c.removeAttribute('autoplay');
      else if (t === 'STYLE' && !el.textContent.trim()) { try { c.textContent = [...el.sheet.cssRules].map(r => r.cssText).join('\n'); } catch { /* unreadable */ } }
    });
    copyRoot.querySelectorAll(`script,noscript,${anyWidth ? '' : 'picture > source,'}base,meta[http-equiv],link:not([rel~=stylesheet]),crystalclear-root`).forEach(x => x.remove());
    for (const m of ['margin-left', 'margin-right', 'margin-bottom']) copyRoot.style.removeProperty(m);
    const extra = doc.adoptedStyleSheets.filter(x => x !== cursorSheet && x !== noBars).flatMap(x => [...x.cssRules].map(r => r.cssText)).join('\n').replace(/<\/style/gi, '');
    const still = 'html{position:relative!important;scroll-behavior:auto!important}*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}';
    copyRoot.querySelector('head').insertAdjacentHTML('afterbegin', `<base href="${esc(doc.baseURI)}">`);
    copyRoot.querySelector('head').insertAdjacentHTML('beforeend', `<style>${extra}</style><style>${still}</style>`);
    return '<!doctype html>' + copyRoot.outerHTML;
  }

  // Printing would switch the copy to its print and narrow-screen styles. Settle every rule the way it is on screen now.
  function freezeMedia(d) {
    const settle = m => { if (m?.mediaText) m.mediaText = matchMedia(m.mediaText).matches ? 'all' : 'not all'; };
    const walk = rules => { for (const r of rules) { try { if (r.media) settle(r.media); if (r.styleSheet) walk(r.styleSheet.cssRules); else if (r.cssRules) walk(r.cssRules); } catch { /* unreadable */ } } };
    for (const sh of d.styleSheets) { settle(sh.media); try { walk(sh.cssRules); } catch { /* from another site */ } }
  }

  // A frozen copy of the page in a frame of any size.
  async function frameOf(parent, html, W, H, scale) {
    const f = parent.ownerDocument.createElement('iframe');
    f.setAttribute('sandbox', 'allow-same-origin'); // a picture, so none of the page's code runs
    f.setAttribute('scrolling', 'no'); f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1;
    f.style.cssText = `width:${W}px;height:${H}px;transform:scale(${scale})`;
    const most = new Promise(r => setTimeout(r, 10000)); // a file that never arrives shouldn't hold up the rest
    const loaded = new Promise(r => f.addEventListener('load', r, { once: true }));
    f.srcdoc = html;
    parent.appendChild(f);
    await Promise.race([loaded, most]);
    if (f.contentDocument) await Promise.race([f.contentDocument.fonts.ready, most]);
    return f.contentDocument;
  }

  /* The selected thing on a phone, a tablet and a desktop, shown over the page while the panel stays usable. */
  const SCREENS = [['Phone', 390, 844], ['Tablet', 820, 1180], ['Desktop', 1440, 900]];
  let screens = null; // { el, node }
  function closeScreens() { if (screens) { screens.node.remove(); screens = null; } }
  // The same measurements as Style details, as they come out on one screen.
  function specOf(el) {
    const out = new Map(analyze(el).filter(f => !/^(size|file|sharpness)$/.test(f.prop)).map(f => [f.prop, `${swatch(f.swatch)}${(f.swatches || []).map(swatch).join('')}${esc(state.tech ? f.value : plainValue(f.prop, f.value))}`]));
    if (familyOf(el) === 'box') { // a section or card has no text of its own, so list what is in it
      const texts = [...el.querySelectorAll('*')].filter(x => familyOf(x) === 'text' && x.getClientRects().length).map(x => getComputedStyle(x));
      const sizes = [...new Set(texts.map(c => round(parseFloat(c.fontSize))))].sort((a, b) => b - a), fonts = [...new Set(texts.map(c => c.fontFamily.split(',')[0].replace(/["']/g, '')))];
      if (sizes.length) { out.set('Text sizes inside', sizes.map(px).join(', ')); out.set('Fonts inside', esc(fonts.join(', '))); }
    }
    return out;
  }
  function showSpecs(node, specs) {
    if (specs.some(m => !m)) return;
    const shown = specs.filter(m => m.size), name = p => esc(state.tech ? p : labelOf(p));
    const props = [...new Set(shown.flatMap(m => [...m.keys()]))].sort((a, b) => /font|text|weight/i.test(b) - /font|text|weight/i.test(a)); // words first
    const same = props.filter(p => shown.every(m => m.get(p) === shown[0].get(p))), moves = props.filter(p => !same.includes(p));
    node.querySelector('.specs').innerHTML = `${moves.length ? `<thead><tr><th scope="col">What changes</th>${SCREENS.map(([n]) => `<th scope="col">${n}</th>`).join('')}</tr></thead>` : ''}<tbody>${moves.map(p => `<tr><th scope="row">${name(p)}</th>${specs.map(m => `<td>${m.size ? m.get(p) || 'None' : 'Not shown'}</td>`).join('')}</tr>`).join('')}${same.length ? `<tr class="head"><th colspan="4">${shown.length === specs.length ? 'The same on all three' : 'The same wherever it shows'}</th></tr>${same.map(p => `<tr><th scope="row">${name(p)}</th><td colspan="3">${shown[0].get(p)}</td></tr>`).join('')}` : ''}</tbody>`;
  }
  function openScreens(el) {
    closeScreens();
    const node = doc.createElement('div');
    node.className = 'screens';
    node.setAttribute('role', 'region'); node.setAttribute('aria-label', 'On other screens');
    const h = Math.max(220, Math.min(innerHeight - 430, (innerWidth - 112) / SCREENS.reduce((n, [, w, t]) => n + w / t, 0)));
    node.innerHTML = `<div class="row between"><b>${esc(kindOf(el))} on other screens</b><button>Close</button></div>
      <div class="sizes">${SCREENS.map(([name, w, t]) => `<figure><div class="scr" style="width:${h * w / t}px;height:${h}px"></div><figcaption><b>${name}</b><span>Opening…</span></figcaption></figure>`).join('')}</div>
      <table class="specs"></table>
      <div class="small">A preview from the page as it is now. Pages that rearrange themselves with code can differ on a real device.</div>`;
    node.querySelector('button').addEventListener('click', closeScreens);
    toastEl.before(node);
    const mine = screens = { el, node };
    const specs = SCREENS.map(() => null); // each fills in as its screen opens
    const html = asIs(() => snapshot(new Map([[el, '0']]), true));
    node.querySelectorAll('.scr').forEach(async (box, i) => {
      const [, W, H] = SCREENS[i], scale = h / H, say = box.nextElementSibling.lastElementChild;
      const c = await frameOf(box, html, W, H, scale);
      if (screens !== mine) return;
      const it = c?.querySelector('[data-cc="0"]');
      let r = it?.getBoundingClientRect();
      if (!r?.width || !r.height) { say.textContent = 'Not shown on this screen'; specs[i] = new Map(); showSpecs(node, specs); return; }
      const sc = scrollerOf(it);
      if (sc) { sc.scrollTop += r.top + r.height / 2 - sc.getBoundingClientRect().top - sc.clientHeight / 2; r = it.getBoundingClientRect(); }
      const up = Math.max(0, Math.min(c.documentElement.scrollHeight - H, r.height > H * .8 ? r.top - H * .1 : r.top + r.height / 2 - H / 2));
      c.documentElement.style.setProperty('top', `${-Math.round(up)}px`, 'important');
      r = it.getBoundingClientRect();
      const past = r.right > W + 1 || r.left < -1;
      say.textContent = `${Math.round(r.width)} × ${Math.round(r.height)}${past ? ', runs off the edge' : ''}`;
      say.classList.toggle('bad', past);
      specs[i] = specOf(it); showSpecs(node, specs);
      box.insertAdjacentHTML('beforeend', `<div class="on" style="left:${r.left * scale - 3}px;top:${r.top * scale - 3}px;width:${r.width * scale + 6}px;height:${r.height * scale + 6}px"></div>`);
    });
  }

  const REPORT_STYLE = `
    ${CFG?.api ? `@font-face{font-family:'CC Sans';src:url(${CFG.api}/fonts/hanken-grotesk.woff2);font-weight:100 900}@font-face{font-family:'CC Brush';src:url(${CFG.api}/fonts/caveat-brush.woff2)}` : ''}
    @page { size: landscape; margin: 12mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { margin: 0; background: #f0e6eb; color: #1b1016; font: 10.500pt/1.45 'CC Sans', ui-sans-serif, system-ui, sans-serif; }
    .bar { position: sticky; top: 0; z-index: 5; display: flex; align-items: center; gap: 16px; padding: 12px 20px; background: #ff8ac3; font-size: 16px; }
    .bar b { font: 400 27px/1 'CC Brush', 'CC Sans', sans-serif; } .bar span { flex: 1; } .bar button { font: inherit; font-weight: 600; min-height: 44px; padding: 8px 18px; border: 0; border-radius: 12px; background: #1b1016; color: #ff8ac3; cursor: pointer; } .bar button:disabled { opacity: .6; cursor: default; }
    .bar button:focus-visible { outline: 3px solid #2563eb; outline-offset: 2px; }
    .sheet { width: 279mm; min-height: 200mm; margin: 24px auto; padding: 12mm; background: #fff; }
    .top { display: flex; align-items: baseline; gap: 4mm; padding-bottom: 3mm; margin-bottom: 5mm; border-bottom: .3mm solid #eadde4; } .top b { font-size: 14pt; } .top span { flex: 1; color: #5d4d56; overflow-wrap: anywhere; } .top i { font: 400 14pt/1 'CC Brush', 'CC Sans', sans-serif; color: #a8185f; white-space: nowrap; }
    .cols { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 7mm; align-items: start; }
    .shot { position: relative; overflow: hidden; border: .3mm solid #b79fab; border-radius: 2mm; break-inside: avoid; } .shot iframe { position: absolute; left: 0; top: 0; border: 0; transform-origin: 0 0; background: #fff; }
    .box { position: absolute; border: .6mm solid #e0287d; border-radius: 1mm; } .box.b { border-color: #6d28d9; } .box.words { border: 0; background: rgba(224,40,125,.28); border-bottom: .6mm solid #e0287d; border-radius: 0; }
    .num { display: grid; place-items: center; flex: none; min-width: 6.500mm; height: 6.500mm; padding: 0 1mm; border-radius: 3.250mm 3.250mm 3.250mm .6mm; background: #e0287d; color: #fff; font-weight: 700; font-size: 10pt; line-height: 1; } .num.b { background: #6d28d9; }
    .shot .num { position: absolute; border: .4mm solid #fff; min-width: 5.600mm; height: 5.600mm; font-size: 8.500pt; border-radius: 2.800mm 2.800mm 2.800mm .5mm; }
    .item { display: flex; gap: 3mm; break-inside: avoid; } .item + .item { margin-top: 5mm; padding-top: 5mm; border-top: .3mm solid #f0e6eb; } .item > div { min-width: 0; flex: 1; }
    .item p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; } .item .say { font-size: 12pt; line-height: 1.35; } .by { color: #5d4d56; font-size: 9pt; } .about { margin-top: 1mm !important; color: #5d4d56; } .re { margin: 2mm 0 0; padding-left: 3mm; border-left: .5mm solid #eadde4; }
    .ai { margin: 5mm 0 0; break-inside: avoid; overflow-wrap: anywhere; font: 6.500pt/1.35 ui-monospace, Menlo, monospace; color: #75636d; }
    @media screen and (max-width: 1100px) { .sheet { zoom: var(--fit, 1); } .bar { flex-wrap: wrap; } .bar span { order: 3; flex-basis: 100%; } .bar b { flex: 1; } }
    @media print { body { background: none; } .bar { display: none; } .sheet { width: auto; min-height: 0; margin: 0; padding: 0; } .sheet + .sheet { break-before: page; } }`;

  async function openReport(list) {
    const w = (shell || window).open('', '_blank'); // before anything slow, or the browser treats it as a pop-up ad
    if (!w) { toast('Your browser blocked the new tab. Allow pop-ups here and try again'); return; }
    try {
      const mark = new Map(), views = asIs(() => reportViews(list));
      for (const { items } of views) for (const f of items) for (const el of [f.el, f.b]) if (el && !mark.has(el)) mark.set(el, String(mark.size));
      for (const s of stickerEls.values()) if (s.anchor?.isConnected && !mark.has(s.anchor)) mark.set(s.anchor, String(mark.size));
      const html = asIs(() => snapshot(mark));
      const W = root.offsetWidth, H = innerHeight, MM = 96 / 25.4;
      const scale = Math.min(165 * MM / W, 160 * MM / H);
      const title = doc.title.trim() || pageName(new URL(PAGE).pathname);
      const drawn = new Set(views.flatMap(v => v.items.map(f => f.n))), lost = list.filter(n => !drawn.has(n));
      const label = n => { const el = noteEls.get(n.id), b = noteElsB.get(n.id), one = x => `${kindOf(x)}${textOf(x) ? ` “${textOf(x).slice(0, 50)}”` : ''}`; return n.quote ? `The word${/\s/.test(n.quote.text) ? 's' : ''} “${readable(n.quote, noteRanges.get(n.id))}”` : !el ? '' : b ? `A: ${one(el)}\nB: ${one(b)}` : one(el); };
      const place = n => [noteEls.get(n.id), noteElsB.get(n.id)].filter(Boolean).map((el, i, all) => `${all.length > 1 ? 'AB'[i] + ' ' : ''}${selectorFor(el)}`).join('  ') || [n.selector, n.compare?.selector].filter(Boolean).join('  ');
      const item = n => `<div class="item"><span class="num">${numberOf(n)}</span><div>
        <p class="say">${esc(n.body || (n.mark ? '(a drawing)' : '(no comment)'))}</p><p class="by">${esc(nameOf(n))}, ${new Date(n.created_at).toLocaleDateString()}${seenOn(n) ? ` · on ${seenOn(n)}` : ''}${n.status === 'open' ? '' : ' · done'}</p>
        ${label(n) ? `<p class="about">${esc(label(n))}</p>` : ''}${n.replies.map(r => `<p class="re"><b>${esc(nameOf(r))}</b> ${esc(r.body)}</p>`).join('')}</div></div>`;
      // Where each comment is in the code, for when the PDF does end up with an AI tool. Out of the way of the comments.
      const places = ns => `<p class="ai"><b>For AI tools</b>${ns.map(n => `<br>${numberOf(n)}: ${esc(place(n))}`).join('')}</p>`;
      const inOrder = v => v.items.map(f => f.n).sort((a, b) => numberOf(a) - numberOf(b));
      const top = `<div class="top"><b>${esc(title)}</b><span>${esc(PAGE)}</span><i>Crystal Clear</i></div>`;
      const d = w.document;
      d.open();
      d.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)} comments</title><style>${REPORT_STYLE}</style></head><body>
        <div class="bar"><b>Crystal Clear</b><span role="status">Drawing the page…</span><button onclick="print()" disabled>Save as PDF</button></div>
        ${views.map(v => `<section class="sheet">${top}<div class="cols"><div class="shot" style="width:${W * scale}px;height:${H * scale}px"></div><div>${inOrder(v).map(item).join('')}</div></div>${places(inOrder(v))}</section>`).join('')}
        ${lost.length ? `<section class="sheet">${top}<p style="margin:0 0 5mm">These comments are about things that aren’t showing on the page right now.</p>${lost.map(item).join('')}${places(lost)}</section>` : ''}
        </body></html>`);
      d.close();
      const fit = () => d.body.style.setProperty('--fit', Math.min(1, w.innerWidth / (300 * MM)));
      fit(); w.addEventListener('resize', fit);

      await Promise.all([...d.querySelectorAll('.shot')].map((shot, i) => drawShot(shot, views[i], { html, mark, W, H, scale })));
      if (w.closed) return;
      d.querySelector('.bar span').textContent = 'Choose “Save as PDF” as the printer in the next window.';
      d.querySelector('.bar button').disabled = false;
      d.body.dataset.ready = '1';
    } catch (e) {
      if (!w.closed) w.close();
      toast(`Could not make the PDF: ${e.message}`);
    }
  }

  async function drawShot(shot, view, { html, mark, W, H, scale }) {
    const c = await frameOf(shot, html, W, H, scale);
    freezeMedia(c);
    const get = el => c.querySelector(`[data-cc="${mark.get(el)}"]`);
    c.querySelectorAll('[data-cc-top]').forEach(x => { x.scrollTop = +x.getAttribute('data-cc-top'); });
    if (view.sc) { // bring the comments into view inside the page's own scrolling area
      const sc = scrollerOf(get(view.items[0].el));
      if (sc) sc.scrollTop = (view.top + view.bottom) / 2 - sc.clientHeight / 2;
    }
    const parts = view.items.flatMap(({ n, el, b }) => {
      const a = get(el), words = n.quote && findQuote(a, n.quote);
      return [{ n, node: words || a, words: !!words, letter: b ? 'A' : '' }, ...(b ? [{ n, node: get(b), letter: 'B' }] : [])];
    });
    const boxOf = p => (p.n.mark ? drawnBox(p.n.mark.shapes, p.node.getBoundingClientRect()) : p.node.getBoundingClientRect());
    const rects = parts.map(boxOf);
    const top = Math.min(...rects.map(r => r.top)), bottom = Math.max(...rects.map(r => r.bottom));
    // Move the page up under the frame. Scrolling it would be forgotten when printing.
    const most2 = Math.max(0, c.documentElement.scrollHeight - H);
    const up = Math.round(Math.max(0, Math.min(most2, bottom - top > H * .8 ? top - H * .1 : (top + bottom) / 2 - H / 2)));
    c.documentElement.style.setProperty('top', `${-up}px`, 'important');
    const layerOf = inner => shot.insertAdjacentHTML('beforeend', `<div style="position:absolute;left:0;top:0;width:${W}px;height:${H}px;transform:scale(${scale});transform-origin:0 0">${inner}</div>`);
    layerOf(state.stickers.flatMap(s => {
      const a = stickerEls.get(s.id)?.anchor, node = a && get(a);
      if (!node) return [];
      const r = node.getBoundingClientRect(), w = Math.min(s.mark.w * shrink(s), W * .8);
      return r.width || r.height ? [`<img alt="" src="${esc(stickerSrc(s.mark.sticker, onDark(a)))}" style="position:absolute;left:${r.left + s.mark.x * r.width}px;top:${r.top + s.mark.y * r.height}px;width:${w}px;transform:translate(-50%,-50%) rotate(${s.mark.r || 0}deg)">${s.body ? `<div style="position:absolute;left:${r.left + s.mark.x * r.width}px;top:${r.top + s.mark.y * r.height + w * STICKERS[s.mark.sticker][2] / 2 + 6 + tallBy(w, w * STICKERS[s.mark.sticker][2], s.mark.r || 0)}px;transform:translateX(-50%);width:max-content;max-width:200px;padding:4px 9px;border-radius:10px;background:#fff;color:#1b1016;border:1px solid #ecdfe5;font:13px/1.35 system-ui,sans-serif;text-align:center">${esc(s.body)}</div>` : ''}`] : [];
    }).join(''));
    const drawnParts = parts.filter(p => p.n.mark);
    if (drawnParts.length) layerOf(`<svg width="${W}" height="${H}" style="overflow:visible">${drawnParts.map(p => strokes(p.n.mark.shapes, p.node.getBoundingClientRect())).join('')}</svg>`);
    await Promise.all([...shot.querySelectorAll('img')].map(i => i.decode().catch(() => {})));
    const taken = [];
    for (const p of parts) {
      const all = p.words ? [...p.node.getClientRects()].filter(r => r.width) : [boxOf(p)];
      const cls = p.letter === 'B' ? ' b' : '';
      if (!p.n.mark) for (const r of all) shot.insertAdjacentHTML('beforeend', `<div class="box${p.words ? ' words' : cls}" style="left:${r.left * scale}px;top:${r.top * scale}px;width:${r.width * scale}px;height:${r.height * scale}px"></div>`);
      const r = all[all.length - 1];
      if (r) {
        // Just outside the corner, so it never covers what it points at, and never on top of another number.
        const w = (p.letter ? 7.5 : 5.6) * 96 / 25.4, h = 5.6 * 96 / 25.4;
        let x = Math.max(2, Math.min(W * scale - w - 2, r.right * scale - w * .25));
        const y = Math.max(2, Math.min(H * scale - h - 2, r.top * scale - h * .9));
        for (let i = 0; i < 20 && taken.some(t => Math.abs(t.x - x) < Math.max(w, t.w) + 2 && Math.abs(t.y - y) < h); i++) x -= x > 8 ? 8 : -W * scale * .05;
        taken.push({ x, y, w });
        shot.insertAdjacentHTML('beforeend', `<span class="num${cls}" style="left:${x}px;top:${y}px;width:${w}px">${numberOf(p.n)}${p.letter}</span>`);
      }
    }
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
    state.view = 'inspect'; state.menu = false; state.allRows = false;
    render();
    focusDraft();
  }
  // Dragging rarely starts exactly at a word's edge, so half-caught words are taken whole.
  function wholeWords(range) {
    const word = ch => !!ch && /[\p{L}\p{N}'’_-]/u.test(ch), r = range.cloneRange();
    let { startContainer: a, startOffset: i, endContainer: b, endOffset: j } = r;
    if (a.nodeType === 3 && word(a.data[i])) { while (word(a.data[i - 1])) i--; r.setStart(a, i); }
    if (b.nodeType === 3 && word(b.data[j - 1])) { while (word(b.data[j])) j++; r.setEnd(b, j); }
    return r;
  }
  function highlight(range) {
    range = wholeWords(range);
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
    state.compare = el; state.picking = false; state.hovered = null; state.view = 'inspect'; state.allRows = false;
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
    const st = state.stickers.find(x => x.id === id);
    reveal(st || state.notes.find(x => x.id === id));
    if (st) {
      state.hide.stickers = false; saveFilter(); // no thread to open: go to it instead
      sawTags(id); render();
      stickerEls.get(id)?.anchor?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      stickerEls.get(id)?.node.focus({ preventScroll: true });
      return;
    }
    const n = state.notes.find(x => x.id === id);
    if (!n) return;
    endSticky();
    const el = noteEls.get(id) || null;
    if (state.shapes.length && !dropDrawing(true)) return;
    if (state.tool) { state.tool = null; syncCursor(); }
    if (state.openNote !== id) state.replyDraft = '';
    state.openNote = id;
    sawTags(id);
    state.locked = n.mark ? null : el; // the drawing itself shows what it is about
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

  const FIELDS = { draft: 'draft', reply: 'replyDraft', name: 'nameDraft', rename: 'renameDraft', paste: 'pasteDraft' };
  panel.addEventListener('input', e => { const f = e.target.dataset?.field; if (f && FIELDS[f]) state[FIELDS[f]] = e.target.value; if (f === 'name' || f === 'rename') panel.querySelector('div.taken').textContent = takenText(e.target.value); syncTagging(e.target); });
  panel.addEventListener('keydown', e => {
    if (tagKey(e)) { e.preventDefault(); e.stopPropagation(); return; }
    // Enter posts, Shift+Enter starts a new line. While picking a word in Chinese or Japanese, Enter belongs to the keyboard.
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229 && /^(draft|reply|name)$/.test(e.target.dataset?.field)) {
      const f = e.target.dataset?.field;
      if (f === 'draft' && state.sticky) { e.preventDefault(); panel.querySelector('[data-act="save-words"]')?.click(); return; }
      if ((f === 'draft' || f === 'name') && state.shapes.length) { e.preventDefault(); panel.querySelector('[data-act="add-drawing"]')?.click(); return; }
      if (f === 'draft' || (f === 'name' && state.locked && !state.openNote)) { e.preventDefault(); panel.querySelector('[data-act="add"]')?.click(); }
      if (f === 'reply' || (f === 'name' && state.openNote)) { e.preventDefault(); panel.querySelector('[data-act="reply"]')?.click(); }
    }
    if (e.key === 'Escape') {
      if (state.menu || state.naming) {
        const back = state.menu || 'rename';
        e.preventDefault(); state.menu = state.naming = false; render();
        panel.querySelector(`[data-act="${back}"]`)?.focus({ preventScroll: true });
      } else if (screens) { e.preventDefault(); closeScreens(); } else if (state.sticky) { e.preventDefault(); endSticky(false); render(); } else if (state.openNote) { e.preventDefault(); closeThread(); } else if (state.tool) { e.preventDefault(); setMode(true); } else if (state.guide) { e.preventDefault(); toggleGuide(); panel.querySelector('[data-act="guide"]')?.focus({ preventScroll: true }); }
    }
    if (e.key === 'Enter' && e.target.dataset?.field === 'rename') { e.preventDefault(); panel.querySelector('[data-act="save-name"]').click(); }
    if (state.menu && /^Arrow(Up|Down)$/.test(e.key)) {
      e.preventDefault();
      const items = [...panel.querySelectorAll('.sheet button:not(:disabled)')], i = items.indexOf(panel.getRootNode().activeElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    }
    onShortcut(e);
    e.stopPropagation(); // don't let the site's shortcuts fire while typing
  });
  panel.addEventListener('pointerdown', e => { if (e.target.closest('.names')) e.preventDefault(); }); // keep the text box focused
  panel.addEventListener('mousedown', e => { if (e.target.closest('.names')) e.preventDefault(); });
  // The list sits above the Comment button. Closing it mid-press would move the button away from the pointer, so wait for the click.
  let pressing = false;
  panel.addEventListener('pointerdown', () => {
    pressing = true;
    const done = () => { pressing = false; setTimeout(() => { if (tagging && panel.getRootNode().activeElement !== tagging.box) closeTagging(); }); };
    panel.ownerDocument.addEventListener('pointerup', done, { once: true, capture: true });
    panel.ownerDocument.addEventListener('pointercancel', done, { once: true, capture: true });
  }, true);
  panel.addEventListener('focusout', e => { if (tagging && !pressing && e.target === tagging.box && e.target.isConnected) closeTagging(); });
  panel.addEventListener('click', async e => {
    const name = e.target.closest('[data-tag]');
    if (name && tagging) { pickTag(Number(name.dataset.tag)); return; }
    const noteRow = e.target.closest('[data-note]');
    const btn = e.target.closest('[data-act]');
    const act = btn?.dataset.act;
    if (!act && noteRow) { openThread(noteRow.dataset.note); return; }
    if (btn?.disabled) return;
    if (state.menu && act !== 'menu' && act !== 'devices' && act !== 'share' && !(e.target.closest('.sheet') && !act)) { state.menu = false; render(); }
    switch (act) {
      case 'comment-mode': setMode(true); break;
      case 'browse-mode': setMode(false); break;
      case 'undo-shape': undoShape(); break;
      case 'drop-shapes': if (dropDrawing()) render(); break;
      case 'add-drawing': await addDrawing(); break;
      case 'screens': if (state.locked) openScreens(state.locked); break;
      case 'devices': toggleSheet('devices'); break;
      case 'device': closeScreens(); setDevice(DEVICES.find(d => d.id === btn.dataset.id) || null); render(); panel.querySelector('[data-act="devices"]')?.focus({ preventScroll: true }); break;
      case 'menu': toggleSheet('menu'); break;
      case 'guide': toggleGuide(); break;
      case 'details': state.details = !(state.details || trying); render(); break;
      case 'all-rows': state.allRows = !state.allRows; render(); break;
      case 'pdf': openReport(exported()); break;
      case 'follow': follow(); break;
      case 'peek': state.peek = !state.peek; render(); break;
      case 'filter': state.filtering = !state.filtering; render(); break;
      case 'only-person': case 'only-about': {
        const k = act === 'only-person' ? 'people' : 'about', id = btn.dataset.id, list = state.only[k];
        state.only[k] = list.includes(id) ? list.filter(x => x !== id) : [...list, id];
        saveFilter(); render(); panel.querySelector(`[data-act="${act}"][data-id="${id}"]`)?.focus({ preventScroll: true }); break;
      }
      case 'show-marks': state.hide[btn.dataset.id] = !btn.checked; saveFilter(); render(); panel.querySelector(`[data-act="show-marks"][data-id="${btn.dataset.id}"]`)?.focus({ preventScroll: true }); break;
      case 'show-all': state.hide = { drawings: false, stickers: false }; showAll(); render(); break;
      case 'save-words': endSticky(); render(); break;
      case 'skip-words': endSticky(false); render(); break;
      case 'tag':
        if (!btn.dataset.url) { openThread(btn.dataset.id); break; }
        if (!okToLeave()) break;
        try { sessionStorage.setItem(OPEN_KEY, btn.dataset.id); } catch { /* it opens the page only */ }
        location.assign(location.origin + btn.dataset.url); break;
      case 'page': if (okToLeave()) location.assign(location.origin + btn.dataset.url); break; // joined, not resolved: "//other.com" must stay on this site
      case 'view': state.view = state.view === 'tokens' ? 'inspect' : 'tokens'; render(); break;
      case 'theme': store.set(LS_THEME, panelTheme() === 'dark' ? 'light' : 'dark'); applyTheme(); syncLauncher(); render(); break;
      case 'side': store.set(LS_SIDE, store.get(LS_SIDE, 'right') === 'left' ? 'right' : 'left'); layout(); render(); break;
      case 'share': toggleSheet('share'); break;
      case 'share-edit': toast((await copy(CFG.share)) ? 'Link copied. Anyone with it can comment' : 'Copy failed'); break;
      case 'share-view': toast((await copy(viewLink())) ? 'Link copied. Anyone with it can look, but not change anything' : 'Copy failed'); break;
      case 'share-agent': toast((await copy(agentInvite())) ? 'Message copied. Paste it into your AI tool' : 'Copy failed'); break;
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
      case 'rename': state.naming = true; state.renameDraft = me.name; render(); panel.querySelector('[data-field="rename"]').select(); break;
      case 'save-name': {
        const v = state.renameDraft.trim().slice(0, 60);
        if (!v) { panel.querySelector('[data-field="rename"]').focus(); break; }
        me.name = v; store.set('crystalclear:author-name', v);
        state.naming = false; render();
        panel.querySelector('[data-act="rename"]').focus({ preventScroll: true });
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
        noteEls.set(note.id, el); reveal(note);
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
        const items = exported().map(noteExport);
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

  for (const el of LAYERS.flatMap(l => [l.pins, l.ink])) el.addEventListener('click', e => {
    const pin = e.target.closest('[data-pin]');
    if (pin) openThread(pin.dataset.pin);
  });

  /* ------------------------------------------------------------------ page events */

  const ours = e => { const path = e.composedPath(); return path.includes(host) || path.includes(host2); };
  const targetOf = e => {
    let t = e.composedPath()[0]; if (t?.nodeType !== 1) t = e.target;
    while (t.ownerSVGElement) t = t.ownerSVGElement; // a drawing is one thing, not its separate shapes
    return t;
  };
  const itemOf = t => {
    const el = t.closest?.('button,a,[role=button],img,picture,video,svg');
    return el && !(el.tagName === 'A' && getComputedStyle(el).display === 'inline') ? el : null;
  };
  let lastHover = null;

  function onMove(e) {
    if (state.fly && !ours(e) && e.pointerType !== 'touch') { state.fly = null; renderTools(); } // the options would cover the page
    if (state.tool) { if (state.visible) drawMove(e); return; }
    if (!state.visible || !state.inspecting || (state.locked && !state.picking) || state.openNote || ours(e)) return;
    const t = homeLink(e) ? null : targetOf(e);
    if (t === lastHover) return;
    lastHover = t;
    state.hovered = t === root || t === doc.body || t === state.locked ? null : t;
    if (state.picking) render();
  }
  /* ------------------------------------------------------------------ drawings and stickers */

  // What someone drew, with an edge around it so every color shows on every background.
  function pathOf({ t, p }, r) {
    const q = r ? p.map(([x, y]) => [r.left + x * r.width, r.top + y * r.height]) : p, f = n => Math.round(n * 10) / 10, [a, b] = q;
    if (t === 'line') return `M${f(a[0])} ${f(a[1])}L${f(b[0])} ${f(b[1])}`;
    if (t === 'pen') { // smooth: curve through the middle of each pair of points
      let d = `M${f(a[0])} ${f(a[1])}`;
      for (let i = 1; i < q.length - 1; i++) d += `Q${f(q[i][0])} ${f(q[i][1])} ${f((q[i][0] + q[i + 1][0]) / 2)} ${f((q[i][1] + q[i + 1][1]) / 2)}`;
      return `${d}L${f(q[q.length - 1][0])} ${f(q[q.length - 1][1])}`;
    }
    const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]), w = Math.abs(a[0] - b[0]), h = Math.abs(a[1] - b[1]);
    if (t === 'box') return `M${f(x)} ${f(y)}h${f(w)}v${f(h)}h${f(-w)}z`;
    return `M${f(x)} ${f(y + h / 2)}a${f(w / 2)} ${f(h / 2)} 0 1 0 ${f(w)} 0a${f(w / 2)} ${f(h / 2)} 0 1 0 ${f(-w)} 0z`;
  }
  function strokes(shapes, r, id) {
    const line = (d, color, w, more = '') => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${more}/>`;
    const paths = shapes.map(s => [pathOf(s, r), s.c]);
    return paths.map(([d, c]) => line(d, c === 'white' ? '#1b1016' : '#fff', c === 'white' ? 6 : 8)).join('') + paths.map(([d, c]) => line(d, INKS[c] || '#e0287d', 4)).join('') + (id ? line(paths.map(p => p[0]).join(''), 'transparent', 16, ` data-pin="${id}"`) : '');
  }
  function drawnBox(shapes, r) {
    const xs = shapes.flatMap(s => s.p.map(q => r.left + q[0] * r.width)), ys = shapes.flatMap(s => s.p.map(q => r.top + q[1] * r.height));
    const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
    return { left, right, top, bottom, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
  }
  // The part of the page a drawing belongs to, so it moves along when the layout changes: the smallest thing under
  // its middle (or just above, for underlining), unless that is only a small detail of what was drawn around.
  function partUnder(box) {
    const x = (box.left + box.right) / 2, y = (box.top + box.bottom) / 2, area = el => { const r = el.getBoundingClientRect(); return r.width * r.height; };
    const at = (px, py) => {
      let el = doc.elementsFromPoint(Math.max(1, Math.min(innerWidth - 2, px)), Math.max(1, Math.min(innerHeight - 2, py))).find(e => e !== host && e !== host2);
      while (el?.ownerSVGElement) el = el.ownerSVGElement;
      return el;
    };
    let el = [at(x, y), at(x, y - 14)].filter(Boolean).sort((a, b) => area(a) - area(b))[0] || doc.body;
    while (el.parentElement && el !== doc.body && (!area(el) || area(el) < box.width * box.height * .08)) el = el.parentElement;
    return el === root ? doc.body : el;
  }
  const placeOn = el => ({ selector: el === doc.body ? 'body' : selectorFor(el), element_text: el === doc.body ? '' : textOf(el), viewport: `${innerWidth}×${innerHeight}`, spec: [], off_count: 0 });
  const within = (el, x, y) => { const r = el.getBoundingClientRect(); return [(x - r.left) / (r.width || 1), (y - r.top) / (r.height || 1)]; };

  let stroke = null; // being drawn right now, in window pixels
  function drawMove(e) {
    const sticker = STICKERS[state.tool] && !ours(e) && e.pointerType !== 'touch';
    ghostEl.hidden = !sticker;
    if (sticker) { const src = stickerSrc(state.tool, onDark(targetOf(e))); if (ghostEl.src !== src) ghostEl.src = src; }
    if (sticker) Object.assign(ghostEl.style, { left: e.clientX + 'px', top: e.clientY + 'px', width: STICKERS[state.tool][1] + 'px' });
    if (!stroke) return;
    const p = stroke.p, a = p[0], last = p[p.length - 1];
    if (stroke.t === 'pen') { if (p.length < 300 && Math.hypot(e.clientX - last[0], e.clientY - last[1]) > 3) p.push([e.clientX, e.clientY]); return; }
    let dx = e.clientX - a[0], dy = e.clientY - a[1];
    if (stroke.t === 'line') { // nearly flat or upright lines snap straight; Shift snaps to 45°
      const turn = Math.atan2(dy, dx), step = Math.PI / 4, near = Math.round(turn / step) * step, flat = Math.round(turn / (step * 2)) * step * 2;
      const to = e.shiftKey ? near : Math.abs(turn - flat) < .06 ? flat : turn, len = Math.hypot(dx, dy);
      dx = Math.cos(to) * len; dy = Math.sin(to) * len;
    } else if (e.shiftKey) { const m = Math.max(Math.abs(dx), Math.abs(dy)); dx = m * (Math.sign(dx) || 1); dy = m * (Math.sign(dy) || 1); }
    p[1] = [a[0] + dx, a[1] + dy];
  }
  function draw(e) {
    if (STICKERS[state.tool]) { if (e.type === 'click') putSticker(e.clientX, e.clientY); return; }
    if (e.type === 'pointerdown' && e.button === 0 && e.isPrimary) {
      stroke = { t: state.tool, c: state.ink, p: [[e.clientX, e.clientY]] };
      if (stroke.t !== 'pen') stroke.p.push([e.clientX, e.clientY]);
      try { root.setPointerCapture(e.pointerId); } catch { /* already lifted */ }
    } else if (e.type === 'pointerup' && stroke) {
      const s = stroke, box = drawnBox([s], { left: 0, top: 0, width: 1, height: 1 });
      stroke = null;
      if (Math.max(box.width, box.height) < 8 || s.p.length < 2) { toast('Press and drag to draw'); return; }
      if (!state.shapesOn?.isConnected) { state.shapes = []; state.shapesOn = partUnder(box); }
      if (state.shapes.length >= 30) { toast('That’s a lot of drawing. Add this one first'); return; }
      state.shapes.push({ t: s.t, c: s.c, p: s.p.map(([x, y]) => within(state.shapesOn, x, y)) });
      state.view = 'inspect';
      render();
      if (e.pointerType !== 'touch') focusDraft();
    }
  }
  function undoShape() {
    state.shapes.pop();
    if (!state.shapes.length) state.shapesOn = null;
    render();
  }
  function dropDrawing(leaving) { // Cancel only asks when something was written too
    if ((leaving || state.draft.trim()) && !confirm('Throw away this drawing?')) return false;
    state.shapes = []; state.shapesOn = null; state.draft = '';
    return true;
  }
  async function addDrawing() {
    const el = state.shapesOn;
    if (!state.shapes.length || !el || !ensureName()) return;
    const note = await run(() => backend.add({ ...placeOn(el), body: state.draft.trim(), spec: [`- drew on the page: ${[...new Set(state.shapes.map(s => SHAPES[s.t].toLowerCase()))].join(', ')}`, `- selector: \`${placeOn(el).selector}\``], mark: { shapes: state.shapes } }), 'Could not save your drawing');
    if (!note) return;
    upsert(note);
    noteEls.set(note.id, el); reveal(note);
    state.shapes = []; state.shapesOn = null; state.draft = '';
    render();
    toast(`Comment ${numberOf(note)} added`);
  }
  // The panel only shows what a drawing needs: its comment. The tools are beside the page.
  function renderDraw() {
    if (state.shapes.length) return `<section class="say${state.shapes.length === 1 && !state.draft ? ' hello' : ''}">
        <div class="row between"><b class="what">Your drawing</b><span class="row"><button class="ghost" data-act="undo-shape">Undo</button><button class="ghost" data-act="drop-shapes">Cancel</button></span></div>
        <textarea data-field="draft" placeholder="Say what should change, or leave it empty">${esc(state.draft)}</textarea>${nameField()}
        <div class="row" style="margin-top:8px;justify-content:flex-end"><button class="primary" data-act="add-drawing" ${state.busy ? 'disabled' : ''}>Comment</button></div>
      </section>`;
    return `<section><div class="muted">${STICKERS[state.tool] ? 'Click the page to stick it on. Drag it to move it. Its corners resize it and turn it.' : 'Press and drag on the page to draw, then type what you mean.'}</div>${nameField()}</section>`;
  }

  // A slim strip along the left of the page: cursor, pen, stickers. The last two open their options beside it.
  const ICONS = { pen: '<path d="M3 17c3-9 6-11 7-8s-3 8 0 8 4-9 9-10"/>', line: '<path d="M4 18L18 4"/>', circle: '<ellipse cx="11" cy="11" rx="8.500" ry="7"/>', box: '<rect x="3" y="5" width="16" height="12" rx="1"/>' };
  function renderTools() {
    const now = toolsEl.getRootNode().activeElement, back = toolsEl.contains(now) ? now.dataset.k : null, wasOpen = toolsEl.dataset.fly || '';
    const button = (k, on, name, inside, more = '') => `<button data-k="${k}" aria-pressed="${on}" aria-label="${name}" title="${name}"${more}>${inside}</button>`;
    const svg = d => `<svg viewBox="0 0 22 22" aria-hidden="true">${d}</svg>`;
    const drawing = !!SHAPES[state.tool], sticking = !!STICKERS[state.tool];
    const opens = id => ` aria-haspopup="true" aria-expanded="${state.fly === id}"`;
    toolsEl.innerHTML = readonly() ? '' : `<div class="strip" role="toolbar" aria-orientation="vertical" aria-label="Draw and stickers">
        ${button('cursor', state.inspecting && !state.tool, 'Comment (C)', svg('<path d="M5 3l12.500 7.200-5.600 1.500-2.700 5.300z"/>'))}
        ${button('draw', drawing, 'Draw (D)', `${svg('<path d="M4 18l1-4.200L14.800 4a1.700 1.700 0 0 1 2.400 0l.8.800a1.700 1.700 0 0 1 0 2.400L8.200 17z M12.800 6l3.200 3.200"/>')}${drawing ? `<i style="background:${INKS[state.ink]}"></i>` : ''}`, opens('draw'))}
        ${CFG?.api ? button('stickers', sticking, 'Stickers (S)', `<img src="${stickerSrc('smile', panelTheme() === 'dark')}" alt="">`, opens('stickers')) : ''}
        ${state.fly === 'draw' ? `<div class="fly" role="group" aria-label="Draw"><div class="shapes">${Object.entries(SHAPES).map(([id, name]) => button(id, state.tool === id, name, svg(ICONS[id]))).join('')}</div>
          <div class="inks">${Object.entries(INKS).map(([id, color]) => button(id, state.ink === id, INK_NAMES[id], `<i style="background:${color}"></i>`)).join('')}</div></div>` : ''}
        ${state.fly === 'stickers' ? `<div class="fly st" role="group" aria-label="Stickers">${Object.entries(STICKERS).map(([id, [name]]) => button(id, state.tool === id, name, `<img src="${stickerSrc(id, panelTheme() === 'dark')}" alt="">`)).join('')}</div>` : ''}
      </div>`;
    toolsEl.dataset.fly = state.fly || '';
    if (state.fly && state.fly === wasOpen) toolsEl.querySelector('.fly')?.classList.add('still');
    if (back) toolsEl.querySelector(`[data-k="${back}"]`)?.focus({ preventScroll: true });
  }
  function pickTool(k) {
    if (k === 'cursor') { state.fly = null; setMode(true); return; }
    if (INKS[k]) { state.ink = k; store.set(INK_KEY, k); render(); return; }
    if (k === 'draw') {
      state.fly = state.fly === 'draw' ? null : 'draw';
      if (SHAPES[state.tool]) render(); else setMode(true, state.shape);
      return;
    }
    if (k === 'stickers') { state.fly = state.fly === 'stickers' ? null : 'stickers'; render(); return; }
    if (SHAPES[k]) state.shape = k; else state.fly = null; // a sticker is next put on the page, so get out of the way
    setMode(true, k);
  }

  const stickerSrc = (id, dark) => `${CFG.api}/stickers/${id}${dark ? '-dark' : ''}.webp`;
  const stickerEls = new Map(); // note id -> { node, anchor, dark }
  // Is the page dark right there? Stickers have a brighter version for that.
  function onDark(el) {
    for (let e = el; e; e = e.parentElement) {
      const c = toRGBA(getComputedStyle(e).backgroundColor);
      if (c && c[3] > .5) return (c[0] * .299 + c[1] * .587 + c[2] * .114) < 110;
    }
    return false;
  }
  function syncStickers() {
    for (const [id, s] of stickerEls) if (!state.stickers.some(n => n.id === id)) { s.node.remove(); stickerEls.delete(id); }
    if (!CFG?.api) return;
    for (const n of state.stickers) {
      const kind = STICKERS[n.mark.sticker];
      if (!kind) continue;
      let s = stickerEls.get(n.id);
      if (!s) {
        const node = doc.createElement('div');
        node.dataset.sticker = n.id; node.tabIndex = 0; node.setAttribute('role', 'group');
        node.innerHTML = `<span class="whose"></span><span class="words"></span><div class="turn"><img alt="" draggable="false">${n.mine && !readonly() ? '<button class="rm" data-sticker-act="remove" aria-label="Remove this sticker" title="Remove">✕</button><button class="rs" data-sticker-act="size" aria-label="Drag to resize, or press plus and minus" title="Drag to resize">⤡</button><button class="rot" data-sticker-act="turn" aria-label="Drag to turn, or press the square bracket keys" title="Drag to turn">↻</button>' : ''}</div>`;
        s = { node }; stickerEls.set(n.id, s); LAYERS[0].stickers.appendChild(node);
      }
      s.dim = undefined; s.node.className = `stk${n.mine && !readonly() ? ' mine' : ''}${held?.id === n.id ? ' busy' : ''}`;
      s.node.setAttribute('aria-label', `${kind[0]} sticker from ${byline(n)}`);
      const tip = `${faceOf(n)}<b>${esc(byline(n))}</b> ${ago(n.created_at)}`;
      if (s.tip !== tip) { s.node.querySelector('.whose').innerHTML = tip; s.tip = tip; }
      const words = n.body ? bodyHtml(n) : '';
      if (s.words !== words) { s.node.querySelector('.words').innerHTML = words; s.words = words; }
      if (!s.anchor?.isConnected || s.selector !== n.selector) { s.anchor = findEl(n); s.selector = n.selector; }
      const src = stickerSrc(n.mark.sticker, !!s.anchor && onDark(s.anchor)), img = s.node.querySelector('img');
      if (img.src !== src) img.src = src;
    }
  }
  let tick = 0;
  // Sizes are for the screen it was put on; on a narrower one the page is smaller, so the sticker is too.
  const shrink = n => Math.max(.45, Math.min(1, innerWidth / (parseInt(n.viewport, 10) || innerWidth)));
  // A turned sticker reaches further up and down, so its name and words move out of the way.
  const tallBy = (w, h, r) => Math.round((Math.abs(w * Math.sin(r * Math.PI / 180)) + Math.abs(h * Math.cos(r * Math.PI / 180)) - h) / 2);
  const turnCss = (w, h, r) => (r ? `--r:${r}deg;--up:${tallBy(w, h, r)}px` : '');
  function placeStickers() {
    if (++tick % 90 === 0 && state.stickers.length) syncStickers(); // the site may have switched to dark mode meanwhile
    if (!STICKERS[state.tool]) ghostEl.hidden = true;
    for (const n of state.stickers) {
      const s = stickerEls.get(n.id);
      if (!s) continue;
      const r = s.anchor?.isConnected && s.anchor.getBoundingClientRect(), m = n.mark, kind = STICKERS[m.sticker];
      const mine = held?.id === n.id ? held : null, w = Math.min(mine ? mine.w : m.w * shrink(n), innerWidth * .8), h = w * kind[2];
      const x = mine ? mine.x : r ? Math.max(w / 2 + 4, Math.min(root.clientWidth - w / 2 - 4, r.left + m.x * r.width)) : 0, y = mine ? mine.y : r ? r.top + m.y * r.height : 0;
      const off = !mine && n.id !== state.sticky && (state.hide.stickers || hidden.has(n.id)), dim = n.id !== state.sticky && faded(s.anchor);
      if (s.dim !== dim) { s.node.classList.toggle('faint', dim); s.dim = dim; }
      const css = off || !mine && (!r || (!r.width && !r.height) || y + h < 0 || y - h > innerHeight) ? 'display:none' : `left:${x}px;top:${y}px;width:${w}px;height:${h}px;${turnCss(w, h, mine ? mine.r : m.r)}`;
      const home = LAYERS[mine || !r ? LAYERS.findIndex(l => l.stickers === s.node.parentNode) : +staysPut(s.anchor)].stickers;
      if (s.node.parentNode !== home) home.appendChild(s.node);
      if (s.css !== css) { s.node.style.cssText = css; s.css = css; s.node.classList.toggle('low', y - h / 2 < 48); }
    }
  }
  function putStickerNote(note) {
    if (!note || note.page_url !== PAGE) return;
    const i = state.stickers.findIndex(n => n.id === note.id);
    if (i >= 0) state.stickers[i] = note; else state.stickers.push(note);
    lastSig = ''; syncStickers();
  }
  async function putSticker(x, y) {
    if (state.busy || !ensureName()) return;
    endSticky();
    const id = state.tool, w = STICKERS[id][1], el = partUnder({ left: x, right: x, top: y, bottom: y, width: 1, height: 1 }), [fx, fy] = within(el, x, y);
    const note = await run(() => backend.add({ ...placeOn(el), body: '', mark: { sticker: id, x: fx, y: fy, w } }), 'Could not add the sticker');
    putStickerNote(note); reveal(note);
    if (note) openSticky(note);
  }
  // A sticker is already on the page; words are extra. They are kept when people simply move on.
  function openSticky(n) {
    if (state.shapes.length || (state.draft.trim() && !state.sticky)) return; // something else is being written
    endSticky();
    Object.assign(state, { sticky: n.id, draft: n.body || '', openNote: null, locked: null, compare: null, quote: null, range: null, picking: false, view: 'inspect' });
    render(); focusDraft();
    panel.querySelector('[data-field="draft"]')?.setSelectionRange(state.draft.length, state.draft.length);
  }
  function endSticky(keep = true) {
    const n = state.stickers.find(s => s.id === state.sticky), text = state.draft.trim();
    if (!state.sticky) return;
    state.sticky = null; state.draft = '';
    if (!keep || !n || text === (n.body || '')) return;
    backend.update(n.id, { body: text }).then(putStickerNote).catch(e => toast(`Could not save the words: ${e.message}`));
  }
  function renderSticky() {
    const n = state.stickers.find(s => s.id === state.sticky);
    return `<section>
        <div class="row between"><b class="what">${STICKERS[n.mark.sticker][0]} sticker added</b><button class="ghost" data-act="skip-words">${n.body ? 'Cancel' : 'No words'}</button></div>
        <textarea data-field="draft" placeholder="Add a few words, if you like">${esc(state.draft)}</textarea>
        <div class="row" style="margin-top:8px;justify-content:flex-end"><button class="primary" data-act="save-words">Save</button></div>
      </section>`.replace(' added</b>', n.body ? '</b>' : ' added</b>');
  }
  // Your own stickers: drag to move, pull the corner to resize.
  let held = null;
  async function saveSticker(n, change) {
    const note = await backend.update(n.id, change).catch(e => { toast(`Could not move the sticker: ${e.message}`); });
    putStickerNote(note);
  }
  async function removeSticker(n) {
    if ((await run(() => backend.remove(n.id).then(() => true), 'Could not remove the sticker')) !== true) return;
    if (state.sticky === n.id) endSticky(false);
    state.stickers = state.stickers.filter(s => s.id !== n.id); lastSig = ''; syncStickers(); render();
    toast('Sticker removed');
  }
  const stickerAt = e => state.stickers.find(n => n.id === e.target.closest('.stk')?.dataset.sticker);
  const sized = (n, w) => Math.round(Math.max(24, Math.min(480, w)));
  for (const { stickers: stickersEl } of LAYERS) {
    stickersEl.addEventListener('pointerdown', e => {
      const n = stickerAt(e);
      if (!n?.mine || readonly() || e.button !== 0 || e.target.closest('.rm')) return;
      e.preventDefault();
      const box = stickerEls.get(n.id).node, r = box.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      box.focus({ preventScroll: true });
      held = { id: n.id, fromX: e.clientX, fromY: e.clientY, x, y, w: r.width, r: n.mark.r || 0, r0: n.mark.r || 0, a0: Math.atan2(e.clientY - y, e.clientX - x), size: !!e.target.closest('.rs'), turn: !!e.target.closest('.rot'), dx: e.clientX - x, dy: e.clientY - y, w0: r.width, far: Math.hypot(e.clientX - x, e.clientY - y) || 1, moved: false };
      box.setPointerCapture(e.pointerId); box.classList.add('busy');
    });
    stickersEl.addEventListener('pointermove', e => {
      if (!held) return;
      const n = state.stickers.find(s => s.id === held.id);
      if (!n) { held = null; return; }
      if (held.size) held.w = sized(n, held.w0 * Math.hypot(e.clientX - held.x, e.clientY - held.y) / held.far);
      else if (held.turn) {
        const free = held.r0 + (Math.atan2(e.clientY - held.y, e.clientX - held.x) - held.a0) * 180 / Math.PI, near = Math.round(free / 45) * 45;
        held.r = ((Math.round(e.shiftKey ? Math.round(free / 15) * 15 : Math.abs(free - near) < 4 ? near : free) % 360) + 360) % 360; // settles on straight and diagonal
      } else { held.x = e.clientX - held.dx; held.y = e.clientY - held.dy; }
      held.moved ||= Math.hypot(e.clientX - held.fromX, e.clientY - held.fromY) > 3;
    });
    const letGo = async e => {
      if (!held) return;
      const h = held, n = state.stickers.find(s => s.id === h.id);
      if (n && h.moved && e.type === 'pointerup') {
        const el = h.size || h.turn ? stickerEls.get(n.id).anchor : partUnder({ left: h.x, right: h.x, top: h.y, bottom: h.y, width: 1, height: 1 }), [x, y] = within(el, h.x, h.y);
        const { selector, element_text } = placeOn(el);
        n.mark = { ...n.mark, x, y, w: h.size ? Math.round(h.w / shrink(n)) : n.mark.w, r: h.r }; n.selector = selector; n.element_text = element_text; // where it was let go, right away
        Object.assign(stickerEls.get(n.id), { anchor: el, selector });
        held = null; syncStickers();
        await saveSticker(n, { mark: n.mark, selector, element_text });
      } else { held = null; syncStickers(); if (n && !h.size && !h.turn && e.type === 'pointerup') openSticky(n); } // a plain click: change its words
    };
    stickersEl.addEventListener('pointerup', letGo);
    stickersEl.addEventListener('pointercancel', letGo);
    stickersEl.addEventListener('click', e => { const n = stickerAt(e); if (n && e.target.closest('.rm')) removeSticker(n); });
    stickersEl.addEventListener('keydown', e => {
      const n = stickerAt(e);
      if (!n?.mine || readonly()) return;
      const by = { '+': 1.15, '=': 1.15, '-': 1 / 1.15 }[e.key];
      if (by) { e.preventDefault(); n.mark = { ...n.mark, w: sized(n, n.mark.w * by) }; saveSticker(n, { mark: n.mark }); }
      const turn = { '[': -15, ']': 15 }[e.key];
      if (turn) { e.preventDefault(); n.mark = { ...n.mark, r: ((n.mark.r || 0) + turn + 360) % 360 }; saveSticker(n, { mark: n.mark }); }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSticker(n); }
    });
  }

  // Does this stay in place while the page scrolls? True inside anything fixed, or sticky and currently stuck.
  let keepers = new Map();
  function staysPut(el) {
    if (tick % 30 === 0) keepers = new Map();
    if (!keepers.has(el)) {
      let k = null;
      for (let e = el; e && e !== root; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.position === 'fixed' || cs.position === 'sticky') { k = [e, cs.position, parseFloat(cs.top), parseFloat(cs.bottom)]; break; } }
      keepers.set(el, k);
    }
    const k = keepers.get(el);
    if (!k || k[1] === 'fixed') return !!k;
    const r = k[0].getBoundingClientRect();
    return scrollY > 0 && (Math.abs(r.top - k[2]) < 1 || Math.abs(innerHeight - r.bottom - k[3]) < 1);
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
    if (state.tool) { e.preventDefault(); draw(e); return; }
    endSticky();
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
    if (e.key === 'Escape' && screens) { closeScreens(); return; }
    if (!state.visible || ours(e)) return;
    if (state.shapes.length && (e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); undoShape(); return; }
    if (e.key === 'Escape' && state.tool) { setMode(true); return; }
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
  const dropStroke = () => { stroke = null; };
  addEventListener('pointercancel', dropStroke, true);
  // C, D, S and B switch tools. The page gets the key first, so a prototype's own shortcuts keep working.
  function onShortcut(e) {
    if (!state.visible || readonly() || e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey || state.menu || screens) return;
    if (e.composedPath()[0].closest?.('input,textarea,select,[contenteditable]:not([contenteditable=false])')) return;
    const key = e.key.toLowerCase();
    if (key === '?') { e.preventDefault(); toggleGuide(); return; }
    if (!'cdsb'.includes(key) || key.length > 1 || (key === 's' && !CFG?.api)) return;
    e.preventDefault();
    if (key === 'b') { state.fly = null; setMode(false); }
    else if (key === 'd') { state.fly = null; setMode(true, state.shape); }
    else pickTool(key === 'c' ? 'cursor' : 'stickers');
  }
  addEventListener('keydown', onShortcut);
  const BLOCKED = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'auxclick'];
  const noDrag = e => { if (state.visible && state.inspecting && !ours(e)) e.preventDefault(); }; // links and images
  toolsEl.addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b) pickTool(b.dataset.k); });
  toolsEl.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); if (state.fly) { const k = state.fly; state.fly = null; render(); toolsEl.querySelector(`[data-k="${k}"]`)?.focus(); } else setMode(true); }
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (step) {
      const from = e.target.closest('.fly') || toolsEl.querySelector('.strip'), items = [...from.querySelectorAll(from.matches('.fly') ? 'button' : ':scope > button')];
      e.preventDefault(); items[(items.indexOf(e.target) + step + items.length) % items.length]?.focus();
    }
    onShortcut(e);
    e.stopPropagation();
  });
  const dismiss = e => { if ((state.menu || state.fly) && !ours(e)) { state.menu = false; state.fly = null; render(); } }; // a press on the page puts the sheet away
  addEventListener('pointerdown', dismiss, true);
  addEventListener('dragstart', noDrag, true);
  addEventListener('pointermove', onMove, true);
  BLOCKED.forEach(t => addEventListener(t, block, true));
  addEventListener('keydown', onKey, true);
  addEventListener('resize', layout);
  if (shell) {
    let could = canDevice();
    shell.addEventListener('resize', () => { if (could !== canDevice()) { could = canDevice(); render(); } });
    const home = shell.document.querySelector('#cc-top a'), leaving = e => { if (!okToLeave()) e.preventDefault(); };
    home?.addEventListener('click', leaving);
    addEventListener('pagehide', () => home?.removeEventListener('click', leaving));
    shell.addEventListener('keydown', onShortcut);
    shell.addEventListener('keydown', onKey); // Esc still works after clicking in the panel
    addEventListener('pagehide', () => { shell.removeEventListener('keydown', onKey); shell.removeEventListener('keydown', onShortcut); });
  }

  /* ------------------------------------------------------------------ overlay loop */

  let raf;
  function frame() {
    raf = requestAnimationFrame(frame);
    if (!state.visible) return;
    if (!host.isConnected || !host2.isConnected) root.append(host, host2); // a framework re-rendered the whole document
    if (pageUrl() !== PAGE) onPageChange();
    if (shell && shell.location.href !== location.href) shell.history.replaceState(null, '', location.href); // keep the address bar in step
    if (shell && shell.document.title !== doc.title) shell.document.title = doc.title;
    // Same coordinates as the window, but it scrolls with the page until the next frame corrects it.
    const o = host2.getBoundingClientRect(), at = `width:${root.clientWidth}px;height:${root.clientHeight}px;transform:translate(${-o.left}px,${-o.top}px)`;
    if (flowEl._last !== at) { flowEl.style.cssText = at; flowEl._last = at; }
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
      const txt = comparing() ? 'A' : `${state.tech ? tag : kindOf(el)}  ${Math.round(r.width)}×${Math.round(r.height)}`; // the panel says what A and B are
      if (label.textContent !== txt) label.textContent = txt;
      const top = r.top - 22 < 0 ? r.bottom + 4 : r.top - 22;
      Object.assign(label.style, { display: 'block', left: Math.max(4, r.left) + 'px', top: top + 'px' });
    } else {
      mbox.style.display = pbox.style.display = label.style.display = 'none';
    }
    const selHome = state.picking || (el?.isConnected && staysPut(el)) ? layerEl : flowEl;
    if (selEl.parentNode !== selHome) { if (selHome === layerEl) dimEl.after(selEl); else flowEl.prepend(selEl); }
    const b = comparing() ? elementB() : null;
    if (b?.isConnected && el?.isConnected) {
      const r = b.getBoundingClientRect();
      Object.assign(pboxB.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
      if (labelB.textContent !== 'B') labelB.textContent = 'B';
      // The upper element is labeled above and the lower one below, so the labels never collide.
      const a = el.getBoundingClientRect(), bUpper = r.top < a.top;
      const put = (node, box, above) => Object.assign(node.style, { display: 'block', left: Math.max(4, Math.min(innerWidth, box.right) - 26) + 'px', /* text mostly starts on the left */ top: Math.max(2, Math.min(innerHeight - 22, above ? box.top - 22 : box.bottom + 4)) + 'px' });
      put(labelB, r, bUpper);
      put(label, a, !bUpper);
    } else { pboxB.style.display = labelB.style.display = 'none'; }
    // Picking the second thing: the page dims, and only the first pick and whatever is hovered stay lit.
    dimEl.classList.toggle('on', state.picking && !!el);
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
    const marks = state.notes.filter(n => n.quote && n.status === 'open' && n.id !== state.openNote && !hidden.has(n.id)).map(n => [noteRanges.get(n.id), faded(noteEls.get(n.id)) ? ' faint' : '']);
    const paint = (what, parts) => LAYERS.forEach((l, i) => { const s = parts[i].join(''), node = l[what]; if (node._last !== s) { node.innerHTML = s; node._last = s; } });
    const over = [[], []], inks = [[], []], html = [[], []]; // moves with the page, stays put
    if (state.quote) marks.push([state.range, ' on']);
    for (const [r, on] of marks.filter(([r]) => liveRange(r))) over[+staysPut(r.startContainer.parentElement)].push(...[...r.getClientRects()].filter(b => b.width && b.bottom > 0 && b.top < innerHeight).map(b => `<div class="hl${on}" style="left:${b.left}px;top:${b.top}px;width:${b.width}px;height:${b.height}px"></div>`));
    paint('hls', over);
    // drawings and stickers
    const drawnNotes = state.notes.filter(n => n.mark?.shapes && (n.status === 'open' || n.id === state.openNote) && noteEls.get(n.id)?.isConnected && (n.id === state.openNote || !(state.hide.drawings || hidden.has(n.id))));
    for (const n of drawnNotes) { const a = noteEls.get(n.id); inks[+staysPut(a)].push(`<g${faded(a) ? ' opacity=".25"' : ''}>${strokes(n.mark.shapes, a.getBoundingClientRect(), n.id)}</g>`); }
    if (state.shapesOn?.isConnected && state.shapes.length) inks[+staysPut(state.shapesOn)].push(strokes(state.shapes, state.shapesOn.getBoundingClientRect()));
    if (stroke) inks[1].push(strokes([stroke], null));
    paint('ink', inks);
    placeStickers();
    // pins
    const placed = [];
    state.notes.forEach((n, i) => {
      if (n.id !== state.openNote && (n.status !== 'open' || hidden.has(n.id) || (state.hide.drawings && n.mark && !n.body))) return;
      for (const [pel, letter] of [[noteEls.get(n.id), n.compare ? 'A' : ''], [noteElsB.get(n.id), 'B']]) {
        if (!pel || !pel.isConnected) continue;
        const words = noteRanges.get(n.id);
        const r = n.quote && liveRange(words) ? [...words.getClientRects()].pop() || pel.getBoundingClientRect() : n.mark?.shapes ? drawnBox(n.mark.shapes, pel.getBoundingClientRect()) : pel.getBoundingClientRect();
        if (r.bottom < 0 || r.top > innerHeight || (r.width === 0 && r.height === 0)) continue;
        const up = n.quote ? 9 : 0; // clear of the highlighted word
        // Several comments on one thing sit side by side, not on top of each other.
        let x = Math.max(12, Math.min(innerWidth - 12, r.right + up)); const y = Math.max(12, r.top - up);
        while (x > 36 && placed.some(p => Math.abs(p[0] - x) < 23 && Math.abs(p[1] - y) < 20)) x -= 25;
        placed.push([x, y]);
        html[+staysPut(pel)].push(`<div class="pin${faded(pel) ? ' faint' : ''}" data-pin="${n.id}" style="left:${x}px;top:${y}px" title="${esc(n.body)}">${i + 1}${letter}</div>`);
      }
    });
    paint('pins', html);
  }

  // Re-find pinned elements after client-side navigation / re-renders.
  const mo = new MutationObserver(() => { if (state.notes.some(missing) || state.stickers.some(s => !stickerEls.get(s.id)?.anchor?.isConnected)) resolveNotes(); });
  mo.observe(doc.body || root, { childList: true, characterData: true, subtree: true });

  /* ------------------------------------------------------------------ boot */

  const api = {
    toggle() {
      state.visible = !state.visible;
      if (!state.visible) { endSticky(); state.menu = false; state.fly = null; stopTrying(); closeScreens(); }
      // Installed on the site: leave a button to reopen. Bookmark: hide everything, clicking it again reopens.
      if (CFG?.embed) { layerEl.hidden = flowEl.hidden = !state.visible; }
      else for (const h of [host, host2]) h.style.setProperty('display', state.visible ? 'block' : 'none', 'important');
      layout();
      syncCursor();
      if (state.visible) { collectTokens(); resolveNotes(); render(); refresh(true); }
      else { state.hovered = null; state.locked = null; state.compare = null; state.quote = null; state.range = null; state.picking = false; state.openNote = null; }
    },
    destroy() {
      stopTrying();
      cancelAnimationFrame(raf); mo.disconnect(); clearInterval(poll);
      removeEventListener('pointerdown', dismiss, true);
      removeEventListener('dragstart', noDrag, true);
      removeEventListener('pointermove', onMove, true);
      BLOCKED.forEach(t => removeEventListener(t, block, true));
      removeEventListener('keydown', onKey, true);
      removeEventListener('keydown', onShortcut);
      removeEventListener('resize', layout);
      state.visible = false; layout();
      doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter(x => x !== cursorSheet && x !== noBars);
      host.remove(); host2.remove(); probe.remove();
      removeEventListener('pointercancel', dropStroke, true);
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
