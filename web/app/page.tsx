'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function Home() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'Could not create project');
      router.push(`/p/${data.project.share_key}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <main>
      <h1>Crystal Clear</h1>
      <p>Comment on a live prototype with the real values: color, radius, spacing and type, each checked against the site&apos;s design tokens. Everyone with the project link sees the same notes, and so can your coding agent.</p>
      <form className="card" onSubmit={create}>
        <h2>New project</h2>
        <div className="row">
          <input type="text" placeholder="e.g. Checkout redesign prototype" value={name} onChange={e => setName(e.target.value)} maxLength={120} required />
          <button disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create project'}</button>
        </div>
        {error && <p style={{ color: 'var(--warn)', marginTop: 10 }}>{error}</p>}
        <p className="small" style={{ marginTop: 12 }}>No sign-up yet: the project link is the key. Anyone you share it with can view and add notes.</p>
      </form>
      <p className="small" style={{ marginTop: 20 }}>Want to try it first? Open the <a href="/demo.html">demo page</a>.</p>
    </main>
  );
}
