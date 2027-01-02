#!/usr/bin/env python3
"""Build the explicitly public Sutra site files into _site/."""
from __future__ import annotations

import html
import json
import re
import shutil
import subprocess
from datetime import date
from pathlib import Path
from comparison_pages import render_comparisons
from product_facts import expand_facts
from site_header import render_header
from site_enhancements import add_csp, enhance_page, privacy_panels, entitlement_rows, responsive_media

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "_site"
PUBLIC_FILES = [
    "index.html", "help.html", "iphone-duo.html", "read-aloud.html", "koreader-sync.html", "packs.html", "changelog.html", "feedback.html",
    "privacy.html", "drm-free.html", "about.html", "llms.txt", "llms-full.txt", "CNAME", "BingSiteAuth.xml",
    "7967774caec5b198d5114f406735e218.txt",
]
PUBLIC_ASSETS = [
    "assets/packs.js", "assets/site-header.css", "assets/site-header.js", "assets/video-autoplay.js",
    "assets/social-card.png", "assets/optimized/ios-hero.webp", "assets/optimized/ios-library.webp",
    "assets/optimized/ios-pro.webp", "assets/optimized/ios-read-aloud.webp", "assets/optimized/iphone-duo.webp", "assets/optimized/ios-autoscroll.jpg",
    "assets/optimized/android-autoscroll.jpg", "assets/optimized/android-comics.jpg",
    "assets/iphone-duo-two-page.png", "assets/iphone-duo-outer-display.png", "assets/iphone-duo-composite.png",
    "assets/app-icon.png", "assets/badge-appstore.svg", "assets/badge-googleplay.png",
    "assets/favicon.png", "assets/maple_leaf.png", "assets/sutra-preview-android.mp4",
    "assets/sutra-preview-ios.mp4", "assets/sutra-preview-ios-poster.jpg",
    "assets/sutra-preview-android-poster.jpg", "assets/screenshots/01-library.png",
    "assets/screenshots/02-connect-landing.jpg", "assets/screenshots/05-comics.mp4",
    "assets/screenshots/05-comics-muted.mp4", "assets/screenshots/05-comics-poster.jpg",
    "assets/screenshots/06-autoscroll.mp4", "assets/screenshots/07-pro.png",
    "assets/screenshots/hero.png", "assets/screenshots/android/05-comics.mp4",
    "assets/screenshots/android/06-autoscroll.mp4", "assets/screenshots/android/07-pro.webp", "assets/screenshots/android/08-read-aloud.webp",
    "assets/screenshots/android/hero-library.webp", "assets/captions/panel-reading-en.vtt",
    "assets/demos/reading-demo-ios.mp4", "assets/demos/reading-demo-ios.jpg",
    "assets/demos/reading-demo-ios.vtt",
    "assets/read-aloud/read-aloud-demo.mp4", "assets/read-aloud/read-aloud-demo-poster.jpg", "assets/read-aloud/read-aloud-demo.vtt",
    "assets/read-aloud/reader.webp", "assets/read-aloud/player.webp", "assets/read-aloud/voices.webp",
    "assets/read-aloud/fix-name.webp", "assets/read-aloud/promo.webp",
    "assets/koreader-sync/koreader-demo.mp4", "assets/koreader-sync/koreader-demo-poster.jpg", "assets/koreader-sync/koreader-demo.vtt",
    "assets/koreader-sync/kavita-demo.mp4", "assets/koreader-sync/kavita-demo-poster.jpg", "assets/koreader-sync/kavita-demo.vtt",
    "assets/koreader-sync/settings.webp", "assets/koreader-sync/resume.webp", "assets/koreader-sync/promo.webp",
    "assets/koreader-sync/ipad-settings.webp", "assets/koreader-sync/ipad-resume.webp",
    "assets/koreader-sync/android-settings.webp", "assets/koreader-sync/android-resume.webp",
]
STORE_IOS = ""
RELATED_PAGES = {"koreader-sync": "KOReader sync"}  # hand-written pages a landing page may list as related
IOS_PAGES: dict[str, str] = {}  # page slug -> its App Store custom product page (empty: the normal listing)
STORE_ANDROID = ""
SITE_URL = "https://sutra-reader.com"


def esc(value: object) -> str:
    return html.escape(str(value), quote=True)


def ios_store(page: str) -> str:
    """The App Store link for one page: its custom product page once approved, otherwise the normal listing."""
    return IOS_PAGES.get(page.removesuffix(".html")) or STORE_IOS


def check_ios_pages(pages: dict[str, str], store: str) -> None:
    """A custom product page is the app's listing (any country, name optional) plus ?ppid=<id>; anything else would send readers to a wrong page."""
    listing = r"https://apps\.apple\.com/([a-z]{2}/)?app/([a-z0-9-]+/)?" + re.escape(store.rsplit("/", 1)[1])
    for slug, url in pages.items():
        if url and not re.fullmatch(listing + r"\?ppid=[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}", url):
            raise ValueError(f"{slug}: not a custom product page of the app: {url}")
    used = [url.rsplit("=", 1)[1].lower() for url in pages.values() if url]
    if len(used) != len(set(used)):
        raise ValueError("Two pages share one custom product page")


def li(items: list[str]) -> str:
    return "".join(f"<li>{esc(item)}</li>" for item in items)


def last_modified(page: str) -> str:
    """<lastmod> from the last commit to the page's own source, or nothing outside a git checkout."""
    slug = page.strip("/").removesuffix(".html") or "index"
    source = next(p for p in (f"{slug}.html", f"content/landing/{slug}.json", "content/comparisons.json") if (ROOT / p).is_file())
    result = subprocess.run(["git", "log", "-1", "--format=%cs", "--", source], cwd=ROOT, capture_output=True, text=True)
    return f"<lastmod>{result.stdout.strip()}</lastmod>" if result.stdout.strip() else ""


def render_page(data: dict, template: str, all_pages: dict[str, dict]) -> str:
    slug = data["slug"]
    image = data["image"]
    media = (f'<video controls muted loop playsinline preload="metadata" poster="{esc(data["poster"])}" aria-label="{esc(data["image_alt"])}">'
             f'<source src="{esc(image)}" type="video/mp4"><track kind="captions" srclang="en" label="English captions" src="{esc(data["captions"])}" default></video>') if image.endswith(".mp4") else (
             f'<img src="{esc(image)}" alt="{esc(data["image_alt"])}" loading="lazy">')
    transcript = (f'<details><summary>Video transcript</summary><p>{esc(data["transcript"])}</p></details>'
                  if data.get("transcript") else "")
    rows = "".join("<tr>" + "".join(f"<td>{esc(cell)}</td>" for cell in row) + "</tr>"
                   for row in data["compatibility"])
    faq_ids = ['faq-' + re.sub(r'[^a-z0-9]+', '-', item['q'].lower()).strip('-')
               for item in data['faq']]
    if len(set(faq_ids)) != len(faq_ids):
        raise ValueError(f'Duplicate FAQ anchor in {slug}')
    faq = "".join(f'<details id="{anchor}"><summary>{esc(item["q"])}</summary>'
                  f'<p>{esc(item["a"])}</p><p><a href="#{anchor}">Link to this answer</a></p></details>'
                  for item, anchor in zip(data['faq'], faq_ids))
    url = f'{SITE_URL}/{slug}.html'
    graph = {'@context': 'https://schema.org', '@graph': [
        {'@type': 'WebPage', '@id': url + '#webpage', 'url': url,
         'name': data['title'], 'description': data['description'], 'inLanguage': 'en',
         'about': {'@id': SITE_URL + '/#sutra-app'},
         'publisher': {'@id': SITE_URL + '/#organization'},
         'breadcrumb': {'@id': url + '#breadcrumb'}},
        {'@type': 'BreadcrumbList', '@id': url + '#breadcrumb', 'itemListElement': [
            {'@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': SITE_URL + '/'},
            {'@type': 'ListItem', 'position': 2, 'name': data['link_name'], 'item': url}]},
        {'@type': 'FAQPage', '@id': url + '#faq', 'mainEntity': [
            {'@type': 'Question', 'name': item['q'], 'url': f'{url}#{anchor}',
             'acceptedAnswer': {'@type': 'Answer', 'text': item['a']}}
            for item, anchor in zip(data['faq'], faq_ids)]}]}
    related = "".join(f'<li><a href="{esc(name)}.html">{esc(all_pages[name]["link_name"] if name in all_pages else RELATED_PAGES[name])}</a></li>'
                      for name in data["related"])
    substitutions = {
        "title": esc(data["title"]), "description": esc(data["description"]),
        "canonical": esc(f"{SITE_URL}/{slug}.html"), "h1": esc(data["h1"]),
        "intro": esc(data["intro"]), "eyebrow": esc(data["eyebrow"]),
        "crumb": esc(data["link_name"]), "benefits": li(data["benefits"]),
        "compatibility": rows, "steps": li(data["steps"]),
        "limitations": li(data["limitations"]), "faq": faq,
        "help_url": esc(data["help_url"]), "proof_media": media,
        "image_alt": esc(data["image_alt"]), "related": related,
        "proof_intro": esc(data["proof_intro"]), "pricing_note": esc(data["pricing_note"]),
        "transcript": transcript,
        "page_schema": json.dumps(graph, ensure_ascii=False).replace('<', '\\u003c'),
        "ios_store": esc(ios_store(slug)), "android_store": STORE_ANDROID,
    }
    for key, value in substitutions.items():
        template = template.replace("{{" + key + "}}", value)
    if "{{" in template.replace("{{site_header}}", ""):
        raise ValueError(f"Unresolved template token in {slug}")
    return template


def main() -> None:
    if OUT.exists():
        if OUT.resolve().parent != ROOT or OUT.name != "_site":
            raise RuntimeError(f"Refusing to clear unexpected output path: {OUT}")
        shutil.rmtree(OUT)
    OUT.mkdir()
    for relative in PUBLIC_FILES:
        shutil.copy2(ROOT / relative, OUT / relative)
    product = json.loads((ROOT / "content/product.json").read_text(encoding="utf-8"))
    stores = product["stores"]
    usd_pro = [offer for offer in product["pricing"]["numeric_offers"]
               if offer.get("tier") == "pro" and offer.get("currency") == "USD"
               and set(offer.get("platforms", [])) == {"ios", "android"}]
    if len(usd_pro) != 1 or not re.fullmatch(r"\d+\.\d{2}", usd_pro[0].get("amount", "")):
        raise ValueError("Expected one owner-verified USD Pro price for iOS and Android")
    global STORE_IOS, STORE_ANDROID, IOS_PAGES
    STORE_IOS = stores["ios"]["url"]
    STORE_ANDROID = stores["android"]["url"]
    IOS_PAGES = stores["ios"]["custom_product_pages"]
    check_ios_pages(IOS_PAGES, STORE_IOS)
    packs = json.loads((ROOT / "content/packs.json").read_text(encoding="utf-8"))
    packs = {k: v for k, v in packs.items() if not k.startswith("_")}
    packs_config = json.dumps(packs, ensure_ascii=False).replace("<", "\\u003c")
    packs_connect = " ".join(["'self'", "https://raw.githubusercontent.com"] + ([packs["workerUrl"].rstrip("/")] if packs["workerUrl"] else []))
    # One validator for the Worker and the page: the browser checks files with the exact code the server runs.
    (OUT / "assets").mkdir(exist_ok=True)
    shutil.copy2(ROOT / "workers/packs/src/validate.js", OUT / "assets/packs-validate.js")
    for path in OUT.glob("*.html"):
        rendered = path.read_text(encoding="utf-8")
        rendered = rendered.replace("{{ios_store}}", esc(ios_store(path.name)))
        rendered = rendered.replace("{{android_store}}", esc(STORE_ANDROID))
        rendered = rendered.replace("{{pro_price_usd}}", usd_pro[0]["amount"])
        rendered = rendered.replace("{{packs_config}}", packs_config).replace("{{packs_connect_src}}", packs_connect)
        path.write_text(rendered, encoding="utf-8")
    for relative in PUBLIC_ASSETS:
        source = ROOT / relative
        if not source.is_file():
            raise FileNotFoundError(f"Public asset listed but missing: {relative}")
        destination = OUT / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, destination)

    # Generated derivatives and licensed fonts are explicitly public build assets.
    for directory in ['responsive', 'fonts']:
        shutil.copytree(ROOT / 'assets' / directory, OUT / 'assets' / directory)

    template = (ROOT / "templates/integration.html").read_text(encoding="utf-8")
    content_dir = ROOT / "content/landing"
    page_data = {}
    for path in sorted(content_dir.glob("*.json")):
        data = json.loads(expand_facts(path.read_text(encoding="utf-8")))
        if data["slug"] != path.stem:
            raise ValueError(f"Landing slug must match filename: {path}")
        page_data[data["slug"]] = data
    if unknown := {slug for slug in IOS_PAGES if slug not in page_data and not (OUT / f"{slug}.html").is_file()}:
        raise ValueError(f"custom_product_pages names an unknown page: {sorted(unknown)}")
    if set(page_data) != {"kavita-reader", "komga-reader", "comic-panel-reader", "opds-reader", "calibre-reader", "offline-tts-reader", "eink-reader", "mobi-reader", "webdav-reader", "private-reader", "self-hosted-reader"}:
        raise ValueError("Exactly the eleven planned integration pages must be present")
    for data in page_data.values():
        (OUT / f'{data["slug"]}.html').write_text(render_page(data, template, page_data), encoding="utf-8")

    comparison_slugs = render_comparisons(OUT)
    notice = product["publication_facts"]["site_notice"]
    notice = notice and f'\n<p class="site-notice" role="note" style="margin:0;padding:12px 20px;background:#efe8fb;color:#2b1b46;text-align:center;font:500 15px/1.5 Inter,sans-serif">{esc(notice)}</p>'
    for path in OUT.glob("*.html"):  # the one site header, rendered per page so it can mark the current page
        source = path.read_text(encoding="utf-8")
        if "{{site_header}}" not in source:
            raise ValueError(f"{path.name} has no {{{{site_header}}}} placeholder")
        path.write_text(source.replace("{{site_header}}", render_header(path.name, ios_store(path.name), STORE_ANDROID) + notice), encoding="utf-8")

    for path in OUT.glob('*.html'):
        source = path.read_text(encoding='utf-8').replace('{{home_entitlements}}', entitlement_rows())
        source = source.replace('{{responsive_images}}', json.dumps(responsive_media()))
        source = expand_facts(source)
        source = source.replace('{{privacy_policies}}', privacy_panels())
        if path.name != 'privacy.html':  # Safari's own "get the app" banner on iPhone and iPad
            app_id = STORE_IOS.rstrip('/').rsplit('/id', 1)[-1]
            source = source.replace('</head>', f'<meta name="apple-itunes-app" content="app-id={app_id}">\n</head>', 1)
        path.write_text(enhance_page(source, path.name), encoding='utf-8')
    for path in OUT.glob('*.html'):  # last HTML step: the hashes must cover the final script text
        path.write_text(add_csp(path.read_text(encoding='utf-8'), path.name), encoding='utf-8')
    for name in ('llms.txt', 'llms-full.txt'):
        path = OUT / name
        path.write_text(expand_facts(path.read_text()), encoding='utf-8')

    agents = ["*", "Googlebot", "Bingbot", "OAI-SearchBot", "GPTBot", "Claude-SearchBot", "ClaudeBot", "PerplexityBot", "Meta-WebIndexer", "facebookexternalhit"]
    robots = "\n\n".join(f"User-agent: {agent}\nAllow: /" for agent in agents)
    (OUT / "robots.txt").write_text(robots + f"\n\nSitemap: {SITE_URL}/sitemap.xml\n", encoding="utf-8")

    # /sitemap.xml is an index; each section of the site has its own child sitemap, in site order.
    sections = [
        ("sitemap-pages.xml", ["/", "/about.html", "/help.html", "/changelog.html", "/feedback.html", "/privacy.html", "/drm-free.html"]),
        ("sitemap-features.xml", ["/read-aloud.html", "/koreader-sync.html", "/packs.html", "/iphone-duo.html"]),
        ("sitemap-guides.xml", [f"/{slug}.html" for slug in page_data]),
        ("sitemap-comparisons.xml", [f"/{slug}.html" for slug in comparison_slugs]),
    ]
    urls = [path for _, paths in sections for path in paths]
    published = {"/" if p.name == "index.html" else f"/{p.name}" for p in OUT.glob("*.html")}
    if len(urls) != len(set(urls)) or set(urls) != published:
        raise ValueError(f"Every public page must be in exactly one sitemap section; missing {sorted(published - set(urls))}, unknown {sorted(set(urls) - published)}")
    for name, paths in sections:
        entries = "\n".join(f"  <url><loc>{SITE_URL}{path}</loc>{last_modified(path)}</url>" for path in paths)
        (OUT / name).write_text('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + entries + '\n</urlset>\n', encoding="utf-8")
    index = "\n".join(f"  <sitemap><loc>{SITE_URL}/{name}</loc></sitemap>" for name, _ in sections)
    (OUT / "sitemap.xml").write_text('<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + index + '\n</sitemapindex>\n', encoding="utf-8")
    print(f"Built {len(urls)} canonical pages to {OUT.relative_to(ROOT)} ({date.today().isoformat()}).")


if __name__ == "__main__":
    main()
