'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type Pick = 'title' | 'order' | 'menu' | 'cake' | 'typo' | 'compare' | 'fix' | 'nav' | 'bones' | 'pupcake' | 'donut';

const PICKS: Record<Pick, { kind: string; text: string; hint: string; rows: [string, string, string?][] }> = {
  title: { kind: 'Heading', text: 'Birthday cakes for good dogs', hint: 'Could this be shorter?', rows: [['Text size', '34px', 'ok'], ['Text style', 'Semi-bold']] },
  order: { kind: 'Button', text: 'Order a cake', hint: 'Say “Order now” instead', rows: [['Corner roundness', '8px', 'ok'], ['Space inside', '12px top and bottom, 18px left and right']] },
  menu: { kind: 'Button', text: 'See the menu', hint: 'Feels too round', rows: [['Corner roundness', '18px', 'not one of the site’s sizes, closest is 8px'], ['Space inside', '9px top and bottom, 18px left and right']] },
  cake: { kind: 'Image', text: 'Birthday cake', hint: 'Can we use a real photo?', rows: [['Corner roundness', '8px', 'ok']] },
  fix: { kind: 'Your AI tool', text: '', hint: '', rows: [] },
  nav: { kind: 'Menu', text: 'Cakes, Treats, Our story', hint: 'Add “Contact us” here', rows: [['Text size', '14px', 'ok']] },
  bones: { kind: 'Product', text: 'Peanut butter bones', hint: 'Show how many are in a bag', rows: [['Corner roundness', '8px', 'ok'], ['Text size', '14px', 'ok']] },
  pupcake: { kind: 'Product', text: 'Carrot pupcake', hint: 'Put this one first', rows: [['Corner roundness', '8px', 'ok'], ['Text size', '14px', 'ok']] },
  donut: { kind: 'Product', text: 'Blueberry donut', hint: 'Add a “New” label', rows: [['Corner roundness', '8px', 'ok'], ['Text size', '14px', 'ok']] },
  typo: { kind: 'Highlighted text', text: '', hint: 'Typo, should be “the”', rows: [] },
  compare: { kind: 'Comparing two things', text: '', hint: 'Make these two match', rows: [] },
};
const WAYS: [Pick, string][] = [['title', 'Comment on anything'], ['typo', 'Point out a typo'], ['compare', 'Compare two things'], ['fix', 'Your AI tool fixes them']];

// What the demo plays on its own: where the cursor clicks, and what gets typed.
type Who = 'Toby' | 'Abigail' | 'You';
type Note = { on: Pick; text: string; who: Who };
const SCENES: { who: Who; clicks: Pick[]; ends: Pick; type: string }[] = [
  { who: 'Toby', clicks: ['title'], ends: 'title', type: 'Love this. Can it be bigger?' },
  { who: 'Abigail', clicks: ['typo'], ends: 'typo', type: 'Typo, should be “the”' },
  { who: 'Toby', clicks: ['order', 'menu'], ends: 'compare', type: 'Make these two match' },
];

const PRODUCTS: { id: Pick; name: string; price: string; bg: string; art: React.ReactNode }[] = [
  { id: 'bones', name: 'Peanut butter bones', price: '$12', bg: '#f9dfc0', art: <>
    <g transform="rotate(-18 60 40)"><path d="M34 33a9 9 0 1 0-13 7 9 9 0 1 0 13 7h52a9 9 0 1 0 13-7 9 9 0 1 0-13-7z" fill="#c98544" /><path d="M34 41h52v6H34z" fill="#a9682e" /></g></> },
  { id: 'pupcake', name: 'Carrot pupcake', price: '$6', bg: '#cfe6f7', art: <>
    <path d="M40 42h40l-6 27H46z" fill="#e0703a" /><path d="M62 42h18l-6 27H62z" fill="#bd5626" /><path d="M35 44q-3-12 9-14 2-14 16-14t16 14q12 2 9 14z" fill="#fff6e8" /><path d="M62 16q12 1 14 14 12 2 9 14H66q8-14-4-28z" fill="#ecdcc3" /><circle cx="60" cy="14" r="5" fill="#d8323c" /></> },
  { id: 'donut', name: 'Blueberry donut', price: '$8', bg: '#e6dcf6', art: <>
    <circle cx="60" cy="42" r="27" fill="#c98544" /><path d="M60 17a24 24 0 0 1 24 23q-2 8-8 4t-9 5-10 1-10 0-7-5-4-5a24 24 0 0 1 24-23z" fill="#6a5bd0" /><circle cx="60" cy="41" r="8.500" fill="#e6dcf6" /><path d="M46 29l5 3M71 26l-3 5M76 37l-5 1M55 23l4 1" stroke="#fff" strokeWidth="2.500" strokeLinecap="round" /></> },
];

const ALL: Note[] = SCENES.map(s => ({ on: s.ends, text: s.type, who: s.who }));
const FIXES = ['title', 'typo', 'menu']; // what Crystal changes, in the order of the comments

/** A small working copy of the split view. It plays by itself until someone takes over. Nothing is saved or sent. */
export function Demo() {
  const [pick, setPick] = useState<Pick>('title');
  const [text, setText] = useState('');
  const [comments, setComments] = useState<Note[]>([]);
  const box = useRef<HTMLTextAreaElement>(null);
  const p = PICKS[pick];
  const off = p.rows.filter(r => r[2] && r[2] !== 'ok').length;

  const [playing, setPlaying] = useState(false);
  const [scene, setScene] = useState(0);
  const [fixed, setFixed] = useState(0); // how many of the comments are fixed on the page
  const [typing, setTyping] = useState(false);
  const [picking, setPicking] = useState(false); // Compare was pressed: the page dims until the second thing is clicked
  const [lit, setLit] = useState(false); // Toby's cursor is over the second thing
  const [cursor, setCursor] = useState<{ x: number; y: number; down: boolean } | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const run = useRef(0); // changing this number cancels the script that is running
  const chosen = useRef(false); // someone pressed something, so don't start again by ourselves

  const stop = useCallback(() => { run.current++; setPlaying(false); setTyping(false); setLit(false); setCursor(null); }, []);

  const play = useCallback(async (from = 0) => {
    const id = ++run.current;
    const wait = async (ms: number) => { await new Promise(r => setTimeout(r, ms)); if (run.current !== id) throw new Error('stopped'); };
    const click = async (name: string, arrived?: () => void) => {
      const box = frame.current?.getBoundingClientRect(), r = frame.current?.querySelector(`[data-el="${name}"]`)?.getBoundingClientRect();
      if (!box || !r) return;
      const at = { x: r.left - box.left + r.width * 0.6, y: r.top - box.top + r.height * 0.6 };
      setCursor({ ...at, down: false }); await wait(900);
      if (arrived) { arrived(); await wait(900); }
      setCursor({ ...at, down: true }); await wait(160);
      setCursor({ ...at, down: false });
    };
    setPlaying(true); setTyping(false);
    try {
      for (;;) {
        setPicking(false); setLit(false); setComments(from < SCENES.length ? [] : ALL); setFixed(0); setPick(SCENES[from]?.clicks[0] ?? 'fix'); setText(''); setScene(from);
        await wait(500);
        for (const [n, s] of SCENES.entries()) {
          if (n < from) continue;
          setScene(n);
          for (const [i, el] of s.clicks.entries()) {
            if (i > 0) { await click('compare'); setPicking(true); await wait(700); }
            await click(el, i > 0 ? () => setLit(true) : undefined);
            setPicking(false); setLit(false);
            setPick(i === s.clicks.length - 1 ? s.ends : el); setText('');
            await wait(450);
          }
          setTyping(true);
          for (let n = 1; n <= s.type.length; n++) { setText(s.type.slice(0, n)); await wait(38 + Math.random() * 50); }
          await wait(450);
          setTyping(false);
          await click('post');
          setComments(c => [...c, { on: s.ends, text: s.type, who: s.who }]); setText('');
          await wait(1300);
        }
        // Crystal stands in for the AI tool: reads the comments, then fixes them on the page.
        setScene(SCENES.length); setPick('fix'); setText('');
        await wait(1700);
        for (const [i, el] of FIXES.entries()) {
          await click(el);
          setFixed(i + 1);
          await wait(1000);
        }
        setCursor(null);
        await wait(4200);
        from = 0;
      }
    } catch { /* stopped */ }
  }, []);

  // Play only while the demo is on screen, and never for people who ask for less motion.
  useEffect(() => {
    if (!frame.current || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let seen = false, on = false;
    const sync = () => {
      const should = seen && !document.hidden && !chosen.current;
      if (should && !on) { on = true; play(); } else if (!should && on) { on = false; if (!chosen.current) stop(); }
    };
    const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; sync(); }, { threshold: 0.15 });
    io.observe(frame.current);
    document.addEventListener('visibilitychange', sync);
    return () => { io.disconnect(); document.removeEventListener('visibilitychange', sync); run.current++; };
  }, [play, stop]);

  const takeOver = () => { chosen.current = true; if (playing) stop(); };
  const actor = SCENES[scene]?.who ?? 'Crystal';
  // The panel keeps one height, so a visitor's newest comment may need scrolling to.
  useEffect(() => {
    const panel = frame.current?.querySelector('.d-panel');
    if (panel && !playing && comments.length) panel.scrollTop = panel.scrollHeight;
  }, [comments.length, playing]);

  const shown = playing ? scene : pick === 'fix' ? 3 : pick === 'compare' ? 2 : pick === 'typo' ? 1 : 0;
  const jump = (i: number) => {
    chosen.current = true;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { stop(); choose(WAYS[i][0]); if (i === SCENES.length) { setComments(ALL); setFixed(ALL.length); } } else play(i);
  };

  const choose = (next: Pick) => { setPicking(false); setPick(next); setText(PICKS[next].hint); setFixed(0); };
  const click = (el: Pick) => (e: React.MouseEvent) => {
    const pair = (pick === 'order' && el === 'menu') || (pick === 'menu' && el === 'order');
    choose((picking || e.shiftKey) && pair ? 'compare' : el);
  };
  const mark = (el: Pick) => {
    const on = pick === el || (pick === 'compare' && (el === 'order' || el === 'menu'));
    return { 'data-on': on ? (pick === 'compare' && el === 'menu' ? 'b' : 'a') : undefined, 'aria-pressed': on };
  };
  const other = pick === 'order' ? 'menu' : 'order';
  // The Compare button beside a selected button, and what it says once pressed.
  const compare = (el: Pick) => pick !== el ? null : (
    <span className="d-act">
      {picking ? <><span>Now click “{PICKS[other].text}”</span><button type="button" className="quiet" onClick={() => setPicking(false)}>Cancel</button></>
        : <button type="button" data-el="compare" onClick={() => { setPicking(true); frame.current?.querySelector<HTMLElement>(`[data-el="${other}"]`)?.focus({ preventScroll: true }); }}>⇄ Compare</button>}
    </span>
  );
  const pins = (el: Pick) => comments.map((c, i) => {
    const letter = c.on === 'compare' ? (el === 'order' ? 'A' : el === 'menu' ? 'B' : '') : '';
    return c.on === el || letter ? <span className={`d-pin${i < fixed ? ' done' : ''}`} key={i}>{i < fixed ? '✓' : `${i + 1}${letter}`}</span> : null;
  });

  return (
    <div className="demo">
      <div className="d-ways">
        <p>{WAYS[shown][1]}</p>
        <div className="d-dots" role="group" aria-label="Examples">
          {WAYS.map(([id, label], i) => <button type="button" key={id} aria-label={label} title={label} aria-pressed={shown === i} onClick={() => jump(i)} />)}
        </div>
        <button type="button" className="d-play" aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause' : 'Play'} onClick={() => { if (playing) takeOver(); else jump(shown); }}>
          <svg viewBox="0 0 28 28" aria-hidden="true">{playing ? <path d="M10 9h3v10h-3zM15 9h3v10h-3z" /> : <path d="M11 8.500l8.500 5.500-8.500 5.500z" />}</svg>
        </button>
      </div>
      <div className={`d-window${playing ? ' is-playing' : ''}`} ref={frame} onPointerDownCapture={takeOver} onKeyDownCapture={e => { if (e.key !== 'Tab' && e.key !== 'Shift') takeOver(); }}>
        <div className="d-bar" aria-hidden="true"><i /><i /><i /><span>good-dog-bakery.vercel.app</span></div>
        <div className={`d-site${picking ? ' dimming' : ''}`}>
          <div className="d-nav">
            <b>Good Dog Bakery</b>
            <button type="button" className="d-links" data-el="nav" {...mark('nav')} onClick={click('nav')}><span>Cakes</span><span>Treats</span><span>Our story</span>{pins('nav')}</button>
            <span className="d-cart">Cart (2)</span>
          </div>
          <div className="d-hero">
            <div className="d-copy">
              <button type="button" className={`d-title${fixed > 0 ? ' fixed' : ''}`} data-el="title" {...mark('title')} onClick={click('title')}>Birthday cakes for good dogs{pins('title')}</button>
              <p>Baked every morning with <button type="button" className="d-typo" data-el="typo" {...mark('typo')} onClick={click('typo')}>{fixed > 1 ? 'the' : 'teh'}{pins('typo')}</button> smoothest peanut butter in town.</p>
              <div className="d-actions">
                <span className="d-spot"><button type="button" className="d-order" data-el="order" {...mark('order')} onClick={click('order')}>Order a cake{pins('order')}</button>{compare('order')}</span>
                <span className="d-spot" data-lit={lit || undefined}><button type="button" className={`d-menu${fixed > 2 ? ' fixed' : ''}`} data-el="menu" {...mark('menu')} onClick={click('menu')}>See the menu{pins('menu')}</button>{compare('menu')}</span>
              </div>
            </div>
            <button type="button" className="d-cake" {...mark('cake')} onClick={click('cake')} aria-label="Picture of a birthday cake">
              <svg viewBox="40 14 250 256" aria-hidden="true">
              
              
              <ellipse cx="166" cy="246" rx="118" ry="15" fill="#d99a1c" />
              <path d="M58 232h204l-14 14H72z" fill="#fff" /><path d="M160 232h102l-14 14h-88z" fill="#e4e8f0" />
              <path d="M78 148h164v84H78z" fill="#b8723c" /><path d="M192 148h50v84h-50z" fill="#995a2b" />
              <path d="M78 184h164v12H78z" fill="#ffe9c7" /><path d="M192 184h50v12h-50z" fill="#ecd0a4" />
              <path d="M70 140q0-14 14-14h152q14 0 14 14v14q0 10-10 10t-10-10q0-7-8-7t-8 7v16q0 11-11 11t-11-11v-12q0-8-8-8t-8 8v4q0 10-10 10t-10-10v-6q0-8-9-8t-9 8v20q0 11-11 11t-11-11v-22q0-7-8-7t-8 7v6q0 9-9 9t-9-9z" fill="#fff6e8" />
              <path d="M122 126q-13-15 0-21 9-3 12 5h52q3-8 12-5 13 6 0 21z" fill="#f7a94a" /><path d="M160 110h26q3-8 12-5 13 6 0 21h-38z" fill="#e58e2c" />
              <path d="M155 58h11v52h-11z" fill="#2f6fed" /><path d="M161 58h5v52h-5z" fill="#1d4fb8" />
              <path d="M160 24q15 18 0 32-15-14 0-32z" fill="#ff6b3d" /><path d="M160 38q7 9 0 17-7-8 0-17z" fill="#fff2b0" />
            </svg>
              {pins('cake')}
            </button>
          </div>
          <div className="d-shop">
            <p>Best sellers</p>
            <div>
              {PRODUCTS.map(x => (
                <button type="button" key={x.id} {...mark(x.id)} onClick={click(x.id)}>
                  <svg viewBox="0 0 120 80" style={{ background: x.bg }} aria-hidden="true">{x.art}</svg>
                  <span>{x.name}</span><b>{x.price}</b>{pins(x.id)}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="d-panel">
          <p className="d-kind"><b>{picking ? 'Compare with…' : p.kind}</b> {picking ? '' : p.text}</p>
          {pick === 'typo' && <blockquote>…every morning with <mark>teh</mark> smoothest peanut butter…</blockquote>}
          {pick === 'compare' && (
            <table>
              <thead><tr><th>2 different</th><th><i>A</i></th><th><i>B</i></th></tr></thead>
              <tbody>
                <tr><td>Corner roundness</td><td>8px</td><td className="off">18px</td></tr>
                <tr><td>Space inside</td><td>12px</td><td>9px</td></tr>
              </tbody>
            </table>
          )}
          {pick === 'fix' ? (
            <div className="d-fixer">
              <img src="/crystal.webp" width="72" height="72" alt="" />
              <p><b>{fixed === 0 ? 'Reading 3 comments…' : fixed < ALL.length ? `Fixing ${fixed + 1} of 3…` : 'All 3 fixed!'}</b>Crystal plays your AI tool here. In real life, you paste the comments into the one you use.</p>
            </div>
          ) : <>
          <textarea ref={box} aria-label="Demo comment" className={typing ? 'typing' : ''} placeholder="Say what should change" value={typing ? `${text}|` : text} onChange={e => setText(e.target.value)} />
          <button type="button" className="d-post" data-el="post" onClick={() => { if (!text.trim()) { box.current?.focus(); return; } setComments(c => [...c, { on: pick, text: text.trim(), who: 'You' }]); setText(''); }}>Comment</button>
          </>}
          {p.rows.length > 0 && (
            <details className="d-more" key={pick}>
              <summary>Style details <span className={off ? 'off' : ''}>{off ? `${off} look${off === 1 ? 's' : ''} off` : ''}</span></summary>
              <table><tbody>{p.rows.map(([k, v, note]) => (
                <tr key={k}><td>{k}</td><td className={note && note !== 'ok' ? 'off' : note}>{v}{note && note !== 'ok' && <small>⚠ {note}</small>}</td></tr>
              ))}</tbody></table>
            </details>
          )}
          <div className="d-list" aria-live={playing ? 'off' : 'polite'}>
            {comments.length === 0 ? <p>Your comments show up here. This is a demo, so nothing is saved.</p>
              : comments.map((c, i) => <button type="button" key={i} onClick={() => { setPicking(false); setPick(c.on); }}>{c.who === 'You' ? <span className="d-face">You</span> : <img className="d-face" src={`/${c.who.toLowerCase()}.webp`} width="34" height="34" alt="" />}<span>{c.who !== 'You' && <b>{c.who}</b>}{c.text}</span><span className={`d-num${i < fixed ? ' done' : ''}`}>{i < fixed ? '✓' : i + 1}</span></button>)}
          </div>
        </div>
        {cursor && (
          <div className={`d-cursor ${actor.toLowerCase()}${cursor.down ? ' down' : ''}`} style={{ transform: `translate(${cursor.x}px, ${cursor.y}px)` }} aria-hidden="true">
            <svg width="26" height="30" viewBox="0 0 26 30"><path d="M3 2l19 15-9 1.4L8.500 27z" stroke="#fff" strokeWidth="2.500" strokeLinejoin="round" /></svg>
            <span>{actor}</span>
          </div>
        )}
      </div>
      <p className="d-foot">Go ahead, click anything in the bakery’s site to take over.</p>
    </div>
  );
}
