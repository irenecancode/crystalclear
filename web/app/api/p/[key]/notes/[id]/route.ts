import { cleanMark, isSticker } from '@/lib/mark';
import { mentionsIn } from '@/lib/mentions';
import { db, listPeople, noteById, projectByKey } from '@/lib/db';
import { authorOf, body, err, json, preflight, str, viewOnly } from '@/lib/http';

type Ctx = { params: Promise<{ key: string; id: string }> };
export const OPTIONS = preflight;

async function load(req: Request, ctx: Ctx) {
  const { key, id } = await ctx.params;
  const project = await projectByKey(key);
  if (!project) return { error: err('project not found', 404) };
  if (!project.can_comment && req.method !== 'GET') return { error: viewOnly() };
  const note = await noteById(project.id, id, authorOf(req));
  if (!note) return { error: err('note not found', 404) };
  return { project, note };
}

export async function GET(req: Request, ctx: Ctx) {
  const r = await load(req, ctx);
  return r.error ?? json({ note: r.note });
}

// PATCH { status?: 'open'|'resolved', body?: string, mark?, selector?, element_text? }  (the last three move a sticker)
// Anyone on the project can resolve/reopen; only the author can edit the text.
export async function PATCH(req: Request, ctx: Ctx) {
  const r = await load(req, ctx);
  if (r.error) return r.error;
  const b = await body(req);
  if (!b) return err('invalid JSON body');
  const status = b.status === 'open' || b.status === 'resolved' ? b.status : null;
  const text = typeof b.body === 'string' ? str(b.body, 4000) : null;
  if (text !== null && !r.note.mine) return err('only the author can edit a note', 403);
  const mark = b.mark === undefined ? null : cleanMark(b.mark);
  if (b.mark !== undefined) {
    if (!r.note.mine) return err('only the author can move a sticker', 403);
    if (!mark || !isSticker({ mark }) || !isSticker(r.note as { mark?: unknown })) return err('not a sticker');
  }
  const selector = mark ? str(b.selector, 1000) : '';
  if (!status && !mark && text === null) return err('nothing to update');
  const mentions = text === null ? null : text.includes('@') ? mentionsIn(text, await listPeople(r.project.id, authorOf(req))) : [];
  const sql = db();
  await sql`
    update notes set
      mark = coalesce(${mark ? sql.json(mark) : null}, mark),
      selector = coalesce(${selector || null}, selector),
      element_text = case when ${!!selector} then ${str(b.element_text, 200) || null} else element_text end,
      status = coalesce(${status}, status),
      body = coalesce(${text}, body),
      mentions = coalesce(${mentions ? sql.json(mentions) : null}, mentions),
      updated_at = now()
    where id = ${r.note.id}`;
  return json({ note: await noteById(r.project.id, r.note.id, authorOf(req)) });
}

// DELETE — author only.
export async function DELETE(req: Request, ctx: Ctx) {
  const r = await load(req, ctx);
  if (r.error) return r.error;
  if (!r.note.mine) return err('only the author can delete a note', 403);
  await db()`delete from notes where id = ${r.note.id}`;
  return json({ ok: true });
}
