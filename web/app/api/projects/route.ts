import { randomBytes } from 'node:crypto';
import { db } from '@/lib/db';
import { body, err, json, preflight, str } from '@/lib/http';

export const OPTIONS = preflight;

// POST /api/projects { name } -> { project }
// No accounts yet: whoever holds the share_key can read and write the project's notes.
export async function POST(req: Request) {
  const b = await body(req);
  const name = str(b?.name, 120);
  if (!name) return err('name is required');
  const shareKey = randomBytes(16).toString('base64url');
  const [project] = await db()`
    insert into projects (name, share_key) values (${name}, ${shareKey})
    returning id, name, share_key, created_at`;
  return json({ project }, 201);
}
