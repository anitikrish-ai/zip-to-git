# zip-to-git
zip-to-git

## Limits (configurable)
- Zip upload: 1 GB (`NEXT_PUBLIC_MAX_ZIP_MB`, default 1024)
- Total extracted: 1 GB (`NEXT_PUBLIC_MAX_TOTAL_MB`, default 1024)
- Single file: 100 MB, GitHub's per-blob limit (`NEXT_PUBLIC_MAX_FILE_MB`, default 100).
  If your host caps request bodies lower (Vercel is about 4.5 MB), set this to match.
- Files per upload: 20,000

Set these in `.env.local` at build time, then rebuild. Large uploads need enough browser memory: the zip and its contents are held in the tab, so 1 GB needs a desktop browser with roughly 4 GB or more free RAM.

## Security
- Next.js 15.5 and React 19 (Next 14 is end-of-life with open advisories).
- Content-Security-Policy, HSTS, Permissions-Policy and COOP headers.
- State-changing API calls require a matching Origin header.
- Archive sizes are checked on decompressed bytes, not only the header values.
- `@zakisheriff/liquid-glass` is pinned to 0.3.13 instead of `latest`.
