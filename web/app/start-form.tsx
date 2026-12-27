'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export function StartForm({ id }: { id: string }) {
  const router = useRouter();
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function open(body: { url: string } | { example: true }) {
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
      if (data.comment_url) window.location.assign(data.comment_url);
      else router.push(`/p/${data.project.share_key}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <form className="start" onSubmit={e => { e.preventDefault(); open({ url }); }}>
      <label htmlFor={id} className="sr-only">Link to your prototype</label>
      <div className="start-row">
        <input id={id} type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="Paste your prototype link" value={url} onChange={e => setUrl(e.target.value)} required />
        <button disabled={busy}>{busy ? 'Opening…' : 'Open'}</button>
      </div>
      <button type="button" className="try" disabled={busy} onClick={() => open({ example: true })}>No link yet? Try our example</button>
      <p role="status" className={error ? 'start-error' : ''}>{error || 'No sign-up, nothing to install.'}</p>
    </form>
  );
}
