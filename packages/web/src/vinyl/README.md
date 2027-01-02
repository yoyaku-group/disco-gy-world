# Physical record view

`Vinyl` is mounted for the selected vinyl SKU only. On small screens the 48 px
entry mounts the renderer on demand. The silent shop endpoint maps images and
grooves, and says what the record looks like. `useEdition` asks it once for each
record in front, on every screen. A record that the shop shows flat has no disc
at all. A cut picture or the paper of a bare record takes the place of the
picture of the list (`sleeveOf`). While the answer is on its way no disc shows;
without one the record looks as it does in the list. Only the existing player can supply playable clips. A missing, ambiguous
or conflicting match never grants playback.

The browser draws the record geometry once. The compositor rotates the paper
label and turns the pressing. The interactive rings are concentric ellipses
projected at the same angle as the WebGL mesh. They remain usable without WebGL.

The standalone build uses Three primitives. An integrated build sets
`WORLD_VINYL_VIEWER` to an absolute, trusted source directory of
`@yoyaku/vinyl-viewer` before building. Vite resolves the canonical
`apply-viewer-payload.js`, `compact-finish.js` and `vinyl-appearance-three.js` at build time.
The compact record follows the viewer's published finish. A new revision redraws
the canvas while the selected side, player and keyboard focus stay in place.
No remote script is loaded. Run `npm test -- vinyl`, `npm run build` and
`npm run test:vinyl` with that same environment to exercise either build.
