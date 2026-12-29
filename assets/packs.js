// Community Pronunciation Packs page: browse, download, check and share .sutrapack files.
// All text from files and the catalog is inserted with textContent (never innerHTML).
import { validatePack, summarize, ERRORS, sha256Hex, authorKey, seriesKey } from "./packs-validate.js";

const cfg = JSON.parse(document.getElementById("packs-config").textContent);
const $ = (id) => document.getElementById(id);
const RAW = `https://raw.githubusercontent.com/${cfg.repo}/main/`;
const worker = (cfg.workerUrl || "").replace(/\/$/, "");
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const SCOPE_LABEL = { global: "Every book", author: "Author", series: "Series" };

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (v === false || v == null) continue; k === "class" ? (el.className = v) : el.setAttribute(k, v === true ? "" : v); }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const fileName = (title) => (String(title).normalize("NFKD").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "pronunciation-pack") + ".sutrapack";

// ---------------------------------------------------------------- catalog
const arr = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");
const validEntry = (p) => p && typeof p === "object" && UUID.test(p.id) && typeof p.title === "string" && Number.isInteger(p.entryCount)
  && arr(p.authors) && arr(p.series) && arr(p.sampleWords) && typeof p.downloadUrl === "string"
  && p.downloadUrl === `${RAW}packs/${p.id}.sutrapack` && p.scopes && typeof p.scopes === "object";
let packs = [];
const fresh = new Set(); // packs this visitor just published: kept in the list even if a cached catalog lags
const state = { q: "", scope: "", sort: "new" };

async function loadCatalog() {
  for (const url of [worker && `${worker}/catalog`, `${RAW}catalog.json`].filter(Boolean)) {
    try {
      const r = await fetch(url, { cache: "no-cache" });
      const c = r.ok ? await r.json() : null;
      if (c && c.version === 1 && Array.isArray(c.packs)) return c.packs.filter(validEntry);
    } catch { /* try the next source */ }
  }
  throw new Error("catalog unavailable");
}

// Apps before these versions refuse a version 2 pack (one that can hold phrases).
const needsNewApp = (p) => p.format === 2;
const names = (list) => list.length > 2 ? `${list.slice(0, 2).join(", ")} and ${list.length - 2} more` : list.join(" and ");
// What the pack applies to. Packs have series, author and every-book scopes; there is no single-book scope.
function appliesTo({ scopes, series, authors }) {
  const lines = [];
  if (scopes.series && series.length) lines.push(`For series: ${names(series)}${!scopes.author && authors.length ? ` by ${names(authors)}` : ""}`);
  if (scopes.author && authors.length) lines.push(`For author: ${names(authors)}`);
  if (scopes.global) lines.push("For every book");
  return lines;
}
const scopeSummary = (p) => [["author", "author"], ["series", "series"], ["global", "every-book"]]
  .filter(([k]) => p.scopes[k]).map(([k, l]) => `${p.scopes[k]} ${l}`).join(", ");
const haystack = (p) => [p.title, p.description || "", ...p.authors, ...p.series, p.contributor || "", ...p.sampleWords].join(" ").toLowerCase();

function card(p) {
  const status = h("p", { class: "by", role: "status", "aria-live": "polite" });
  const dl = h("button", { class: "button dl", type: "button", "aria-label": "Download .sutrapack" }, h("span", {}, "Download"));
  dl.addEventListener("click", () => download(p, dl, status));
  const toggle = h("button", { class: "button secondary more", type: "button", "aria-expanded": "false", "aria-label": "Details", title: "Details" }, "⋯");
  const panel = h("div", { class: "details", hidden: true, id: `d-${p.id}` });
  toggle.setAttribute("aria-controls", panel.id);
  toggle.addEventListener("click", () => { const open = panel.hidden; panel.hidden = !open; toggle.setAttribute("aria-expanded", String(open)); });
  const share = h("button", { class: "button secondary", type: "button" }, "Share");
  share.addEventListener("click", () => sharePack(p, status));
  const report = `https://github.com/${cfg.repo}/issues/new?title=${encodeURIComponent("Report pack " + p.id)}&body=${encodeURIComponent("Pack ID: " + p.id + "\nWhat is wrong with it?\n")}`;
  panel.append(
    h("div", { class: "links" }, share),
    h("dl", {},
      h("dt", {}, "Scope"), h("dd", {}, scopeSummary(p) || "none"),
      h("dt", {}, "Compatibility"), h("dd", {}, needsNewApp(p) ? "Sutra 3.0 or later on iPhone and iPad, or 1.8 or later on Android" : "Sutra for iOS 2.7.0 and Android 1.5.0 or later"),
      h("dt", {}, "Updated"), h("dd", {}, dateFmt.format(new Date(p.updatedAt || p.submittedAt))),
      h("dt", {}, "File"), h("dd", {}, `${(p.fileSize / 1024).toFixed(1)} KB`),
      p.contributor ? [h("dt", {}, "Credit"), h("dd", {}, p.contributor)] : null,
      h("dt", {}, "Pack ID"), h("dd", {}, p.id)),
    h("p", {}, "Example words:"),
    h("ul", { class: "words" }, p.sampleWords.map((w) => h("li", {}, w))),
    h("p", {}, p.verified === true ? "Community pack. Sutra listened to its entries. " : "Community pack, not checked for pronunciation accuracy. ", h("a", { href: report, rel: "noopener" }, "Report this pack")));
  return h("li", { class: "card" + (fresh.has(p.id) ? " fresh" : ""), id: `pack-${p.id}`, tabindex: "-1" },
    h("div", { class: "name" }, h("h3", {}, p.title), p.description ? h("p", { class: "by" }, String(p.description)) : null),
    h("div", { class: "applies" }, appliesTo(p).map((line) => h("p", { class: "for" }, line)),
      needsNewApp(p) ? h("p", { class: "by" }, "Needs Sutra 3.0 on iPhone and iPad, or 1.8 on Android") : null),
    h("p", { class: "entries" }, plural(p.entryCount, "entry", "entries")),
    p.verified === true ? h("span", { class: "badge checked" }, "✓ Checked by Sutra")
      : h("span", { class: "badge" }, fresh.has(p.id) ? "New · unverified community pack" : "Unverified community pack"),
    dl, toggle, status, panel);
}

function render() {
  const q = state.q.trim().toLowerCase();
  const list = packs.filter((p) => (!state.scope || p.scopes[state.scope]) && (!q || haystack(p).includes(q)))
    .sort((a, b) => state.sort === "title" ? a.title.localeCompare(b.title) : state.sort === "size" ? b.entryCount - a.entryCount : String(b.submittedAt).localeCompare(String(a.submittedAt)));
  $("grid").replaceChildren(...list.map(card));
  $("list-head").hidden = !list.length;
  const box = $("catalog-state"); box.replaceChildren();
  if (!packs.length) box.append(h("div", { class: "notice" }, h("h3", {}, "No packs yet"), h("p", {}, "Be the first to share one. Export your pronunciations from Sutra and add them below.")));
  else if (!list.length) box.append(h("div", { class: "notice" }, h("h3", {}, "No packs match"), h("p", {}, "Try a different spelling, or clear the search. Missing a favourite author? Share a pack of your own.")));
  $("count").textContent = packs.length ? `${plural(list.length, "pack", "packs")}${list.length === packs.length ? "" : ` of ${packs.length}`}` : "";
}

// Share the public link to this pack (not the file): native share sheet where there is one, else copy the link.
async function sharePack(p, status) {
  const url = `${location.origin}${location.pathname}#pack-${p.id}`;
  try {
    if (navigator.share) await navigator.share({ title: `${p.title}: pronunciation pack for Sutra`, text: `Pronunciation pack for Sutra Read Aloud: ${p.title}`, url });
    else { await navigator.clipboard.writeText(url); status.replaceChildren("Link copied. Anyone can open it to download this pack."); }
  } catch (e) {
    if (e && e.name === "AbortError") return; // closed the share sheet
    status.replaceChildren(["Could not share automatically. Copy this link: ", h("a", { href: url }, url)]);
  }
}

async function download(p, button, status) {
  button.disabled = true; status.replaceChildren("Downloading…");
  try {
    if (worker) { // a real URL with Content-Disposition: the only way iOS keeps the .sutrapack name
      const a = h("a", { href: `${worker}/pack/${p.id}/${fileName(p.title)}`, rel: "noopener" });
      document.body.append(a); a.click(); a.remove();
      status.replaceChildren(`Saved as ${fileName(p.title)}. Next: open Sutra › Settings › Read Aloud › Pronunciation Packs › Import a pack.`);
      return;
    }
    const r = await fetch(p.downloadUrl);
    if (!r.ok) throw new Error("http");
    const buf = await r.arrayBuffer();
    if (p.sha256 && await sha256Hex(buf) !== p.sha256) throw new Error("integrity");
    const url = URL.createObjectURL(new Blob([buf], { type: "application/octet-stream" }));
    const a = h("a", { href: url, download: fileName(p.title) });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    status.replaceChildren(`Saved as ${fileName(p.title)}. Next: open Sutra › Settings › Read Aloud › Pronunciation Packs › Import a pack.`);
  } catch (e) {
    status.replaceChildren(e.message === "integrity" ? "The file did not match its checksum, so it was not saved. Please try again later."
      : ["Download failed. Check your connection and try again, or ", h("a", { href: p.downloadUrl, rel: "noopener" }, "open the file directly"), "."]);
  } finally { button.disabled = false; }
}

async function init() {
  $("grid").replaceChildren(...[1, 2, 3].map(() => h("li", { class: "skeleton", "aria-hidden": "true" })));
  $("count").textContent = "Loading packs…";
  try {
    packs = await loadCatalog(); render();
    const target = /^#pack-/.test(location.hash) && document.getElementById(location.hash.slice(1)); // opened from a shared link
    if (target) { target.classList.add("fresh"); target.scrollIntoView(); target.focus({ preventScroll: true }); }
  }
  catch {
    $("grid").replaceChildren(); $("count").textContent = "";
    const retry = h("button", { class: "button", type: "button" }, "Try again"); retry.addEventListener("click", init);
    $("catalog-state").replaceChildren(h("div", { class: "notice error" }, h("h3", {}, "The pack list is unavailable"), h("p", {}, "We could not reach the library just now. Your connection may be offline, or GitHub may be busy."), retry));
  }
}
$("q").addEventListener("input", (e) => { state.q = e.target.value; render(); });
$("scope").addEventListener("change", (e) => { state.scope = e.target.value; render(); });
$("sort").addEventListener("change", (e) => { state.sort = e.target.value; render(); });
$("filters-toggle").addEventListener("click", (e) => { const open = $("toolbar").classList.toggle("open"); e.currentTarget.setAttribute("aria-expanded", String(open)); });

// ---------------------------------------------------------------- sharing
const targetId = (e) => e.scope === "global" ? "" : [e.scope, e.scope === "series" ? seriesKey(e.series) : "", authorKey(e.author)].join("\u0001");

function targetFields() {
  const targets = new Map();
  for (const e of current.result.entries) if (e.scope !== "global" && !targets.has(targetId(e))) targets.set(targetId(e), e);
  let n = 0;
  const field = (id, key, label, value) => {
    const input = h("input", { id: `target-${++n}`, type: "text", maxlength: "120", required: true, "data-key": key });
    input.value = value;
    input.addEventListener("input", () => { current.edits.set(id, { ...current.edits.get(id), [key]: input.value.trim() }); showTargets(); });
    return h("div", { class: "field" }, h("label", { for: input.id }, label), input);
  };
  $("targets").replaceChildren(...[...targets].map(([id, e]) => h("fieldset", {},
    h("legend", {}, e.scope === "series" ? `This pack is for a series: ${e.series}` : `This pack is for an author: ${e.author}`),
    e.scope === "series" ? field(id, "series", "Series name", e.series) : null,
    field(id, "author", "Author name", e.author))));
  $("targets-hint").textContent = targets.size
    ? "Sutra matches these names against each reader's library. Use the most common spelling."
    : "This pack applies to every book.";
}

const edited = (e) => ({ ...e, ...current.edits.get(targetId(e)) });

// Preview rows and the "For ..." lines follow what is typed in the fields.
function showTargets() {
  const entries = current.result.entries.map(edited);
  const uniq = (list) => [...new Set(list)];
  const scopes = { global: 0, author: 0, series: 0 };
  for (const e of entries) scopes[e.scope]++;
  $("preview-for").replaceChildren(...appliesTo({ scopes, series: uniq(entries.filter((e) => e.scope === "series").map((e) => e.series)),
    authors: uniq(entries.filter((e) => e.author).map((e) => e.author)) }).map((line) => h("p", { class: "for" }, line)));
  $("preview-rows").replaceChildren(...entries.slice(0, 10).map((e) => h("tr", {}, h("td", {}, e.word), h("td", {}, e.respelling), h("td", {}, fmtScope(e)))));
  if (entries.length > 10) $("preview-rows").append(h("tr", {}, h("td", { colspan: "3" }, `…and ${plural(entries.length - 10, "more entry", "more entries")}`)));
}

// Names live inside the pack file, so edits rewrite it; an untouched pack keeps the original bytes.
function packBytes(title) {
  const pack = JSON.parse(new TextDecoder().decode(current.bytes));
  let changed = title !== pack.title;
  pack.title = title;
  pack.entries = pack.entries.map((entry, i) => {
    const next = { ...entry };
    for (const [k, v] of Object.entries(current.edits.get(targetId(current.result.entries[i])) || {})) if (next[k] !== v) { next[k] = v; changed = true; }
    return next;
  });
  return changed ? new TextEncoder().encode(JSON.stringify(pack)) : current.bytes;
}
const uploadsOn = Boolean(worker);
let current = null, token = "", widget = null, busy = false;
const fmtScope = (e) => e.scope === "global" ? SCOPE_LABEL.global : e.scope === "author" ? `Author: ${e.author}` : `Series: ${e.series} (${e.author})`;

function sync() { $("publish").disabled = !(uploadsOn && current && $("consent").checked && token && !busy); }
function note(kind, title, ...body) { return h("div", { class: "notice " + kind }, h("h3", {}, title), ...body.map((b) => (b && b.nodeType ? b : h("p", {}, b)))); }

function loadTurnstile() {
  if (!uploadsOn || widget !== null) return;
  const mount = () => { widget = window.turnstile.render("#ts-widget", { sitekey: cfg.turnstileSiteKey, callback: (t) => { token = t; sync(); },
    "expired-callback": () => { token = ""; sync(); }, "error-callback": () => { token = ""; sync(); $("publish-status").textContent = "The human check could not load. Reload the page and try again."; } }); };
  if (window.turnstile) return mount();
  const s = h("script", { src: "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit", async: true });
  s.addEventListener("load", mount); document.head.append(s);
}

function clearFile() {
  current = null; $("preview").hidden = true; $("preview-rows").replaceChildren(); $("file-status").replaceChildren(); sync();
}

async function handleFile(file) {
  clearFile(); $("share-result").replaceChildren(); $("pack-desc").value = "";
  if (!file) return;
  const fail = (msg) => { $("file-status").replaceChildren(note("error", "This file can't be shared", msg)); };
  if (!/\.(sutrapack|json)$/i.test(file.name)) return fail("Choose a .sutrapack file exported from Sutra.");
  if (file.size > cfg.maxUploadBytes) return fail(`This file is ${(file.size / 1024).toFixed(0)} KB. The limit is ${cfg.maxUploadBytes / 1024} KB.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const result = validatePack(bytes, { maxBytes: cfg.maxUploadBytes });
  if (!result.ok) return fail((ERRORS[result.code] || "This is not a valid Sutra pronunciation pack.") + (result.detail ? ` Details: ${result.detail}.` : ""));
  if (!result.entries.length) return fail(ERRORS.empty);
  const s = summarize(result);
  current = { bytes, result, summary: s, edits: new Map() };
  const bits = [plural(s.entryCount, "entry", "entries"), `${(bytes.length / 1024).toFixed(1)} KB`];
  $("preview-summary").replaceChildren(h("h3", { id: "preview-title" }, s.title), h("div", { id: "preview-for" }), h("p", {}, bits.join(" · ")), h("p", {}, `From ${file.name}. Checked on your device: this looks like a valid Sutra pack.`));
  targetFields(); showTargets();
  $("pack-name").value = s.title;
  $("preview").hidden = false;
  if (!uploadsOn) $("publish-status").textContent = "Sharing opens soon. Your file is valid and nothing has been uploaded.";
  loadTurnstile(); sync();
}

$("pick").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", (e) => handleFile(e.target.files[0]));
for (const t of ["dragenter", "dragover"]) $("drop").addEventListener(t, (e) => { e.preventDefault(); $("drop").classList.add("over"); });
for (const t of ["dragleave", "drop"]) $("drop").addEventListener(t, (e) => { e.preventDefault(); $("drop").classList.remove("over"); });
$("drop").addEventListener("drop", (e) => handleFile(e.dataTransfer.files[0]));
$("consent").addEventListener("change", sync);
$("pack-name").addEventListener("input", (e) => { $("preview-title").textContent = e.target.value.trim() || current.summary.title; });

$("submit-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if ($("publish").disabled) return;
  const name = $("pack-name").value.trim();
  if (!name) { $("publish-status").textContent = "Give the pack a name."; return $("pack-name").focus(); }
  if ([...current.edits.values()].some((edit) => Object.values(edit).includes(""))) { $("publish-status").textContent = "Series and author names can't be empty."; return; }
  const bytes = packBytes(name), check = validatePack(bytes, { maxBytes: cfg.maxUploadBytes });
  if (!check.ok) { $("publish-status").textContent = `${ERRORS[check.code]}${check.detail ? ` Details: ${check.detail}.` : ""}`; return; }
  busy = true; sync(); $("publish-status").textContent = "Publishing…";
  const resetCheck = () => { token = ""; if (widget !== null && window.turnstile) window.turnstile.reset(widget); };
  try {
    const fd = new FormData();
    fd.set("file", new Blob([bytes], { type: "application/octet-stream" }), fileName(name));
    fd.set("turnstileToken", token); fd.set("consent", "true"); fd.set("displayName", $("display").value.trim());
    fd.set("description", $("pack-desc").value.trim());
    const r = await fetch(`${worker}/submit`, { method: "POST", body: fd });
    const j = await r.json().catch(() => ({}));
    resetCheck();
    if (r.status === 201 && validEntry(j.entry)) return published(j.entry);
    $("publish-status").replaceChildren();
    const existing = j.error === "duplicatePack" && validEntry(j.existing) ? j.existing : null;
    if (existing && !packs.some((p) => p.id === existing.id)) { packs.unshift(existing); render(); }
    $("share-result").replaceChildren(note("error", "Not published", j.message || "Something went wrong. Nothing was published; please try again.",
      existing ? h("p", {}, h("a", { href: `#pack-${existing.id}` }, "See the existing pack")) : null));
  } catch {
    resetCheck();
    $("publish-status").replaceChildren();
    $("share-result").replaceChildren(note("error", "Not published", "We could not reach the sharing service. Check your connection and try again. Nothing was published."));
  } finally { busy = false; sync(); $("share-result").focus(); }
});

function published(entry) {
  packs = [entry, ...packs.filter((p) => p.id !== entry.id)]; fresh.add(entry.id);
  state.q = ""; state.scope = ""; $("q").value = ""; $("scope").value = ""; render();
  clearFile(); $("file").value = ""; $("consent").checked = false; $("publish-status").replaceChildren();
  $("share-result").replaceChildren(note("ok", "Published. Thank you!",
    `"${entry.title}" is now in the library with ${plural(entry.entryCount, "entry", "entries")}. The download works right away; the list can take up to a minute to show it to other people.`,
    h("p", {}, h("a", { class: "button", href: `#pack-${entry.id}` }, "See it in the list"))));
  $("share-result").focus();
}

if (!uploadsOn) $("share-result").replaceChildren(note("", "Sharing opens soon", "You can already choose a file to check it on your device. Uploading will be switched on shortly."));
init();
