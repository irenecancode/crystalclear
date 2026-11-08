import { db, listNotes, noteById, projectByKey } from '@/lib/db';
import { authorOf, body, err, json, kind, preflight, str } from '@/lib/http';

type Ctx = { params: Promise<{ key: string }> };
export const OPTIONS = preflight;

// GET /api/p/:key/notes?page=<origin+pathname>  -> { notes }
export async function GET(req: Request, { params }: Ctx) {
  const project = await projectByKey((await params).key);
  if (!project) return err('project not found', 404);
  const page = new URL(req.url).searchParams.get('page');
  const notes = await listNotes(project.id, { page, authorId: authorOf(req) });
  return json({ project: { name: project.name }, notes });
}

// POST /api/p/:key/notes  -> { note }
export async function POST(req: Request, { params }: Ctx) {
  const project = await projectByKey((await params).key);
  if (!project) return err('project not found', 404);
  const authorId = authorOf(req);
  if (!authorId) return err('missing X-CC-Author header');
  const b = await body(req);
  if (!b) return err('invalid JSON body');

  const pageUrl = str(b.page_url, 2000);
  const selector = str(b.selector, 1000);
  const authorName = str(b.author_name, 60);
  if (!/^https?:\/\//.test(pageUrl)) return err('page_url must be an http(s) URL');
  if (!selector) return err('selector is required');
  if (!authorName) return err('author_name is required');
  const spec = Array.isArray(b.spec) ? b.spec.filter(s => typeof s === 'string').slice(0, 60).map(s => s.slice(0, 500)) : [];
  const offCount = Number.isInteger(b.off_count) ? Math.max(0, Math.min(99, b.off_count as number)) : 0;

  const [row] = await db()`
    insert into notes (project_id, page_url, selector, element_text, body, spec, off_count, viewport, author_id, author_name, author_kind)
    values (${project.id}, ${pageUrl}, ${selector}, ${str(b.element_text, 200) || null}, ${str(b.body, 4000)},
            ${spec}, ${offCount}, ${str(b.viewport, 20) || null}, ${authorId}, ${authorName}, ${kind(b.author_kind)})
    returning id`;
  return json({ note: await noteById(project.id, row.id, authorId) }, 201);
}
