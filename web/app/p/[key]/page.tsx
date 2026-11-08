import { notFound } from 'next/navigation';
import { headers } from 'next/headers';
import { listNotes, projectByKey } from '@/lib/db';
import { Bookmarklet, CopyField } from './client';

export const dynamic = 'force-dynamic';

type Note = Awaited<ReturnType<typeof listNotes>>[number];
type Reply = { id: string; body: string; author_name: string; author_kind: string; created_at: string };

const ago = (d: string | Date) => {
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(d).toLocaleDateString();
};

export default async function ProjectPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const project = await projectByKey(key);
  if (!project) notFound();

  const h = await headers();
  const origin = `${h.get('x-forwarded-proto') ?? 'http'}://${h.get('x-forwarded-host') ?? h.get('host')}`;
  const notes = await listNotes(project.id);
  const byPage = new Map<string, Note[]>();
  for (const n of notes) byPage.set(n.page_url, [...(byPage.get(n.page_url) ?? []), n]);
  const open = notes.filter(n => n.status === 'open').length;

  return (
    <main>
      <p className="small"><a href="/">Crystal Clear</a></p>
      <h1>{project.name}</h1>
      <p>{open} open · {notes.length - open} resolved · {byPage.size} page{byPage.size === 1 ? '' : 's'}</p>

      <section className="card">
        <h2>Add the overlay</h2>
        <div className="row">
          <Bookmarklet origin={origin} shareKey={project.share_key} label={`◎ ${project.name}`} />
        </div>
        <p className="small" style={{ marginTop: 12 }}>
          Drag the pink button to your bookmarks bar, open your prototype, and click it. Notes left with it show up here and for everyone with this link.
          Try it on the <a href="/demo.html">demo page</a> first.
        </p>
        <p className="small" style={{ marginBottom: 0 }}>Share this page with collaborators:</p>
        <CopyField value={`${origin}/p/${project.share_key}`} />
      </section>

      <section className="card">
        <h2>Notes</h2>
        {!notes.length && <div className="empty">No notes yet. Open your prototype with the bookmark, click an element, and add one.</div>}
        {[...byPage].map(([page, list]) => (
          <div className="page" key={page}>
            <h3><a href={page} target="_blank" rel="noreferrer">{page}</a></h3>
            {list.map((n, i) => (
              <div className={`note ${n.status}`} key={n.id}>
                <span className="n">{i + 1}</span>
                <div className="body">
                  <div>{n.body || <span className="muted">(no comment)</span>}</div>
                  <div className="meta">
                    {n.author_name} {n.author_kind === 'agent' && <span className="badge agent">agent</span>} · {ago(n.created_at)}
                    {n.status === 'resolved' && ' · resolved'}
                    {n.off_count > 0 && <span style={{ color: 'var(--warn)' }}> · ⚠ {n.off_count} off-token</span>}
                  </div>
                  <div className="sel">{n.selector}</div>
                  {n.spec.length > 0 && (
                    <details>
                      <summary className="meta" style={{ cursor: 'pointer', marginTop: 4 }}>Measured spec</summary>
                      <ul className="spec">
                        {(n.spec as string[]).map((s, j) => <li key={j} className={s.includes('⚠') ? 'off' : s.includes('✓') ? 'ok' : ''}>{s}</li>)}
                      </ul>
                    </details>
                  )}
                  {(n.replies as Reply[]).map(r => (
                    <div className="reply" key={r.id}>
                      <div>{r.body}</div>
                      <div className="meta">{r.author_name} {r.author_kind === 'agent' && <span className="badge agent">agent</span>} · {ago(r.created_at)}</div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ))}
      </section>
    </main>
  );
}
