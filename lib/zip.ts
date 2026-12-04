// Zip handling. The parser (and fflate) live in a lazily loaded chunk.
const MB = 1024 * 1024;
/** Human-readable limit, e.g. 1024 MB -> "1 GB". */
export const limitLabel = (bytes: number) => (bytes >= 1024 * MB ? `${+(bytes / (1024 * MB)).toFixed(1)} GB` : `${Math.round(bytes / MB)} MB`);
// Override with NEXT_PUBLIC_* env vars at build time (values in MB).
const mb = (v: string | undefined, def: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n * MB : def * MB;
};
export const LIMITS = {
  maxZip: mb(process.env.NEXT_PUBLIC_MAX_ZIP_MB, 2000),   // compressed upload: about 2 GB
  maxTotal: mb(process.env.NEXT_PUBLIC_MAX_TOTAL_MB, 2000), // total extracted: about 2 GB
  maxLfs: mb(process.env.NEXT_PUBLIC_MAX_LFS_MB, 2000),     // largest single file, stored with Git LFS (GitHub's LFS cap is 2 GB)
  maxFiles: 100000,
  // GitHub rejects single blobs over 100 MB. Some hosts (e.g. Vercel) cap request bodies at
  // ~4.5 MB, so lower NEXT_PUBLIC_MAX_FILE_MB if your host has a smaller body limit.
  maxFile: mb(process.env.NEXT_PUBLIC_MAX_FILE_MB, 100),
};
/** GitHub rejects normal blobs above 100 MB; anything bigger has to go through Git LFS. */
export const GH_BLOB_MAX = 100 * MB;
export const isLfs = (size: number) => size > GH_BLOB_MAX;
/** 'ok' = normal file, 'lfs' = upload with Git LFS, 'skip' = over the limits. */
export function sizeVerdict(n: number): 'ok' | 'lfs' | 'skip' {
  if (n <= GH_BLOB_MAX) return n <= LIMITS.maxFile ? 'ok' : 'skip';
  return n <= LIMITS.maxLfs ? 'lfs' : 'skip';
}
export const skipReason = (n: number) => `Larger than ${limitLabel(n > GH_BLOB_MAX ? LIMITS.maxLfs : LIMITS.maxFile)}`;
export type Entry = { path: string; data: Uint8Array };
export type Skipped = { path: string; reason: string };
type Result = { entries: Entry[]; skipped: Skipped[] };

/** Returns a safe relative path, or null if the name is dangerous. */
export function cleanPath(raw: string): string | null {
  if (raw.includes('\0')) return null;
  const p = raw.replace(/\\/g, '/');
  if (/^([a-zA-Z]:|\/)/.test(p)) return null;
  const parts = p.split('/').filter((s) => s && s !== '.');
  if (parts.some((s) => s === '..')) return null;
  if (parts.some((s) => s.toLowerCase() === '.git')) return null;
  return parts.length ? parts.join('/') : null;
}

// fflate is loaded on demand (not in the initial bundle) and prefetched at idle time.
const load = () => import('./zip-parse');
export function prefetchZip() { load().catch(() => {}); }
export function readZip(buf: Uint8Array): Promise<Result> { return load().then((m) => m.parseZip(buf)); }

/** Shared top-level folder name if every file lives under it. */
export function commonRoot(entries: Entry[]): string | null {
  if (entries.length < 2) return null;
  const first = entries[0].path.split('/');
  if (first.length < 2) return null;
  return entries.every((e) => e.path.startsWith(first[0] + '/')) ? first[0] : null;
}
