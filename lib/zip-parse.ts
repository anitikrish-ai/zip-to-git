import { unzip, unzipSync, type UnzipFileFilter } from 'fflate';
import { LIMITS, cleanPath, limitLabel, type Entry, type Skipped } from './zip';

const collator = new Intl.Collator();

/** True if Web Workers from blob: URLs really run here (a strict CSP or odd browser can block them silently). */
let workersOk: Promise<boolean> | null = null;
function canUseWorkers(): Promise<boolean> {
  if (workersOk) return workersOk;
  workersOk = new Promise<boolean>((resolve) => {
    if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') return resolve(false);
    let w: Worker | null = null, url = '';
    const done = (ok: boolean) => { clearTimeout(t); try { w?.terminate(); } catch {} try { url && URL.revokeObjectURL(url); } catch {} resolve(ok); };
    const t = setTimeout(() => done(false), 1500);
    try {
      url = URL.createObjectURL(new Blob(['postMessage(1)'], { type: 'text/javascript' }));
      w = new Worker(url);
      w.onmessage = () => done(true);
      w.onerror = () => done(false);
    } catch { done(false); }
  });
  return workersOk;
}

/** Same behaviour as before: path-safety and size/count limits. Uses a worker when possible, otherwise decodes on the main thread. */
export async function parseZip(buf: Uint8Array): Promise<{ entries: Entry[]; skipped: Skipped[] }> {
  const skipped: Skipped[] = [];
  const clean = new Map<string, string>();
  let count = 0, total = 0, unsafe: string | null = null;
  const filter: UnzipFileFilter = (f) => {
    if (f.name.endsWith('/')) return false;
    if (/(^|\/)(__MACOSX\/|\.DS_Store$)/.test(f.name)) return false;
    const p = cleanPath(f.name);
    if (!p) { unsafe = unsafe || f.name; return false; }
    if (f.originalSize > LIMITS.maxFile) { skipped.push({ path: p, reason: `Larger than ${limitLabel(LIMITS.maxFile)}` }); return false; }
    if (++count > LIMITS.maxFiles) throw new Error(`Too many files (limit ${LIMITS.maxFiles}).`);
    total += f.originalSize;
    if (total > LIMITS.maxTotal) throw new Error('Archive expands beyond the size limit.');
    clean.set(f.name, p);
    return true;
  };

  let out: Record<string, Uint8Array>;
  if (await canUseWorkers()) {
    out = await new Promise<Record<string, Uint8Array>>((resolve, reject) => {
      try { unzip(buf, { filter }, (err, o) => (err ? reject(err) : resolve(o))); } catch (e) { reject(e); }
    });
  } else {
    out = unzipSync(buf, { filter });
  }

  if (unsafe) throw new Error(`Unsafe path in zip ("${unsafe}"). Upload rejected.`);
  const seen = new Set<string>();
  const entries: Entry[] = [];
  let actual = 0;
  for (const [name, data] of Object.entries(out)) {
    const path = clean.get(name)!;
    if (data.length > LIMITS.maxFile) { skipped.push({ path, reason: `Larger than ${limitLabel(LIMITS.maxFile)}` }); continue; }
    // Header sizes come from the archive itself and can be forged; enforce the total on real bytes.
    actual += data.length;
    if (actual > LIMITS.maxTotal) throw new Error('Archive expands beyond the size limit.');
    if (seen.has(path)) { skipped.push({ path, reason: 'Duplicate path' }); continue; }
    seen.add(path);
    entries.push({ path, data });
  }
  entries.sort((a, b) => collator.compare(a.path, b.path));
  return { entries, skipped };
}
