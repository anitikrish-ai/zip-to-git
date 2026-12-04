import { NextResponse } from 'next/server';
import { getToken, sameOrigin } from '@/lib/session';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const json = (m: string, status: number) => NextResponse.json({ message: m }, { status });

// Asks GitHub's Git LFS server where to upload. The token stays on the server; only small JSON passes through here.
export async function POST(req: Request) {
  if (!sameOrigin(req)) return json('Bad origin', 403);
  let token: string | null = null;
  try { token = await getToken(); } catch { return json('Server is not configured', 500); }
  if (!token) return json('Not signed in', 401);
  let b: any; try { b = await req.json(); } catch { return json('Bad request', 400); }
  const { owner, repo, objects } = b || {};
  if (!NAME.test(owner || '') || !NAME.test(repo || '') || !Array.isArray(objects) || objects.length < 1 || objects.length > 100) return json('Bad request', 400);
  const list = objects.map((o: any) => ({ oid: String(o?.oid || ''), size: Number(o?.size) }));
  if (list.some((o: any) => !/^[0-9a-f]{64}$/.test(o.oid) || !Number.isInteger(o.size) || o.size < 1 || o.size > 5 * 1024 ** 3)) return json('Bad request', 400);
  try {
    const r = await fetch(`https://github.com/${owner}/${repo}.git/info/lfs/objects/batch`, {
      method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(50000),
      headers: {
        Accept: 'application/vnd.git-lfs+json', 'Content-Type': 'application/vnd.git-lfs+json', 'User-Agent': 'zip2gh',
        Authorization: 'Basic ' + Buffer.from(`x-access-token:${token}`).toString('base64'),
      },
      body: JSON.stringify({ operation: 'upload', transfers: ['basic'], hash_algo: 'sha256', objects: list }),
    });
    return new NextResponse(await r.text(), { status: r.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' } });
  } catch (e: any) {
    return json(e?.name === 'TimeoutError' ? 'Git LFS did not answer in time.' : 'Could not reach Git LFS.', 504);
  }
}
