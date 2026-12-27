'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function Home() {
  const router = useRouter();
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function start(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'Could not start a project');
      if (data.comment_url) window.location.assign(data.comment_url);
      else router.push(`/p/${data.project.share_key}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <main>
      <h1>Crystal Clear</h1>
      <p>Leave comments right on a live website. Click anything to say what should change, fix a typo, or compare two things. Everyone with the link sees the same comments, and you can hand them straight to your AI coding tool.</p>
      <form className="card" onSubmit={start}>
        <h2>Paste your prototype link</h2>
        <div className="row">
          <input
            type="text"
            inputMode="url"
            autoFocus
            placeholder="my-prototype.vercel.app"
            value={url}
            onChange={e => setUrl(e.target.value)}
            aria-label="Prototype link"
            required
          />
          <button disabled={busy || !url.trim()}>{busy ? 'Opening…' : 'Start commenting'}</button>
        </div>
        {error && <p style={{ color: 'var(--warn)', marginTop: 10, marginBottom: 0 }}>{error}</p>}
        <p className="small" style={{ marginTop: 12, marginBottom: 0 }}>Your prototype opens ready for comments. No sign-up, nothing to install.</p>
      </form>
      <p className="small" style={{ marginTop: 20 }}>Want to try it first? Open the <a href="/demo.html">demo page</a>.</p>
    </main>
  );
}
