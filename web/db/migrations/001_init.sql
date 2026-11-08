-- Shared notes backend: projects own notes; notes have reply threads.
-- Access is by project share_key for now (no accounts yet).

create table projects (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 120),
  share_key   text not null unique,
  created_at  timestamptz not null default now()
);

create table notes (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references projects(id) on delete cascade,
  page_url      text not null,                      -- origin + pathname the note was left on
  selector      text not null,                      -- CSS selector used to re-find the element
  element_text  text,                               -- visible text, helps re-anchor + agents grep
  body          text not null default '',
  spec          text[] not null default '{}',       -- measured style lines at creation time
  off_count     int not null default 0,             -- number of off-token findings
  viewport      text,
  author_id     text not null,                      -- random per-browser id (not an account)
  author_name   text not null,
  author_kind   text not null default 'human' check (author_kind in ('human', 'agent')),
  status        text not null default 'open' check (status in ('open', 'resolved')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index notes_project_page_idx on notes (project_id, page_url, created_at);

create table replies (
  id           uuid primary key default gen_random_uuid(),
  note_id      uuid not null references notes(id) on delete cascade,
  body         text not null check (char_length(body) between 1 and 4000),
  author_id    text not null,
  author_name  text not null,
  author_kind  text not null default 'human' check (author_kind in ('human', 'agent')),
  created_at   timestamptz not null default now()
);
create index replies_note_idx on replies (note_id, created_at);
