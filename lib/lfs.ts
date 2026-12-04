// Git LFS helpers. GitHub refuses normal files over 100 MB, so bigger files are stored with Git LFS:
// the real bytes go to LFS storage and the repository gets a tiny "pointer" file instead.
import { GhError } from './errors';

export async function sha256Hex(d: Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new GhError('Files over 100 MB need a secure (https) connection to be checksummed.', 0);
  const x = await crypto.subtle.digest('SHA-256', d as BufferSource);
  return [...new Uint8Array(x)].map((v) => v.toString(16).padStart(2, '0')).join('');
}

const oidMemo = new WeakMap<Uint8Array, Promise<string>>();
export function lfsOid(d: Uint8Array): Promise<string> {
  let p = oidMemo.get(d);
  if (!p) { p = sha256Hex(d); oidMemo.set(d, p); }
  return p;
}

export const pointerText = (oid: string, size: number) => `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${size}\n`;

const ptrMemo = new WeakMap<Uint8Array, Promise<Uint8Array>>();
/** The pointer file that replaces `d` in the repository (same array every time, so it hashes once). */
export function lfsPointer(d: Uint8Array): Promise<Uint8Array> {
  let p = ptrMemo.get(d);
  if (!p) { p = lfsOid(d).then((oid) => new TextEncoder().encode(pointerText(oid, d.length))); ptrMemo.set(d, p); }
  return p;
}

/** One .gitattributes line that sends exactly this path to LFS. */
export function attrLine(path: string): string {
  const pat = path.replace(/[\\*?[\]]/g, '\\$&');
  const q = /\s|"/.test(pat) ? '"' + pat.replace(/"/g, '\\"') + '"' : pat;
  return `${q} filter=lfs diff=lfs merge=lfs -text`;
}
/** Adds the LFS lines that are missing to an existing .gitattributes text. */
export function mergeAttributes(existing: string, paths: string[]): string {
  const have = new Set(existing.split(/\r?\n/).map((l) => l.trim()));
  const add = paths.map(attrLine).filter((l) => !have.has(l));
  if (!add.length) return existing;
  return existing + (existing && !existing.endsWith('\n') ? '\n' : '') + add.join('\n') + '\n';
}
