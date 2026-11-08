import { db, noteById, projectByKey } from '@/lib/db';
import { authorOf, body, err, json, preflight, str } from '@/lib/http';

type Ctx = { params: Promise<{ key: string; id: string }> };
export const OPTIONS = preflight;

async function load(req: Request, ctx: Ctx) {
  const { key, id } = await ctx.params;
  const project = await projectByKey(key);
  if (!project) return { error: err('project not found', 404) };
  const note = await noteById(project.id, id, authorOf(req));
  if (!note) return { error: err('note not found', 404) };
  return { project, note };
}

export async function GET(req: Request, ctx: Ctx) {
  const r = await load(req, ctx);
  return r.error ?? json({ note: r.note });
}

// PATCH { status?: 'open'|'resolved', body?: string }
// Anyone on the project can resolve/reopen; only the author can edit the text.
export async function PATCH(req: Request, ctx: Ctx) {
  const r = await load(req, ctx);
  if (r.error) return r.error;
  const b = await body(req);
  if (!b) return err('invalid JSON body');
  const status = b.status === 'open' || b.status === 'resolved' ? b.status : null;
  const text = typeof b.body === 'string' ? str(b.body, 4000) : null;
  if (text !== null && !r.note.mine) return err('only the author can edit a note', 403);
  if (!status && text === null) return err('nothing to update');
  await db()`
    update notes set
      status = coalesce(${status}, status),
      body = coalesce(${text}, body),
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
