const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const FIXTURE = path.join(__dirname, '../../workers/packs/test/fixtures/valid/pg-wodehouse.sutrapack');
const BYTES = fs.readFileSync(FIXTURE);
const RAW = 'https://raw.githubusercontent.com/koustavdg/sutra-pronunciation-packs/main/';
const WORKER = 'https://worker.test';
const entry = (id, title, extra = {}) => ({
  id, title, authors: ['P. G. Wodehouse'], series: [], entryCount: 40, scopes: { global: 0, author: 40, series: 0 },
  sampleWords: ['Anatole', 'Jeeves', 'Wooster'], format: 1, fileSize: BYTES.length,
  sha256: crypto.createHash('sha256').update(BYTES).digest('hex'), contentHash: id, submittedAt: '2026-12-18T10:00:00Z', updatedAt: '2026-12-18T10:00:00Z',
  filePath: `packs/${id}.sutrapack`, downloadUrl: `${RAW}packs/${id}.sutrapack`, status: 'published', ...extra,
});
const ID1 = '11111111-1111-4111-8111-111111111111', ID2 = '22222222-2222-4222-8222-222222222222', ID3 = '33333333-3333-4333-8333-333333333333';
const catalog = (packs) => ({ version: 1, packs });

// Stub the network: GitHub raw catalog and downloads, the Worker (when enabled) and Turnstile.
async function stub(page, { packs = [entry(ID1, 'P. G. Wodehouse'), entry(ID2, 'Earthsea names', { authors: ['Ursula K. Le Guin'], series: ['Earthsea'], sampleWords: ['Ged', 'Roke'], scopes: { global: 0, author: 0, series: 12 }, entryCount: 12, submittedAt: '2026-12-17T10:00:00Z' })],
  worker = false, submit } = {}) {
  const csp = [];
  page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
  await page.route(`${RAW}catalog.json`, (r) => packs === null ? r.abort() : r.fulfill({ json: catalog(packs) }));
  await page.route(`${RAW}packs/*.sutrapack`, (r) => r.fulfill({ body: BYTES, contentType: 'text/plain' }));
  await page.route('https://challenges.cloudflare.com/turnstile/v0/api.js*', (r) => r.fulfill({ contentType: 'text/javascript',
    body: 'window.turnstile={render(s,o){setTimeout(()=>o.callback("tok"),0);return 1},reset(){window.__reset=(window.__reset||0)+1}}' }));
  // The tests set workerUrl themselves, so they pass whatever content/packs.json holds.
  const base = worker ? WORKER : '';
  if (worker) {
    await page.route(`${WORKER}/catalog`, (r) => r.fulfill({ json: catalog(packs || []), headers: { 'access-control-allow-origin': '*' } }));
    await page.route(`${WORKER}/submit`, (r) => submit(r));
  }
  await page.route('**/packs.html', async (r) => {
    const res = await r.fetch();
    let body = await res.text();
    body = body.replace(/"workerUrl": "[^"]*"/, `"workerUrl": "${base}"`).replace(/(connect-src 'self' https:\/\/raw\.githubusercontent\.com)[^;]*/, `$1 ${base}`);
    await r.fulfill({ response: res, body });
  });
  return csp;
}
const cors = { 'access-control-allow-origin': '*' };

test('browse, search, filter and download the original bytes', async ({ page }) => {
  const csp = await stub(page);
  await page.goto('/packs.html');
  await expect(page.locator('#grid .card')).toHaveCount(2);
  await expect(page.locator('#count')).toHaveText('2 packs');
  await page.locator('#q').fill('jeeves');
  await expect(page.locator('#grid .card')).toHaveCount(1);
  await expect(page.locator('#grid h3')).toHaveText('P. G. Wodehouse');
  await page.locator('#q').fill('zzzz');
  await expect(page.locator('#catalog-state')).toContainText('No packs match');
  await page.locator('#q').fill('');
  await page.locator('#scope').selectOption('series');
  await expect(page.locator('#grid h3')).toHaveText('Earthsea names');
  await page.locator('#scope').selectOption('');
  await page.locator('#grid .card').first().getByRole('button', { name: 'Details' }).click();
  await expect(page.locator('#grid .card').first()).toContainText('Example words');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#grid .card').first().getByRole('button', { name: /Download/ }).click()]);
  expect(download.suggestedFilename()).toBe('P-G-Wodehouse.sutrapack');
  expect(fs.readFileSync(await download.path()).equals(BYTES)).toBe(true);
  expect(csp).toEqual([]);
});

test('every pack row has Download, and Share under Details, and a shared link opens that pack', async ({ page }) => {
  await page.addInitScript(() => { navigator.share = async (d) => { window.__shared = d; }; });
  await stub(page);
  await page.goto('/packs.html');
  const card = page.locator('#grid .card').first();
  await expect(card.getByRole('button', { name: 'Download .sutrapack' })).toBeVisible();
  await card.getByRole('button', { name: 'Details' }).click();
  await card.getByRole('button', { name: 'Share' }).click();
  const shared = await page.evaluate(() => window.__shared);
  expect(shared.url).toMatch(new RegExp('/packs\\.html#pack-' + ID1));
  await page.goto(`/packs.html#pack-${ID2}`);
  await expect(page.locator(`#pack-${ID2}`)).toBeFocused();
});

test('without a share sheet the link is copied', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.addInitScript(() => { delete Navigator.prototype.share; });
  await stub(page);
  await page.goto('/packs.html');
  await page.locator('#grid .card').first().getByRole('button', { name: 'Details' }).click();
  await page.locator('#grid .card').first().getByRole('button', { name: 'Share' }).click();
  await expect(page.locator('#grid .card').first()).toContainText('Link copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('#pack-' + ID1);
});

test('with the Worker configured, Download is a named attachment URL (keeps .sutrapack on iOS)', async ({ page }) => {
  await stub(page, { worker: true, submit: () => {} });
  await page.route(`${WORKER}/pack/*`, (r) => r.fulfill({ body: BYTES, headers: { 'content-disposition': 'attachment; filename="P-G-Wodehouse.sutrapack"', 'content-type': 'application/vnd.sutra.pronunciation-pack+json', ...cors } }));
  await page.goto('/packs.html');
  // The attachment header itself is asserted in the Worker tests; here we check the page navigates to that URL, not to a blob.
  const [request] = await Promise.all([page.waitForRequest(`${WORKER}/pack/**`), page.locator('#grid .card').first().getByRole('button', { name: /Download/ }).click()]);
  expect(request.url()).toBe(`${WORKER}/pack/${ID1}/P-G-Wodehouse.sutrapack`);
});

test('catalog text is never interpreted as HTML', async ({ page }) => {
  await stub(page, { packs: [entry(ID3, '<img src=x onerror=window.__pwned=1>', { authors: ['<b>x</b>'], sampleWords: ['<script>'] })] });
  await page.goto('/packs.html');
  await expect(page.locator('#grid h3')).toContainText('<img src=x');
  expect(await page.locator('#grid img, #grid b, #grid script').count()).toBe(0);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
});

test('an unreachable catalog shows an error with retry; an empty one invites the first share', async ({ page }) => {
  await stub(page, { packs: null });
  await page.goto('/packs.html');
  await expect(page.locator('#catalog-state')).toContainText('The pack list is unavailable');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  const empty = await page.context().newPage();
  await stub(empty, { packs: [] });
  await empty.goto('/packs.html');
  await expect(empty.locator('#catalog-state')).toContainText('No packs yet');
});

test('while sharing is not deployed, a file is still checked locally and nothing is uploaded', async ({ page }) => {
  await stub(page);
  await page.goto('/packs.html');
  await expect(page.locator('#share-result')).toContainText('Sharing opens soon');
  await page.locator('#file').setInputFiles(FIXTURE);
  await expect(page.locator('#preview-summary')).toContainText('40 entries');
  await page.locator('#consent').check();
  await expect(page.locator('#publish')).toBeDisabled();
});

test('upload flow: validate, consent, human check, publish, then the pack is listed at once', async ({ page }) => {
  let posted;
  await stub(page, { worker: true, submit: async (r) => {
    posted = r.request().postDataBuffer();
    await r.fulfill({ status: 201, headers: cors, json: { status: 'published', entry: entry(ID3, 'P. G. Wodehouse', { contributor: 'Tester' }) } });
  } });
  await page.goto('/packs.html');
  await page.locator('#file').setInputFiles({ name: 'bad.sutrapack', mimeType: 'application/json', buffer: Buffer.from('{"nope":1}') });
  await expect(page.locator('#file-status')).toContainText('not a Sutra pronunciation pack');
  await expect(page.locator('#preview')).toBeHidden();
  await page.locator('#file').setInputFiles({ name: 'x.sutrapack', mimeType: 'application/json',
    buffer: Buffer.from('{"format":"sutra-pronunciation-pack","version":1,"title":"t","entries":[{"word":"<b>","respelling":"bob","scope":"global"}]}') });
  await expect(page.locator('#file-status')).toContainText('not written in a way Sutra accepts');
  await page.locator('#file').setInputFiles(FIXTURE);
  await expect(page.locator('#preview-summary')).toContainText('P. G. Wodehouse');
  await expect(page.locator('#preview-rows tr')).toHaveCount(11);
  await expect(page.locator('#publish')).toBeDisabled();
  await page.locator('#consent').check();
  await page.locator('#display').fill('Tester');
  await expect(page.locator('#publish')).toBeEnabled();
  await page.locator('#publish').click();
  await expect(page.locator('#share-result')).toContainText('Published. Thank you!');
  expect(posted.includes(BYTES)).toBe(true); // the original bytes were sent, not a re-serialisation
  expect(await page.evaluate(() => window.__reset)).toBe(1); // single-use token is renewed
  await expect(page.locator('#grid .card.fresh')).toHaveCount(1);
  await expect(page.locator('#publish')).toBeDisabled();
});

test('a refused upload says so plainly and never claims success', async ({ page }) => {
  await stub(page, { worker: true, submit: (r) => r.fulfill({ status: 409, headers: cors, json: { error: 'duplicatePack', message: 'This pack is already in the library.', existing: entry(ID1, 'P. G. Wodehouse') } }) });
  await page.goto('/packs.html');
  await page.locator('#file').setInputFiles(FIXTURE);
  await page.locator('#consent').check();
  await page.locator('#publish').click();
  await expect(page.locator('#share-result')).toContainText('Not published');
  await expect(page.locator('#share-result')).toContainText('already in the library');
  await expect(page.locator('#share-result')).not.toContainText('Thank you');
});

for (const width of [320, 1280]) {
  test(`layout and accessibility at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await stub(page);
    await page.goto('/packs.html');
    await expect(page.locator('#grid .card')).toHaveCount(2);
    await page.locator('#file').setInputFiles(FIXTURE);
    await expect(page.locator('#preview')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes[0].target}`)).toEqual([]);
  });
}

const HEADER_PAGES = ['index.html', 'help.html', 'read-aloud.html', 'koreader-sync.html', 'packs.html', 'about.html', 'iphone-duo.html', 'changelog.html', 'privacy.html', 'kavita-reader.html', 'compare-readers.html', 'sutra-vs-panels.html'];
for (const name of HEADER_PAGES) {
  for (const [width, height] of [[320, 568], [390, 800]]) {
    test(`${name}: one-row header and a grouped, reachable menu at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/' + name);
      const header = page.locator('header.site-header');
      expect((await header.boundingBox()).height).toBeLessThan(80); // no wrapped nav links
      const menu = page.locator('#ham-menu');
      await expect(menu).toBeHidden();
      await page.locator('#hamburger').click();
      await expect(menu).toBeVisible();
      await expect(page.locator('#hamburger')).toHaveAttribute('aria-expanded', 'true');
      await expect(menu.locator('.ham-label')).toHaveText(['Sutra', 'Help', 'Updates', 'About']);
      await expect(menu.getByRole('link', { name: 'Pronunciation Packs' })).toBeVisible();
      await expect(menu.getByRole('link', { name: 'Home', exact: true })).toHaveCount(0);
      await expect(menu.getByRole('link', { name: 'Sutra Pro' })).toHaveCount(name === 'index.html' ? 1 : 0);
      await expect(menu.getByRole('link', { name: 'Roadmap' })).toHaveCount(name === 'index.html' ? 1 : 0);
      const box = await menu.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.y + box.height).toBeLessThanOrEqual(height); // fits the screen; long menus scroll inside themselves
      await expect(menu.getByRole('link', { name: /Get the app/ })).toHaveCSS('color', 'rgb(255, 255, 255)'); // legacy page CSS must not recolour it
      await menu.getByRole('link', { name: /Get the app/ }).scrollIntoViewIfNeeded();
      await expect(menu.getByRole('link', { name: /Get the app/ })).toBeInViewport();
      await page.keyboard.press('Escape');
      await expect(menu).toBeHidden();
      await page.locator('#hamburger').click();
      await page.mouse.click(5, height - 20);
      await expect(menu).toBeHidden();
    });
  }
}

test('the menu marks the current page, and the newsletter link says it is external', async ({ page }) => {
  await page.goto('/read-aloud.html');
  await page.locator('#hamburger').click();
  await expect(page.locator('#ham-menu a[aria-current="page"]')).toHaveText('Read Aloud');
  await expect(page.locator('#ham-menu a[href^="https://newsletter"]')).toContainText('external site');
  await page.goto('/sutra-vs-panels.html');
  await page.locator('#hamburger').click();
  await expect(page.locator('#ham-menu a[aria-current="page"]')).toHaveText('Compare readers');
});

for (const name of ['index.html', 'help.html', 'packs.html']) {
  test(`${name}: the open menu passes axe (contrast, labels, roles)`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto('/' + name);
    await page.locator('#hamburger').click();
    await expect(page.locator('#ham-menu')).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).include('header.site-header').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes[0].target}`)).toEqual([]);
  });
}

test('the pack name and description can be edited before publishing', async ({ page }) => {
  let posted;
  await stub(page, { worker: true, submit: async (r) => {
    posted = r.request().postDataBuffer().toString();
    await r.fulfill({ status: 201, headers: cors, json: { status: 'published', entry: entry(ID3, 'Jeeves names', { description: 'Butlers and aunts' }) } });
  } });
  await page.goto('/packs.html');
  await page.locator('#file').setInputFiles(FIXTURE);
  await expect(page.locator('#pack-name')).toHaveValue('P. G. Wodehouse');
  await page.locator('#pack-name').fill('Jeeves names');
  await expect(page.locator('#preview-title')).toHaveText('Jeeves names');
  await page.locator('#pack-desc').fill('Butlers and aunts');
  await page.locator('#consent').check();
  await page.locator('#publish').click();
  await expect(page.locator(`#pack-${ID3}`)).toContainText('Butlers and aunts');
  expect(posted).toContain('"title":"Jeeves names"');
  expect(posted).toMatch(/name="description"\r\n\r\nButlers and aunts/);
});

test('the preview says what the pack is for, and the names can be edited', async ({ page }) => {
  let posted;
  await stub(page, { worker: true, submit: async (r) => {
    posted = r.request().postDataBuffer().toString();
    await r.fulfill({ status: 201, headers: cors, json: { status: 'published', entry: entry(ID3, 'Expanse', { series: ['Expanse'], scopes: { global: 0, author: 0, series: 1 } }) } });
  } });
  await page.goto('/packs.html');
  await page.locator('#file').setInputFiles({ name: 'e.sutrapack', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
    format: 'sutra-pronunciation-pack', version: 1, title: 'Expanse', entries: [{ word: 'Rocinante', respelling: 'roh-sih-NAHN-tay', scope: 'series', series: 'The Expanse', author: 'James S. A. Corey' }] })) });
  await expect(page.locator('#preview-for')).toHaveText('For series: The Expanse by James S. A. Corey');
  await page.getByLabel('Series name').fill('Expanse');
  await page.getByLabel('Author name').fill('James Corey');
  await expect(page.locator('#preview-rows')).toContainText('Series: Expanse (James Corey)');
  await page.locator('#consent').check();
  await page.locator('#publish').click();
  await expect(page.locator(`#pack-${ID3}`)).toContainText('For series: Expanse by P. G. Wodehouse');
  expect(posted).toContain('"series":"Expanse","author":"James Corey"');
});

test('a pack with phrases can be checked, and says which app versions can open it', async ({ page }) => {
  await stub(page, { packs: [entry(ID1, 'Plain'), entry(ID2, 'Phrases', { format: 2, sampleWords: ['Abu Simbel'] })] });
  await page.goto('/packs.html');
  const need = 'Needs Sutra 3.0 on iPhone and iPad, or 1.8 on Android';
  await expect(page.locator(`#pack-${ID2}`)).toContainText(need);
  await expect(page.locator(`#pack-${ID1}`)).not.toContainText(need);
  const file = (version) => ({ name: 'p.sutrapack', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
    format: 'sutra-pronunciation-pack', version, title: 'P', entries: [{ word: 'Abu Simbel', respelling: 'AH-boo SIM-bel', scope: 'global' }] })) });
  await page.locator('#file').setInputFiles(file(1));
  await expect(page.locator('#file-status')).toContainText('"Abu Simbel" is a phrase');
  await page.locator('#file').setInputFiles(file(2));
  await expect(page.locator('#preview-rows')).toContainText('Abu Simbel');
  await expect(page.locator('#file-status')).toBeEmpty();
});

test('only packs marked verified in the catalog show Checked by Sutra', async ({ page }) => {
  await stub(page, { packs: [entry(ID1, 'Checked', { verified: true }), entry(ID2, 'Other', { verified: 'true', submittedAt: '2026-12-17T10:00:00Z' })] });
  await page.goto('/packs.html');
  await expect(page.locator(`#pack-${ID1} .badge`)).toHaveText('✓ Checked by Sutra');
  await expect(page.locator(`#pack-${ID2} .badge`)).toHaveText('Unverified community pack');
});
