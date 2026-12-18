# public-website

The public Kordara website, served at https://kordara.ai by GitHub Pages.

A single static page: plain HTML, CSS and vanilla JS with no build step and no dependencies.

| Path | What it is |
| --- | --- |
| `index.html` | The page |
| `cookies.html` | Cookie policy |
| `assets/css/site.css` | Brand tokens (Convergence theme) and layout |
| `assets/js/convergence.js` | Hero animation: agents converge into one trajectory |
| `assets/js/consent.js` | Cookie consent banner and preferences (UK GDPR / PECR) |
| `assets/img/` | Mark, favicon, social card |
| `CNAME` | Custom domain for GitHub Pages |
| `.nojekyll` | Serve files as-is (no Jekyll) |

## Cookie consent

`assets/js/consent.js` shows a consent banner on first visit and stores the choice in a strictly necessary `kordara_consent` cookie (6 months). Visitors can change it via **Cookie settings** in the footer.

Never add a third-party script that sets cookies directly. Gate it by category so it only runs after consent:

```html
<script type="text/plain" data-cookie-category="analytics" src="https://example.com/analytics.js"></script>
```

When adding one, also list its cookies in `cookies.html`, add their name patterns to the category in `consent.js` (so they are deleted on withdrawal), and bump `POLICY_VERSION` so visitors are asked again.

## Preview locally

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

Use root-relative paths (`/assets/...`), so serve the repo root rather than opening the file directly.

## Deploy

Pushing to `main` deploys (Settings → Pages → Deploy from a branch → `main` / root).

Custom domain setup (one-off):

1. Settings → Pages → Custom domain: `kordara.ai` (matches `CNAME`).
2. DNS for `kordara.ai`:
   - `A` → `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
   - `AAAA` → `2606:50c0:8000::153`, `2606:50c0:8001::153`, `2606:50c0:8002::153`, `2606:50c0:8003::153`
   - `www` `CNAME` → `<owner>.github.io`
3. Verify the domain under the GitHub account/org Pages settings.
4. Once the certificate is issued, tick **Enforce HTTPS**.

## Regenerating the social card and PNG icons

`tools/render-og.html` lays out the 1200×630 card. Render it with headless Chrome:

```sh
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless --disable-gpu \
  --window-size=1200,630 --screenshot=assets/img/og.png tools/render-og.html
```

## Regenerating the one-pager PDF

`tools/render-one-pager.html` is the source of the A4 one-pager. Edit the copy there, never the PDF, then export it over `assets/pdf/Kordara one-pager.pdf`:

```sh
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless --disable-gpu \
  --virtual-time-budget=8000 --no-pdf-header-footer \
  "--print-to-pdf=assets/pdf/Kordara one-pager.pdf" tools/render-one-pager.html
```

Run it from the repo root (the paths are relative). It works offline: the page loads static Inter from `assets/fonts/` (the official Inter release, SIL OFL 1.1; licence in `assets/fonts/LICENSE.txt`). It uses the static weights because Chrome's PDF export drops the weight of variable fonts. If a font file fails to load, Chrome falls back to a system font without warning, so check the export embeds Inter:

```sh
grep -a -o "FontName */[A-Za-z0-9+_-]*" "assets/pdf/Kordara one-pager.pdf"
# expect Inter-Regular, Inter-Medium, Inter-SemiBold and Inter-Bold
```

Then check it is still one page with no awkward line breaks.
