#!/usr/bin/env node
// zip2git: commit the contents of a .zip to a git repository with ONE git push.
// Far faster than the web uploader for large projects (one push instead of one API call per file).
//
// Usage:
//   node tools/zip2git.mjs <file.zip> <repo-url> [--branch main] [--message "text"]
//
// Examples:
//   GITHUB_TOKEN=ghp_xxx node tools/zip2git.mjs big.zip https://github.com/you/repo.git
//   node tools/zip2git.mjs big.zip /path/to/local/bare.git
//
// Requires: Node 18+, git 2.31+, and `npm install` run once in the project (uses fflate).
// The token is sent as an HTTP header via environment config. It is never put in a URL or printed.
// Existing files in the repo that are not in the zip are kept (same as the web uploader).

import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { unzipSync } from 'fflate';

const MAX_FILE = 100 * 1024 * 1024; // GitHub rejects single files over 100 MB
const WARN_FILE = 50 * 1024 * 1024; // GitHub warns above 50 MB
const LFS_MAX = 2000 * 1024 * 1024; // files between 100 MB and 2 GB go through Git LFS (needs the git-lfs program)
const lfsAvailable = () => spawnSync('git', ['lfs', 'version'], { encoding: 'utf8' }).status === 0;

function usage(code = 1) {
  console.log('Usage: node tools/zip2git.mjs <file.zip> <repo-url> [--branch main] [--message "text"]');
  process.exit(code);
}

const args = process.argv.slice(2);
const opt = { branch: 'main', message: '' };
const pos = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--branch') opt.branch = args[++i];
  else if (a === '--message') opt.message = args[++i];
  else if (a === '-h' || a === '--help') usage(0);
  else pos.push(a);
}
if (pos.length !== 2) usage();
const [zipPath, url] = pos;
const token = process.env.GITHUB_TOKEN || process.env.ZIP2GIT_TOKEN || '';
const started = Date.now();

/** Same safety rules as the web app: no absolute paths, no "..", no .git entries. */
function cleanPath(raw) {
  if (raw.includes('\0')) return null;
  const p = raw.replace(/\\/g, '/');
  if (/^([a-zA-Z]:|\/)/.test(p)) return null;
  const parts = p.split('/').filter((s) => s && s !== '.');
  if (parts.some((s) => s === '..' || s.toLowerCase() === '.git')) return null;
  return parts.length ? parts.join('/') : null;
}

function git(cwd, argv, { env = {}, allowFail = false, inherit = false } = {}) {
  const r = spawnSync('git', argv, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env, GIT_TERMINAL_PROMPT: '0' },
    stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    maxBuffer: 1 << 28,
  });
  if (r.error) throw new Error('git is not installed or not on PATH.');
  if (r.status !== 0 && !allowFail) {
    throw new Error(`git ${argv[0]} failed: ${(r.stderr || '').trim() || 'exit ' + r.status}`);
  }
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}

// Remote operations get the token as an HTTP header. It stays out of the URL and out of the process list.
function remoteEnv() {
  if (!token) return {};
  const b64 = Buffer.from(`x-access-token:${token}`).toString('base64');
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.extraHeader',
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${b64}`,
  };
}

function log(msg) { console.log(msg); }
const secs = () => ((Date.now() - started) / 1000).toFixed(1) + 's';

function main() {
  if (!zipPath.toLowerCase().endsWith('.zip')) throw new Error('The first argument must be a .zip file.');
  const size = statSync(zipPath).size;
  log(`Reading ${basename(zipPath)} (${(size / 1048576).toFixed(1)} MB)…`);

  // 1. Extract in memory, applying path and size rules.
  const HAS_LFS = lfsAvailable();
  const skipped = [];
  const raw = unzipSync(new Uint8Array(readFileSync(zipPath)), {
    filter: (f) => {
      if (f.name.endsWith('/')) return false;
      if (/(^|\/)(__MACOSX\/|\.DS_Store$)/.test(f.name)) return false;
      const p = cleanPath(f.name);
      if (!p) throw new Error(`Unsafe path in zip: "${f.name}". Upload rejected.`);
      if (f.originalSize > (HAS_LFS ? LFS_MAX : MAX_FILE)) { skipped.push({ path: p, reason: HAS_LFS ? 'over 2 GB' : 'over 100 MB (install git-lfs to upload files this large)' }); return false; }
      return true;
    },
  });
  const files = [];
  const seen = new Set();
  for (const [name, data] of Object.entries(raw)) {
    const p = cleanPath(name);
    if (!p || seen.has(p)) continue;
    if (data.length > (HAS_LFS ? LFS_MAX : MAX_FILE)) { skipped.push({ path: p, reason: HAS_LFS ? 'over 2 GB' : 'over 100 MB (install git-lfs to upload files this large)' }); continue; }
    seen.add(p);
    files.push({ path: p, data });
  }
  if (!files.length) throw new Error('No usable files found in the zip.');
  files.sort((a, b) => a.path.localeCompare(b.path));
  const big = files.filter((f) => f.data.length > WARN_FILE);
  log(`Extracted ${files.length} files.` + (skipped.length ? ` Skipped ${skipped.length}: ${skipped.slice(0, 3).map((s) => s.path + ' (' + s.reason + ')').join(', ')}` : ''));
  const lfsFiles = files.filter((f) => f.data.length > MAX_FILE);
  if (lfsFiles.length) log(`${lfsFiles.length} file(s) over 100 MB will be stored with Git LFS.`);
  for (const f of big) log(`  warning: ${f.path} is ${(f.data.length / 1048576).toFixed(0)} MB (GitHub warns above 50 MB)`);

  // 2. Clone the target branch shallowly (or start an empty branch for a new repo).
  const work = mkdtempSync(join(tmpdir(), 'zip2git-'));
  try {
    const env = remoteEnv();
    git(work, ['init', '-q']);
    // No background gc/maintenance: it can still be writing when we clean up the temp folder.
    git(work, ['config', 'gc.auto', '0']);
    git(work, ['config', 'maintenance.auto', 'false']);
    git(work, ['remote', 'add', 'origin', url]);
    const ls = git(work, ['ls-remote', '--heads', 'origin', opt.branch], { env });
    if (ls.out) {
      log(`Fetching existing branch "${opt.branch}"…`);
      git(work, ['fetch', '-q', '--depth', '1', 'origin', opt.branch], { env });
      git(work, ['checkout', '-q', '-B', opt.branch, 'FETCH_HEAD']);
    } else {
      log(`Branch "${opt.branch}" does not exist yet. Creating it.`);
      git(work, ['checkout', '-q', '--orphan', opt.branch]);
    }

    // 3. Write the zip contents over the working tree and stage everything.
    for (const f of files) {
      const dest = join(work, f.path);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, f.data);
    }
    if (lfsFiles.length) {
      // The official git-lfs client does the work: it writes pointer files and uploads the real bytes on push.
      git(work, ['lfs', 'install', '--local']);
      for (const f of lfsFiles) git(work, ['lfs', 'track', '--filename', f.path]);
    }
    git(work, ['add', '-A']);
    if (git(work, ['diff', '--cached', '--quiet'], { allowFail: true }).ok) {
      log(`No changes: "${opt.branch}" already matches the zip. Nothing pushed. (${secs()})`);
      return;
    }

    // 4. Commit (with a fallback identity if git has none configured).
    const hasName = git(work, ['config', 'user.name'], { allowFail: true }).ok;
    const hasMail = git(work, ['config', 'user.email'], { allowFail: true }).ok;
    const idEnv = {};
    if (!hasName) Object.assign(idEnv, { GIT_AUTHOR_NAME: 'zip2git', GIT_COMMITTER_NAME: 'zip2git' });
    if (!hasMail) Object.assign(idEnv, { GIT_AUTHOR_EMAIL: 'zip2git@localhost', GIT_COMMITTER_EMAIL: 'zip2git@localhost' });
    const message = opt.message || `Upload ${basename(zipPath)} (${files.length} files)`;
    git(work, ['commit', '-q', '-m', message], { env: idEnv });
    const sha = git(work, ['rev-parse', 'HEAD']).out;
    log(`Committed ${sha.slice(0, 7)} (${secs()}). Pushing…`);

    // 5. One push. No force: if the branch moved meanwhile, git refuses and nothing is overwritten.
    git(work, ['push', 'origin', `HEAD:refs/heads/${opt.branch}`], { env, inherit: true });
    log(`Done in ${secs()}.`);
    const gh = url.match(/github\.com[:/]([^/]+)\/(.+?)(\.git)?\/?$/);
    log(gh ? `Commit: https://github.com/${gh[1]}/${gh[2]}/commit/${sha}` : `Commit: ${sha}`);
  } finally {
    // Cleanup problems must never turn a successful push into a failure.
    try { rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); }
    catch (e) { console.warn(`Note: could not delete temp folder ${work}: ${e.message}`); }
  }
}

try { main(); }
catch (e) { console.error(`Error: ${e.message}`); process.exit(1); }
