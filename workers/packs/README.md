# Sutra pronunciation-pack upload Worker

Cloudflare Workers Free, deployed from `sutra-web` by GitHub Actions.

## Deployment
The workflow uses GitHub Actions secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
Set the following **Worker secrets** in Cloudflare after first deployment:
- `TURNSTILE_SECRET_KEY`: Cloudflare Turnstile secret key.
- `GITHUB_WRITE_TOKEN`: fine-grained GitHub token with Contents read/write permission **only** on `koustavdg/sutra-pronunciation-packs`.

No upload succeeds until both secrets are present. Do not commit either secret.
Set up a Turnstile site key for the website frontend separately.

## Security and outstanding work
This is an initial upload API, not yet a public-ready community service.
It validates file shape and size, verifies Turnstile, and commits a UUID-named pack to the separate repository.
Before enabling public uploads: enforce an exact supported `.sutrapack` schema/format identifier,
add server-side submission quotas or rate limiting, moderation/abuse controls,
duplicate detection, and an automatic catalog update strategy.
CORS is not authentication; Turnstile alone does not guarantee spam prevention.
