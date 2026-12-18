# Sutra community pronunciation packs: upload Worker

Cloudflare Workers Free. Deployed from `main` by `.github/workflows/deploy-packs-worker.yml`, after `npm test`.
Product requirements: `Sutra Community Pronunciation Packs PRD` (owner copy). Format source of truth:
`koustavdg/sutra` `shared/pronunciation/CONTRACT.md` and `pack.schema.json`.

## What it does
- `GET /catalog`: proxies `catalog.json` from the public packs repo (15 s cache) so new packs show up in under a minute.
- `POST /submit` (multipart: `file`, `turnstileToken`, `consent=true`, optional `displayName`): checks, in order, kill switch, origin, secrets,
  `Content-Length` (256 KiB cap), per-IP rate limit, consent, display name, Turnstile, then the app's exact pack validation (`src/validate.js`),
  then publishes.
- Publishing is **one git commit** (Git Data API, fast-forward only): `packs/<uuid>.sutrapack` (the original uploaded bytes) plus the updated
  `catalog.json`. A pack therefore never exists without its catalog entry. If `main` moved, it retries from the new head (and re-checks for
  duplicates). Duplicate = same entries, regardless of title or file formatting.
- `src/validate.js` is shared with the website (the build copies it to `assets/packs-validate.js`): the browser previews a file with the very code that
  later decides whether to publish it.

## Tests
`npm test` runs the validator against the app's golden fixtures (`test/fixtures`, copied from `koustavdg/sutra` `shared/pronunciation/fixtures`)
and the Worker against a mocked GitHub and Turnstile. When the app's contract changes, re-copy the fixtures and keep `validate.js` in step.

## One-time setup (owner)
1. GitHub secrets for the workflow: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`.
2. After the first deploy, set **Worker secrets** in Cloudflare (never in chat or git):
   - `TURNSTILE_SECRET_KEY`: the Turnstile widget's secret key.
   - `GITHUB_WRITE_TOKEN`: fine-grained token, Contents read/write on `koustavdg/sutra-pronunciation-packs` only.
3. Put the deployed `https://sutra-packs-upload.<account>.workers.dev` URL in `content/packs.json` (`workerUrl`). While it is empty, the page
   browses and downloads but shows "Sharing opens soon". Merge that change to turn sharing on.
4. Seed packs: `GITHUB_WRITE_TOKEN=... node scripts/seed.mjs --credit "Name" path/to/pack.sutrapack` (`--dry-run` first).

## Operating it
- **Pause uploads now**: set `UPLOADS_ENABLED` to `false` (Cloudflare dashboard variable, or edit `wrangler.toml` and deploy). Downloads and the list keep working.
- **Remove a pack**: delete `packs/<id>.sutrapack` and its entry in `catalog.json` in one commit on the packs repo. Git history keeps the old file,
  so for personal data ask GitHub support to purge it.
- **Rotate the GitHub token** on suspected exposure: create a new one, update the Worker secret, revoke the old one.
- Logs hold only error codes (`wrangler tail`); tokens, IPs and file contents are never logged.
- Free-tier limits to watch: Workers 100k requests/day, GitHub API 5,000 requests/hour for the token. The Worker fails closed (clear error, nothing
  published) when either is reached; downloads come from `raw.githubusercontent.com` and keep working.
