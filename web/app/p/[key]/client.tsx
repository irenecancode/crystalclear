'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * A small loader bookmarklet: sets the project config and pulls the latest /cc.js
 * from this app, so the overlay updates without re-installing the bookmark.
 * React blocks `javascript:` hrefs in JSX, so the href is set on the DOM node directly.
 */
export function Bookmarklet({ origin, shareKey, label }: { origin: string; shareKey: string; label: string }) {
  const ref = useRef<HTMLAnchorElement>(null);
  const [clicked, setClicked] = useState(false);
  useEffect(() => {
    const cfg = JSON.stringify({ api: origin, key: shareKey });
    const code = `(()=>{window.__CRYSTALCLEAR_CONFIG=${cfg};if(window.__crystalclear){window.__crystalclear.toggle();return}` +
      `const s=document.createElement('script');s.src=${JSON.stringify(origin + '/cc.js')}+'?v='+Date.now();` +
      `s.onerror=()=>alert('Crystal Clear could not load. This site may block outside scripts.');document.head.appendChild(s)})()`;
    ref.current?.setAttribute('href', 'javascript:' + encodeURIComponent(code));
  }, [origin, shareKey]);
  return (
    <>
      <a ref={ref} className="btn bookmarklet" title="Drag me to your bookmarks bar" onClick={e => { e.preventDefault(); setClicked(true); }}>
        {label}
      </a>
      <div role="status">
        {clicked && <p className="small" style={{ color: 'var(--warn)', margin: '8px 0 0' }}>Clicking it here does nothing. Hold the button down and drag it up onto your bookmarks bar.</p>}
      </div>
    </>
  );
}

export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  return (
    <button
      className="secondary"
      type="button"
      onClick={async () => {
        try { await navigator.clipboard.writeText(value); setState('copied'); } catch { setState('failed'); }
        setTimeout(() => setState('idle'), 1500);
      }}
    >
      {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : label}
    </button>
  );
}

export function CopyField({ value, label }: { value: string; label: string }) {
  return (
    <div className="copybox">
      <input type="text" readOnly value={value} aria-label={label} onFocus={e => e.currentTarget.select()} />
      <CopyButton value={value} />
    </div>
  );
}

/** Opening a prototype can take a few seconds, so say that something is happening. */
export function OpenButton({ href }: { href: string }) {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const reset = () => setBusy(false); // coming back with the browser's Back button
    addEventListener('pageshow', reset);
    return () => removeEventListener('pageshow', reset);
  }, []);
  return (
    <a className="btn" href={href} aria-busy={busy} onClick={e => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) setBusy(true); }}>
      {busy ? 'Opening your prototype…' : 'Open and comment'}
    </a>
  );
}
