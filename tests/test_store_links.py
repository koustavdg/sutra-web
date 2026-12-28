"""Each landing page's App Store links go to its own custom product page once one is set (koustavdg/sutra#1195)."""
import json
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import build_site  # noqa: E402
from site_header import render_header  # noqa: E402

STORES = json.loads((ROOT / "content/product.json").read_text(encoding="utf-8"))["stores"]
STORE, PAGES = STORES["ios"]["url"], STORES["ios"]["custom_product_pages"]
PPID = STORE + "?ppid=01234567-89ab-cdef-0123-456789abcdef"


class StoreLinks(unittest.TestCase):
    def setUp(self):
        self.saved = build_site.STORE_IOS, build_site.STORE_ANDROID, build_site.IOS_PAGES
        build_site.STORE_IOS, build_site.STORE_ANDROID = STORE, STORES["android"]["url"]

    def tearDown(self):
        build_site.STORE_IOS, build_site.STORE_ANDROID, build_site.IOS_PAGES = self.saved

    def test_only_the_matching_page_uses_the_custom_product_page(self):
        build_site.IOS_PAGES = {"self-hosted-reader": PPID, "comic-panel-reader": ""}
        template = (ROOT / "templates/integration.html").read_text(encoding="utf-8")
        data = {p.stem: json.loads(build_site.expand_facts(p.read_text(encoding="utf-8"))) for p in (ROOT / "content/landing").glob("*.json")}
        for slug, expected in (("self-hosted-reader", PPID), ("comic-panel-reader", STORE), ("kavita-reader", STORE)):
            page = build_site.render_page(data[slug], template, data)
            page += render_header(slug + ".html", build_site.ios_store(slug + ".html"), build_site.STORE_ANDROID)
            links = re.findall(r'href="(https://apps\.apple\.com/[^"]+)"', page)
            self.assertEqual(links, [expected] * 2, slug)

    def test_a_wrong_or_shared_link_stops_the_build(self):
        build_site.check_ios_pages({"a": "", "b": PPID}, STORE)
        tail = PPID.rsplit("/", 1)[1]
        for good in ("https://apps.apple.com/us/app/sutra-ebook-comic-reader/" + tail, "https://apps.apple.com/app/" + tail):
            build_site.check_ios_pages({"a": good}, STORE)
            with self.assertRaises(ValueError):  # the same page under another country
                build_site.check_ios_pages({"a": good, "b": PPID}, STORE)
        for bad in (STORE, "https://example.com/?ppid=1", PPID.replace("6780096864", "1"), PPID + "&x=1"):
            with self.assertRaises(ValueError, msg=bad):
                build_site.check_ios_pages({"a": bad}, STORE)
        with self.assertRaises(ValueError):
            build_site.check_ios_pages({"a": PPID, "b": PPID}, STORE)

    def test_built_pages_use_the_configured_link(self):
        for slug, url in PAGES.items():
            links = re.findall(r'href="(https://apps\.apple\.com/[^"]+)"', (ROOT / f"_site/{slug}.html").read_text(encoding="utf-8"))
            self.assertEqual(set(links), {url or STORE}, slug)


if __name__ == "__main__":
    unittest.main()
