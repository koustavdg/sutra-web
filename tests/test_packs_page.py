import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "_site"


class PacksPageTests(unittest.TestCase):
    def test_every_page_header_links_to_the_packs_page(self):
        for page in sorted(SITE.glob("*.html")):
            self.assertRegex(page.read_text(encoding="utf-8"), r'href="/?packs\.html"', page.name)

    def test_packs_page_is_built_listed_and_configured(self):
        page = (SITE / "packs.html").read_text(encoding="utf-8")
        self.assertNotIn("{{", page)
        config = json.loads(re.search(r'id="packs-config" type="application/json">(.*?)</script>', page, re.S).group(1))
        self.assertEqual(config["repo"], "koustavdg/sutra-pronunciation-packs")
        self.assertNotIn("_note", config)
        self.assertIn("https://sutra-reader.com/packs.html", (SITE / "sitemap-features.xml").read_text(encoding="utf-8"))

    def test_page_and_worker_share_one_validator(self):
        self.assertEqual((SITE / "assets/packs-validate.js").read_bytes(), (ROOT / "workers/packs/src/validate.js").read_bytes())

    def test_csp_blocks_inline_script_and_names_every_origin_the_page_calls(self):
        page = (SITE / "packs.html").read_text(encoding="utf-8")
        csp = re.search(r'Content-Security-Policy" content="([^"]+)"', page).group(1)
        script_src = re.search(r"script-src ([^;]+)", csp).group(1)
        self.assertNotIn("unsafe-inline", script_src)
        self.assertNotIn("unsafe-eval", script_src)
        self.assertIn("https://raw.githubusercontent.com", re.search(r"connect-src ([^;]+)", csp).group(1))
        self.assertNotRegex(page, r"<script(?![^>]*(src=|type=\"application/(ld\+)?json\"))")
        self.assertNotRegex(page, r"\son(click|submit|load|error)=")

    def test_site_never_publishes_the_worker_secrets_or_tooling(self):
        for path in SITE.rglob("*"):
            self.assertNotIn("workers", path.parts)
        text = "".join(p.read_text(encoding="utf-8", errors="ignore") for p in SITE.glob("*.html") if p.name == "packs.html")
        self.assertNotRegex(text, r"TURNSTILE_SECRET|GITHUB_WRITE_TOKEN")

    def test_sitemap_is_an_index_and_every_page_is_in_exactly_one_section(self):
        import xml.etree.ElementTree as ET
        ns = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
        index = ET.parse(SITE / "sitemap.xml").getroot()
        self.assertEqual(index.tag, ns + "sitemapindex")
        children = [el.text.rsplit("/", 1)[1] for el in index.iter(ns + "loc")]
        self.assertEqual(children, ["sitemap-pages.xml", "sitemap-features.xml", "sitemap-guides.xml", "sitemap-comparisons.xml"])
        urls = [el.text for name in children for el in ET.parse(SITE / name).getroot().iter(ns + "loc")]
        self.assertEqual(len(urls), len(set(urls)))
        pages = {"https://sutra-reader.com/" if p.name == "index.html" else f"https://sutra-reader.com/{p.name}" for p in SITE.glob("*.html")}
        self.assertEqual(set(urls), pages)
        features = [el.text for el in ET.parse(SITE / "sitemap-features.xml").getroot().iter(ns + "loc")]
        self.assertIn("https://sutra-reader.com/read-aloud.html", features)
        self.assertIn("https://sutra-reader.com/packs.html", features)
        self.assertIn("Sitemap: https://sutra-reader.com/sitemap.xml", (SITE / "robots.txt").read_text(encoding="utf-8"))

    def test_shared_header_is_a_hamburger_on_the_four_pages_that_use_it(self):
        for name in ("read-aloud.html", "packs.html", "about.html", "iphone-duo.html"):
            page = (SITE / name).read_text(encoding="utf-8")
            self.assertIn('class="site-header"', page, name)
            self.assertIn('id="hamburger"', page, name)
            self.assertNotIn('class="nav-links"', page, name)
            self.assertEqual(page.count('aria-current="page"'), 1, name)
        for asset in ("site-header.css", "site-header.js"):
            self.assertTrue((SITE / "assets" / asset).is_file())


if __name__ == "__main__":
    unittest.main()
