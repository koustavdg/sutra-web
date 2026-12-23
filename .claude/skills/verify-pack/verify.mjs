// Maintainer tool: list, check and mark community pronunciation packs.
// Usage: node verify.mjs list | check <id> | mark <id> | unmark <id>
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validatePack, sha256Hex } from "../../../workers/packs/src/validate.js";

const REPO = "koustavdg/sutra-pronunciation-packs";
const [cmd, id] = process.argv.slice(2);
const run = (bin, args, cwd) => execFileSync(bin, args, { cwd, encoding: "utf8" });
// The API, not raw.githubusercontent.com, so a just-published pack is never stale.
const read = (path) => execFileSync("gh", ["api", `repos/${REPO}/contents/${path}`, "-H", "Accept: application/vnd.github.raw+json"]);
const find = (catalog) => catalog.packs.find((p) => p.id === id) ?? fail(`No pack with id ${id}`);
function fail(message) { console.error(message); process.exit(1); }

if (cmd === "list") {
  for (const p of JSON.parse(read("catalog.json")).packs) console.log(`${p.verified ? "checked  " : "unchecked"}  ${p.id}  ${p.entryCount}  ${p.title}`);
} else if (cmd === "check") {
  const entry = find(JSON.parse(read("catalog.json")));
  const bytes = read(`packs/${entry.id}.sutrapack`);
  const result = validatePack(new Uint8Array(bytes));
  if (!result.ok) fail(`INVALID: ${result.code} ${result.detail ?? ""}`);
  if (await sha256Hex(bytes) !== entry.sha256) fail("INVALID: file does not match the catalog checksum");
  console.log(`${entry.title}\nDescription: ${entry.description ?? "-"}\nCredit: ${entry.contributor ?? "-"}\n`);
  for (const e of result.entries) {
    const same = e.word.toLowerCase() === e.respelling.toLowerCase();
    console.log([e.word, e.respelling, e.scope, e.series ?? "", e.author ?? "", same ? "SAME AS WORD" : "", e.wordKey ? "" : "NEVER MATCHES (not one word)"].join("\t"));
  }
} else if (cmd === "mark" || cmd === "unmark") {
  const dir = mkdtempSync(join(tmpdir(), "packs-"));
  try {
    run("gh", ["repo", "clone", REPO, dir, "--", "--depth", "1", "-q"]);
    const file = join(dir, "catalog.json");
    const catalog = JSON.parse(readFileSync(file, "utf8"));
    const entry = find(catalog);
    if (cmd === "mark") entry.verified = true; else delete entry.verified;
    writeFileSync(file, JSON.stringify(catalog, null, 1) + "\n");
    run("git", ["commit", "-qam", `${cmd === "mark" ? "Mark" : "Unmark"} pack ${id} as checked`], dir);
    run("git", ["push", "-q"], dir); // rejected if an upload landed meanwhile: just run it again
    console.log(`${cmd}ed: ${entry.title}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
} else fail("Usage: node verify.mjs list | check <id> | mark <id> | unmark <id>");
