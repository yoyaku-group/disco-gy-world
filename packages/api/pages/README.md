# packages/api/pages: the pages around the map

The map is drawn by JavaScript and WebGL. These pages say the same things in plain HTML, for search engines,
link previews and people without 3D. No script runs on them.

| Address | Content |
|---|---|
| `/genres` | all genres by family |
| `/genre/{slug}` | one genre: names, period, text, records to know, records in stock and to come, the walks that stop there, neighbours. `?page=2` and `?later=2` go on in the two lists |
| `/genre/{slug}/preview.png` | the image shown when that page is shared |
| `/fr/genres`, `/fr/genre/{slug}` | the same two in French, each linked with the English one (at the top, and `hreflang` for search engines) |
| `/record/{sku}` | one record, made for sharing. Not indexed; its canonical address is its page on yoyaku.io |
| `/legal`, `/privacy`, `/credits` | the texts of `texts/*.md`, word for word, without JavaScript |
| `/fr/legal`, `/fr/privacy` | the same two in French (`texts/*.fr.md`), in a French frame, each linked with the English one |
| `/sitemap.xml` | home, the page of the years, genres, each genre, the legal and privacy texts, each in both languages |

- Genres come from `packages/api/map_data.py`, which reads `map.json` and `genres.json`. A new map
  changes nothing here: replace its files, then run the image script below. The slugs it gave up are in its `moved`: their
  addresses answer 301 with the new one. So does a name of the genre, however it is written: `/genre/dub-techno`.
- A reason of the map speaks of the newer genre. Next to an older one the page says "Led to {this genre}: {reason}".
- "Records to know" are the records chosen for the genre in `genres.json`, each with its reason. They are shown whatever
  the purchase mode, without price, stock or cover: they are not the shop's list. The title of the page names them.
- A walk of `genres.json` goes on from page to page: each genre it stops at has its note, the stop before and the next one.
- The number of genres is not written anywhere: it changes with the map.
- The texts of the map in French come from `fr-map.json` and `fr-genres.json`, beside `map.json`: the same as on the map. The
  other sentences of the French pages are in `frame.fr.json` (`said`, by their English form). Names of genres, families and
  records stay as they are.
- On an English page the sentences about buying stand in English, then in French in the same size: the page of a record has
  one address for both languages. A French page says them once. The French is in `purchase.fr.json`, the delivery price in
  `words.py`.
- The shop comes from `packages/api/shop`: records, stock and prices appear only when the purchase mode is `on`. When the
  shop was `on` and then went silent, its records stay listed, with no price and no word about stock.
- A record links to `/record/{sku}`, which offers both yoyaku.io and the map: these pages also serve people without 3D.
- "Records at YOYAKU" leads to the page of the shop for the same genre: the exact style of `shop/style_map.json` that has
  its name, and only while the shop has a record of that style to buy. No other style is used: the visitor would land
  among other music, or on an empty page.
- `texts/*.md` hold what a visitor reads and nothing else: no comment, no note. What is not settled is not written there: a
  test refuses "to confirm" and the like, and a commit with a failing test does not go online. Change "Last updated" with
  the text, in both languages on the same day. `{phone}` is filled from `words.py`. The signs that work are those of
  `from_markdown()` in `markup.py`.
- `/privacy` describes what the site really does: nothing from YouTube or Google before a tap on Play, and the list of what stays
  on the device. `packages/web/e2e/first-visit.spec.js` checks the first; change the second with the code of the map.
- Every page links to the legal notice, the privacy page, the credits, the licences, the source code.
  `/privacy` alone leads to `/#youtube-choice`, where the videos are switched off or on again.
- The build of `packages/web` writes `/third-party-licenses.txt`, and the page `/third-party-licenses.html` from it. It
  stops when a text is missing: add it to `packages/web/licenses`. The licences of the fonts are in
  `packages/web/public/fonts`.
- Pictures and fonts come from this site or from yoyaku.io, and no script runs: the Content-Security-Policy of each page
  allows nothing else. `no-transform` keeps a proxy from adding a script or rewriting an e-mail address.
- The service worker of the map must leave these addresses alone: `navigateFallbackAllowlist` in
  `packages/web/vite.config.js`. The web server must send them to the API: see `packages/web/nginx.conf`. The same
  pages written in capitals or with a final slash answer 301, when the web server sends those addresses too.
- `markup.py` escapes every value. Only text built by `fill()` or marked `Safe` is markup.
- Full addresses use `DISCOWORLD_ORIGIN` when it is https, else `https://world.yoyaku.io`.
- No Product data for search engines: Google accepts it only on pages where the visitor can buy, "not pages with links to
  other sites that sell the product".
- Dates in the sitemap: `meta.generatedAt` of the map, or the newest record of the genre. Change `generatedAt` when texts
  change, and `GENRE_PAGES_DATE` in `routes.py` when the pages of the genres say something new.
- Images: `python -m packages.api.pages.make_images` (needs Pillow), after a genre is added, renamed, moved or recoloured.
  A genre without its image is shared with the image of the whole map.
