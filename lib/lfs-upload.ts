import { GhError } from './errors';
import { lfsOid } from './lfs';
import type { Entry } from './zip';

type Action = { href: string; header?: Record<string, string> };
type Obj = { oid: string; size: number; actions?: { upload?: Action; verify?: Action }; error?: { code: number; message: string } };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const NO_SET = new Set(['content-length', 'host', 'connection', 'transfer-encoding', 'cookie']);

/** PUT with real byte progress (fetch cannot report upload progress). */
function xhrSend(method: string, url: string, headers: Record<string, string>, body: Uint8Array | string, onBytes: (n: number) => void, cancelled: () => boolean) {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(method, url);
    for (const [k, v] of Object.entries(headers)) if (!NO_SET.has(k.toLowerCase())) { try { x.setRequestHeader(k, v); } catch {} }
    x.upload.onprogress = (e) => onBytes(e.loaded);
    x.onload = () => resolve({ status: x.status, text: x.responseText });
    x.onerror = () => resolve({ status: 0, text: '' });
    x.ontimeout = () => resolve({ status: 0, text: '' });
    const poll = setInterval(() => { if (cancelled()) { x.abort(); } }, 400);
    x.onabort = () => { clearInterval(poll); reject(new GhError('Upload cancelled. Nothing was committed.', 0)); };
    x.onloadend = () => clearInterval(poll);
    x.send(body as XMLHttpRequestBodyInit);
  });
}

async function batch(owner: string, repo: string, objects: { oid: string; size: number }[]): Promise<Obj[]> {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 60000);
  try {
    const r = await fetch('/api/lfs/batch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', signal: ctl.signal, body: JSON.stringify({ owner, repo, objects }) });
    let j: any = {}; try { j = await r.json(); } catch {}
    if (!r.ok) {
      const m = r.status === 403 && /lfs/i.test(j.message || '') ? 'Git LFS is not allowed for this repository (it may be disabled or out of quota).' : (j.message || `Git LFS request failed (${r.status}).`);
      throw new GhError(m, r.status);
    }
    return j.objects as Obj[];
  } catch (e) {
    if (e instanceof GhError) throw e;
    throw new GhError('Could not reach Git LFS. Check your connection and try again.', 0);
  } finally { clearTimeout(t); }
}

/**
 * Uploads files over 100 MB to Git LFS. Returns when every object is stored, so the commit can then
 * contain small pointer files. Objects that already exist in LFS are not sent again.
 */
export async function uploadLfs(o: {
  owner: string; repo: string; files: Entry[];
  onProgress: (sent: number, total: number, label: string) => void; shouldCancel?: () => boolean;
}): Promise<void> {
  const cancelled = () => !!o.shouldCancel?.();
  const total = o.files.reduce((n, f) => n + f.data.length, 0);
  let base = 0; // bytes of fully finished files
  o.onProgress(0, total, 'Checking large files…');
  const oids: string[] = [];
  for (const f of o.files) { if (cancelled()) throw new GhError('Upload cancelled. Nothing was committed.', 0); oids.push(await lfsOid(f.data)); }

  const objs = await batch(o.owner, o.repo, o.files.map((f, i) => ({ oid: oids[i], size: f.data.length })));
  for (let i = 0; i < o.files.length; i++) {
    const f = o.files[i], ob = objs.find((x) => x.oid === oids[i]);
    if (!ob) throw new GhError(`Git LFS did not answer for ${f.path}.`, 0);
    if (ob.error) throw new GhError(`${f.path}: ${ob.error.message}`, ob.error.code);
    const up = ob.actions?.upload;
    if (up) {
      const label = f.path;
      const report = (n: number) => o.onProgress(base + n, total, label);
      let direct = true;
      for (let a = 0; ; a++) {
        if (cancelled()) throw new GhError('Upload cancelled. Nothing was committed.', 0);
        const hdr = { ...(up.header || {}) };
        let res: { status: number; text: string };
        if (direct) res = await xhrSend('PUT', up.href, hdr, f.data, report, cancelled);        // straight to storage
        else res = await xhrSend('PUT', '/api/lfs/relay?u=' + encodeURIComponent(up.href), { 'x-lfs-headers': JSON.stringify(hdr), 'Content-Type': 'application/octet-stream' }, f.data, report, cancelled); // through this app's server
        if (res.status >= 200 && res.status < 300) break;
        if (res.status === 0 && direct) { direct = false; report(0); continue; }              // browser blocked the direct upload: use the relay
        if (res.status === 413) throw new GhError(`${f.path} is too big for this host to relay. Self-host the app on a server without a body limit, or use the command-line tool.`, 413);
        if ((res.status === 0 || res.status >= 500) && a < 4) { await sleep(1500 * 2 ** a); report(0); continue; }
        throw new GhError(`Upload of ${f.path} failed (${res.status || 'network'}). ${res.text.slice(0, 160)}`, res.status);
      }
    }
    const v = ob.actions?.verify;
    if (v) {
      const r = await xhrSend('POST', '/api/lfs/relay?u=' + encodeURIComponent(v.href), { 'x-lfs-headers': JSON.stringify({ ...(v.header || {}), 'Content-Type': 'application/vnd.git-lfs+json' }) }, JSON.stringify({ oid: oids[i], size: f.data.length }), () => {}, cancelled);
      if (r.status < 200 || r.status >= 300) throw new GhError(`Git LFS could not verify ${f.path} (${r.status}).`, r.status);
    }
    base += f.data.length;
    o.onProgress(base, total, f.path);
  }
}
