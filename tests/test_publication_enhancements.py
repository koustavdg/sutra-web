import json
import base64
import hashlib
import re
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts.product_facts import expand_facts, product_values
from scripts.site_enhancements import enhance_page, entitlement_rows, policy_html, privacy_panels, image_size, responsive_manifest

ROOT = Path(__file__).resolve().parents[1]


class PublicationEnhancementTests(unittest.TestCase):
    def test_read_aloud_launch_copy_is_consistent(self):
        for slug in ('compare-readers', 'sutra-vs-readest', 'sutra-vs-panels'):
            source = (ROOT / '_site' / (slug + '.html')).read_text()
            self.assertIn('Read Aloud with pronunciation fixes.', source)
            self.assertIn('Available now', source)
            self.assertIn('<h3>CBR comics.</h3>', source)
            self.assertNotIn('The planned workflow includes proper-noun', source)
            self.assertNotIn('final access rules will be documented at launch', source)
            self.assertIn('href="read-aloud.html"', source)
        date = json.loads((ROOT / 'content/product.json').read_text())['current_releases']['verified_at']
        for name in ('llms.txt', 'llms-full.txt'):
            source = (ROOT / '_site' / name).read_text()
            self.assertIn('release facts verified ' + date, source)
            self.assertNotIn('owner-confirmed November 26', source)

    def test_narration_privacy_schema_matches_visible_answer(self):
        for name in ('help.html', 'read-aloud.html'):
            source = (ROOT / '_site' / name).read_text()
            blocks = re.findall(r'<script type="application/ld\+json">(.*?)</script>', source, re.S)
            def questions(node):
                if isinstance(node, dict):
                    if node.get('@type') == 'Question':
                        yield node
                    for value in node.values():
                        yield from questions(value)
                elif isinstance(node, list):
                    for item in node:
                        yield from questions(item)
            answer = next(q['acceptedAnswer']['text'] for block in blocks
                          for q in questions(json.loads(block))
                          if q['name'] == 'Does Read Aloud send my books anywhere?')
            self.assertIn(answer, source)
            self.assertIn('Other app features can use the network separately', answer)
            self.assertNotIn('The only network request', source)

    def test_guides_have_matching_page_identity_and_breadcrumbs(self):
        for path in (ROOT / 'content/landing').glob('*.json'):
            data = json.loads(path.read_text())
            source = (ROOT / '_site' / (path.stem + '.html')).read_text()
            blocks = re.findall(r'<script type="application/ld\+json">(.*?)</script>', source, re.S)
            graph = next(json.loads(block)['@graph'] for block in blocks if 'BreadcrumbList' in block)
            page = next(item for item in graph if item['@type'] == 'WebPage')
            crumbs = next(item for item in graph if item['@type'] == 'BreadcrumbList')
            self.assertEqual(page['name'], data['title'])
            self.assertEqual(page['description'], data['description'])
            self.assertEqual(page['url'], f'https://sutra-reader.com/{path.stem}.html')
            self.assertEqual(crumbs['itemListElement'][-1]['item'], page['url'])
            self.assertEqual(page['about']['@id'], 'https://sutra-reader.com/#sutra-app')
            self.assertFalse(any(item['@type'] in ('AggregateRating', 'Review') for item in graph))
            faq = next(item for item in graph if item['@type'] == 'FAQPage')
            self.assertEqual([(q['name'], q['acceptedAnswer']['text']) for q in faq['mainEntity']],
                             [(item['q'], item['a']) for item in json.loads(expand_facts(path.read_text()))['faq']])
            for question in faq['mainEntity']:
                self.assertIn(f'id="{question["url"].split("#")[1]}"', source)

    def test_every_page_has_identity_and_videos_are_described(self):
        for path in (ROOT / '_site').glob('*.html'):
            source = path.read_text()
            blocks = [json.loads(b) for b in re.findall(r'<script type="application/ld\+json">(.*?)</script>', source, re.S)]
            nodes = [node for block in blocks for node in block.get('@graph', [block])]
            if path.name != 'index.html':
                self.assertEqual(sum(n['@type'] == 'BreadcrumbList' for n in nodes), 1, path.name)
                self.assertEqual(sum(n['@type'] == 'VideoObject' for n in nodes), source.count('<video'), path.name)
                self.assertEqual('assets/video-autoplay.js' in source, '<video' in source, path.name)
            for video in (n for n in nodes if n['@type'] == 'VideoObject'):
                self.assertRegex(video['uploadDate'], r'^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$')
                for key in ('contentUrl', 'thumbnailUrl'):
                    self.assertTrue((ROOT / '_site' / video[key].split('.com/')[1]).is_file(), video[key])

    def test_guide_navigation_and_answer_links_have_unique_targets(self):
        for path in (ROOT / 'content/landing').glob('*.json'):
            source = (ROOT / '_site' / (path.stem + '.html')).read_text()
            ids = re.findall(r'\bid="([^"]+)"', source)
            self.assertEqual(len(ids), len(set(ids)), path.name)
            for anchor in re.findall(r'href="#([^"]+)"', source):
                self.assertIn(anchor, ids, path.name)
            faq_ids = [anchor for anchor in ids if anchor.startswith('faq-')]
            self.assertEqual(len(faq_ids), len(json.loads(path.read_text())['faq']))
            self.assertIn('window.addEventListener(\'hashchange\', openLinkedAnswer)', source)
            self.assertIn('prefers-reduced-motion:reduce', source)

    def test_llm_quick_answer_links_resolve_to_published_anchors(self):
        text = (ROOT / '_site/llms.txt').read_text()
        links = re.findall(r'https://sutra-reader.com/([^\s)#]+)#([^\s)]+)', text)
        self.assertGreaterEqual(len(links), 2)
        for name, anchor in links:
            self.assertIn(f'id="{anchor}"', (ROOT / '_site' / name).read_text())
        self.assertNotIn('cloud middle-men', text)
        self.assertIn('Optional user-selected servers and sync providers', text)

    def test_discovery_answers_include_purchase_and_streaming_limits(self):
        panel = (ROOT / '_site/comic-panel-reader.html').read_text()
        komga = (ROOT / '_site/komga-reader.html').read_text()
        hub = (ROOT / '_site/compare-readers.html').read_text()
        for source in (panel, hub):
            self.assertIn('Can one app read regular EPUB ebooks and panel-by-panel CBZ comics?', source)
            self.assertIn('regular text EPUB', source)
            self.assertIn('one-time', source)
            self.assertIn('Pro', source)
        self.assertIn('Can I read a large Komga CBZ without downloading the whole file first?', komga)
        self.assertIn('Page Streaming permission', komga)
        self.assertIn('Individual pages still use data', komga)
        self.assertIn('offline reading', komga)
        self.assertIn('server is not identified', komga)

    def test_search_and_social_crawlers_are_explicitly_allowed(self):
        robots = (ROOT / '_site/robots.txt').read_text()
        for agent in ('OAI-SearchBot', 'Meta-WebIndexer', 'facebookexternalhit'):
            self.assertIn(f'User-agent: {agent}\nAllow: /', robots)

    def test_policy_snapshots_match_recorded_source_hashes(self):
        sources = json.loads((ROOT / 'content/policies/sources.json').read_text())
        for name, source in sources.items():
            with self.subTest(name=name):
                self.assertEqual(hashlib.sha256((ROOT / 'content/policies' / name).read_bytes()).hexdigest(), source['sha256'])

    def test_policy_snapshots_render_both_platforms_without_script(self):
        panels = privacy_panels()
        self.assertIn('id="ios"', panels)
        self.assertIn('id="android"', panels)
        self.assertIn('iOS Keychain', panels)
        self.assertIn('Android Keystore', panels)
        self.assertIn('Effective June 2026', panels)
        self.assertIn('Effective October 2026', panels)
        self.assertNotIn('<script', panels)
        self.assertNotIn('<h1', panels)
        self.assertIn('<em>Look up unknown words online</em>', panels)

    def test_policy_render_preserves_words_and_escapes_html(self):
        text = '# Privacy Policy\n\nEffective June 2026\n\n## Storage\n\n- **Books** — local\n  and offline\n- <tag>\n\n[Contact](https://example.com)'
        rendered = policy_html(text)
        self.assertIn('<h3>Storage</h3>', rendered)
        self.assertIn('<li><strong>Books</strong> — local   and offline</li>', rendered)
        self.assertIn('&lt;tag&gt;', rendered)
        self.assertIn('href="https://example.com"', rendered)

    def test_shared_facts_resolve_and_unknown_facts_fail(self):
        self.assertEqual(expand_facts('${{product.pro_price_usd}}'), '$6.99')
        with self.assertRaises(ValueError):
            expand_facts('{{product.missing}}')
        with patch('scripts.product_facts.product_values', return_value={**product_values(), 'pro_price_usd': '8.99'}):
            self.assertEqual(expand_facts(entitlement_rows()).count('$8.99 USD'), 1)

    def test_no_page_still_says_komga_needs_pro_or_cbr_is_unsupported(self):
        old = r"Komga (access |library access |libraries )?(currently )?(requires?|needs?) (Sutra )?Pro|CBR (archives )?(is|are|isn't) not supported|CBR isn't supported|Free Komga (connections|access) (is|are)"
        for path in list((ROOT / '_site').glob('*.html')) + list((ROOT / '_site').glob('*.txt')):
            self.assertIsNone(re.search(old, re.sub(r'<[^>]+>', '', path.read_text())), path.name)

    def test_every_page_has_a_security_policy_covering_its_inline_scripts(self):
        for path in (ROOT / '_site').glob('*.html'):
            source = path.read_text()
            policy = re.search(r'http-equiv="Content-Security-Policy" content="([^"]+)"', source)
            self.assertIsNotNone(policy, path.name)
            self.assertNotRegex(source, r'<[a-z][^>]*\son[a-z]+="', path.name)
            for body in re.findall(r'<script>(.*?)</script>', source, re.S):
                digest = base64.b64encode(hashlib.sha256(body.encode()).digest()).decode()
                self.assertIn(digest, policy[1], path.name)

    def test_entitlement_cells_have_real_text(self):
        rows = expand_facts(entitlement_rows())
        self.assertIn('Included', rows)
        self.assertIn('Pro required', rows)
        self.assertIn('$6.99 USD', rows)
        self.assertNotIn('<svg', rows)
        self.assertNotIn('See store', rows)

    def test_release_and_tablet_facts_are_shared_and_owner_confirmed(self):
        values = product_values()
        self.assertEqual(values['ios_release'], '3.0.0')
        self.assertEqual(values['android_release'], '1.8.0')
        for name in ['index.html', 'help.html', 'llms.txt', 'llms-full.txt']:
            text = expand_facts((ROOT / name).read_text())
            self.assertIn(values['tablet_layout'], text)
            self.assertIn(values['comic_spread_status'], text)

    def test_no_page_still_says_ios_is_in_review(self):
        for page in [*(ROOT / '_site').glob('*.html'), *(ROOT / '_site').glob('llms*.txt')]:
            self.assertNotIn('App Store review', page.read_text(), page.name)

    def test_built_assets_are_responsive_and_fonts_are_local(self):
        for page in (ROOT / '_site').glob('*.html'):
            source = page.read_text()
            self.assertNotIn('fonts.googleapis.com', source, page.name)
            self.assertNotIn('fonts.gstatic.com', source, page.name)
            self.assertIn('srcset=', source, page.name)
        source = (ROOT / '_site/index.html').read_text()
        self.assertLess(source.index('id="lane-ios-post"'), source.index('id="lane-parity"'))

    def test_responsive_descriptors_match_pixels_and_derivatives_do_not_upscale(self):
        for original, variants in responsive_manifest().items():
            source = ROOT / original
            for variant in variants:
                width, height = image_size(ROOT / variant['path'])
                self.assertEqual(width, variant['width'], variant['path'])
                self.assertLessEqual(width, image_size(source)[0], variant['path'])
                self.assertGreater(height, 0)
            fallback = ROOT / variants[min(1, len(variants) - 1)]['path']
            self.assertLess(fallback.stat().st_size, source.stat().st_size, original)

    def test_metadata_main_and_home_normalization_are_idempotent(self):
        source = '<html><head></head><body><header></header><a href="index.html#compare">Home</a><footer></footer></body></html>'
        enhanced = enhance_page(source)
        self.assertEqual(enhanced, enhance_page(enhanced))
        self.assertIn('href="/#compare"', enhanced)
        self.assertEqual(enhanced.count('<main'), 1)
        self.assertEqual(enhanced.count('property="og:image"'), 1)
        self.assertEqual(enhanced.count('name="twitter:image"'), 1)

    def test_built_pages_have_discovery_metadata_and_no_tokens(self):
        for page in (ROOT / '_site').glob('*.html'):
            source = page.read_text()
            with self.subTest(page=page.name):
                self.assertEqual(source.count('<main'), 1)
                self.assertIn('property="og:image"', source)
                self.assertIn('name="twitter:image"', source)
                self.assertNotRegex(source, r'href="(?:/)?index\.html')
                self.assertNotIn('{{', source)


if __name__ == '__main__':
    unittest.main()
