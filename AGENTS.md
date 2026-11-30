# AGENTS.md — Divergent Capital site

Start with the shared rulebook: https://github.com/elewis17/ai-company-os/blob/main/AGENTS.md. It covers how we work, the approval gate, and UAT. This page is just what's specific to this repo.

## What this is

https://divergentcapitalllc.com/, served by GitHub Pages from this repo.

| Branch | What it holds |
| --- | --- |
| `main` | Vite/React source for the homepage (originally a Lovable project) |
| `gh-pages` | **What's live.** The built homepage plus `alfred/`, `dealstack/`, `lease-lens/`, `uat/`, `CNAME` and `404.html` |

There's no deploy workflow. `gh-pages` is updated by hand, and every push to it goes live right away.

## The rule for `gh-pages`

- Changes only inside `uat/` are previews and don't need approval. Fictional data only, because it's public (just hidden from search).
- Anything else on `gh-pages` goes through a release PR into `gh-pages` (or `main` for the homepage source). Erick merging it is the approval.
- Never remove or break `CNAME`, the root `404.html` (it routes DealStack memo links), or another app's folder.

## Alfred (`gh-pages`, `alfred/`)

- `alfred/index.html` has the page and Atlas. `alfred/cockpit.js` has the app list, order, command palette and shortcuts.
- Bump the `cockpit.js?v=` value in `index.html` whenever `cockpit.js` changes.
- To preview, copy `alfred/` into `uat/alfred/` with the change.

## Homepage source (`main`)

```sh
npm ci
npm run lint
npm run build
```

The build output goes to the root of `gh-pages` (`index.html` and `assets/`). Keep every other folder on `gh-pages` as it is.
