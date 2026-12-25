#!/usr/bin/env python3
"""Generate one static HTML file per page (prices.html, contact.html ...) from index.html.

Cloudflare Pages serves /prices from prices.html. Each copy has its own <title>, description,
canonical URL and social tags, and shows only its own section, so search engines and link
previews see a real, separate page. RUN THIS AFTER EVERY EDIT TO index.html:
    python3 tools/gen-pages.py
"""
import re, json, os, html
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
src = open(os.path.join(ROOT, 'index.html'), encoding='utf-8').read()
PAGES = ["home","how-it-works","what-we-sharpen","not-offered","prices","pickup-areas","maintenance-guide","contact","contact-us","privacy"]

def js_map(name):
    m = re.search(r'var %s=\{(.*?)\};\s*\n' % name, src, re.S)
    body = m.group(1)
    out = {}
    for k, v in re.findall(r'(?:"([a-z-]+)"|([a-z-]+)):"((?:[^"\\]|\\.)*)"', body) and [(a or b, c) for a, b, c in re.findall(r'(?:"([a-z-]+)"|([a-z-]+)):"((?:[^"\\]|\\.)*)"', body)]:
        out[k] = json.loads('"%s"' % v.replace("\\u2019", "\u2019"))
    return out
T = js_map('SEOT'); D = js_map('SEOD')

def build(page):
    s = src
    url = "https://gokablades.com/" + ("" if page == "home" else page)
    t = html.escape(T[page], quote=True); d = html.escape(D[page], quote=True)
    s = re.sub(r'<title>[^<]*</title>', '<title>%s</title>' % t, s, count=1)
    s = re.sub(r'(<meta name="description" content=")[^"]*', r'\g<1>' + d, s, count=1)
    s = re.sub(r'(<link rel="canonical" href=")[^"]*', r'\g<1>' + url, s, count=1)
    s = re.sub(r'(<meta property="og:url" content=")[^"]*', r'\g<1>' + url, s, count=1)
    s = re.sub(r'(<meta property="og:title" content=")[^"]*', r'\g<1>' + t, s, count=1)
    s = re.sub(r'(<meta property="og:description" content=")[^"]*', r'\g<1>' + d, s, count=1)
    s = re.sub(r'(<meta name="twitter:title" content=")[^"]*', r'\g<1>' + t, s, count=1)
    s = re.sub(r'(<meta name="twitter:description" content=")[^"]*', r'\g<1>' + d, s, count=1)
    for p in PAGES + ["booking-confirmed"]:
        s = re.sub(r'(<div class="page" id="pg-%s")( hidden)?>' % p, r'\1%s>' % ("" if p == page else " hidden"), s, count=1)
    return s

for p in PAGES:
    out = os.path.join(ROOT, 'index.html' if p == 'home' else p + '.html')
    open(out, 'w', encoding='utf-8').write(build(p))
    print('wrote', os.path.basename(out))
