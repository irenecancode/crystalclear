-- People tagged with @ in a comment or reply: [{ p: public person id, name: as written }]
alter table notes add column mentions jsonb not null default '[]';
alter table replies add column mentions jsonb not null default '[]';
