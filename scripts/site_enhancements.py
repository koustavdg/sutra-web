"""Deterministic publication enhancements; no network or browser dependencies."""
import html
import base64
import hashlib
import json
import re
import struct
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SITE_URL = 'https://sutra-reader.com'
SOCIAL_IMAGE = SITE_URL + '/assets/social-card.png'


def responsive_manifest():
    return json.loads((ROOT / 'assets/responsive/manifest.json').read_text())


def responsive_media():
    return {source: {'src': variants[min(1, len(variants) - 1)]['path'],
                     'srcset': ', '.join(f'{v["path"]} {v["width"]}w' for v in variants)}
            for source, variants in responsive_manifest().items()}


def local_fonts(source):
    if 'fonts.googleapis.com' not in source:
        return source
    css = (ROOT / 'assets/fonts/fonts.css').read_text()
    # Place the local faces and primary body-font preload where the external
    # stylesheet was, before the page's large inline styles, not at head's end.
    body_font = re.search(r"font-family: 'Inter';.*?url\(([^)]+)\)", css, re.S)[1]
    replacement = (f'<link rel="preload" href="{body_font}" as="font" type="font/woff2" crossorigin>\n'
                   f'<style data-local-fonts>\n{css}</style>\n')
    source = re.sub(r'<link\b(?=[^>]*fonts\.googleapis\.com)(?=[^>]*rel="stylesheet")[^>]*>\s*',
                    lambda match: replacement, source, count=1)
    source = re.sub(r'<link\b[^>]*(?:fonts\.googleapis\.com|fonts\.gstatic\.com)[^>]*>\s*', '', source)
    # Inline definitions avoid a render-blocking stylesheet request; only faces
    # actually used by this page are fetched. Preserve existing families/weights.
    return source


def entitlement_rows():
    product = json.loads((ROOT / 'content/product.json').read_text())
    rows = []
    for row in product['home_entitlements']:
        if 'group' in row:
            rows.append('<tr class="group"><td colspan="3">' + html.escape(row['group']) + '</td></tr>')
            continue
        label = html.escape(row['label'])
        if row['note']:
            label += '<small>' + html.escape(row['note']) + '</small>'
        cells = ''.join('<td><span class="' + ('n' if value == 'Pro required' else 'y') + '">'
                        + html.escape(value) + '</span></td>' for value in [row['free'], row['pro']])
        rows.append('<tr><th scope="row">' + label + '</th>' + cells + '</tr>')
    return '\n'.join(rows)


def inline(text):
    text = html.escape(text)
    text = re.sub(r'\[([^\]]+)\]\(([^)]+)\)',
                  lambda m: f'<a href="{m[2]}">{m[1]}</a>', text)
    text = re.sub(r'\*\*(.+?)\*\*', r'<strong>\1</strong>', text)
    return re.sub(r'\*(.+?)\*', r'<em>\1</em>', text)


def policy_html(markdown):
    """Render the deliberately small Markdown subset used by the approved policies."""
    blocks = []
    for block in re.split(r'\n\s*\n', markdown.strip()):
        if block.startswith('# '):
            continue  # Page and platform labels provide the document heading.
        if block.startswith('## '):
            blocks.append('<h3>' + inline(block[3:]) + '</h3>')
        elif block.startswith('- '):
            items = re.split(r'\n(?=- )', block)
            blocks.append('<ul>' + ''.join('<li>' + inline(' '.join(x[2:].splitlines())) + '</li>' for x in items) + '</ul>')
        else:
            blocks.append('<p>' + inline(' '.join(block.splitlines())) + '</p>')
    return '\n'.join(blocks)


def privacy_panels():
    result = []
    for platform, name in [('ios', 'PRIVACY.md'), ('android', 'PRIVACY-ANDROID.md')]:
        markdown = (ROOT / 'content/policies' / name).read_text()
        markdown = markdown.replace('](PRIVACY.md)', '](#ios)')
        result.append(f'<section id="{platform}" class="policy-panel" aria-labelledby="policy-{platform}-title">'
                      f'<h2 id="policy-{platform}-title">{"iOS" if platform == "ios" else "Android"} privacy policy</h2>'
                      + policy_html(markdown) + '</section>')
    return '\n'.join(result)


def image_size(path):
    data = path.read_bytes()
    if data.startswith(b'\x89PNG\r\n\x1a\n'):
        return struct.unpack('>II', data[16:24])
    if data.startswith(b'RIFF') and data[8:12] == b'WEBP':
        kind = data[12:16]
        if kind == b'VP8X':
            return (1 + int.from_bytes(data[24:27], 'little'),
                    1 + int.from_bytes(data[27:30], 'little'))
        if kind == b'VP8 ':
            width, height = struct.unpack('<HH', data[26:30])
            return width & 0x3fff, height & 0x3fff
        if kind == b'VP8L':
            packed = int.from_bytes(data[21:25], 'little')
            return (packed & 0x3fff) + 1, ((packed >> 14) & 0x3fff) + 1
    if data.startswith(b'\xff\xd8'):
        pos = 2
        while pos + 4 < len(data):
            if data[pos] != 0xff:
                pos += 1
                continue
            marker = data[pos + 1]
            if marker == 0xff:
                pos += 1
                continue
            if marker in {0xd8, 0xd9}:
                pos += 2
                continue
            length = int.from_bytes(data[pos + 2:pos + 4], 'big')
            if marker in {0xc0, 0xc1, 0xc2, 0xc3}:
                height, width = struct.unpack('>HH', data[pos + 5:pos + 9])
                return width, height
            pos += 2 + max(length, 2)
    return None


class Images(HTMLParser):
    def __init__(self):
        super().__init__()
        self.replacements = []

    def handle_starttag(self, tag, attrs):
        if tag == 'video':
            a = dict(attrs)
            variants = responsive_manifest().get(a.get('poster', '').lstrip('/'))
            if variants:
                raw = self.get_starttag_text()
                chosen = variants[-1]['path']
                self.replacements.append((raw, re.sub(r'\bposter="[^"]*"', f'poster="{chosen}"', raw)))
            return
        if tag != 'img':
            return
        a = dict(attrs)
        raw = self.get_starttag_text()
        src = a.get('src', '').split('?')[0].lstrip('/')
        variants = responsive_manifest().get(src)
        if variants and 'srcset' not in a:
            chosen = variants[min(1, len(variants) - 1)]['path']
            sizes = ('88px' if a.get('alt') == 'Sutra app icon' else '40px') if src == 'assets/app-icon.png' else (
                '(max-width: 650px) 100vw, 550px' if 'iphone-duo' in src else
                '(max-width: 650px) 44vw, 360px' if '/ipad-' in src else
                '300px' if 'koreader-sync' in src else '(max-width: 650px) 44vw, 240px')
            updated = re.sub(r'\bsrc="[^"]*"', f'src="{chosen}"', raw)
            updated = re.sub(r'\s+(?:width|height)="[^"]*"', '', updated)
            width, height = image_size(ROOT / chosen)
            srcset = ', '.join(f'{v["path"]} {v["width"]}w' for v in variants)
            updated = updated[:-1] + f' srcset="{srcset}" sizes="{sizes}" width="{width}" height="{height}">'
            self.replacements.append((raw, updated))
            return
        # Existing explicit dimensions describe the intended aspect ratio.
        if 'width' in a and 'height' in a:
            return
        src = a.get('src', '').split('?')[0].lstrip('/')
        path = ROOT / src
        size = image_size(path) if path.is_file() else None
        if src == 'assets/badge-appstore.svg':
            size = (120, 40)
        if size:
            width, height = size
            updated = re.sub(r'\s+(?:width|height)="[^"]*"', '', raw)
            self.replacements.append((raw, updated[:-1] + f' width="{width}" height="{height}">'))


# Demo videos described for search engines: path -> (name, description, first published, seconds).
VIDEOS = {
    'assets/sutra-preview-ios.mp4': ('Sutra app preview', 'A short tour of Sutra on iPhone, including full-page and panel-by-panel comics.', '2026-10-23', 23),
    'assets/read-aloud/read-aloud-demo.mp4': ('Read Aloud in Sutra', 'Read Aloud narrates a book in Sutra on iPhone, with the spoken sentence highlighted on the page.', '2026-12-09', 29),
    'assets/koreader-sync/koreader-demo.mp4': ('KOReader sync in Sutra', 'A book moves between KOReader and Sutra on iPhone and opens at the same paragraph.', '2026-12-24', 27),
    'assets/koreader-sync/kavita-demo.mp4': ('Kavita sync in Sutra', "A book moves between Kavita's web reader and Sutra on iPhone and opens at the same paragraph.", '2026-12-24', 27),
    'assets/demos/reading-demo-ios.mp4': ('Streaming a comic in Sutra', 'A comic opens in Sutra on iPhone without downloading the whole file first.', '2026-10-27', 28),
    'assets/screenshots/05-comics-muted.mp4': ('Panel-by-panel comics in Sutra', 'Sutra moves through a comic page one panel at a time.', '2026-10-27', 18),
}


def page_schema(source, name):
    """JSON-LD for the page's demo videos, plus page identity where the page has none of its own."""
    graph = []
    if name != 'index.html' and 'BreadcrumbList' not in source:
        url = f'{SITE_URL}/{name}'
        title = html.unescape(re.search(r'<title>(.*?)</title>', source)[1])
        description = html.unescape(re.search(r'<meta name="description" content="([^"]*)"', source)[1])
        heading = html.unescape(re.sub(r'<[^>]+>', '', re.search(r'<h1\b.*?</h1>', source, re.S)[0])).strip()
        graph += [
            {'@type': 'WebPage', '@id': url + '#webpage', 'url': url, 'name': title, 'description': description,
             'inLanguage': 'en', 'about': {'@id': SITE_URL + '/#sutra-app'},
             'publisher': {'@id': SITE_URL + '/#organization'}, 'breadcrumb': {'@id': url + '#breadcrumb'}},
            {'@type': 'BreadcrumbList', '@id': url + '#breadcrumb', 'itemListElement': [
                {'@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': SITE_URL + '/'},
                {'@type': 'ListItem', 'position': 2, 'name': heading, 'item': url}]}]
    for tag, path in re.findall(r'(<video\b[^>]*>)\s*<source[^>]*\bsrc="/?([^"?]+)', source):
        if path not in VIDEOS:
            if name == 'index.html':
                continue  # the home page's smaller clips repeat what its app preview shows
            raise ValueError(f'{name}: describe {path} in VIDEOS')
        title, description, published, seconds = VIDEOS[path]
        poster = re.search(r'\bposter="/?([^"]+)"', tag)[1]
        graph.append({'@type': 'VideoObject', 'name': title, 'description': description, 'uploadDate': f'{published}T00:00:00Z',
                      'duration': f'PT{seconds}S', 'thumbnailUrl': f'{SITE_URL}/{poster}', 'contentUrl': f'{SITE_URL}/{path}'})
    if not graph:
        return ''
    data = json.dumps({'@context': 'https://schema.org', '@graph': graph}, ensure_ascii=False).replace('<', '\\u003c')
    return f'<script type="application/ld+json">{data}</script>\n'


# GitHub Pages cannot send headers, so each page carries its own policy. Inline scripts are allowed by hash only.
CONNECT = {'feedback.html': ' https://api.github.com', 'privacy.html': ' https://raw.githubusercontent.com'}


def add_csp(source, name):
    if 'http-equiv="Content-Security-Policy"' in source:
        return source
    hashes = sorted({"'sha256-" + base64.b64encode(hashlib.sha256(body.encode()).digest()).decode() + "'"
                     for body in re.findall(r'<script>(.*?)</script>', source, re.S)})
    policy = ("default-src 'self'; script-src " + ' '.join(["'self'", *hashes])
              + "; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'" + CONNECT.get(name, '')
              + "; object-src 'none'; base-uri 'none'; form-action 'none'")
    source, count = re.subn(r'(<meta charset="[^"]+"\s*/?>)', lambda m: m[1] + f'\n<meta http-equiv="Content-Security-Policy" content="{policy}">', source, count=1, flags=re.I)
    if not count:
        raise ValueError(f'{name} has no charset meta to place the security policy after')
    return source


def enhance_page(source, name='index.html'):
    source = local_fonts(source)
    if '<video' in source and name != 'index.html':
        source = source.replace('</head>', '<script src="assets/video-autoplay.js" defer></script>\n</head>', 1)
    source = source.replace('</head>', page_schema(source, name) + '</head>', 1)
    # Preserve the timeline's lane IDs for JavaScript, but put the newer iOS
    # release ahead of the old shared release in the no-JavaScript reading order.
    pattern = r'(<div class="version-list" id="lane-parity">.*?)(<div class="version-list" id="lane-ios-post">.*?)(?=<div class="version-list" id="lane-ios">)'
    source = re.sub(pattern, lambda m: m[2] + m[1], source, flags=re.S)
    source = re.sub(r'href="(?:https://sutra-reader\.com/|/)?index\.html(#[^"]*)?"',
                    lambda m: 'href="/' + (m[1] or '') + '"', source)
    if '<main' not in source:
        source = source.replace('</header>', '</header>\n<main id="main-content">', 1)
        source = source.replace('<footer', '</main>\n<footer', 1)
    source = source.replace('property="og:image" content="https://sutra-reader.com/assets/app-icon.png"',
                            f'property="og:image" content="{SOCIAL_IMAGE}"')
    source = source.replace('property="og:image:alt" content="Sutra app icon"',
                            'property="og:image:alt" content="Sutra — DRM-free ebook and comic reader for iOS and Android"')
    if 'property="og:image"' not in source:
        source = source.replace('</head>', f'<meta property="og:image" content="{SOCIAL_IMAGE}">\n'
                               '<meta property="og:image:width" content="1200">\n'
                               '<meta property="og:image:height" content="630">\n'
                               '<meta property="og:image:alt" content="Sutra — DRM-free ebook and comic reader for iOS and Android">\n</head>')
    # Also make the image explicit to clients that don't fall back to Open Graph.
    if 'name="twitter:image"' not in source:
        match = re.search(r'property="og:image" content="([^"]+)"', source)
        source = source.replace('</head>', f'<meta name="twitter:image" content="{match[1]}">\n</head>')
    source = source.replace('name="twitter:card" content="summary"',
                            'name="twitter:card" content="summary_large_image"')
    if 'property="og:image:width"' not in source:
        source = source.replace('</head>', '<meta property="og:image:width" content="1200">\n'
                               '<meta property="og:image:height" content="630">\n</head>')
    source = source.replace('color:#9880BB;', 'color:#C9B8E8;')
    images = Images()
    images.feed(source)
    for old, new in images.replacements:
        source = source.replace(old, new)
    return source
