# zip-to-git
zip-to-git

## Limits (configurable)
- Zip upload: 1 GB (`NEXT_PUBLIC_MAX_ZIP_MB`, default 1024)
- Total extracted: 1 GB (`NEXT_PUBLIC_MAX_TOTAL_MB`, default 1024)
- Single file: 100 MB, GitHub's per-blob limit (`NEXT_PUBLIC_MAX_FILE_MB`, default 100).
  If your host caps request bodies lower (Vercel is about 4.5 MB), set this to match.
- Files per upload: 100,000 (the web uploader is still rate-limited by GitHub; use the CLI above for very large file counts)

Set these in `.env.local` at build time, then rebuild. Large uploads need enough browser memory: the zip and its contents are held in the tab, so 1 GB needs a desktop browser with roughly 4 GB or more free RAM.

## Security
- Next.js 15.5 and React 19 (Next 14 is end-of-life with open advisories).
- Content-Security-Policy, HSTS, Permissions-Policy and COOP headers.
- State-changing API calls require a matching Origin header.
- Archive sizes are checked on decompressed bytes, not only the header values.
- `@zakisheriff/liquid-glass` is pinned to 0.3.13 instead of `latest`.

## Large uploads: command-line tool (recommended)
The web uploader sends one GitHub API request per file, which GitHub rate-limits to roughly 500 files per hour. For projects with thousands of files, use the CLI instead. It builds the commit locally and sends it in a single `git push`.

```
npm install
GITHUB_TOKEN=ghp_xxx node tools/zip2git.mjs big.zip https://github.com/you/repo.git --branch main --message "Upload"
```

- Needs Node 18+ and git 2.31+.
- Create the GitHub repo first (empty is fine). Use a token with `repo` scope.
- Existing files not in the zip are kept, same as the web uploader.
- Never force-pushes. If the branch changed meanwhile, the push is refused and nothing is overwritten.
- Files over 100 MB are skipped and reported.

## Web uploader speed
Text files are sent inline in tree requests, about 1000 files per request, instead of one request per file. Binary files and files over 4 MB still need one request each, because GitHub's inline content only takes text. For an upload with 45,000 text files and about 800 binary files, expect roughly an hour, mostly waiting on GitHub's hourly limit of 500 content-creating requests. Blobs already uploaded are reused if you retry in the same browser session.
