"""Shared header (logo + hamburger menu) for pages that do not carry the home/help header inline."""
from __future__ import annotations

import html

# (href, label, key) in menu order; None is a divider. `key` marks the current page.
MENU = [
    ("index.html", "Home", "index.html"),
    ("index.html#features", "Features", None),
    ("index.html#pro", "Sutra Pro", None),
    ("index.html#roadmap", "Roadmap", None),
    ("https://newsletter.sutra-reader.com/", "Newsletter", None),
    ("about.html", "About Sutra", "about.html"),
    ("compare-readers.html", "Compare Readers", "compare-readers.html"),
    ("read-aloud.html", "Read Aloud", "read-aloud.html"),
    ("packs.html", "Pronunciation Packs", "packs.html"),
    ("iphone-duo.html", "iPhone Duo", "iphone-duo.html"),
    ("help.html", "Help and FAQ", "help.html"),
    None,
    ("changelog.html", "Changelog", "changelog.html"),
    ("drm-free.html", "Where to Legally Buy DRM-Free Books", "drm-free.html"),
    ("feedback.html", "Feedback — Feature Requests & Bugs", "feedback.html"),
    None,
    ("privacy.html", "Privacy", "privacy.html"),
]


def render_header(current: str) -> str:
    items = []
    for entry in MENU:
        if entry is None:
            items.append('<div class="ham-divider"></div>')
            continue
        href, label, key = entry
        cls = ' class="current" aria-current="page"' if key == current else ""
        items.append(f'<a href="{html.escape(href)}"{cls}>{html.escape(label)}</a>')
    items.append('<a href="{{ios_store}}" class="ham-cta" data-store data-android="{{android_store}}">Get the app →</a>')
    return (
        '<link rel="stylesheet" href="assets/site-header.css">'
        '<script src="assets/site-header.js" defer></script>'
        '<header class="site-header"><div class="wrap nav">'
        '<a href="index.html" class="wordmark"><img src="assets/app-icon.png" alt="">Sutra</a>'
        '<div class="ham-wrap"><button class="hamburger" id="hamburger" aria-label="Open menu" aria-expanded="false" aria-controls="ham-menu">'
        '<span></span><span></span><span></span></button>'
        '<nav class="ham-menu" id="ham-menu" aria-label="Site menu">' + "".join(items) + "</nav></div>"
        "</div></header>"
    )
