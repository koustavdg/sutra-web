// Sutra pronunciation pack (.sutrapack v1) validator. Single source of truth for the Worker AND the
// website (build copies this file to assets/packs-validate.js). Mirrors koustavdg/sutra
// shared/pronunciation/CONTRACT.md + reference/pron.py: same checks, same order, same error codes.
// Pure ES module, no dependencies: runs in Workers, browsers and Node.

export const FORMAT = "sutra-pronunciation-pack";
export const LIMITS = { bytes: 1 << 20, entries: 5000, title: 80, word: 40, respelling: 80, name: 120, depth: 4 };
export const ERRORS = {
  tooLarge: "This file is too large.",
  notJson: "This is not a readable JSON file. Export it again from Sutra without editing it.",
  tooDeep: "This file is nested too deeply to be a pronunciation pack.",
  duplicateKey: "This file repeats a field name, so Sutra would reject it.",
  notAPack: "This is not a Sutra pronunciation pack.",
  badVersion: "This pack version is not supported yet (only version 1).",
  schema: "This pack has missing, extra or wrongly typed fields.",
  tooManyEntries: "This pack has more than 5,000 entries.",
  controlChars: "A title, word or name contains hidden control characters.",
  badCharacters: "A word or respelling contains characters Sutra does not accept (markup, digits or symbols).",
  duplicateEntry: "Two entries fix the same word for the same scope.",
  empty: "This pack has no entries, so there is nothing to share.",
};

const SCOPES = ["series", "author", "global"];
const LETTER = "\\p{L}\\p{Nl}\\p{No}"; // Python [^\W\d_]: alphanumerics minus decimal digits and underscore
const WORD_RE = new RegExp(`^[${LETTER}](?:[${LETTER}]|['’\\- ])*$`, "u");
const RESPELL_RE = new RegExp(`^[${LETTER}](?:[${LETTER}]|['’\\- ])*$`, "u");
const CONTROL_RE = /[\u0000-\u001f\u007f\u2028\u2029]/;
const len = (s) => [...s].length; // code points, as Python len()

const nfkc = (s) => s.normalize("NFKC").replace(/[’ʼ]/g, "'").replace(/[‐‑]/g, "-");
const foldMarks = (s) => s.normalize("NFD").replace(/\p{Mn}/gu, "");
const squash = (s) => s.replace(/\s+/g, " ").trim();

export function wordKey(word) {
  let s = nfkc(word).toLowerCase().replace(/^[^\p{L}\p{N}_]+|[^\p{L}\p{N}_]+$/gu, "");
  s = s.replace(new RegExp(`(?<=[${LETTER}])'s$`, "u"), "");
  return new RegExp(`^[${LETTER}]+(?:['\\-][${LETTER}]+)*$`, "u").test(s) ? s : "";
}
export function authorKey(name) {
  let s = nfkc(name);
  if (s.split(",").length === 2) { const [last, first] = s.split(","); s = first.trim() + " " + last.trim(); }
  s = foldMarks(s).toLowerCase().replace(/\./g, " ").replace(/,/g, " ");
  return squash(s.replace(/[^\p{L}\p{N}_' \-]|_/gu, " "));
}
export function seriesKey(name) {
  let s = foldMarks(nfkc(name)).toLowerCase().replace(/'/g, "");
  s = squash(s.replace(/[^\p{L}\p{N}_ ]|_/gu, " "));
  return s.replace(/^(the|a|an) /, "");
}

// JSON.parse silently keeps the last of two equal keys; walk the tokens to find repeats.
function hasDuplicateKey(raw) {
  const stack = []; // one Set of keys per open object, null for arrays
  const re = /"(?:[^"\\]|\\.)*"|[{}\[\],:]/g; // strings are consumed whole, so brackets inside them are never seen
  let m, prev = null;
  while ((m = re.exec(raw)) !== null) {
    const t = m[0];
    if (t[0] === '"') { prev = JSON.parse(t); continue; }
    if (t === "{") stack.push(new Set());
    else if (t === "[") stack.push(null);
    else if (t === "}" || t === "]") stack.pop();
    else if (t === ":") {
      const keys = stack[stack.length - 1];
      if (keys) { if (keys.has(prev)) return true; keys.add(prev); }
    }
    prev = null;
  }
  return false;
}

function nestingOk(raw) {
  let depth = 0, inStr = false, esc = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inStr) { if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') inStr = false; }
    else if (ch === '"') inStr = true;
    else if (ch === "[" || ch === "{") { if (++depth > LIMITS.depth) return false; }
    else if (ch === "]" || ch === "}") depth--;
  }
  return true;
}

const clean = (s, limit) => typeof s === "string" && len(s) > 0 && len(s) <= limit && !CONTROL_RE.test(s);
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const fail = (code, detail) => ({ ok: false, code, ...(detail ? { detail } : {}) });

/** bytes: Uint8Array of the original file. opts.maxBytes lowers the contract's 1 MiB cap. */
export function validatePack(bytes, opts = {}) {
  if (bytes.length > Math.min(opts.maxBytes ?? LIMITS.bytes, LIMITS.bytes)) return fail("tooLarge");
  let raw;
  try { raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return fail("notJson"); }
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
  if (!nestingOk(raw)) return fail("tooDeep");
  let pack;
  try { pack = JSON.parse(raw); } catch { return fail("notJson"); }
  if (hasDuplicateKey(raw)) return fail("duplicateKey");
  if (!isObject(pack) || pack.format !== FORMAT) return fail("notAPack");
  if (typeof pack.version !== "number" || pack.version !== 1) return fail("badVersion");
  const keys = Object.keys(pack);
  if (keys.length !== 4 || !["format", "version", "title", "entries"].every((k) => keys.includes(k))) return fail("schema");
  if (!Array.isArray(pack.entries)) return fail("schema");
  if (pack.entries.length > LIMITS.entries) return fail("tooManyEntries");
  if (typeof pack.title !== "string" || len(pack.title) < 1 || len(pack.title) > LIMITS.title) return fail("schema");
  if (!clean(pack.title, LIMITS.title)) return fail("controlChars");
  const entries = [], seen = new Map();
  let n = 0;
  for (const e of pack.entries) {
    n++;
    if (!isObject(e)) return fail("schema", `entry ${n}`);
    const need = { global: [], author: ["author"], series: ["series", "author"] }[e.scope];
    if (!SCOPES.includes(e.scope) || !need) return fail("schema", `entry ${n}: unknown scope`);
    const want = ["word", "respelling", "scope", ...need].sort().join();
    if (Object.keys(e).sort().join() !== want) return fail("schema", `entry ${n}: wrong fields`);
    if (!Object.values(e).every((v) => typeof v === "string")) return fail("schema", `entry ${n}: not text`);
    for (const [k, lim] of [["word", LIMITS.word], ["respelling", LIMITS.respelling], ["author", LIMITS.name], ["series", LIMITS.name]]) {
      if (k in e) {
        if (len(e[k]) > lim || !e[k].trim()) return fail("schema", `entry ${n}: ${k} is empty or too long`);
        if (!clean(e[k], lim)) return fail("controlChars", `entry ${n}`);
      }
    }
    if (!WORD_RE.test(e.word) || !RESPELL_RE.test(e.respelling)) return fail("badCharacters", `entry ${n}: "${e.word.slice(0, 40)}" / "${e.respelling.slice(0, 40)}"`);
    const slot = [wordKey(e.word), e.scope, e.scope === "series" ? seriesKey(e.series) : "", "author" in e ? authorKey(e.author) : ""].join("\u0001");
    if (seen.has(slot)) {
      const first = seen.get(slot);
      if (!slot.split("\u0001")[0]) { // empty word key = the word has a space (or digit/odd joiner): Sutra can only fix single words
        const spaced = pack.entries.filter((x) => isObject(x) && typeof x.word === "string" && !wordKey(x.word)).length;
        return fail("duplicateEntry", `${spaced} entries are more than one word (for example "${first.word}" and "${e.word}"). Sutra fixes one word at a time, so those entries can't be used and count as repeats. Remove them or list each word separately`);
      }
      return fail("duplicateEntry", `"${first.word}" (entry ${first.n}) and "${e.word}" (entry ${n}), ${e.scope === "global" ? "every book" : e.scope + ": " + (e.series ? e.series + " / " : "") + e.author}`);
    }
    seen.set(slot, { word: e.word, n });
    entries.push({ ...e, wordKey: slot.split("\u0001")[0], slot });
  }
  return { ok: true, title: pack.title, entries };
}

/** Facts for the catalog and the preview. Packs have no pack-level author: derive it from the entries. */
export function summarize(result) {
  const scopes = { global: 0, author: 0, series: 0 };
  const authors = new Map(), series = new Map();
  for (const e of result.entries) {
    scopes[e.scope]++;
    if (e.author) authors.set(authorKey(e.author), authors.get(authorKey(e.author)) ?? e.author);
    if (e.series) series.set(seriesKey(e.series), series.get(seriesKey(e.series)) ?? e.series);
  }
  return {
    title: result.title, entryCount: result.entries.length, scopes,
    authors: [...authors.values()], series: [...series.values()],
    sampleWords: result.entries.slice(0, 12).map((e) => e.word),
  };
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
export const sha256Hex = async (bytes) => hex(await crypto.subtle.digest("SHA-256", bytes));
/** Same entries (any order, any title, any file formatting) give the same hash: used to refuse re-uploads. */
export async function contentHash(result) {
  const lines = result.entries.map((e) => e.slot + "\u0001" + nfkc(e.respelling).toLowerCase()).sort();
  return sha256Hex(new TextEncoder().encode(lines.join("\n")));
}
