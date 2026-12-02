/** Ignore patterns, comma or line separated: `*.log`, `dist/`, `.DS_Store`, and `src/legacy/`. A pattern can use * and ? wildcards. */
const SPECIAL = new Set('.+^$' + '{}()|[]\\'.split('').join(''));
function glob(t: string): RegExp {
  let out = '';
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '*') { if (t[i + 1] === '*') { out += '.*'; i++; } else out += '[^/]*'; }
    else if (c === '?') out += '[^/]';
    else out += SPECIAL.has(c) ? '\\' + c : c;
  }
  return new RegExp('^' + out + '$', 'i');
}

export const IGNORE_PRESETS = ['.DS_Store', 'Thumbs.db', '*.log', '.idea/', '.vscode/', 'dist/', 'build/', '*.map'];

export function compileIgnore(src: string): ((path: string) => boolean) | null {
  const rules = src.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean).map((raw) => {
    const dirOnly = raw.endsWith('/');
    const t = raw.replace(/\/+$/, '').replace(/^\/+/, '');
    return { re: glob(t), dirOnly, anywhere: !t.includes('/') };
  }).filter((r) => r.re.source !== '^$');
  if (!rules.length) return null;
  return (path) => {
    const segs = path.split('/');
    for (const r of rules) {
      if (r.anywhere) { for (let i = 0; i < segs.length; i++) if ((!r.dirOnly || i < segs.length - 1) && r.re.test(segs[i])) return true; }
      else for (let k = 1; k <= segs.length; k++) if ((!r.dirOnly || k < segs.length) && r.re.test(segs.slice(0, k).join('/'))) return true;
    }
    return false;
  };
}
