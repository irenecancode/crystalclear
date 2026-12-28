-- A second link for people who may look but not write. Existing projects get one too.
alter table projects add column view_key text not null unique default replace(gen_random_uuid()::text, '-', '');
