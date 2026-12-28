// The overlay runs on other people's sites, so the API is cross-origin.
// Access is gated by the project share key in the URL, not by cookies.
export const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-CC-Author',
  'Access-Control-Allow-Private-Network': 'true', // lets a deployed site talk to a localhost API in dev
  'Access-Control-Max-Age': '86400',
};

export const json = (data: unknown, status = 200) => Response.json(data, { status, headers: CORS });
export const err = (message: string, status = 400) => json({ error: message }, status);
export const viewOnly = () => err('This link is for viewing only', 403);
export const preflight = () => new Response(null, { status: 204, headers: CORS });

export const authorOf = (req: Request) => {
  const a = req.headers.get('x-cc-author') ?? '';
  return /^[A-Za-z0-9_-]{6,64}$/.test(a) ? a : '';
};

export async function body(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const b = await req.json();
    return b && typeof b === 'object' && !Array.isArray(b) ? b : null;
  } catch {
    return null;
  }
}

export const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export const kind = (v: unknown) => (v === 'agent' ? 'agent' : 'human');
