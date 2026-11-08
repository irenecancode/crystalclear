// Applies db/migrations/*.sql in order, once each.
//   npm run db:migrate              fails if no database is configured
//   node scripts/migrate.mjs --if-configured   (used by `npm run build`, e.g. on Vercel) skips instead
import postgres from 'postgres';
import { readdirSync, readFileSync } from 'node:fs';

// Prefer a direct (unpooled) connection for schema changes when the host provides one.
const url = process.env.DATABASE_URL_UNPOOLED || process.env.POSTGRES_URL_NON_POOLING || process.env.DATABASE_URL || process.env.POSTGRES_URL;
if (!url) {
  if (process.argv.includes('--if-configured')) { console.log('migrate: no database configured, skipping'); process.exit(0); }
  console.error('DATABASE_URL is not set (see .env.example)');
  process.exit(1);
}
const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} });

const dir = new URL('../db/migrations/', import.meta.url);
await sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
const done = new Set((await sql`select name from schema_migrations`).map(r => r.name));

for (const file of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
  if (done.has(file)) continue;
  await sql.begin(async tx => {
    await tx.unsafe(readFileSync(new URL(file, dir), 'utf8'));
    await tx`insert into schema_migrations (name) values (${file})`;
  });
  console.log('applied', file);
}
console.log('migrations up to date');
await sql.end();
