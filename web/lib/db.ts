import postgres from 'postgres';
import type { Person } from './mentions';

const g = globalThis as unknown as { __ccSql?: postgres.Sql };

/** Lazily-created shared connection pool (survives dev hot reloads). */
export function db() {
  if (!g.__ccSql) {
    // DATABASE_URL (Neon / local) or POSTGRES_URL (Supabase via the Vercel integration).
    const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (!url) throw new Error('DATABASE_URL is not set');
    // prepare:false keeps it compatible with Supabase/Neon transaction poolers.
    g.__ccSql = postgres(url, { max: 5, prepare: false, idle_timeout: 20 });
  }
  return g.__ccSql;
}

export type Project = { id: string; name: string; share_key: string | null; view_key: string; can_comment: boolean; site_url: string | null; created_at: string };

/** Opens a project with either of its keys. With the view-only one, share_key stays null so it can't be passed on. */
export async function projectByKey(key: string): Promise<Project | null> {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(key)) return null;
  const [p] = await db()<Project[]>`
    select id, name, (share_key = ${key}) as can_comment, case when share_key = ${key} then share_key end as share_key, view_key, site_url, created_at
    from projects where share_key = ${key} or view_key = ${key}`;
  return p ?? null;
}

/**
 * A public stand-in for a person's private author id, which must never leave the server:
 * whoever holds it can edit and delete that person's notes. Different in every project.
 */
const person = (authorId: postgres.Fragment, projectId: string) =>
  db()`left(encode(sha256(convert_to(${projectId}::text || ':' || ${authorId}, 'UTF8')), 'hex'), 16)`;

/** Everyone who has written in the project, in the order they joined, with every name they have used. */
export async function listPeople(projectId: string, authorId: string) {
  const sql = db();
  return sql<Person[]>`
    select ${person(sql`w.author_id`, projectId)} as person, array_agg(distinct w.author_name) as names,
           (array_agg(w.author_name order by w.created_at desc))[1] as name, (w.author_id = ${authorId}) as me
    from (
      select author_id, author_name, created_at from notes where project_id = ${projectId}
      union all
      select r.author_id, r.author_name, r.created_at from replies r join notes n on n.id = r.note_id where n.project_id = ${projectId}
    ) w
    group by w.author_id order by min(w.created_at), w.author_id limit 200`;
}

/** Open comments and replies where someone else tagged this person, on any page, newest first. */
export async function listTags(projectId: string, authorId: string, me: string) {
  const sql = db(), tagged = sql.json([{ p: me }]);
  return sql`
    select n.id as note_id, n.id, n.page_url, n.body, n.author_name, ${person(sql`n.author_id`, projectId)} as person, n.created_at
    from notes n where n.project_id = ${projectId} and n.status = 'open' and n.author_id <> ${authorId} and n.mentions @> ${tagged}
    union all
    select n.id, r.id, n.page_url, r.body, r.author_name, ${person(sql`r.author_id`, projectId)}, r.created_at
    from replies r join notes n on n.id = r.note_id
    where n.project_id = ${projectId} and n.status = 'open' and r.author_id <> ${authorId} and r.mentions @> ${tagged}
    order by created_at desc limit 50`;
}

/** Notes with their reply threads. `mine` tells the caller which notes it may delete. */
export async function listNotes(projectId: string, opts: { page?: string | null; authorId?: string | null; id?: string | null } = {}) {
  const sql = db();
  const page = opts.page ?? null;
  const id = opts.id ?? null;
  const author = opts.authorId ?? '';
  return sql`
    select n.id, n.page_url, n.selector, n.element_text, n.compare, n.quote, n.mark, n.mentions, n.body, n.spec, n.off_count, n.viewport,
           n.author_name, n.author_kind, n.status, n.created_at, n.updated_at,
           (n.author_id = ${author}) as mine, ${person(sql`n.author_id`, projectId)} as person,
           coalesce(
             json_agg(json_build_object(
               'id', r.id, 'body', r.body, 'mentions', r.mentions, 'author_name', r.author_name, 'author_kind', r.author_kind,
               'created_at', r.created_at, 'mine', r.author_id = ${author}, 'person', ${person(sql`r.author_id`, projectId)}
             ) order by r.created_at) filter (where r.id is not null),
             '[]'
           ) as replies
    from notes n
    left join replies r on r.note_id = n.id
    where n.project_id = ${projectId}
      and (${page}::text is null or n.page_url = ${page})
      and (${id}::uuid is null or n.id = ${id}::uuid)
    group by n.id
    order by n.created_at`;
}

/** Every page with comments, the ones with the most still open first. */
export async function commentedPages(projectId: string) {
  return db()<{ page_url: string; open: number; done: number }[]>`
    select page_url, (count(*) filter (where status = 'open'))::int as open, (count(*) filter (where status <> 'open'))::int as done from notes
    where project_id = ${projectId} and mark->>'sticker' is null
    group by page_url order by open desc, page_url limit 100`;
}

export async function noteById(projectId: string, id: string, authorId = '') {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [note] = await listNotes(projectId, { authorId, id });
  return note ?? null;
}
