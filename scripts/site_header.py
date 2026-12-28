"""The one site header (logo + grouped hamburger menu), rendered into every page by scripts/build_site.py."""
from __future__ import annotations

import html
from pathlib import Path

# Inlined so the first paint does not wait for a second request.
CSS = (Path(__file__).resolve().parents[1] / "assets/site-header.css").read_text(encoding="utf-8")

# Menu groups, in order. (label, key) where key is the page file that marks the current page.
# "home_only" items are shown only on the home page (they are anchors on it).
GROUPS = [
    ("Sutra", [
        ("index.html#features", "Features", None, False),
        ("read-aloud.html", "Read Aloud", "read-aloud.html", False),
        ("koreader-sync.html", "KOReader Sync", "koreader-sync.html", False),
        ("packs.html", "Pronunciation Packs", "packs.html", False),
        ("iphone-duo.html", "iPhone Duo", "iphone-duo.html", False),
        ("index.html#pro", "Sutra Pro", None, True),
        ("index.html#roadmap", "Roadmap", None, True),
    ]),
    ("Help", [
        ("help.html", "Help and FAQ", "help.html", False),
        ("compare-readers.html", "Compare readers", "compare-readers.html", False),
        ("drm-free.html", "DRM-free books", "drm-free.html", False),
        ("https://www.reddit.com/r/SutraApp/", "Community", None, False),
    ]),
    ("Updates", [
        ("changelog.html", "Changelog", "changelog.html", False),
        ("https://newsletter.sutra-reader.com/", "Newsletter", None, False),
        ("feedback.html", "Feedback", "feedback.html", False),
    ]),
    ("About", [
        ("about.html", "About Sutra", "about.html", False),
        ("privacy.html", "Privacy", "privacy.html", False),
    ]),
]
COMPARISONS = {"sutra-vs-readest.html", "sutra-vs-moon-reader.html", "sutra-vs-panels.html", "sutra-vs-koreader.html", "sutra-vs-kybook.html"}  # shown as "Compare readers" in the menu


def render_header(current: str, ios_store: str, android_store: str) -> str:
    home = current == "index.html"
    shown = "compare-readers.html" if current in COMPARISONS else current
    groups = []
    for number, (label, items) in enumerate(GROUPS):
        links = []
        for href, text, key, home_only in items:
            if home_only and not home:
                continue
            if home and href.startswith("index.html#"):
                href = href[len("index.html"):]  # on the home page these are in-page anchors
            external = href.startswith("https://")
            cur = ' class="current" aria-current="page"' if key and key == shown else ""
            extra = ' rel="noopener"' if external else ""
            suffix = '<span aria-hidden="true"> ↗</span><span class="ham-sr"> (external site)</span>' if external else ""
            links.append(f'<a href="{html.escape(href)}"{cur}{extra}>{html.escape(text)}{suffix}</a>')
        gid = f"ham-g{number}"
        groups.append(f'<div class="ham-group" role="group" aria-labelledby="{gid}"><p class="ham-label" id="{gid}">{html.escape(label)}</p>{"".join(links)}</div>')
    cta = f'<a href="{html.escape(ios_store)}" class="ham-cta" data-store data-android="{html.escape(android_store)}">Get the app →</a>'
    return (
        f'<style>{CSS}</style>'
        '<script src="assets/site-header.js" defer></script>'
        '<header class="site-header"><div class="wrap nav">'
        '<a href="index.html" class="wordmark"><img src="assets/app-icon.png" alt="">Sutra: eBook &amp; Comic Reader</a>'
        '<div class="ham-wrap"><button class="hamburger" id="hamburger" type="button" aria-label="Open menu" aria-expanded="false" aria-controls="ham-menu">'
        '<span></span><span></span><span></span></button>'
        '<nav class="ham-menu" id="ham-menu" aria-label="Site menu">' + "".join(groups) + cta + "</nav></div>"
        "</div></header>"
    )
