import { Logo } from '../../logo';
import { notFound } from 'next/navigation';
import { headers } from 'next/headers';
import { listNotes, projectByKey } from '@/lib/db';
import { drawnAs, isSticker } from '@/lib/mark';
import { canView, viewUrl } from '@/lib/view';
import { Bookmarklet, CopyButton, CopyField, OpenButton } from './client';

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
  const notes = (await listNotes(project.id)).filter(n => !isSticker(n)); // stickers only make sense on the page itself
  const byPage = new Map<string, Note[]>();
  for (const n of notes) byPage.set(n.page_url, [...(byPage.get(n.page_url) ?? []), n]);
  const open = notes.filter(n => n.status === 'open').length;

  const snippet = `<script src="${origin}/embed.js" async></script>`;
  const easyUrl = canView(project.site_url) ? viewUrl(key) : '';
  // Open a page's notes in the viewer when we can, so the pins are visible.
  const pageLink = (page: string) => {
    try {
      const u = new URL(page);
      if (easyUrl && u.origin === new URL(project.site_url!).origin) return viewUrl(key, u.pathname);
    } catch { /* fall through to the plain address */ }
    return page;
  };
  let commentUrl = '';
  if (project.site_url) {
    const u = new URL(project.site_url);
    u.searchParams.set('cc', key);
    commentUrl = u.toString();
  }
  // The project key is left out on purpose: this ends up in the prototype's repo.
  const prompt = `Add the Crystal Clear commenting script to this project so it loads on every page:

${snippet}

- Put it in the shared HTML shell: index.html for Vite or plain HTML, or inside <body> in the root layout for Next.js (app/layout.tsx).
- Add it exactly once, and keep it as a plain script tag (not type="module").
- If the project sets a Content-Security-Policy, allow ${origin} in script-src and connect-src.
- Don't change anything else.

It does nothing for regular visitors. It only loads when the page is opened with a ?cc= link.`;

  return (
    <main>
      <p><a href="/" style={{ color: 'var(--ink)', textDecoration: 'none' }}><Logo size={48} /></a></p>
      <h1>{project.name}</h1>
      <p>
        {project.site_url && <><a href={project.site_url} target="_blank" rel="noreferrer">{project.site_url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</a> · </>}
        {open} open · {notes.length - open} done · {byPage.size} page{byPage.size === 1 ? '' : 's'}
      </p>

      {!project.can_comment && <p>This link is for viewing only.{easyUrl && <> <a href={easyUrl}>Open the prototype with its comments</a></>}</p>}

      {project.can_comment && easyUrl && (
        <section className="card">
          <h2>Share to comment</h2>
          <p>Anyone who opens this link can click anything and leave a comment. Nothing to install, no sign-up.</p>
          <CopyField label="Comment link" value={easyUrl} />
          <CopyField label="View-only link" value={viewUrl(project.view_key)} />
          <p style={{ margin: '12px 0 0' }}><OpenButton href={easyUrl} /></p>
        </section>
      )}

      {project.can_comment && commentUrl && (
        <details className="card" open={!easyUrl}>
          <summary>{easyUrl ? 'Needs a login, or looks broken? Add one line to your site' : 'Add one line to your site'}</summary>
          <ol className="steps" style={{ marginTop: 12 }}>
            <li>
              Add this line to your prototype, or let your coding agent do it
              <CopyField label="Install line" value={snippet} />
              <div style={{ marginTop: 8 }}><CopyButton value={prompt} label="Copy prompt for your coding agent" /></div>
            </li>
            <li>Redeploy your prototype</li>
            <li>
              Share this link. Regular visitors won&apos;t see any comments
              <CopyField label="Comment link on your own site" value={commentUrl} />
            </li>
          </ol>
        </details>
      )}

      {project.can_comment && <details className="card" open={!commentUrl}>
        <summary>Can&apos;t edit the site? Use a bookmark instead</summary>
        <p style={{ marginTop: 12 }}>This works on most sites without changing them, but each person has to add the bookmark in their own browser.</p>
        <ol className="steps">
          <li>Show your bookmarks bar, the strip under the address bar. In Chrome, press <code>⌘ Shift B</code> (<code>Ctrl Shift B</code> on Windows)</li>
          <li>
            Drag this button up onto that bar
            <div style={{ marginTop: 8 }}><Bookmarklet origin={origin} shareKey={key} label={`◎ ${project.name}`} /></div>
          </li>
          <li>Open your prototype and click the new bookmark</li>
        </ol>
        <p className="small" style={{ marginBottom: 0 }}>Collaborators can get the button from this page:</p>
        <CopyField label="Project page link" value={`${origin}/p/${key}`} />
      </details>}

      <section className="card">
        <h2>Comments</h2>
        {!notes.length && <div className="empty">No comments yet. {project.can_comment && 'Open the link above, then click anything to add one.'}</div>}
        {[...byPage].map(([page, list]) => (
          <div className="page" key={page}>
            <h3><a href={pageLink(page)} target="_blank" rel="noreferrer">{page}</a></h3>
            {list.map((n, i) => (
              <div className={`note ${n.status}`} key={n.id}>
                <span className="n">{i + 1}</span>
                <div className="body">
                  {n.quote && <div className="muted">{n.quote.before}<mark>{n.quote.text}</mark>{n.quote.after}</div>}
                  <div>{n.body || <span className="muted">{n.mark ? '(a drawing)' : '(no comment)'}</span>}</div>
                  <div className="meta">
                    {n.author_name} {n.author_kind === 'agent' && <span className="badge agent">AI</span>} · {ago(n.created_at)}
                    {n.mark && ` · drew: ${drawnAs(n.mark)}`}
                    {n.status === 'resolved' && ' · done'}
                    {n.off_count > 0 && <span style={{ color: 'var(--warn)' }}> · {n.off_count} {n.off_count === 1 ? 'value doesn’t' : 'values don’t'} match the site&apos;s styles</span>}
                  </div>
                                    {n.spec.length > 0 && (
                    <details>
                      <summary className="meta" style={{ cursor: 'pointer', marginTop: 4 }}>Code details</summary>
                      <div className="sel">{n.compare ? <>A: {n.selector}<br />B: {n.compare.selector}</> : n.selector}</div>
                      <ul className="spec">
                        {(n.spec as string[]).map((s, j) => <li key={j} className={s.includes('⚠') ? 'off' : s.includes('✓') ? 'ok' : ''}>{s}</li>)}
                      </ul>
                    </details>
                  )}
                  {(n.replies as Reply[]).map(r => (
                    <div className="reply" key={r.id}>
                      <div>{r.body}</div>
                      <div className="meta">{r.author_name} {r.author_kind === 'agent' && <span className="badge agent">AI</span>} · {ago(r.created_at)}</div>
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
