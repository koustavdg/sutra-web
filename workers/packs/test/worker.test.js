import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../src/index.js";

const ORIGIN = "https://sutra-reader.com";
const PACK = readFileSync(new URL("./fixtures/valid/pg-wodehouse.sutrapack", import.meta.url));
const baseEnv = (over = {}) => ({ GITHUB_WRITE_TOKEN: "t", TURNSTILE_SECRET_KEY: "s", ALLOWED_ORIGIN: ORIGIN,
  UPLOAD_LIMITER: { limit: async () => ({ success: true }) }, ...over });

// Plain stand-in for a Workers Request: undici will not let tests set content-length, Workers always supplies it.
function request({ bytes = PACK, token = "tok", consent = "true", origin = ORIGIN, length, extra = {} } = {}) {
  const form = new FormData();
  form.set("file", new Blob([bytes]), "x.sutrapack"); form.set("turnstileToken", token); form.set("consent", consent);
  for (const [k, v] of Object.entries(extra)) form.set(k, v);
  const size = length ?? bytes.length + 1000;
  return { method: "POST", url: "https://w.example/submit", headers: new Headers({ origin, "content-length": String(size) }), formData: async () => form };
}

/** Fake GitHub + Turnstile. `catalogs` is a queue of catalog states, `conflicts` makes the first N ref updates fail 422. */
function fakeNet({ turnstile = true, catalog = { version: 1, packs: [] }, conflicts = 0, down = false } = {}) {
  const log = [], writes = [];
  let conflictsLeft = conflicts;
  globalThis.fetch = async (url, init = {}) => {
    url = String(url); log.push(`${init.method || "GET"} ${url.replace("https://api.github.com/repos/koustavdg/sutra-pronunciation-packs/", "")}`);
    const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
    if (url.includes("siteverify")) return json({ success: turnstile, hostname: "sutra-reader.com" });
    if (down) return json({}, 503);
    if (url.endsWith("git/ref/heads/main") && !init.method) return json({ object: { sha: "head" + conflictsLeft } });
    if (url.includes("git/commits/head")) return json({ tree: { sha: "tree" } });
    if (url.includes("contents/catalog.json")) return json(catalog);
    if (url.endsWith("git/blobs")) { writes.push(["blob", JSON.parse(init.body)]); return json({ sha: "blobsha" }, 201); }
    if (url.endsWith("git/trees")) { writes.push(["tree", JSON.parse(init.body)]); return json({ sha: "newtree" }, 201); }
    if (url.endsWith("git/commits")) { writes.push(["commit", JSON.parse(init.body)]); return json({ sha: "newcommit" }, 201); }
    if (init.method === "PATCH") { writes.push(["ref", JSON.parse(init.body)]); return conflictsLeft-- > 0 ? json({}, 422) : json({}); }
    throw new Error("unexpected " + url);
  };
  return { log, writes };
}
const code = async (res) => (await res.json()).error;

test("publishes the original bytes and the catalog in ONE fast-forward commit", async () => {
  const net = fakeNet();
  const res = await worker.fetch(request({ extra: { displayName: "Koustav" } }), baseEnv());
  assert.equal(res.status, 201);
  const { entry } = await res.json();
  assert.equal(entry.title, "P. G. Wodehouse"); assert.equal(entry.entryCount, 40); assert.deepEqual(entry.authors, ["P. G. Wodehouse"]);
  assert.equal(entry.contributor, "Koustav");
  assert.match(entry.downloadUrl, /^https:\/\/raw\.githubusercontent\.com\/koustavdg\/sutra-pronunciation-packs\/main\/packs\/[0-9a-f-]{36}\.sutrapack$/);
  const blob = net.writes.find((w) => w[0] === "blob")[1];
  assert.deepEqual(Buffer.from(blob.content, "base64"), PACK); // byte-identical, not re-serialised
  const tree = net.writes.find((w) => w[0] === "tree")[1].tree;
  assert.deepEqual(tree.map((t) => t.path), [entry.filePath, "catalog.json"]);
  assert.equal(JSON.parse(tree[1].content).packs[0].id, entry.id);
  assert.deepEqual(net.writes.at(-1), ["ref", { sha: "newcommit", force: false }]);
});

test("the catalog records the pack's format version, and the same phrases are refused as a repeat", async () => {
  const phrases = readFileSync(new URL("./fixtures/valid/phrases.sutrapack", import.meta.url));
  fakeNet();
  assert.equal((await (await worker.fetch(request(), baseEnv())).json()).entry.format, 1);
  const { entry } = await (await worker.fetch(request({ bytes: phrases }), baseEnv())).json();
  assert.equal(entry.format, 2);
  fakeNet({ catalog: { version: 1, packs: [entry] } });
  const renamed = JSON.parse(phrases); renamed.title = "Other"; renamed.entries.reverse();
  assert.equal(await code(await worker.fetch(request({ bytes: Buffer.from(JSON.stringify(renamed)) }), baseEnv())), "duplicatePack");
});

test("stores an optional description in the catalog and refuses links in it", async () => {
  fakeNet();
  const res = await worker.fetch(request({ extra: { description: "Names from the nine novels" } }), baseEnv());
  assert.equal((await res.json()).entry.description, "Names from the nine novels");
  const bad = await worker.fetch(request({ extra: { description: "see www.example.com" } }), baseEnv());
  assert.equal(await code(bad), "description");
});

test("retries from the new head on a push conflict, and re-checks duplicates", async () => {
  const net = fakeNet({ conflicts: 2 });
  assert.equal((await worker.fetch(request(), baseEnv())).status, 201);
  assert.equal(net.writes.filter((w) => w[0] === "ref").length, 3);
});

test("gives up with 'busy' when the branch keeps moving; nothing is claimed published", async () => {
  fakeNet({ conflicts: 99 });
  const res = await worker.fetch(request(), baseEnv());
  assert.equal(res.status, 503); assert.equal(await code(res), "busy");
});

test("duplicate content is refused even with a different title", async () => {
  fakeNet();
  const first = await (await worker.fetch(request(), baseEnv())).json();
  const renamed = JSON.parse(PACK.toString()); renamed.title = "Renamed";
  fakeNet({ catalog: { version: 1, packs: [first.entry] } });
  const res = await worker.fetch(request({ bytes: Buffer.from(JSON.stringify(renamed)) }), baseEnv());
  assert.equal(res.status, 409); assert.equal(await code(res), "duplicatePack");
});

test("rejections happen before any GitHub write", async () => {
  const cases = [
    ["wrong origin", request({ origin: "https://evil.example" }), baseEnv(), "forbidden"],
    ["kill switch", request(), baseEnv({ UPLOADS_ENABLED: "false" }), "disabled"],
    ["secret missing", request(), baseEnv({ GITHUB_WRITE_TOKEN: "" }), "notConfigured"],
    ["limiter missing fails closed", request(), baseEnv({ UPLOAD_LIMITER: undefined }), "notConfigured"],
    ["rate limited", request(), baseEnv({ UPLOAD_LIMITER: { limit: async () => ({ success: false }) } }), "rateLimited"],
    ["no consent", request({ consent: "false" }), baseEnv(), "consent"],
    ["bad display name", request({ extra: { displayName: "<b>x</b>" } }), baseEnv(), "displayName"],
    ["no captcha token", request({ token: "" }), baseEnv(), "captcha"],
    ["not a pack", request({ bytes: Buffer.from('{"hello":1}') }), baseEnv(), "notAPack"],
    ["hostile entry", request({ bytes: Buffer.from(JSON.stringify({ format: "sutra-pronunciation-pack", version: 1, title: "t", entries: [{ word: "<img>", respelling: "a", scope: "global" }] })) }), baseEnv(), "badCharacters"],
    ["empty pack", request({ bytes: Buffer.from('{"format":"sutra-pronunciation-pack","version":1,"title":"E","entries":[]}') }), baseEnv(), "empty"],
    ["over 256 KiB", request({ bytes: Buffer.alloc(300 * 1024, 32) }), baseEnv(), "tooLarge"],
  ];
  for (const [name, req, env, want] of cases) {
    const net = fakeNet();
    const res = await worker.fetch(req, env);
    assert.equal(await code(res), want, name);
    assert.ok(!net.writes.length, name + " wrote to GitHub");
  }
});

test("failed human check never reaches GitHub", async () => {
  const net = fakeNet({ turnstile: false });
  const res = await worker.fetch(request(), baseEnv());
  assert.equal(await code(res), "captcha");
  assert.ok(!net.log.some((l) => l.includes("git/")));
});

test("GitHub outage gives an honest error, not success", async () => {
  fakeNet({ down: true });
  const res = await worker.fetch(request(), baseEnv());
  assert.equal(res.status, 502); assert.equal(await code(res), "githubUnavailable");
});

test("a zero content-length is refused before the body is parsed", async () => {
  fakeNet();
  assert.equal(await code(await worker.fetch(request({ length: 0 }), baseEnv())), "badRequest");
});

test("GET /catalog proxies catalog.json with a short cache; health check works", async () => {
  fakeNet({ catalog: { version: 1, packs: [{ id: "x" }] } });
  const res = await worker.fetch(new Request("https://w.example/catalog"), baseEnv());
  assert.equal(res.headers.get("cache-control"), "public, max-age=15");
  assert.equal((await res.json()).packs[0].id, "x");
  assert.equal((await (await worker.fetch(new Request("https://w.example/"), baseEnv())).json()).status, "ok");
});

test("GET /pack/<id>/<name>.sutrapack serves the stored bytes as a named download; other paths are refused", async () => {
  const id = "2adca39f-d231-4cdc-9b1a-540da10040aa";
  let fetched;
  globalThis.fetch = async (u) => { fetched = String(u); return new Response(PACK, { status: 200 }); };
  const res = await worker.fetch(new Request(`https://w.example/pack/${id}/P-G-Wodehouse.sutrapack`), baseEnv());
  assert.equal(res.headers.get("content-disposition"), 'attachment; filename="P-G-Wodehouse.sutrapack"');
  assert.equal(res.headers.get("content-type"), "application/vnd.sutra.pronunciation-pack+json");
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), PACK);
  assert.equal(fetched, `https://raw.githubusercontent.com/koustavdg/sutra-pronunciation-packs/main/packs/${id}.sutrapack`);
  fetched = null;
  for (const bad of [`/pack/../../x/a.sutrapack`, `/pack/${id}/a.txt`, `/pack/${id}/..%2Fx.sutrapack`, `/pack/not-a-uuid/a.sutrapack`]) {
    const r = await worker.fetch(new Request("https://w.example" + bad), baseEnv());
    assert.notEqual(r.headers.get("content-disposition"), 'attachment; filename="a.sutrapack"');
  }
  assert.equal(fetched, null, "no upstream request for refused paths");
  globalThis.fetch = async () => new Response("", { status: 404 });
  assert.equal((await worker.fetch(new Request(`https://w.example/pack/${id}/a.sutrapack`), baseEnv())).status, 404);
});

test("download survives raw.githubusercontent refusing the Worker: retry, then authenticated API; honest errors otherwise", async () => {
  const id = "2adca39f-d231-4cdc-9b1a-540da10040aa", path = `/pack/${id}/a.sutrapack`;
  const get = () => worker.fetch(new Request("https://w.example" + path), baseEnv());
  const calls = [];
  globalThis.fetch = async (u, init) => { calls.push(String(u)); return String(u).startsWith("https://api.github.com") ? new Response(PACK) : new Response("", { status: 429 }); };
  const res = await get();
  assert.equal(res.status, 200);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), PACK);
  assert.equal(calls.length, 3); assert.match(calls[2], /api\.github\.com.*contents\/packs\//);
  globalThis.fetch = async () => new Response("", { status: 503 });
  const down = await get(); assert.equal(down.status, 502); assert.equal((await down.json()).error, "githubUnavailable");
  globalThis.fetch = async () => new Response("", { status: 404 });
  assert.equal((await get()).status, 404);
});
