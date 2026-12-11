# Creative

A gallery of creative coding pieces: plain HTML, CSS and JavaScript with no build step. Each piece has its own folder, and its card is in the root `index.html`.

## Before committing

Run `npm run format` (oxfmt) and `npm run lint` (oxlint), and `npm test` if you touched the flooding maze physics. `vendor/` holds third-party code and is left alone by both.

## Keep the hover recordings up to date

Hovering a card plays `<piece>/preview.mp4`, a recording of the real piece. It does not update by itself.

**Whenever you change how a piece looks or moves, re-record its clip in the same piece of work, before committing or deploying:**

1. Have `npm run dev` running (port 8010). Run `npm install` first if `node_modules` is missing.
2. Run `npm run record -- <piece>`, for example `npm run record -- recursive-grid`.
3. Look at some frames of the new clip, and check that it still loops well.

If the change affects timing, class names or variables that `record-previews.js` relies on, update the piece's entry there too. For a new gallery piece, add an entry there and a card in `index.html` with a `<video>` and a frame, like the other cards. Set `--shadow` in the card's `style` to the frame's `-shadow.webp`, or the painting has no shadow. Load `../portal.js` in the piece's `<head>`, without `defer`, or the flight through the frame won't play. Browsers without view transitions between pages, like Firefox and Waterfox, have a separate flight in `portal-firefox.js`, which only the gallery loads. The two share no code on purpose, so that a change for one browser can't break the other. If the piece is centred above its controls, point `data-controls` at them. Frames are in `frames/`, each with a `-large.webp` about 2700px wide, cropped exactly the same, and a `-shadow.webp`: the frame in black at half opacity, blurred by 16px at its width in the gallery, with a margin of 12% on every side; only use openly licensed photos, and note the source in the comment in `index.html`.

`mandelbrot/` only shows https://mandelbrot.fahru.me/ in an iframe. That is a separate project, and if its headers have a `frame-ancestors` rule, that has to allow this site. Its clip and `image.png` are made from the live site, so re-record them when that site changes; `image.png` is its first frame, without the controls.

Changes that don't show in the clip (captions, buttons, comments) don't need a new recording.
