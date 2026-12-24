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

    def test_every_page_has_the_same_grouped_menu(self):
        import re
        labels = ["Sutra", "Help", "Updates", "About"]
        for page in sorted(SITE.glob("*.html")):
            source = page.read_text(encoding="utf-8")
            self.assertEqual(source.count('class="site-header"'), 1, page.name)
            self.assertEqual(source.count('id="hamburger"'), 1, page.name)
            self.assertNotIn("getElementById('hamburger')", source, page.name)  # one script owns the menu
            menu = re.search(r'<nav class="ham-menu".*?</nav>', source, re.S).group(0)
            self.assertEqual(re.findall(r'class="ham-label"[^>]*>([^<]+)<', menu), labels, page.name)
            links = re.findall(r'<a href="([^"]+)"', menu)
            home = page.name == "index.html"
            self.assertEqual(any(l.endswith("#pro") for l in links), home, page.name)      # Sutra Pro and Roadmap: home page only
            self.assertEqual(any(l.endswith("#roadmap") for l in links), home, page.name)
            self.assertEqual(len(links), 17 if home else 15, page.name)                   # 14 or 16 links plus the "Get the app" button
            self.assertNotIn(">Home<", menu, page.name)
        for name in ("read-aloud.html", "packs.html", "about.html", "iphone-duo.html", "help.html", "changelog.html", "drm-free.html", "feedback.html", "privacy.html"):
            menu = re.search(r'<nav class="ham-menu".*?</nav>', (SITE / name).read_text(encoding="utf-8"), re.S).group(0)
            self.assertEqual(menu.count('aria-current="page"'), 1, name)
        for asset in ("site-header.css", "site-header.js"):
            self.assertTrue((SITE / "assets" / asset).is_file())


    def test_reddit_community_is_linked_everywhere_it_should_be(self):
        import json, re
        reddit = "https://www.reddit.com/r/SutraApp/"
        for page in sorted(SITE.glob("*.html")):
            source = page.read_text(encoding="utf-8")
            menu = re.search(r'<nav class="ham-menu".*?</nav>', source, re.S).group(0)
            footer = re.search(r"<footer.*?</footer>", source, re.S).group(0)
            self.assertIn(f'href="{reddit}"', menu, page.name + " menu")
            self.assertIn(f'href="{reddit}"', footer, page.name + " footer")
            for m in re.finditer(r'<a [^>]*href="' + re.escape(reddit) + r'"[^>]*>', source):
                if 'target="_blank"' in m.group(0):  # new-tab links must not hand over window.opener
                    self.assertIn('rel="noopener"', m.group(0), page.name)
        for name in ("help.html", "feedback.html"):
            self.assertGreaterEqual((SITE / name).read_text(encoding="utf-8").count(reddit), 4 if name == "help.html" else 3, name)
        org = next(json.loads(b) for b in re.findall(r'<script type="application/ld\+json">(.*?)</script>', (SITE / "index.html").read_text(encoding="utf-8"), re.S) if '"Organization"' in b)
        self.assertIn(reddit, org["sameAs"])
        self.assertGreaterEqual(len(org["sameAs"]), 4)  # stores + AlternativeTo + Reddit
        for name in ("llms.txt", "llms-full.txt"):
            self.assertIn(reddit, (SITE / name).read_text(encoding="utf-8"), name)


if __name__ == "__main__":
    unittest.main()
