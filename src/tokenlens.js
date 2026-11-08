/*
 * TokenLens — prototype inspector overlay.
 * Hover any element on a live site to see its real styles matched against the
 * site's own design tokens (CSS custom properties). Click to select, write a note,
 * and copy all notes as compact, agent-ready markdown.
 *
 * Runs as a bookmarklet or pasted into the DevTools console. No backend.
 */
(() => {
  'use strict';
  if (window.__tokenlens) { window.__tokenlens.toggle(); return; }

  const doc = document;
  const root = doc.documentElement;
  const LS_NOTES = 'tokenlens:notes:' + location.origin + location.pathname;
  const LS_CUSTOM = 'tokenlens:custom-tokens';
  const LS_SIDE = 'tokenlens:side';
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked */ } },
  };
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
  .layer { position: fixed; inset: 0; pointer-events: none; font: 12px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: #e8eaed; }
  .mbox, .pbox, .label { position: fixed; display: none; pointer-events: none; }
  .mbox { border: 0 solid rgba(246, 178, 107, .35); }
  .pbox { border: 0 solid rgba(147, 196, 125, .45); outline: 1.5px solid #6ea8fe; background-clip: padding-box; }
  .pbox.locked { outline: 2px solid #ff5ca8; }
  .label { background: #6ea8fe; color: #0b1220; font-weight: 600; padding: 2px 6px; border-radius: 4px; white-space: nowrap; font-size: 11px; }
  .label.locked { background: #ff5ca8; }
  .pin { position: fixed; pointer-events: auto; width: 22px; height: 22px; margin: -11px 0 0 -11px; border-radius: 11px 11px 11px 2px; background: #ff5ca8; color: #fff; font-weight: 700; font-size: 11px; display: grid; place-items: center; cursor: pointer; box-shadow: 0 2px 6px rgba(0,0,0,.35); border: 2px solid #fff; }
  .panel { position: fixed; top: 12px; right: 12px; width: 360px; max-height: calc(100vh - 24px); overflow: auto; pointer-events: auto; background: #15171b; border: 1px solid #2c3038; border-radius: 12px; box-shadow: 0 12px 40px rgba(0,0,0,.45); }
  .panel.left { right: auto; left: 12px; }
  header { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; gap: 6px; padding: 10px 10px 10px 12px; background: #15171b; border-bottom: 1px solid #2c3038; }
  .brand { font-weight: 700; flex: 1; display: flex; align-items: center; gap: 6px; }
  .dot { width: 8px; height: 8px; border-radius: 4px; background: #555b66; }
  .dot.on { background: #34d399; box-shadow: 0 0 0 3px rgba(52,211,153,.2); }
  button { font: inherit; color: #e8eaed; background: #23262d; border: 1px solid #343944; border-radius: 6px; padding: 4px 8px; cursor: pointer; }
  button:hover { background: #2c3038; }
  button.primary { background: #ff5ca8; border-color: #ff5ca8; color: #fff; font-weight: 600; }
  button.primary:hover { background: #ff74b6; }
  button.ghost { background: transparent; border-color: transparent; color: #9aa0aa; }
  button.ghost:hover { color: #e8eaed; background: #23262d; }
  section { padding: 10px 12px; border-bottom: 1px solid #2c3038; }
  section:last-child { border-bottom: 0; }
  .muted { color: #9aa0aa; }
  .small { font-size: 11px; }
  .row { display: flex; align-items: center; gap: 6px; }
  .between { justify-content: space-between; }
  .sel { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; color: #c5d6ff; word-break: break-all; }
  .chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
  .chip { font-family: ui-monospace, Menlo, monospace; font-size: 10.5px; background: #20232a; color: #b9bec7; border-radius: 4px; padding: 1px 5px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  td { padding: 5px 0; vertical-align: top; border-top: 1px solid #22252c; }
  td.k { color: #9aa0aa; width: 78px; padding-right: 8px; }
  td.v { font-family: ui-monospace, Menlo, monospace; font-size: 11.5px; white-space: nowrap; }
  .sw { display: inline-block; width: 11px; height: 11px; border-radius: 3px; vertical-align: -1px; margin-right: 5px; border: 1px solid rgba(255,255,255,.25); }
  .m { display: block; font-family: ui-monospace, Menlo, monospace; font-size: 10.5px; margin-top: 2px; white-space: normal; word-break: break-word; }
  .ok .m { color: #34d399; } .off .m { color: #fbbf24; } .info .m { color: #7d838d; }
  .ok .m::before { content: '✓ '; } .off .m::before { content: '⚠ '; }
  .summary { margin-top: 8px; font-size: 11px; }
  .summary b.off { color: #fbbf24; } .summary b.ok { color: #34d399; }
  textarea { width: 100%; min-height: 56px; resize: vertical; font: inherit; color: #e8eaed; background: #0f1114; border: 1px solid #343944; border-radius: 8px; padding: 8px; margin-top: 8px; }
  textarea:focus { outline: 2px solid #6ea8fe; outline-offset: -1px; }
  .note { display: flex; gap: 8px; padding: 6px 0; border-top: 1px solid #22252c; cursor: pointer; }
  .note:first-of-type { border-top: 0; }
  .note .n { flex: none; width: 20px; height: 20px; border-radius: 10px 10px 10px 2px; background: #ff5ca8; color: #fff; font-weight: 700; font-size: 10.5px; display: grid; place-items: center; }
  .note .body { flex: 1; min-width: 0; }
  .note .t { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tok { display: flex; align-items: center; gap: 6px; font-family: ui-monospace, Menlo, monospace; font-size: 10.5px; padding: 2px 0; }
  .tok .nm { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tok .val { color: #9aa0aa; }
  h4 { margin: 10px 0 4px; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: #7d838d; }
  .toast { position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%); background: #34d399; color: #062b1d; font-weight: 600; padding: 8px 14px; border-radius: 8px; pointer-events: none; opacity: 0; transition: opacity .2s; }
  .toast.show { opacity: 1; }
  kbd { font-family: ui-monospace, Menlo, monospace; font-size: 10.5px; background: #23262d; border: 1px solid #343944; border-radius: 4px; padding: 0 4px; }
  `;

  const host = doc.createElement('tokenlens-root');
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

  const state = {
    visible: true,
    inspecting: true,
    hovered: null,
    locked: null,
    view: 'inspect', // 'inspect' | 'tokens'
    notes: store.get(LS_NOTES, []),
    draft: '',
  };
  const noteEls = new Map(); // note id -> element

  function resolveNotes() {
    for (const note of state.notes) {
      if (noteEls.get(note.id)?.isConnected) continue;
      let el = null;
      try { el = doc.querySelector(note.selector); } catch { /* bad selector */ }
      if (el && note.text && textOf(el) !== note.text) {
        try { el = [...doc.querySelectorAll(note.selector)].find(e => textOf(e) === note.text) || el; } catch { /* ignore */ }
      }
      if (el) noteEls.set(note.id, el); else noteEls.delete(note.id);
    }
  }
  const saveNotes = () => store.set(LS_NOTES, state.notes);

  let toastTimer;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1600);
  }

  const current = () => state.locked || state.hovered;

  function tokenSummary() {
    const c = k => T[k].length;
    const parts = [`${c('color')} colors`, `${c('spacing') + (T.unit ? 1 : 0)} spacing`, `${c('radius')} radius`, `${c('fontSize')} type`, `${c('font')} fonts`, `${c('shadow')} shadows`];
    return `${T.all.length} tokens · ` + parts.join(' · ');
  }

  function findingRows(F) {
    return F.map(f => `<tr class="${f.status}"><td class="k">${esc(f.prop)}</td><td class="v">${f.swatch ? `<span class="sw" style="background:${f.swatch}"></span>` : ''}${esc(f.value)}${f.match ? `<span class="m">${f.nearSwatch ? `<span class="sw" style="background:${f.nearSwatch}"></span>` : ''}${esc(f.match)}</span>` : ''}</td></tr>`).join('');
  }

  function renderInspect() {
    const el = current();
    let html = '';
    if (!el) {
      html += `<section><div class="muted">${state.inspecting
        ? 'Hover any element to see its live styles matched against this site\'s tokens. <b style="color:#e8eaed">Click</b> to select and leave a note.'
        : 'Inspect is off, so the page works normally (open menus, modals, etc.). Turn it back on to select.'}</div>
        <div class="muted small" style="margin-top:6px"><kbd>Esc</kbd> unselect / pause · <kbd>↑</kbd> parent when selected</div></section>`;
    } else {
      const F = analyze(el);
      const off = F.filter(f => f.status === 'off').length, ok = F.filter(f => f.status === 'ok').length;
      const comp = componentOf(el);
      const r = el.getBoundingClientRect();
      const cls = classesOf(el);
      html += `<section>
        <div class="row between"><span class="muted small">${state.locked ? 'Selected' : 'Hovering · click to select'}</span>
          ${state.locked ? '<span class="row"><button class="ghost" data-act="parent" title="Select parent (↑)">↑ Parent</button><button class="ghost" data-act="unlock">Unselect</button></span>' : ''}</div>
        <div class="sel" style="margin-top:4px">${esc(selectorFor(el))}</div>
        <div class="muted small" style="margin-top:2px">${Math.round(r.width)}×${Math.round(r.height)}${textOf(el) ? ` · “${esc(textOf(el).slice(0, 40))}”` : ''}${comp.name ? ` · &lt;${esc(comp.name)}&gt;` : ''}${comp.source ? ` · ${esc(comp.source)}` : ''}</div>
        ${cls ? `<div class="chips">${cls.split(' ').slice(0, 14).map(c => `<span class="chip">${esc(c)}</span>`).join('')}</div>` : ''}
        <table>${findingRows(F)}</table>
        <div class="summary">${ok ? `<b class="ok">${ok} on-token</b>` : ''}${ok && off ? ' · ' : ''}${off ? `<b class="off">${off} off-token</b>` : ''}${!ok && !off ? '<span class="muted">nothing to match</span>' : ''}</div>
        ${state.locked ? `<textarea placeholder="What should change? e.g. “padding feels cramped — use spacing×4”">${esc(state.draft)}</textarea>
        <div class="row between" style="margin-top:8px"><button data-act="copy-one">Copy this element</button><button class="primary" data-act="add">Add note</button></div>` : ''}
      </section>`;
    }
    html += `<section>
      <div class="row between"><b>Notes (${state.notes.length})</b>
        <span class="row">${state.notes.length ? '<button class="ghost" data-act="clear">Clear</button>' : ''}<button class="primary" data-act="copy" ${state.notes.length ? '' : 'disabled style="opacity:.5"'}>Copy for agent</button></span></div>
      ${state.notes.length ? '<div style="margin-top:6px">' + state.notes.map((n, i) => `
        <div class="note" data-note="${n.id}"><span class="n">${i + 1}</span><span class="body">
          <div class="t">${esc(n.note || '(no comment)')}</div>
          <div class="muted small t">${esc(n.selector)}${n.offCount ? ` · <span style="color:#fbbf24">⚠ ${n.offCount}</span>` : ''}${noteEls.get(n.id) ? '' : ' · <span style="color:#fbbf24">element not found</span>'}</div>
        </span><button class="ghost" data-act="del" data-id="${n.id}" title="Delete">×</button></div>`).join('') + '</div>'
        : '<div class="muted small" style="margin-top:4px">Select an element and add a note. Notes are saved in this browser for this page.</div>'}
    </section>`;
    return html;
  }

  function renderTokens() {
    const group = (title, list, fmt) => list.length ? `<h4>${title} (${list.length})</h4>` + list.slice(0, 400).map(fmt).join('') : '';
    const lenRow = t => `<div class="tok"><span class="nm">${esc(t.name)}</span><span class="val">${px(t.px)}</span></div>`;
    return `<section>
      <div class="muted small">Read live from this page's CSS custom properties${T.unit ? ` · spacing scale: <b style="color:#e8eaed">${esc(T.unit.name)} = ${px(T.unit.px)}</b>` : ''}. Tokens on a theme class (e.g. <code>.dark</code>) are read for the theme currently active.</div>
      ${group('Colors', T.color, t => `<div class="tok"><span class="sw" style="background:${cssColor(t.rgba)}"></span><span class="nm">${esc(t.name)}</span><span class="val">${hex(t.rgba)}</span></div>`)}
      ${group('Spacing', T.spacing, lenRow)}
      ${group('Radius', T.radius, lenRow)}
      ${group('Type scale', T.fontSize, lenRow)}
      ${group('Fonts', T.font, t => `<div class="tok"><span class="nm">${esc(t.name)}</span><span class="val">${esc(t.family)}</span></div>`)}
      ${group('Shadows', T.shadow, t => `<div class="tok"><span class="nm">${esc(t.name)}</span></div>`)}
      ${T.all.length ? '' : '<div style="margin-top:8px;color:#fbbf24">No design tokens found in this page\'s CSS. Paste yours below (e.g. from Figma variables or your tokens file).</div>'}
    </section>
    <section>
      <b>Paste extra tokens</b>
      <div class="muted small">CSS (<code>--brand: #3b82f6;</code>) or JSON (<code>{"color":{"brand":"#3b82f6"}}</code>). Saved in this browser.</div>
      <textarea class="paste" placeholder="--brand: #3b82f6;&#10;--radius-card: 12px;&#10;--space-4: 16px;">${esc(Object.entries(store.get(LS_CUSTOM, {})).map(([k, v]) => `${k}: ${v};`).join('\n'))}</textarea>
      <div class="row between" style="margin-top:8px"><button class="ghost" data-act="rescan">Rescan page</button><button class="primary" data-act="save-tokens">Save tokens</button></div>
    </section>`;
  }

  function render() {
    const keepScroll = panel.scrollTop;
    const ta = panel.querySelector('textarea:not(.paste)');
    const hadFocus = ta && sr.activeElement === ta;
    panel.innerHTML = `<header>
        <span class="brand"><span class="dot ${state.inspecting ? 'on' : ''}"></span>TokenLens</span>
        <button data-act="inspect" title="Toggle inspect (Esc)">${state.inspecting ? 'Inspecting' : 'Paused'}</button>
        <button data-act="view">${state.view === 'tokens' ? '← Inspect' : 'Tokens'}</button>
        <button class="ghost" data-act="side" title="Move panel">⇆</button>
        <button class="ghost" data-act="close" title="Close (run the bookmarklet again to reopen)">✕</button>
      </header>
      <section class="muted small" style="padding-top:6px;padding-bottom:6px">${esc(tokenSummary())}</section>
      ${state.view === 'tokens' ? renderTokens() : renderInspect()}`;
    panel.scrollTop = keepScroll;
    if (hadFocus) { const t = panel.querySelector('textarea:not(.paste)'); if (t) { t.focus(); t.selectionStart = t.selectionEnd = t.value.length; } }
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

  function exportMarkdown(items) {
    const vp = `${innerWidth}×${innerHeight}`;
    const out = [`## UI feedback — ${location.href} (viewport ${vp})`, `Tokens detected: ${tokenSummary()}. ✓ = matches a token, ⚠ = off-token.`, ''];
    items.forEach((it, i) => {
      out.push(`### ${i + 1}. ${it.note ? it.note : '(no comment)'}`);
      out.push(...it.lines, '');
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
    state.view = 'inspect';
    render();
    // Focus synchronously; mousedown's default was prevented, so focus won't be pulled back to the page.
    panel.querySelector('textarea:not(.paste)')?.focus({ preventScroll: true });
  }

  panel.addEventListener('input', e => { if (e.target.matches('textarea:not(.paste)')) state.draft = e.target.value; });
  panel.addEventListener('keydown', e => {
    if (e.target.matches('textarea:not(.paste)') && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); panel.querySelector('[data-act="add"]')?.click(); }
    e.stopPropagation(); // don't let the site's shortcuts fire while typing
  });
  panel.addEventListener('click', async e => {
    const noteRow = e.target.closest('[data-note]');
    const btn = e.target.closest('[data-act]');
    const act = btn?.dataset.act;
    if (!act && noteRow) {
      const el = noteEls.get(noteRow.dataset.note);
      if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); lock(el); state.draft = state.notes.find(n => n.id === noteRow.dataset.note)?.note || ''; render(); }
      else toast('That element is not on the page anymore');
      return;
    }
    switch (act) {
      case 'inspect': state.inspecting = !state.inspecting; if (!state.inspecting) state.hovered = null; render(); break;
      case 'view': state.view = state.view === 'tokens' ? 'inspect' : 'tokens'; render(); break;
      case 'side': panel.classList.toggle('left'); store.set(LS_SIDE, panel.classList.contains('left') ? 'left' : 'right'); break;
      case 'close': api.toggle(); break;
      case 'parent': if (state.locked?.parentElement && state.locked.parentElement !== root) lock(state.locked.parentElement); break;
      case 'unlock': state.locked = null; render(); break;
      case 'add': {
        const el = state.locked; if (!el) break;
        const ex = exportElement(el, state.draft.trim());
        const id = Math.random().toString(36).slice(2, 9);
        state.notes.push({ id, selector: selectorFor(el), text: textOf(el), note: ex.note, lines: ex.lines, offCount: ex.offCount, at: new Date().toISOString() });
        noteEls.set(id, el);
        saveNotes();
        state.locked = null; state.draft = '';
        render();
        toast(`Note ${state.notes.length} added`);
        break;
      }
      case 'copy-one': {
        const el = state.locked; if (!el) break;
        const ex = exportElement(el, state.draft.trim());
        toast((await copy(exportMarkdown([ex]))) ? 'Copied element spec' : 'Copy failed');
        break;
      }
      case 'copy': {
        // Re-measure live elements so the export reflects the current deploy.
        const items = state.notes.map(n => { const el = noteEls.get(n.id); return el ? exportElement(el, n.note) : { lines: [...n.lines, '- (element not found on current page — values from when the note was made)'], note: n.note }; });
        toast((await copy(exportMarkdown(items))) ? `Copied ${items.length} note${items.length > 1 ? 's' : ''} — paste into your agent` : 'Copy failed');
        break;
      }
      case 'del': state.notes = state.notes.filter(n => n.id !== btn.dataset.id); noteEls.delete(btn.dataset.id); saveNotes(); render(); break;
      case 'clear': if (confirm('Delete all notes on this page?')) { state.notes = []; noteEls.clear(); saveNotes(); render(); } break;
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
        collectTokens(); render();
        toast(`Saved ${Object.keys(parsed).length} pasted tokens`);
        break;
      }
    }
  });

  pinsEl.addEventListener('click', e => {
    const pin = e.target.closest('[data-pin]');
    if (!pin) return;
    const el = noteEls.get(pin.dataset.pin);
    if (el) { lock(el); state.draft = state.notes.find(n => n.id === pin.dataset.pin)?.note || ''; render(); }
  });

  /* ------------------------------------------------------------------ page events */

  const ours = e => e.composedPath().includes(host);
  const targetOf = e => { const t = e.composedPath()[0]; return t && t.nodeType === 1 ? t : e.target; };
  let lastHover = null;

  function onMove(e) {
    if (!state.visible || !state.inspecting || state.locked || ours(e)) return;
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
      const pel = noteEls.get(n.id);
      if (!pel || !pel.isConnected) return;
      const r = pel.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight || (r.width === 0 && r.height === 0)) return;
      html.push(`<div class="pin" data-pin="${n.id}" style="left:${Math.max(12, Math.min(innerWidth - 12, r.right))}px;top:${Math.max(12, r.top)}px" title="${esc(n.note)}">${i + 1}</div>`);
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
      if (state.visible) { state.inspecting = true; collectTokens(); resolveNotes(); render(); }
      else { state.hovered = null; state.locked = null; }
    },
    destroy() {
      cancelAnimationFrame(raf); mo.disconnect();
      removeEventListener('pointermove', onMove, true);
      BLOCKED.forEach(t => removeEventListener(t, block, true));
      removeEventListener('keydown', onKey, true);
      host.remove(); probe.remove();
      delete window.__tokenlens;
    },
    get tokens() { return T; },
    analyze: el => analyze(el),
    exportMarkdown: () => exportMarkdown(state.notes.map(n => noteEls.get(n.id) ? exportElement(noteEls.get(n.id), n.note) : n)),
  };
  window.__tokenlens = api;

  collectTokens();
  resolveNotes();
  render();
  frame();
})();
