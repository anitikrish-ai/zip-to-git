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

## Features
- **Ignore patterns**: skip files by pattern (`*.log`, `dist/`, `.DS_Store`, `src/legacy/`). One-tap presets, remembered between visits.
- **Drag and drop** zip files or whole folders onto the drop area.
- **Wake lock + leave warning**: the screen stays on during an upload, and closing the tab mid-upload asks first.
- **Time left** estimate while uploading, an **offline banner**, **Copy link** and **Upload another** after a commit.
- **Crash safety**: error screens instead of blank pages, unexpected errors shown as messages, timeouts on every request, clear messages for missing OAuth settings or host body-size limits.
- **Performance** (Settings): *Max smooth* mode, a live FPS meter, and the detected display refresh rate (60/90/120/144 Hz).

## Smoothness notes
Animations use only `transform` and `opacity`, long loops yield to the browser every 5 ms (a 120 Hz frame is about 8.3 ms), and zip unpacking runs in a worker. The frame rate is capped by the screen and browser: a 60 Hz display shows 60 fps at most. Turn on the FPS meter in Settings to see what your device reaches.

## Very large files (100 MB to 2 GB)
GitHub rejects normal files over 100 MB, so bigger files are stored with **Git LFS**:
- **Web app:** files over 100 MB are detected automatically. The real bytes go to Git LFS (straight from the browser when allowed, otherwise relayed through the app's server and streamed, never held in memory), and the commit contains a small pointer file plus a `.gitattributes` entry. The review screen lists these files first. Progress shows MB sent and time left, and the screen stays awake.
- **Command line:** install [git-lfs](https://git-lfs.com) and run `tools/zip2git.mjs` as usual. Files over 100 MB are tracked and uploaded by the official LFS client.
- **Limits:** about 2 GB per file and per zip (`NEXT_PUBLIC_MAX_LFS_MB`, `NEXT_PUBLIC_MAX_ZIP_MB`, `NEXT_PUBLIC_MAX_TOTAL_MB`). LFS storage and bandwidth are limited by your GitHub plan.
- **Hosting note:** serverless hosts such as Vercel cap request bodies at about 4.5 MB, so the relay cannot carry big files there. Direct browser upload still can; if the browser blocks it, use the CLI or self-host (Node server, Docker, VPS).
- **Memory:** the browser holds the zip and its contents in RAM. Use a desktop browser for 1 GB+ files; phones will usually run out of memory first.
