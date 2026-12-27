-- A note can be about a highlighted word or phrase inside the element:
-- { text, before, after }, where before/after are nearby characters used to find it again.
alter table notes add column quote jsonb;
