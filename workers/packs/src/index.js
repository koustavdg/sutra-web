import { validatePack, ERRORS, LIMITS } from "./validate.js";
import { publishPack, PublishError } from "./publish.js";

export const MAX_BYTES = 256 * 1024; // stricter than the app's 1 MiB: keeps validation inside the Workers Free CPU budget
const MAX_REQUEST = MAX_BYTES + 16 * 1024;
const MESSAGES = {
  ...ERRORS,
  disabled: "Sharing is paused right now. Downloading packs still works.",
  consent: "Please confirm you have the right to share this pack and that it holds no private information.",
  captcha: "The human check failed. Please try again.",
  rateLimited: "Too many uploads from your connection. Please try again in a minute.",
  duplicatePack: "This pack is already in the library.",
  libraryFull: "The library is full for now. Please try again later.",
  busy: "Lots of people are sharing right now. Please try again.",
  githubUnavailable: "Publishing is unavailable right now. Nothing was published; please try again later.",
  catalogCorrupt: "Publishing is unavailable right now. Nothing was published.",
  badRequest: "That request could not be read.",
  notConfigured: "Sharing is not set up yet.",
  forbidden: "This request is not allowed.",
  displayName: "The display name must be 40 characters or fewer, with no links or markup.",
  description: "The description must be 200 characters or fewer, with no links or markup.",
};
const STATUS = { disabled: 503, consent: 400, captcha: 403, rateLimited: 429, duplicatePack: 409, libraryFull: 503, busy: 503, githubUnavailable: 502,
  catalogCorrupt: 502, badRequest: 400, notConfigured: 503, forbidden: 403, tooLarge: 413, displayName: 400, description: 400 };

const respond = (body, status, origin, extra = {}) => new Response(JSON.stringify(body), { status, headers: {
  "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff",
  ...(origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {}), ...extra } });
const error = (code, origin, extra = {}) => respond({ error: code, message: MESSAGES[code] ?? code, ...extra }, STATUS[code] ?? 422, origin);

const badText = (s, max) => [...s].length > max || /[<>\u0000-\u001f\u007f\u2028\u2029]|https?:|www\./i.test(s);

async function verifyTurnstile(token, env, ip) {
  const body = new FormData();
  body.append("secret", env.TURNSTILE_SECRET_KEY); body.append("response", token); if (ip) body.append("remoteip", ip);
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
    const j = r.ok ? await r.json() : {};
    return j.success === true && (!env.TURNSTILE_HOSTNAME || j.hostname === env.TURNSTILE_HOSTNAME);
  } catch { return false; }
}

async function catalog(env, ctx) {
  const key = new Request(`https://catalog.invalid/${env.GITHUB_REPO}`);
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const hit = cache && await cache.match(key);
  if (hit) return hit;
  const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/contents/catalog.json?ref=main`, { headers: {
    accept: "application/vnd.github.raw+json", "user-agent": "sutra-packs-worker", "x-github-api-version": "2022-11-28",
    ...(env.GITHUB_WRITE_TOKEN ? { authorization: `Bearer ${env.GITHUB_WRITE_TOKEN}` } : {}) } });
  if (!r.ok) return respond({ error: "githubUnavailable", message: MESSAGES.githubUnavailable }, 502, "*");
  const res = respond(await r.json(), 200, "*", { "cache-control": "public, max-age=15" });
  if (cache) ctx?.waitUntil?.(cache.put(key, res.clone()));
  return res;
}

// Browsers (iOS Safari especially) ignore the filename of a blob download, so serve the file from a real URL with
// Content-Disposition. The bytes come straight from the packs repo; only UUID paths are accepted, nothing else is fetched.
async function download(env, id, name, ctx) {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const key = new Request(`https://download.invalid/${env.GITHUB_REPO}/${id}`);
  let bytes = cache && (await cache.match(key))?.clone().body;
  if (!bytes) {
    // raw.githubusercontent.com sometimes refuses Cloudflare's shared egress IPs (429/5xx): retry, then use the authenticated API.
    const sources = [
      () => fetch(`https://raw.githubusercontent.com/${env.GITHUB_REPO}/main/packs/${id}.sutrapack`),
      () => fetch(`https://raw.githubusercontent.com/${env.GITHUB_REPO}/main/packs/${id}.sutrapack`),
      () => fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/contents/packs/${id}.sutrapack?ref=main`, { headers: { accept: "application/vnd.github.raw+json",
        "user-agent": "sutra-packs-worker", "x-github-api-version": "2022-11-28", ...(env.GITHUB_WRITE_TOKEN ? { authorization: `Bearer ${env.GITHUB_WRITE_TOKEN}` } : {}) } }),
    ];
    let notFound = 0;
    for (const get of sources) {
      let r; try { r = await get(); } catch (e) { console.log("download_error", String(e)); continue; }
      if (r.ok) { bytes = await r.arrayBuffer(); break; }
      console.log("download_upstream", r.status);
      if (r.status === 404 && ++notFound === 2) break;
    }
    if (!bytes && notFound) return respond({ error: "notFound", message: "That pack was not found." }, 404, "*");
    if (!bytes) return respond({ error: "githubUnavailable", message: "The download is busy right now. Please try again in a moment." }, 502, "*");
    if (cache) ctx?.waitUntil?.(cache.put(key, new Response(bytes, { headers: { "cache-control": "public, max-age=3600" } })));
  }
  return new Response(bytes, { headers: { "content-type": "application/vnd.sutra.pronunciation-pack+json", "content-disposition": `attachment; filename="${name}"`,
    "cache-control": "public, max-age=3600", "x-content-type-options": "nosniff", "access-control-allow-origin": "*" } });
}

export default {
  async fetch(request, env, ctx) {
    env = { GITHUB_REPO: "koustavdg/sutra-pronunciation-packs", ALLOWED_ORIGIN: "https://sutra-reader.com", ...env };
    const url = new URL(request.url);
    const origin = request.headers.get("origin") || "";
    if (request.method === "GET" && url.pathname === "/catalog") return catalog(env, ctx);
    const pack = url.pathname.match(/^\/pack\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/([A-Za-z0-9._-]{1,80}\.sutrapack)$/);
    if (request.method === "GET" && pack) return download(env, pack[1], pack[2], ctx);
    if (request.method === "GET") return respond({ status: "ok", service: "sutra-packs-upload", uploads: env.UPLOADS_ENABLED !== "false" }, 200, "");
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: origin === env.ALLOWED_ORIGIN ? {
      "access-control-allow-origin": origin, "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type",
      "access-control-max-age": "600", vary: "Origin" } : {} });
    if (request.method !== "POST" || url.pathname !== "/submit") return respond({ error: "badRequest", message: MESSAGES.badRequest }, 405, "");
    if (origin !== env.ALLOWED_ORIGIN) return error("forbidden", "");
    if (env.UPLOADS_ENABLED === "false") return error("disabled", origin);
    if (!env.GITHUB_WRITE_TOKEN || !env.TURNSTILE_SECRET_KEY || !env.UPLOAD_LIMITER) return error("notConfigured", origin);
    const declared = Number(request.headers.get("content-length"));
    if (!Number.isFinite(declared) || declared <= 0) return error("badRequest", origin);
    if (declared > MAX_REQUEST) return error("tooLarge", origin);
    const ip = request.headers.get("cf-connecting-ip") || "unknown";
    if (!(await env.UPLOAD_LIMITER.limit({ key: ip })).success) return error("rateLimited", origin);

    let form, file;
    try { form = await request.formData(); file = form.get("file"); } catch { return error("badRequest", origin); }
    if (!file || typeof file === "string") return error("badRequest", origin);
    if (file.size > MAX_BYTES) return error("tooLarge", origin);
    if (form.get("consent") !== "true") return error("consent", origin);
    const displayName = (form.get("displayName") || "").toString().trim();
    if (badText(displayName, 40)) return error("displayName", origin);
    const description = (form.get("description") || "").toString().trim();
    if (badText(description, 200)) return error("description", origin);
    const token = form.get("turnstileToken");
    if (typeof token !== "string" || !token || token.length > 4096 || !(await verifyTurnstile(token, env, ip))) return error("captcha", origin);

    const bytes = new Uint8Array(await file.arrayBuffer());
    const result = validatePack(bytes, { maxBytes: MAX_BYTES });
    if (!result.ok) return error(result.code, origin);
    if (result.entries.length === 0) return error("empty", origin);
    try {
      const entry = await publishPack(env, { bytes, result, displayName, description });
      return respond({ status: "published", entry }, 201, origin);
    } catch (e) {
      if (e instanceof PublishError) { console.log("publish_failed", e.code, e.message); return error(e.code, origin, e.existing ? { existing: e.existing } : {}); }
      console.log("publish_error", String(e)); return error("githubUnavailable", origin);
    }
  },
};
