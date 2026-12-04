import type { Entry } from './zip';
import { sha1Hex } from './sha1';
import { budget } from './yield';

import { GhError } from './errors';
import { lfsPointer } from './lfs';
import { isLfs } from './zip';
export { GhError };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let waitCb: ((m: string) => void) | null = null, rateCb: ((n: number) => void) | null = null;
export const onGhWait = (f: ((m: string) => void) | null) => { waitCb = f; };
export const onGhRate = (f: ((n: number) => void) | null) => { rateCb = f; };

export async function gh<T = any>(path: string, init: RequestInit = {}, tries = 3, timeout?: number): Promise<T> {
  const method = (init.method || 'GET').toUpperCase();
  const ms = timeout ?? (method === 'GET' ? 30000 : 120000);
  const safeToRepeat = method === 'GET' || /\/git\/(blobs|trees)$/.test(path); // never replay commits or refs blindly
  for (let a = 0; ; a++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    let r: Response;
    try {
      r = await fetch('/api/gh/' + path, { ...init, headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', signal: ctl.signal });
    } catch {
      clearTimeout(timer);
      if (safeToRepeat && a < tries) { await sleep(800 * 2 ** a); continue; }
      throw new GhError(ctl.signal.aborted ? 'GitHub took too long to answer. Check your connection and try again.' : 'Network error. Check your connection and try again.', 0);
    }
    try {
      const left = r.headers.get('x-ratelimit-remaining'); if (left !== null && left !== '' && rateCb) rateCb(Number(left));
      if (r.ok) return (await r.json()) as T;
      const limited = r.status === 429 || (r.status === 403 && (r.headers.get('retry-after') || r.headers.get('x-ratelimit-remaining') === '0'));
      if (limited && a < tries) {
        let w = Number(r.headers.get('retry-after')) * 1000;
        if (!w) { const reset = Number(r.headers.get('x-ratelimit-reset')) * 1000; w = reset ? reset - Date.now() + 1000 : 30000; }
        if (w > 90000) throw new GhError(`GitHub rate limit reached. Try again in about ${Math.ceil(w / 60000)} min.`, r.status);
        clearTimeout(timer);
        waitCb?.(`GitHub rate limit: retrying in ${Math.ceil(Math.max(w, 1000) / 1000)} s…`);
        await sleep(Math.max(w, 1000));
        waitCb?.('');
        continue;
      }
      if (r.status >= 500 && a < tries && (safeToRepeat || r.status === 503)) { clearTimeout(timer); await sleep(1000 * 2 ** a); continue; }
      let m = r.statusText;
      if (r.status === 413) m = 'This file is too large for the host to accept. Ask the host to raise the request limit, or lower NEXT_PUBLIC_MAX_FILE_MB.';
      else try { m = (await r.json()).message || m; } catch {}
      throw new GhError(m, r.status);
    } catch (e) {
      if (e instanceof GhError) throw e;
      if (ctl.signal.aborted) throw new GhError('GitHub took too long to answer. Check your connection and try again.', 0);
      throw e;
    } finally { clearTimeout(timer); }
  }
}

// Each file is hashed once per session: the plan and the commit both need the same value.
const shaMemo = new WeakMap<Uint8Array, Promise<string>>();
export function gitSha(d: Uint8Array): Promise<string> {
  let p = shaMemo.get(d);
  if (!p) { p = computeSha(d); shaMemo.set(d, p); }
  return p;
}
async function computeSha(d: Uint8Array): Promise<string> {
  const h = new TextEncoder().encode(`blob ${d.length}\0`);
  const b = new Uint8Array(h.length + d.length);
  b.set(h); b.set(d, h.length);
  if (!globalThis.crypto?.subtle) return sha1Hex(b); // insecure (http://) context
  const x = await crypto.subtle.digest('SHA-1', b);
  return [...new Uint8Array(x)].map((v) => v.toString(16).padStart(2, '0')).join('');
}
/** Base64 through the browser's native encoder. The old character-by-character loop could run out of memory on 100 MB files. */
function b64(d: Uint8Array): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => { const x = r.result as string; res(x.slice(x.indexOf(',') + 1)); };
    r.onerror = () => rej(r.error || new Error('Could not encode the file.'));
    r.readAsDataURL(new Blob([d as BlobPart]));
  });
}

export type Plan = { added: Entry[]; changed: Entry[]; same: number; truncated: boolean; oldSha?: Record<string, string>; attrSha?: string };

/** Compares files against the tree of `source` branch so overwrites are shown before committing. */
export async function makePlan(owner: string, repo: string, source: string, files: Entry[]): Promise<Plan> {
  const R = `repos/${owner}/${repo}`;
  let tree: any;
  try {
    tree = await gh<any>(`${R}/git/trees/${source.split('/').map(encodeURIComponent).join('/')}?recursive=1`);
  } catch (e) {
    if (e instanceof GhError && e.status === 409) throw e; // empty repository
    const ref = await gh<any>(`${R}/git/ref/heads/${source}`);
    const commit = await gh<any>(`${R}/git/commits/${ref.object.sha}`);
    tree = await gh<any>(`${R}/git/trees/${commit.tree.sha}?recursive=1`);
  }
  const map = new Map<string, string>();
  for (const t of tree.tree) if (t.type === 'blob') map.set(t.path, t.sha);
  const p: Plan = { added: [], changed: [], same: 0, truncated: !!tree.truncated, oldSha: {}, attrSha: map.get('.gitattributes') };
  const existing = files.filter((f) => map.has(f.path));
  const shas = new Map<string, string>();
  for (let i = 0; i < existing.length; i += 64) {
    const batch = existing.slice(i, i + 64);
    const out = await Promise.all(batch.map(async (f) => gitSha(isLfs(f.data.length) ? await lfsPointer(f.data) : f.data)));
    batch.forEach((f, j) => shas.set(f.path, out[j]));
  }
  for (const f of files) {
    const old = map.get(f.path);
    if (!old) p.added.push(f);
    else if (old === shas.get(f.path)) p.same++;
    else { p.changed.push(f); p.oldSha![f.path] = old; }
  }
  return p;
}

export async function createRepo(name: string, priv: boolean, opt: { description?: string; gitignore?: string; license?: string } = {}) {
  const body: Record<string, unknown> = { name, private: priv, auto_init: true, description: opt.description || 'Uploaded with zip2gh' };
  if (opt.gitignore) body.gitignore_template = opt.gitignore;
  if (opt.license) body.license_template = opt.license;
  return gh<any>('user/repos', { method: 'POST', body: JSON.stringify(body) });
}

export const getBlob = (owner: string, repo: string, sha: string) => gh<{ content: string; encoding: string; size: number }>(`repos/${owner}/${repo}/git/blobs/${sha}`);

/** Moves the branch back to `parent`, but only if it still points at the commit we made. */
export async function undoCommit(owner: string, repo: string, branch: string, commitSha: string, parent: string) {
  const R = `repos/${owner}/${repo}`;
  const ref = await gh<any>(`${R}/git/ref/heads/${branch}`);
  if (ref.object.sha !== commitSha) throw new GhError('The branch has new commits since this upload, so it was not undone.', 409);
  await gh(`${R}/git/refs/heads/${branch}`, { method: 'PATCH', body: JSON.stringify({ sha: parent, force: true }) });
}

const blobCache = new Map<string, string>(); // `${owner}/${repo}:${gitSha}` -> blob sha on GitHub

/** Text files up to this size are sent inline in tree requests (no blob request per file). */
const INLINE_MAX = 4 * 1024 * 1024;
/** Each tree request carries at most this many bytes / entries. */
const CHUNK_BYTES = 8 * 1024 * 1024;
const CHUNK_ENTRIES = 1000;
const dec = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Returns the file as text if it can be sent inline without changing its bytes, else null. */
function inlineText(d: Uint8Array): string | null {
  if (d.length > INLINE_MAX || d.indexOf(0) !== -1) return null;
  try { return dec.decode(d); } catch { return null; }
}

export async function commitFiles(o: {
  owner: string; repo: string; branch: string; baseBranch: string; files: Entry[]; message: string;
  onProgress: (done: number, total: number, label: string) => void; shouldCancel?: () => boolean;
}): Promise<{ commitUrl: string; commitSha: string; parent: string }> {
  const R = `repos/${o.owner}/${o.repo}`;
  let parent: string, create = false;
  try { parent = (await gh<any>(`${R}/git/ref/heads/${o.branch}`)).object.sha; }
  catch (e) {
    if (!(e instanceof GhError && e.status === 404)) throw e;
    parent = (await gh<any>(`${R}/git/ref/heads/${o.baseBranch}`)).object.sha; create = true;
  }
  const base = (await gh<any>(`${R}/git/commits/${parent}`)).tree.sha;

  const cancelled = () => { if (o.shouldCancel?.()) throw new GhError('Upload cancelled. Nothing was committed.', 0); };
  const total = o.files.length;
  let done = 0;

  // Split: text files go inline in tree requests; binary or very large files need a blob each.
  const inline: { entry: any; size: number; label: string }[] = [];
  const blobFiles: Entry[] = [];
  const pace = budget(5);
  for (const f of o.files) {
    await pace();
    const text = inlineText(f.data);
    if (text === null) blobFiles.push(f);
    else inline.push({ entry: { path: f.path, mode: '100644', type: 'blob', content: text }, size: f.data.length, label: f.path });
  }

  const addTree = async (baseTree: string, entries: any[]) => {
    cancelled();
    return (await gh<any>(`${R}/git/trees`, { method: 'POST', body: JSON.stringify({ base_tree: baseTree, tree: entries }) })).sha as string;
  };
  const blobCacheSha = async (f: Entry) => {
    const key = `${o.owner}/${o.repo}:${await gitSha(f.data)}`;
    let sha = blobCache.get(key);
    if (!sha) { const ms = Math.min(45 * 60000, 120000 + Math.ceil(f.data.length / 40000) * 1000); // assume at least ~40 KB/s
      sha = (await gh<any>(`${R}/git/blobs`, { method: 'POST', body: JSON.stringify({ content: await b64(f.data), encoding: 'base64' }) }, 3, ms)).sha as string; blobCache.set(key, sha); }
    return sha;
  };

  // 1) Binary / large files: one blob each, several in parallel.
  const blobTask = async () => {
    const out: any[] = [];
    const BIG = 8 * 1024 * 1024;
    const lane = async (list: Entry[], n: number) => {
      let i = 0;
      await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
        while (i < list.length) {
          cancelled();
          const f = list[i++];
          out.push({ path: f.path, mode: '100644', type: 'blob', sha: await blobCacheSha(f) });
          o.onProgress(++done, total, f.path);
        }
      }));
    };
    await Promise.all([lane(blobFiles.filter((f) => f.data.length <= BIG), 6), lane(blobFiles.filter((f) => f.data.length > BIG), 1)]);
    return out;
  };

  // 2) Text files: inline in tree requests (about 1000 per request), chained with base_tree. Runs at the same time as the blobs above.
  const inlineTask = async () => {
    let t = base, batch: any[] = [], bytes = 0;
    const flush = async () => {
      if (!batch.length) return;
      const b = batch; batch = []; bytes = 0;
      t = await addTree(t, b);
    };
    const pace2 = budget(5);
    for (const f of inline) {
      await pace2();
      cancelled();
      batch.push(f.entry); bytes += f.size; done++;
      if (batch.length >= CHUNK_ENTRIES || bytes >= CHUNK_BYTES) { o.onProgress(done, total, f.label); await flush(); }
      else if (done % 500 === 0) o.onProgress(done, total, f.label);
    }
    await flush();
    return t;
  };

  const [blobEntries, inlineTree] = await Promise.all([blobTask(), inlineTask()]);

  // 3) Put the blobs on top of the inline tree.
  let tree = inlineTree;
  for (let k = 0; k < blobEntries.length; k += CHUNK_ENTRIES) {
    o.onProgress(done, total, 'Uploading file tree…');
    tree = await addTree(tree, blobEntries.slice(k, k + CHUNK_ENTRIES));
  }
  if (o.shouldCancel?.()) throw new GhError('Upload cancelled. Nothing was committed.', 0);
  o.onProgress(total, total, 'Creating commit…');
  const c = await gh<any>(`${R}/git/commits`, { method: 'POST', body: JSON.stringify({ message: o.message, tree, parents: [parent] }) });
  try {
    if (create) await gh(`${R}/git/refs`, { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${o.branch}`, sha: c.sha }) });
    else await gh(`${R}/git/refs/heads/${o.branch}`, { method: 'PATCH', body: JSON.stringify({ sha: c.sha, force: false }) });
  } catch (e) {
    if (e instanceof GhError && e.status === 422)
      throw new GhError('The branch changed on GitHub while uploading (conflict). Nothing was overwritten. Review again and retry.', 422);
    throw e;
  }
  return { commitUrl: c.html_url, commitSha: c.sha, parent };
}

export async function createPR(owner: string, repo: string, b: { title: string; head: string; base: string; body: string }) {
  return gh<any>(`repos/${owner}/${repo}/pulls`, { method: 'POST', body: JSON.stringify(b) });
}
