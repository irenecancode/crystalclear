-- Something drawn or stuck on the page. Positions are fractions of the element in `selector`, so they follow it.
--   { shapes: [{ t: 'pen'|'line'|'circle'|'box', c: color name, p: [[x, y], ...] }] }   a comment with a drawing
--   { sticker: 'heart', x, y, w }                                       a sticker: center, width in px, and r, degrees turned
alter table notes add column mark jsonb;
