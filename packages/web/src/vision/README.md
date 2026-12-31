# DiscoVision

The archive opens the inspection dialog without replacing its search or starting a player.
The standalone page is `/vision.html?release_id=1`. Its ID is the pressing ID. An absent
shop SKU, a digital sibling and two physical editions of one master are distinct cases.
Use `&view=object` for a native host that already owns its list, navigation and close button.
This mode requests only the chosen edition. It has no account bridge.
The host can open a candidate immediately without confirming a pressing or
changing a collection. Supply one exact release ID for each selection. Keep the
host's swipe to advance outside the object, where a drag orbits and a pinch zooms.
A tap on a closed jacket extracts the record before spinning it. A tap on an
exposed label toggles rotation. With reduced motion, extraction waits for an
explicit spin. A tap during loading applies once to the current object only.
A later side or track choice wins. All these actions are silent.

## Public data

- `GET /api/v1/vision` returns the reviewed pilot as an ordered array under `items`.
- Both the index and the single object expose `genres` and `styles` as arrays of
  strings for the exact release. For example, a host can render the first style
  (`House`), falling back to the first genre (`Electronic`) or omitting the tag.
  The archive supplies styles. Reviewed release metadata supplies broad genres.
  Unknown values are empty arrays. Clients reading an older response can also
  treat an absent field as empty. No detail or shop request is needed.
- `GET /api/v1/releases/{id}/viewer` returns a `3discogs/v1` object. An edition in the
  archive can have a title and videos without reviewed physical scans or tracks.
  The inspector communicates that state and never substitutes the master image.
- Each admitted image has a same-origin URL. A release must match its format, title and
  reviewed image key. The server reads from a local adapter and never forwards arbitrary URLs.
- Each card carries a format and release ID. A master query, repeated release
  parameter, missing release or duplicated ID cannot select another copy.
  An unqualified LP uses the scene's default radius without reporting a
  measured diameter. The `variant` field identifies LPs, promos and limited
  editions only when reviewed against the catalogue.
- A reviewed single CD can show a case front and back without vinyl geometry.
  The catalogue `tracklist` is separate from the optional transcription of
  the rear photo in `package.tracklist`. Its `key` identifies that photo.
  `package.differences` lists the positions with missing or different titles.
  The client shows both columns and keeps durations on the catalogue side.
  Neither the order on the case nor a release video is evidence of a match
  with a particular recording. The native host requests the same exact ID.
- `miniature` carries a scan key and three ratios from the shared geometry. Disc diameter
  is relative to a jacket. Label and spindle diameters are relative to the disc.
  A measured `frame` is a normalized rectangle in the original scan, before masking.
- Only visual evidence determines side labels. Keep presentation order separate from
  printed positions. A release video belongs to the edition. Selecting a groove or
  moving to the next pressing can never select a video.

Each release links to its source. Data provided by [Discogs](https://www.discogs.com/).
This application uses Discogs' API but is not affiliated with, sponsored or endorsed by
Discogs. No third-party scans, access tokens or prices are included in this repository.

## Local checks

Build first, then run `npx playwright test vision.spec.js world.spec.js`.
The tests use invented editions and intercept external requests.
With `WORLD_VINYL_VIEWER` set to the canonical viewer source directory, the build uses
the shared edition projection, payload application, mesh and gesture handling. The
standalone distribution can draw the reviewed miniature and tracklist without this
private dependency. The map and compact mobile entry never mount a second 3D scene
for an idle thumbnail. The shop player remains the owner of all storefront audio.
