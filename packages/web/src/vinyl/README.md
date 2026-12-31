# Physical record view

`Vinyl` is mounted for the selected vinyl SKU only. On small screens the 48 px
entry mounts the renderer on demand. The silent shop endpoint maps images and
grooves. Only the existing player can supply playable clips. A missing, ambiguous
or conflicting match never grants playback.

The browser draws the record geometry once. The compositor rotates the paper
label and turns the pressing. The interactive rings are concentric ellipses
projected at the same angle as the WebGL mesh. They remain usable without WebGL.

The standalone build uses Three primitives. An integrated build sets
`WORLD_VINYL_VIEWER` to an absolute, trusted source directory of
`@yoyaku/vinyl-viewer` before building. Vite resolves the canonical
`apply-viewer-payload.js` and `vinyl-appearance-three.js` at build time.
No remote script is loaded. Run `npm test -- vinyl`, `npm run build` and
`npm run test:vinyl` with that same environment to exercise either build.
