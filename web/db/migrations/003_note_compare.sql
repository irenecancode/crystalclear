-- A note can be about two components: `selector` is A, `compare` is B ({ selector, element_text }).
alter table notes add column compare jsonb;
