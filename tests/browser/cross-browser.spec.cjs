const { test, expect } = require('@playwright/test');
const fs = require('node:fs/promises');
const path = require('node:path');

test.setTimeout(60_000);
const playback = new WeakMap();

test.beforeEach(async ({ page }) => {
  // Read page-owned telemetry via console events. DOM queries/evaluate can grant
  // user activation in Playwright, so do neither before gesture-free playback.
  const samples = {};
  playback.set(page, samples);
  page.on('console', message => {
    if (message.text().startsWith('SUTRA_MEDIA:')) {
      const sample = JSON.parse(message.text().slice(12));
      samples[sample.id] = sample;
    }
  });
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) Object.keys(samples).forEach(key => delete samples[key]); });
  await page.addInitScript(() => {
    let inputEvents = 0;
    ['pointerdown', 'touchstart', 'keydown'].forEach(name => document.addEventListener(name, () => inputEvents++, true));
    setInterval(() => document.querySelectorAll('video').forEach(v => {
      console.info('SUTRA_MEDIA:' + JSON.stringify({ id: v.id || v.querySelector('source')?.id || v.currentSrc.split('/').pop(),
        playing: !v.paused, ready: v.readyState >= 2,
        time: v.currentTime, width: v.videoWidth, muted: v.muted, inline: v.hasAttribute('playsinline'),
        autoplay: v.autoplay, controls: v.controls, inputEvents,
        error: v.error && `${v.error.code}: ${v.error.message}` }));
    }), 100);
    // The browser scrolls to a #fragment once. Late fonts or images can then shift the
    // layout and leave the video offscreen, so it never plays. Keep centring the target
    // video (page-side, so no user activation is granted) until it has been in view once.
    const hashId = location.hash.startsWith('#test-') ? location.hash.slice(6) : location.hash.slice(1);
    const centre = setInterval(() => {
      const video = hashId.startsWith('video-') ? document.querySelectorAll('video')[hashId.slice(6)]
        : hashId && document.getElementById(hashId)?.closest('video');
      if (!video) { if (document.readyState !== 'loading') clearInterval(centre); return; }
      const rect = video.getBoundingClientRect();
      const visible = Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0);
      if (visible >= rect.height * 0.2) return clearInterval(centre);
      video.scrollIntoView({ behavior: 'instant', block: 'center' });
    }, 100);
  });
});

function state(page, id) { return playback.get(page)[id] || {}; }

async function advancing(page, id) {
  await expect.poll(() => state(page, id), { timeout: 20_000 }).toMatchObject({ playing: true, ready: true, error: null });
  expect(state(page, id).width).toBeGreaterThan(0);
  const before = state(page, id).time;
  await expect.poll(() => state(page, id).time, { timeout: 10_000 }).toBeGreaterThan(before + 0.15);
}

async function screenshot(page, testInfo, name) {
  await fs.mkdir('output/browser-preview', { recursive: true });
  const filename = path.join('output/browser-preview', `${testInfo.project.name}-${name}.png`);
  await page.screenshot({ path: filename });
  await testInfo.attach(name, { path: filename, contentType: 'image/png' });
}

for (const platform of ['ios', 'android']) {
  test(`${platform}: videos autoplay without a gesture and resume on reentry @media`, async ({ page }, testInfo) => {
    // Route the public HTML only to select either existing platform on first load.
    // Real video bytes, codecs, media APIs and browser autoplay policy remain untouched.
    await page.route('**/*', async route => {
      if (route.request().resourceType() !== 'document') return route.continue();
      const response = await route.fetch();
      const source = await response.text();
      const initializer = "applyPlatform(document.documentElement.classList.contains('is-android') ? 'android' : 'ios', false);";
      expect(source).toContain(initializer);
      const html = source.replace(initializer, `applyPlatform('${platform}', false);`);
      await route.fulfill({ response, body: html });
    });
    await page.goto('/#hero-video');
    const hero = page.locator('#hero-video');
    await advancing(page, 'hero-video');
    expect(state(page, 'hero-video')).toMatchObject({ inputEvents: 0, muted: true, inline: true });
    await expect(hero.locator('source')).toHaveAttribute('src', new RegExp(`preview-${platform}`));
    await expect(page.locator('#hero-back')).toBeVisible();
    const bounds = await hero.boundingBox();
    expect(bounds.height / bounds.width).toBeCloseTo(1920 / 886, 1);
    await screenshot(page, testInfo, `${platform}-hero-playing`);

    for (const id of ['shot-comics', 'shot-scroll']) {
      await page.goto(`/?autoplay-case=${id}#test-${id}`);
      await advancing(page, id);
      expect(state(page, id).inputEvents).toBe(0);
    }
    await page.locator('#compare').scrollIntoViewIfNeeded();
    await expect.poll(() => hero.evaluate(v => v.paused)).toBe(true);
    await hero.scrollIntoViewIfNeeded();
    await advancing(page, 'hero-video');
    await page.locator('.hero-tog [data-plat]').filter({ hasText: platform === 'ios' ? 'Android' : 'iOS' }).click();
    await expect(hero.locator('source')).toHaveAttribute('src', new RegExp(`preview-${platform === 'ios' ? 'android' : 'ios'}`));
    await advancing(page, 'hero-video');
  });
}

const DEMOS = [
  ['read-aloud', 0, 'read-aloud-demo.mp4'], ['koreader-sync', 0, 'koreader-demo.mp4'], ['koreader-sync', 1, 'kavita-demo.mp4'],
  ['kavita-reader', 0, 'kavita-demo.mp4'], ['komga-reader', 0, 'reading-demo-ios.mp4'], ['comic-panel-reader', 0, '05-comics-muted.mp4'], ['self-hosted-reader', 0, 'koreader-demo.mp4'],
  ...['compare-readers', 'sutra-vs-readest', 'sutra-vs-moon-reader', 'sutra-vs-panels', 'sutra-vs-koreader', 'sutra-vs-kybook'].map(name => [name, 0, '05-comics-muted.mp4']),
];
for (const [name, index, file] of DEMOS) {
  test(`${name}: ${file} autoplays muted with controls @media`, async ({ page }) => {
    await page.goto(`/${name}.html#video-${index}`);
    await advancing(page, file);
    expect(state(page, file)).toMatchObject({ inputEvents: 0, muted: true, inline: true, controls: true });
  });
}

test('demo pages: offscreen videos pause and resume, a visitor pause sticks, reduced motion stays still @media', async ({ page }) => {
  const file = 'read-aloud-demo.mp4';
  await page.goto('/read-aloud.html#video-0');
  await advancing(page, file);
  const video = page.locator('video');
  const away = () => page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  const back = () => video.evaluate(v => v.scrollIntoView({ behavior: 'instant', block: 'center' }));
  await away();
  await expect.poll(() => state(page, file).playing).toBe(false);
  await back();
  await advancing(page, file);
  await video.evaluate(v => v.pause());
  await away();
  await page.waitForTimeout(300);
  await back();
  await page.waitForTimeout(500);
  expect(await video.evaluate(v => v.paused)).toBe(true);
  // Someone listening with the sound on is not cut off by scrolling.
  await video.evaluate(v => { v.muted = false; return v.play().catch(() => { v.muted = true; }); });
  if (await video.evaluate(v => !v.muted)) {
    await away();
    await page.waitForTimeout(300);
    expect(await video.evaluate(v => v.paused)).toBe(false);
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await back();
  await page.waitForTimeout(500);
  expect(await video.evaluate(v => v.paused && v.controls)).toBe(true);
});

test('every page fits the viewport without script errors', async ({ page }) => {
  const errors = [];
  // WebKit words a request cancelled by leaving the page (the remote packs catalog) as an access control error.
  page.on('pageerror', error => { if (!error.message.includes('access control checks')) errors.push(`${page.url()}: ${error.message}`); });
  const pages = (await fs.readdir('_site')).filter(name => name.endsWith('.html'));
  expect(pages.length).toBeGreaterThan(20);
  for (const name of pages) {
    await page.goto('/' + name, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('h1')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name).toBe(true);
  }
  expect(errors).toEqual([]);
});

test('blocked autoplay keeps a poster and usable controls @media', async ({ page }) => {
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = function() { return Promise.reject(new DOMException('User policy', 'NotAllowedError')); };
  });
  await page.goto('/');
  const hero = page.locator('#hero-video');
  await hero.scrollIntoViewIfNeeded();
  await expect(hero).toHaveAttribute('controls', '');
  await expect(hero).toHaveAttribute('poster', /poster/);
});

test('reduced motion disables all automatic playback, including platform switches @media', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const hero = page.locator('#hero-video');
  await hero.scrollIntoViewIfNeeded();
  for (const platform of ['ios', 'android']) {
    await page.locator(`.hero-tog [data-plat="${platform}"]`).click();
    await expect(hero).toHaveAttribute('controls', '');
    expect(await hero.evaluate(v => v.paused && !v.autoplay)).toBe(true);
  }
});

test('changing reduced motion pauses and then resumes visible media @media', async ({ page }) => {
  await page.goto('/#hero-video');
  await advancing(page, 'hero-video');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => state(page, 'hero-video')).toMatchObject({ playing: false, autoplay: false, controls: true });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await advancing(page, 'hero-video');
});

test('without visibility observer the poster and manual controls remain @media', async ({ page }) => {
  await page.addInitScript(() => { delete window.IntersectionObserver; });
  await page.goto('/#hero-video');
  await expect.poll(() => state(page, 'hero-video')).toMatchObject({ playing: false, autoplay: false, controls: true });
  await expect(page.locator('#hero-video')).toHaveAttribute('poster', /poster/);
});

test('failed media requests retain the manual fallback @media', async ({ page }) => {
  let failedRequests = 0;
  page.on('requestfailed', request => { if (request.url().includes('.mp4')) failedRequests++; });
  await page.route('**/*.mp4*', route => route.abort());
  await page.goto('/#hero-video');
  await expect.poll(() => failedRequests).toBeGreaterThan(0);
  // A failed <source> need not populate video.error or reset paused in Gecko.
  // No frame decodes/time advances, and native controls must remain available.
  await expect.poll(() => state(page, 'hero-video')).toMatchObject({ ready: false, time: 0, controls: true });
  await expect(page.locator('#hero-video')).toHaveAttribute('poster', /poster/);
});

test('home and key pages preserve layout, images and navigation', async ({ page }, testInfo) => {
  for (const url of ['/', '/iphone-duo.html', '/read-aloud.html', '/help.html', '/compare-readers.html', '/kavita-reader.html', '/komga-reader.html']) {
    await page.goto(url);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('h1')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    // Image load assertions catch silent error-placeholder substitutions as well.
    if (url === '/') {
      await expect(page.locator('#hero-back')).toBeVisible();
      await page.locator('#hero-back').scrollIntoViewIfNeeded(); // it loads lazily
      await expect.poll(() => page.locator('#hero-back').evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
      await page.locator('#hamburger').click();
      await expect(page.locator('#ham-menu a[href="help.html"]')).toBeVisible();
      await page.keyboard.press('Escape');
      await screenshot(page, testInfo, 'homepage-layout');
    } else {
      await screenshot(page, testInfo, url.slice(1, -5));
    }
  }
});
