import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { validatePack, fixKey, authorKey, seriesKey, summarize, contentHash } from "../src/validate.js";

const dir = new URL("./fixtures/", import.meta.url);
const read = (p) => new Uint8Array(readFileSync(new URL(p, dir)));
const enc = (o) => new TextEncoder().encode(JSON.stringify(o));
const ENTRY = { word: "Gazeka", respelling: "guh-ZEE-kuh", scope: "global" };
const BASE = { format: "sutra-pronunciation-pack", version: 1, title: "T", entries: [ENTRY] };

test("valid fixtures from the app repo are accepted, with the app's word keys", () => {
  const expected = JSON.parse(readFileSync(new URL("expected-valid.json", dir), "utf8"));
  for (const [name, want] of Object.entries(expected)) {
    const got = validatePack(read("valid/" + name));
    assert.equal(got.ok, true, name);
    assert.equal(got.title, want.title);
    assert.deepEqual(got.entries.map((e) => e.wordKey), [...want.entries, ...want.skipped.map(() => null)].map((e) => e?.wordKey).filter(Boolean), name);
  }
});

test("every committed invalid fixture is rejected with the app's code", () => {
  const rows = readFileSync(new URL("expected-invalid.tsv", dir), "utf8").split("\n").filter((l) => l && !l.startsWith("#"));
  const codes = Object.fromEntries(rows.map((l) => l.split("\t")));
  for (const f of readdirSync(new URL("invalid/", dir))) {
    const name = f.replace(/\.sutrapack$/, "");
    assert.equal(validatePack(read("invalid/" + f)).code, codes[name], name);
  }
});

test("synthetic bombs are rejected with the app's code", () => {
  const letters = (i) => { let s = "W"; do { s += String.fromCharCode(97 + (i % 26)); i = Math.floor(i / 26); } while (i); return s; };
  const bomb = { ...BASE, entries: Array.from({ length: 5001 }, (_, i) => ({ ...ENTRY, word: letters(i) })) };
  assert.equal(validatePack(enc(bomb)).code, "tooManyEntries");
  assert.equal(validatePack(new TextEncoder().encode("[".repeat(100000))).code, "tooDeep");
  const big = enc({ ...BASE });
  const padded = new Uint8Array((1 << 20) + 1).fill(32); padded.set(big);
  assert.equal(validatePack(padded).code, "tooLarge");
  assert.equal(validatePack(enc(BASE), { maxBytes: 10 }).code, "tooLarge"); // site cap is stricter than the contract
});

test("a BOM is allowed; brackets inside strings never confuse the duplicate-key scan", () => {
  const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...enc(BASE)]);
  assert.equal(validatePack(withBom).ok, true);
  assert.equal(validatePack(enc({ ...BASE, title: '{"title": ["x"] }' })).ok, true);
  assert.equal(validatePack(enc({ ...BASE, title: 'a "quoted" \\ title' })).ok, true);
});

test("hostile text is refused", () => {
  const bad = (e) => validatePack(enc({ ...BASE, entries: [{ ...ENTRY, ...e }] })).code;
  assert.equal(bad({ word: "<script>" }), "badCharacters");
  assert.equal(bad({ respelling: "javascript:1" }), "badCharacters");
  assert.equal(bad({ respelling: "-oops" }), "badCharacters");
});

test("keys match the app's normalise.tsv goldens", () => {
  const fns = { word: fixKey, author: authorKey, series: seriesKey };
  const rows = readFileSync(new URL("normalise.tsv", dir), "utf8").split("\n").filter((l) => l && !l.startsWith("#"));
  assert.equal(rows.length, 54);
  for (const row of rows) {
    const [kind, input, key = ""] = row.split("\t");
    assert.equal(fns[kind](input), key, `${kind}: ${input}`);
  }
});

test("Wodehouse sample pack validates and summarises", async () => {
  const r = validatePack(read("valid/pg-wodehouse.sutrapack"));
  assert.equal(r.ok, true);
  const s = summarize(r);
  assert.deepEqual(s.authors, ["P. G. Wodehouse"]);
  assert.equal(s.entryCount, 40);
  assert.deepEqual(s.scopes, { global: 0, author: 40, series: 0 });
});

test("content hash ignores order, title and formatting", async () => {
  const a = validatePack(enc({ ...BASE, entries: [ENTRY, { ...ENTRY, word: "Ripton", respelling: "RIP-tun" }] }));
  const b = validatePack(enc({ ...BASE, title: "Other", entries: [{ ...ENTRY, word: "ripton", respelling: "rip-tun" }, ENTRY] }));
  assert.equal(await contentHash(a), await contentHash(b));
});

test("failures say which entries are at fault", () => {
  const dup = validatePack(read("invalid/duplicate-entry.sutrapack"));
  assert.equal(dup.code, "duplicateEntry");
  assert.match(dup.detail, /"Gazeka" \(entry 1\) and "GAZEKA" \(entry 2\), every book/);
  assert.match(validatePack(read("invalid/markup-in-word.sutrapack")).detail, /entry 1: "<b>x<\/b>"/);
});

test("a phrase needs a version 2 pack, and the message says how to get one", () => {
  const pack = (version, ...words) => validatePack(enc({ ...BASE, version, entries: words.map((word) => ({ ...ENTRY, word })) }));
  assert.equal(pack(1, "Abu Simbel").code, "badCharacters");
  assert.match(pack(1, "Abu Simbel").detail, /"Abu Simbel" is a phrase.*Sutra 3\.0.*1\.8/);
  const ok = pack(2, "Abu Simbel", "Mon Dieu", "Gazeka");
  assert.deepEqual([ok.ok, ok.version, ok.entries.map((e) => e.wordKey)], [true, 2, ["abu simbel", "mon dieu", "gazeka"]]);
  assert.equal(pack(2, "Abu Simbel", "ABU SIMBEL").code, "duplicateEntry");
  assert.match(pack(2, "a b c d e f g h j").detail, /at most 8 words/);
});
