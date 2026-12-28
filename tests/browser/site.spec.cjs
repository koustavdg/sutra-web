const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;

const pages = [
  'kavita-reader.html',
  'komga-reader.html',
  'comic-panel-reader.html',
  'opds-reader.html',
  'calibre-reader.html',
  'offline-tts-reader.html',
  'eink-reader.html',
  'mobi-reader.html',
  'webdav-reader.html',
  'private-reader.html',
  'self-hosted-reader.html',
];

test('mobile homepage keeps both hero images visible and offers playback if autoplay is blocked', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = function () { return Promise.reject(new DOMException('Blocked', 'NotAllowedError')); };
  });
  await page.goto('/');
  const video = page.locator('#hero-video');
  await video.scrollIntoViewIfNeeded();
  await expect(page.locator('#hero-back')).toBeVisible();
  await expect(video).toBeVisible();
  await expect(video).toHaveAttribute('controls', '');
  await expect(video).toHaveAttribute('poster', /ios-poster/);
  const bounds = await video.boundingBox();
  expect(bounds.height / bounds.width).toBeCloseTo(1920 / 886, 1);
  await page.locator('.hero-tog [data-plat="android"]').click();
  await expect(page.locator('#hero-back')).toBeVisible();
  await expect(video).toHaveAttribute('poster', /android-poster/);
  await expect(video.locator('source')).toHaveAttribute('src', /sutra-preview-android/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('Help structured data matches its content and deep links', async ({ page }) => {
  await page.goto('/help.html');
  const graph = await page.locator('script[type="application/ld+json"]').evaluateAll(els => els.flatMap(el => JSON.parse(el.textContent)['@graph']));
  const normalize = text => text.replace(/\s+/g, ' ').trim();
  const howTos = graph.filter(item => item['@type'] === 'HowTo');
  expect(howTos).toHaveLength(2);
  for (const howTo of howTos) {
    for (const step of howTo.step) {
      const url = new URL(step.url);
      expect(url.origin + url.pathname).toBe('https://sutra-reader.com/help.html');
      const target = page.locator(url.hash);
      await expect(target).toHaveCount(1);
      expect(normalize(await target.textContent())).toContain(normalize(step.text));
    }
  }
  const faq = graph.find(item => item['@type'] === 'FAQPage');
  expect(faq.mainEntity).toHaveLength(24);
  for (const question of faq.mainEntity) {
    const url = new URL(question.url);
    expect(url.origin + url.pathname).toBe('https://sutra-reader.com/help.html');
    const target = page.locator(url.hash);
    await expect(target).toHaveCount(1);
    expect(normalize(await target.locator('summary').textContent())).toBe(question.name);
    const paragraphs = await target.locator('.help-answer p').allTextContents();
    expect(normalize(paragraphs.join(' '))).toBe(normalize(question.acceptedAnswer.text));
    await page.goto('/help.html' + url.hash);
    await expect(page.locator(url.hash)).toHaveAttribute('open', '');
  }
});

test('Help links to relevant guides and opens new answer deep links', async ({ page }) => {
  await page.goto('/help.html');
  for (const [id, href] of [['kavita', 'kavita-reader.html'], ['komga', 'komga-reader.html'],
    ['calibre', 'calibre-reader.html'], ['calibre-web', 'calibre-reader.html'],
    ['calibre-web-automated', 'calibre-reader.html'], ['opds', 'opds-reader.html'],
    ['panel-mode', 'comic-panel-reader.html']]) {
    await expect(page.locator(`#${id} a[href="${href}"]`)).toHaveCount(1);
  }
  for (const id of ['comic-streaming', 'offline-reading', 'remote-server', 'opds-progress-sync', 'pro-platforms']) {
    await page.goto(`/help.html#${id}`);
    await expect(page.locator(`details#${id}`)).toHaveAttribute('open', '');
  }
  await page.locator('#remote-server a[href="#server-connection"]').click();
  await expect(page.locator('details#server-connection')).toHaveAttribute('open', '');
});

for (const width of [390, 1440]) {
  test.describe(`${width}px viewport`, () => {
    test.use({ viewport: { width, height: 900 } });

    for (const path of pages) {
      test(`${path}: readable without JavaScript and no horizontal overflow`, async ({ browser }) => {
        const context = await browser.newContext({
          viewport: { width, height: 900 },
          javaScriptEnabled: false,
        });
        const page = await context.newPage();
        const response = await page.goto(path);
        expect(response.status()).toBe(200);
        await expect(page.locator('h1')).toHaveCount(1);
        await expect(page.locator('main')).toContainText('Frequently asked questions');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        const firstFaq = page.locator('.faq details').first();
        await firstFaq.locator('summary').focus();
        await page.keyboard.press('Enter');
        await expect(firstFaq).toHaveAttribute('open', '');
        await context.close();
      });
    }
  });
}

test('landing pages pass axe and overflow checks at mobile, 200%-zoom width, and desktop', async ({ page }) => {
  test.slow(); // axe on every landing page at three widths does not reliably fit in 30 s
  for (const width of [390, 720, 1440]) {
    for (const path of pages) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      const serious = results.violations.filter(v => ['serious', 'critical'].includes(v.impact));
      expect(serious, `${path} at ${width}px: ${JSON.stringify(serious.map(v => ({ id: v.id, nodes: v.nodes.length })))}`).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
  }
});

test('guide demos play and provide captions and a transcript', async ({ page }) => {
  for (const [path, vtt, spoken, caption] of [
    ['kavita-reader.html', '/assets/koreader-sync/kavita-demo.vtt', 'Resuming opens the same paragraph', 'Sutra opens at the same paragraph'],
    ['komga-reader.html', '/assets/demos/reading-demo-ios.vtt', 'without first downloading the full book', 'without downloading the full book first'],
  ]) {
    await page.goto(path);
    const video = page.locator('video');
    await expect(video).toHaveAttribute('controls', '');
    await expect(video.locator('track[kind="captions"]')).toHaveCount(1);
    await expect(page.locator('details').filter({ hasText: 'Video transcript' })).toContainText(spoken);
    await video.evaluate(async element => {
      element.muted = true;
      await element.play();
    });
    await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(0);
    await video.evaluate(element => element.pause());
    const captions = await page.request.get(vtt);
    expect(captions.ok()).toBeTruthy();
    expect(await captions.text()).toContain(caption);
  }
});

test('existing navigation, Help deep links and privacy tabs still work', async ({ page }) => {
  await page.route('https://raw.githubusercontent.com/**', route => route.abort());
  await page.goto('/');
  await page.locator('#hamburger').click();
  await expect(page.locator('#hamburger')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#ham-menu a[href="help.html"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#hamburger')).toHaveAttribute('aria-expanded', 'false');

  await page.goto('/help.html#kavita');
  await expect(page.locator('details#kavita')).toHaveAttribute('open', '');
  await expect(page.locator('details#kavita')).toContainText('OPDS');

  await page.goto('/privacy.html');
  await page.locator('#tab-android').click();
  await expect(page.locator('#tab-android')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#prose')).toContainText('Android');
});
