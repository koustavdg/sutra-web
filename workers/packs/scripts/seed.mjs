// Publish starter packs through the SAME validation and single-commit path the Worker uses.
// Usage: GITHUB_WRITE_TOKEN=... node scripts/seed.mjs [--dry-run] [--credit "Name"] pack1.sutrapack pack2.sutrapack
import { readFileSync } from "node:fs";
import { validatePack, summarize } from "../src/validate.js";
import { publishPack } from "../src/publish.js";

const args = process.argv.slice(2);
const dry = args.includes("--dry-run");
const creditAt = args.indexOf("--credit");
const credit = creditAt >= 0 ? args.splice(creditAt, 2)[1] : "";
const files = args.filter((a) => !a.startsWith("--"));
const env = { GITHUB_REPO: process.env.GITHUB_REPO || "koustavdg/sutra-pronunciation-packs", GITHUB_WRITE_TOKEN: process.env.GITHUB_WRITE_TOKEN };
if (!files.length || (!dry && !env.GITHUB_WRITE_TOKEN)) { console.error("usage: GITHUB_WRITE_TOKEN=... node scripts/seed.mjs [--dry-run] [--credit NAME] file.sutrapack ..."); process.exit(2); }

for (const file of files) {
  const bytes = new Uint8Array(readFileSync(file));
  const result = validatePack(bytes, { maxBytes: 256 * 1024 });
  if (!result.ok || !result.entries.length) { console.error(`${file}: refused (${result.code || "empty"})`); process.exitCode = 1; continue; }
  const s = summarize(result);
  if (dry) { console.log(`${file}: valid, "${s.title}", ${s.entryCount} entries, would publish`); continue; }
  try { const e = await publishPack(env, { bytes, result, displayName: credit }); console.log(`${file}: published ${e.id} ("${e.title}")`); }
  catch (e) { console.error(`${file}: ${e.code || "error"}: ${e.message}`); process.exitCode = 1; }
}
