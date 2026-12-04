import { NextResponse } from 'next/server';
import { getToken, sameOrigin } from '@/lib/session';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

// Only GitHub's own storage hosts may be reached, so this can never be used as an open proxy.
const hostOk = (h: string) => /(^|\.)github\.com$/.test(h) || /(^|\.)githubusercontent\.com$/.test(h) || /^github-cloud\.s3(\.[a-z0-9-]+)?\.amazonaws\.com$/.test(h);
const DROP = new Set(['host', 'content-length', 'connection', 'transfer-encoding', 'cookie', 'upgrade', 'te', 'trailer']);
const json = (m: string, status: number) => NextResponse.json({ message: m }, { status });

async function relay(req: Request) {
  if (!sameOrigin(req)) return json('Bad origin', 403);
  try { if (!(await getToken())) return json('Not signed in', 401); } catch { return json('Server is not configured', 500); }
  let target: URL;
  try { target = new URL(new URL(req.url).searchParams.get('u') || ''); } catch { return json('Bad request', 400); }
  if (target.protocol !== 'https:' || target.username || target.password || target.port || !hostOk(target.hostname)) return json('Target not allowed', 403);
  const headers: Record<string, string> = {};
  try {
    const h = JSON.parse(req.headers.get('x-lfs-headers') || '{}');
    for (const [k, v] of Object.entries(h)) if (typeof v === 'string' && !DROP.has(k.toLowerCase()) && /^[A-Za-z0-9-]+$/.test(k)) headers[k] = v;
  } catch { return json('Bad request', 400); }
  headers['User-Agent'] = 'zip2gh';
  const init: any = { method: req.method, headers, cache: 'no-store', signal: AbortSignal.timeout(290000) };
  if (req.method === 'PUT') {
    const len = req.headers.get('content-length');
    if (len) headers['Content-Length'] = len;
    init.body = req.body; init.duplex = 'half'; // streamed: a 1 GB file is never held in server memory
  } else init.body = await req.text();
  try {
    const r = await fetch(target, init);
    return new NextResponse((await r.text()).slice(0, 2000), { status: r.status, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'private, no-store' } });
  } catch (e: any) {
    return json(e?.name === 'TimeoutError' ? 'Storage did not answer in time.' : 'Could not reach storage.', 504);
  }
}
export { relay as PUT, relay as POST };
