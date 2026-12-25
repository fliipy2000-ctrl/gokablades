# gokablades
## Page URLs and SEO (important)
The site is one app (`index.html`) but every page has its own address (`/prices`, `/how-it-works`, `/contact` ...) so search engines can index them separately. `prices.html`, `contact.html` etc. are **generated copies** of `index.html` with their own title, description and canonical link.
After ANY edit to `index.html`, run `python3 tools/gen-pages.py` and commit all the generated files. Never edit the generated copies by hand.
