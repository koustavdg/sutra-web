const json = (body, status = 200, origin = "") => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
    ...(origin ? { "access-control-allow-origin": origin, "vary": "Origin" } : {}) }
});
const fail = (message, status, origin) => json({ error: message }, status, origin);
const MAX_BYTES = 256 * 1024;
const validText = (s, max) => typeof s === "string" && s.trim().length > 0 && s.length <= max && !/[<>\x00-\x1f]/.test(s);
function validatePack(p) {
  if (!p || typeof p !== "object" || Array.isArray(p)) return false;
  if (!validText(p.format, 100) || !validText(p.title, 150) || !validText(p.version, 30)) return false;
  if (!Array.isArray(p.entries) || p.entries.length < 1 || p.entries.length > 3000) return false;
  return p.entries.every(e => e && typeof e === "object" && !Array.isArray(e)
    && validText(e.word, 160) && validText(e.respelling, 250)
    && validText(e.scope, 50) && validText(e.author, 150)
    && (e.series === undefined || validText(e.series, 150)));
}
async function verifyTurnstile(token, secret, ip) {
  const body = new FormData();
  body.append("secret", secret);
  body.append("response", token);
  if (ip) body.append("remoteip", ip);
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
  return r.ok && (await r.json()).success === true;
}
function base64Utf8(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}
export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = env.ALLOWED_ORIGIN || "https://sutra-reader.com";
    if (request.method === "GET") return json({ status: "ok", service: "sutra-packs-upload" });
    if (origin !== allowed) return fail("Origin not allowed", 403);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: {
      "access-control-allow-origin": allowed, "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type", "access-control-max-age": "600", "vary": "Origin" } });
    if (request.method !== "POST") return fail("Method not allowed", 405, allowed);
    if (!env.GITHUB_WRITE_TOKEN || !env.TURNSTILE_SECRET_KEY) return fail("Upload service not configured", 503, allowed);
    const length = Number(request.headers.get("content-length") || 0);
    if (length > MAX_BYTES * 2) return fail("Request too large", 413, allowed);
    let raw;
    try { raw = await request.text(); } catch { return fail("Invalid request", 400, allowed); }
    if (new TextEncoder().encode(raw).length > MAX_BYTES * 2) return fail("Request too large", 413, allowed);
    let payload;
    try { payload = JSON.parse(raw); } catch { return fail("Invalid JSON", 400, allowed); }
    if (!validText(payload.turnstileToken, 4096)) return fail("Captcha required", 400, allowed);
    if (!await verifyTurnstile(payload.turnstileToken, env.TURNSTILE_SECRET_KEY, request.headers.get("CF-Connecting-IP"))) return fail("Captcha failed", 403, allowed);
    const pack = payload.pack;
    if (!validatePack(pack)) return fail("Invalid pronunciation pack", 422, allowed);
    const serialized = JSON.stringify(pack, null, 2) + "\n";
    if (new TextEncoder().encode(serialized).length > MAX_BYTES) return fail("Pack too large", 413, allowed);
    // Auto-publish immutable UUID-named submissions; never overwrite existing files.
    const id = crypto.randomUUID();
    const path = "packs/" + id + ".sutrapack";
    const repo = env.GITHUB_REPO || "koustavdg/sutra-pronunciation-packs";
    const response = await fetch("https://api.github.com/repos/" + repo + "/contents/" + path, {
      method: "PUT", headers: { "authorization": "Bearer " + env.GITHUB_WRITE_TOKEN,
        "accept": "application/vnd.github+json", "content-type": "application/json",
        "user-agent": "sutra-packs-worker", "x-github-api-version": "2022-11-28" },
      body: JSON.stringify({ message: "Add community pronunciation pack " + id, content: base64Utf8(serialized), branch: "main" })
    });
    if (!response.ok) return fail("Publishing unavailable", 502, allowed);
    return json({ status: "published", id, path, downloadUrl: "https://raw.githubusercontent.com/" + repo + "/main/" + path }, 201, allowed);
  }
};
