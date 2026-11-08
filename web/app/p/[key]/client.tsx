'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * A small loader bookmarklet: sets the project config and pulls the latest /cc.js
 * from this app, so the overlay updates without re-installing the bookmark.
 * React blocks `javascript:` hrefs in JSX, so the href is set on the DOM node directly.
 */
export function Bookmarklet({ origin, shareKey, label }: { origin: string; shareKey: string; label: string }) {
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    const cfg = JSON.stringify({ api: origin, key: shareKey });
    const code = `(()=>{window.__CRYSTALCLEAR_CONFIG=${cfg};if(window.__crystalclear){window.__crystalclear.toggle();return}` +
      `const s=document.createElement('script');s.src=${JSON.stringify(origin + '/cc.js')}+'?v='+Date.now();` +
      `s.onerror=()=>alert('Crystal Clear could not load. This site may block outside scripts.');document.head.appendChild(s)})()`;
    ref.current?.setAttribute('href', 'javascript:' + encodeURIComponent(code));
  }, [origin, shareKey]);
  return (
    <a ref={ref} className="btn bookmarklet" title="Drag me to your bookmarks bar" onClick={e => { if (!e.metaKey) e.preventDefault(); }}>
      {label}
    </a>
  );
}

export function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copybox">
      <input type="text" readOnly value={value} onFocus={e => e.currentTarget.select()} />
      <button className="secondary" type="button" onClick={async () => { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}
