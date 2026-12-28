import { cleanMark } from '@/lib/mark';
import { mentionsIn } from '@/lib/mentions';
import { db, listNotes, listPeople, listTags, noteById, commentedPages, projectByKey } from '@/lib/db';
import { authorOf, body, err, json, kind, preflight, str, viewOnly } from '@/lib/http';

type Ctx = { params: Promise<{ key: string }> };
export const OPTIONS = preflight;

// GET /api/p/:key/notes?page=<origin+pathname>  -> { notes, pages, people, tags }  (tags: where someone tagged the caller; pages: open and done comment counts; people: who has written, both for the whole project)
export async function GET(req: Request, { params }: Ctx) {
  const project = await projectByKey((await params).key);
  if (!project) return err('project not found', 404);
  const page = new URL(req.url).searchParams.get('page');
  const [notes, pages, people] = await Promise.all([listNotes(project.id, { page, authorId: authorOf(req) }), commentedPages(project.id), listPeople(project.id, authorOf(req))]);
  const me = people.find(p => p.me)?.person;
  const tags = me ? await listTags(project.id, authorOf(req), me) : [];
  return json({ tags, project: { name: project.name, can_comment: project.can_comment, view_key: project.view_key }, notes, pages, people });
}

// POST /api/p/:key/notes  -> { note }
export async function POST(req: Request, { params }: Ctx) {
  const project = await projectByKey((await params).key);
  if (!project) return err('project not found', 404);
  if (!project.can_comment) return viewOnly();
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

  const c = b.compare as Record<string, unknown> | null | undefined;
  const compare = c && typeof c === 'object' && str(c.selector, 1000) ? { selector: str(c.selector, 1000), element_text: str(c.element_text, 200) || null } : null;

  // Not trimmed: the spaces around the words help find them again.
  const q = b.quote as Record<string, unknown> | null | undefined;
  const part = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
  const quote = q && typeof q === 'object' && part(q.text, 500).trim() ? { text: part(q.text, 500), before: part(q.before, 60), after: part(q.after, 60) } : null;

  const mark = cleanMark(b.mark);
  if (b.mark && !mark) return err('that drawing or sticker is not valid');

  const text = str(b.body, 4000);
  const mentions = text.includes('@') ? mentionsIn(text, await listPeople(project.id, authorId)) : [];

  const sql = db();
  const [row] = await sql`
    insert into notes (project_id, page_url, selector, element_text, compare, quote, mark, mentions, body, spec, off_count, viewport, author_id, author_name, author_kind)
    values (${project.id}, ${pageUrl}, ${selector}, ${str(b.element_text, 200) || null}, ${compare ? sql.json(compare) : null}, ${quote ? sql.json(quote) : null}, ${mark ? sql.json(mark) : null}, ${sql.json(mentions)}, ${text},
            ${spec}, ${offCount}, ${str(b.viewport, 20) || null}, ${authorId}, ${authorName}, ${kind(b.author_kind)})
    returning id`;
  return json({ note: await noteById(project.id, row.id, authorId) }, 201);
}
