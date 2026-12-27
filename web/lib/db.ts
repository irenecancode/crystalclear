import postgres from 'postgres';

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

export type Project = { id: string; name: string; share_key: string; site_url: string | null; created_at: string };

export async function projectByKey(key: string): Promise<Project | null> {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(key)) return null;
  const [p] = await db()<Project[]>`select id, name, share_key, site_url, created_at from projects where share_key = ${key}`;
  return p ?? null;
}

/** Notes with their reply threads. `mine` tells the caller which notes it may delete. */
export async function listNotes(projectId: string, opts: { page?: string | null; authorId?: string | null; id?: string | null } = {}) {
  const sql = db();
  const page = opts.page ?? null;
  const id = opts.id ?? null;
  const author = opts.authorId ?? '';
  return sql`
    select n.id, n.page_url, n.selector, n.element_text, n.compare, n.quote, n.body, n.spec, n.off_count, n.viewport,
           n.author_name, n.author_kind, n.status, n.created_at, n.updated_at,
           (n.author_id = ${author}) as mine,
           coalesce(
             json_agg(json_build_object(
               'id', r.id, 'body', r.body, 'author_name', r.author_name, 'author_kind', r.author_kind,
               'created_at', r.created_at, 'mine', r.author_id = ${author}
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

/** Pages that still have open comments, busiest first. */
export async function openPages(projectId: string) {
  return db()<{ page_url: string; open: number }[]>`
    select page_url, count(*)::int as open from notes
    where project_id = ${projectId} and status = 'open'
    group by page_url order by open desc, page_url limit 100`;
}

export async function noteById(projectId: string, id: string, authorId = '') {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [note] = await listNotes(projectId, { authorId, id });
  return note ?? null;
}
