import { db, noteById, projectByKey } from '@/lib/db';
import { authorOf, body, err, json, kind, preflight, str } from '@/lib/http';

type Ctx = { params: Promise<{ key: string; id: string }> };
export const OPTIONS = preflight;

// POST { body, author_name, author_kind? } -> { note } (with the updated thread)
export async function POST(req: Request, { params }: Ctx) {
  const { key, id } = await params;
  const project = await projectByKey(key);
  if (!project) return err('project not found', 404);
  const authorId = authorOf(req);
  if (!authorId) return err('missing X-CC-Author header');
  const note = await noteById(project.id, id, authorId);
  if (!note) return err('note not found', 404);
  const b = await body(req);
  const text = str(b?.body, 4000);
  const authorName = str(b?.author_name, 60);
  if (!text) return err('body is required');
  if (!authorName) return err('author_name is required');
  await db()`
    insert into replies (note_id, body, author_id, author_name, author_kind)
    values (${note.id}, ${text}, ${authorId}, ${authorName}, ${kind(b?.author_kind)})`;
  await db()`update notes set updated_at = now() where id = ${note.id}`;
  return json({ note: await noteById(project.id, note.id, authorId) }, 201);
}
