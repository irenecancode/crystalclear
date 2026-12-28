// What people draw or stick on a page (see db/migrations/006_note_mark.sql). Anything unexpected is dropped.
export const STICKERS = ['love', 'heart', 'star', 'smile', 'arrow', 'bracket'];
export type Sticker = { sticker: string; x: number; y: number; w: number; r?: number };
export type Drawing = { shapes: { t: string; c?: string; p: number[][] }[] };

const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 200;
const num0 = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? ((Math.round(v) % 360) + 360) % 360 : 0); // whole degrees, 0 to 359
const cut = (n: number) => Math.round(n * 1e4) / 1e4;

export function cleanMark(v: unknown): Sticker | Drawing | null {
  if (!v || typeof v !== 'object') return null;
  const m = v as Record<string, unknown>;
  if (typeof m.sticker === 'string') {
    if (!STICKERS.includes(m.sticker) || !num(m.x) || !num(m.y) || typeof m.w !== 'number' || !Number.isFinite(m.w)) return null;
    return { sticker: m.sticker, x: cut(m.x as number), y: cut(m.y as number), w: Math.round(Math.min(480, Math.max(24, m.w))), ...(num0(m.r) ? { r: num0(m.r) } : {}) };
  }
  if (!Array.isArray(m.shapes)) return null;
  const shapes = m.shapes.slice(0, 30).flatMap(s => {
    if (!s || !['pen', 'line', 'circle', 'box'].includes(s.t) || !Array.isArray(s.p)) return [];
    const p = s.p.slice(0, s.t === 'pen' ? 300 : 2);
    return p.length > 1 && p.every((q: unknown) => Array.isArray(q) && q.length === 2 && q.every(num)) ? [{ t: s.t as string, ...(['pink', 'wine', 'black', 'white'].includes(s.c) ? { c: s.c as string } : {}), p: p.map((q: number[]) => q.map(cut)) }] : [];
  });
  return shapes.length ? { shapes } : null;
}

export const isSticker = (n: { mark?: unknown }) => !!(n.mark as Sticker | null)?.sticker;
const NAMES: Record<string, string> = { pen: 'freehand', line: 'line', circle: 'circle', box: 'rectangle' };
export const drawnAs = (m: unknown) => [...new Set(((m as Drawing | null)?.shapes ?? []).map(s => NAMES[s.t]))].join(', ');
