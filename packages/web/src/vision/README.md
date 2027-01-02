# DiscoVision

The archive opens the inspection dialog without replacing its search or starting a player.
The standalone page is `/vision.html?release_id=1`. Its ID is the pressing ID. An absent
shop SKU, a digital sibling and two physical editions of one master are distinct cases.
Use `&view=object` for a native host that already owns its list, navigation and close button.
This mode requests only the chosen edition. It has no account bridge.
The host can open a candidate immediately without confirming a pressing or
changing a collection. Supply one exact release ID for each selection. Keep the
host's swipe to advance outside the object, where a drag orbits and a pinch zooms.
Object mode starts with the vinyl out. Loading a URL, swiping, turning the
object, changing sides and pressing Next are silent. A user picking a vinyl
in the standalone crate opens it directly and requests its first verified
video if available. Tapping a closed jacket only slides the disc out.
A tap on the visible disc requests the selected cut or
the first verified one on that face. With no link the tap controls motion.
The spin control is independent of audio. A tap during loading belongs only
to the current object. A later side or track choice wins.

## Artwork

A bare label fills the grid cell or flat inspection area. A real jacket keeps
its shape. The crate shows the outside of a sleeve, with a neutral paper
window when only a label is available. The flat fallback has no grooves or
spin control. The shared viewer owns all physical rendering and gestures.

## Listening contract for native and web hosts

Read the following optional fields in the exact edition already in memory.
There is no second lookup, web-to-native script bridge or autoplay parameter.

| Field | Meaning |
|---|---|
| `tracklist[].position` | Printed slot. For vinyl, A/B are disc one, C/D disc two and so on. |
| `tracklist[].video_id` | Reviewed link to exactly one `videos[].id` on this edition. Eligible for a listening gesture. |
| `tracklist[].suggested_video_id` | Possible version. Only a separate, explicitly labelled suggestion can start it. |
| `images[].print.letter` | Face letter where verified in the print. Missing does not imply A. |

Never infer a track from array order, thumbnail, title similarity or the
master release. Missing, conflicting or duplicated links confer no play action.
The shared projection exposes `trackVideos` and `suggestedTrackVideos` keyed by
`edition_track_id`. Each exact or suggested clip is listed once by its track.
Only clips with no track association remain in Extras. Selecting one does not
mark a groove as playing.
The scene option `startOpen` controls the first pose.
`onActivate({side, track, open, spinning})` is synchronous and gesture-only.
Return true for a handled object tap. Programmatic selection never emits it.

The standalone web page mounts one visible inline player on an explicit
listening gesture. A stored refusal prevents loading. Player events drive
pause, retry and playback status. The frame remains outside scrolling
lists. Another choice replaces it. Closing, leaving the object or revoking
consent removes it. Device settings may require a tap in the official player.
Inside the archive the same deck renders its one frame in the dialog.
Picking a track keeps the object and the archive query in place. Leaving
the dialog stops its own video. Native hosts using their own
listening view should use the same fields with one visible player.

The official build pins the renderer through the World operator. Verify the
same `WORLD_VINYL_VIEWER` source with the browser tests before publishing.
Set `E2E_REQUIRE_3D=1` for the workshop run of `e2e/vision.spec.js`.
This makes the extracted pose, spindle tap and four-label checks fail on a
flat fallback. Run the open build separately without either variable.
To distinguish the two, the mounted stage exposes `data-render="ready"`
for a working 3D scene and `data-render="flat"` for its fallback.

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
- Only visual evidence determines side labels. Keep presentation order separate
  from printed positions. Missing labels use a locally typeset insert on the
  same disc geometry. These inserts never enter the scan list, gallery or
  verified artwork payload. Never substitute a jacket for a label.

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
