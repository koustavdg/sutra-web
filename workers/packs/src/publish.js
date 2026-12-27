// Publish one validated pack: the pack file and the updated catalog.json land in ONE git commit
// (Git Data API, fast-forward only), so a pack can never exist without its catalog entry.
import { sha256Hex, contentHash, summarize } from "./validate.js";

export const MAX_CATALOG_PACKS = 3000; // catalog.json stays well under GitHub's 1 MB API limit
const TRIES = 4;

export class PublishError extends Error {
  constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); }
}

const b64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(s); };

async function gh(env, path, init = {}) {
  const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/${path}`, {
    ...init,
    headers: { authorization: `Bearer ${env.GITHUB_WRITE_TOKEN}`, accept: "application/vnd.github+json", "user-agent": "sutra-packs-worker",
      "x-github-api-version": "2022-11-28", ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers },
  });
  return r;
}
const post = (env, path, body) => gh(env, path, { method: "POST", body: JSON.stringify(body) });

export function catalogEntry(env, { id, bytes, sha256, hash, result, displayName, description, now }) {
  const s = summarize(result);
  return {
    id, title: s.title, authors: s.authors, series: s.series, entryCount: s.entryCount, scopes: s.scopes, sampleWords: s.sampleWords,
    ...(description ? { description } : {}),
    ...(displayName ? { contributor: displayName } : {}),
    format: result.version, fileSize: bytes.length, sha256, contentHash: hash, submittedAt: now, updatedAt: now,
    filePath: `packs/${id}.sutrapack`, downloadUrl: `https://raw.githubusercontent.com/${env.GITHUB_REPO}/main/packs/${id}.sutrapack`, status: "published",
  };
}

/** bytes: the ORIGINAL uploaded bytes (never re-serialised). result: validatePack() output. */
export async function publishPack(env, { bytes, result, displayName, description }) {
  const id = crypto.randomUUID();
  const sha256 = await sha256Hex(bytes), hash = await contentHash(result);
  const entry = catalogEntry(env, { id, bytes, sha256, hash, result, displayName, description, now: new Date().toISOString() });
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const ref = await gh(env, "git/ref/heads/main");
    if (!ref.ok) throw new PublishError("githubUnavailable", `ref ${ref.status}`);
    const head = (await ref.json()).object.sha;
    const commit = await gh(env, `git/commits/${head}`);
    const cat = await gh(env, `contents/catalog.json?ref=${head}`, { headers: { accept: "application/vnd.github.raw+json" } });
    if (!commit.ok || !cat.ok) throw new PublishError("githubUnavailable", `read ${commit.status}/${cat.status}`);
    const catalog = await cat.json();
    if (catalog.version !== 1 || !Array.isArray(catalog.packs)) throw new PublishError("catalogCorrupt", "catalog.json has an unexpected shape");
    const dup = catalog.packs.find((p) => p.contentHash === hash);
    if (dup) throw new PublishError("duplicatePack", "already shared", { existing: dup });
    if (catalog.packs.length >= MAX_CATALOG_PACKS) throw new PublishError("libraryFull", "catalog full");
    const nextCatalog = JSON.stringify({ ...catalog, packs: [entry, ...catalog.packs] }, null, 1) + "\n";
    const blob = await post(env, "git/blobs", { content: b64(bytes), encoding: "base64" });
    if (!blob.ok) throw new PublishError("githubUnavailable", `blob ${blob.status}`);
    const tree = await post(env, "git/trees", { base_tree: (await commit.json()).tree.sha, tree: [
      { path: entry.filePath, mode: "100644", type: "blob", sha: (await blob.json()).sha },
      { path: "catalog.json", mode: "100644", type: "blob", content: nextCatalog },
    ] });
    if (!tree.ok) throw new PublishError("githubUnavailable", `tree ${tree.status}`);
    const made = await post(env, "git/commits", { message: `Add community pack ${id}`, tree: (await tree.json()).sha, parents: [head] });
    if (!made.ok) throw new PublishError("githubUnavailable", `commit ${made.status}`);
    const moved = await gh(env, "git/refs/heads/main", { method: "PATCH", body: JSON.stringify({ sha: (await made.json()).sha, force: false }) });
    if (moved.ok) return entry;
    if (moved.status !== 422) throw new PublishError("githubUnavailable", `ref update ${moved.status}`);
    // 422 = someone else committed first: start again from the new head (duplicate check included)
  }
  throw new PublishError("busy", "too many concurrent uploads");
}
