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

# Area pages (/knife-sharpening-<place>): content comes from the AREAS block in index.html,
# evaluated with node so the static copy and the in-browser page are always identical.
import subprocess
_blk = re.search(r'/\*AREAS-START\*/(.*?)/\*AREAS-END\*/', src, re.S).group(1)
_js = _blk + 'var o={};AREAS.forEach(function(a){var q=areaSEO(a[0]);o[a[0]]={t:q.title,d:q.desc,h:areaHTML(a[0])}});process.stdout.write(JSON.stringify(o))'
AREA = json.loads(subprocess.check_output(['node', '-e', _js]).decode())

def build(page, area=None):
    s = src
    if area:
        page = 'area'
        url = "https://gokablades.com/knife-sharpening-" + area
        t = html.escape(AREA[area]['t'], quote=True); d = html.escape(AREA[area]['d'], quote=True)
    else:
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
    if area:
        s = s.replace('<div class="page" id="pg-area" hidden></div>', '<div class="page" id="pg-area">' + AREA[area]['h'] + '</div>', 1)
    for p in [x for x in PAGES if x != "area"] + ["booking-confirmed"]:
        s = re.sub(r'(<div class="page" id="pg-%s")( hidden)?>' % p, r'\1%s>' % ("" if p == page else " hidden"), s, count=1)
    return s

for p in PAGES:
    out = os.path.join(ROOT, 'index.html' if p == 'home' else p + '.html')
    open(out, 'w', encoding='utf-8').write(build(p))
    print('wrote', os.path.basename(out))

# area pages + sitemap
for a in AREA:
    open(os.path.join(ROOT, 'knife-sharpening-%s.html' % a), 'w', encoding='utf-8').write(build(None, a))
    print('wrote knife-sharpening-%s.html' % a)
urls = ["" if p == "home" else p for p in PAGES] + ["knife-sharpening-" + a for a in AREA]
sm = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + ''.join('<url><loc>https://gokablades.com/%s</loc><lastmod>2026-12-25</lastmod></url>\n' % u for u in urls) + '</urlset>\n'
open(os.path.join(ROOT, 'sitemap.xml'), 'w').write(sm)
print('wrote sitemap.xml')
