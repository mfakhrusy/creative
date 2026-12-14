// Clicking a painting in the gallery flies you through its frame, into the piece.
//
// The gallery and every piece load this file, in <head> and without defer: it has
// to be there before the page is first drawn.
//
// It is a view transition between two pages. The browser keeps a picture of the
// gallery while the piece is already running, and this file puts that picture in
// front of the piece, cuts a hole in it where the painting was, and moves the
// camera through the hole. The frame is a picture of its own, so its carved edge
// stays in front of the hole. Wherever the painting hangs, leans or lies, the
// browser knows, so the flight always starts from there.
//
// Going back to the gallery, with the browser's back button or the piece's own back link,
// is the same flight played backwards: the camera pulls out of the frame, and the piece
// shrinks into the painting.
//
// Firefox can't do this between pages. It has its own flight, in portal-firefox.js, which
// shares nothing with this one.

(() => {
  const DURATION = 1500;
  const KEYFRAMES = 60;
  const DISSOLVE = 500; // for the painting to turn into the real thing, and back
  const LONGEST_WAIT = 300; // for the piece to run smoothly, before setting off
  const WARM_UP = 120; // flying out, for Chrome to draw all of the gallery before setting off
  const MARGIN = 1.2; // fly on until the opening is this much bigger than the screen, so the frame is out of sight
  const DEPTH = 1.25; // how much bigger than the opening the piece is at first: more looks further away
  const WALL = '#551a22'; // the wallpaper in index.html, to continue it past the edges of the gallery's picture
  const STRIPE = '#4d171f';
  const WALL_FROM_AFAR = '#511920'; // the wallpaper, stripes and all, as one colour

  // The piece's controls, if it has any: <script src="../portal.js" data-controls=".controls">
  const controlsSelector = document.currentScript.dataset.controls;

  // This file is in the gallery's folder.
  const gallery = new URL('./', document.currentScript.src);
  const pageOf = url => new URL(url, location.href).pathname.replace(/index\.html$/, '');
  const isGallery = url => new URL(url, location.href).origin === gallery.origin && pageOf(url) === gallery.pathname;
  const inGallery = isGallery(location.href);

  const supported = 'CSSViewTransitionRule' in window && 'onpageswap' in window && 'onpagereveal' in window;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  // A piece's back link goes back in history when you came from the gallery, like the
  // browser's back button: to the same gallery, scrolled where it was. In Firefox, where the
  // piece is inside the gallery (portal-firefox.js), that is the only way back to it.
  addEventListener('click', e => {
    const link = e.target.closest?.('a[href]');
    if (inGallery || !link || !isGallery(link.href) || e.defaultPrevented) return;
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (!document.referrer || !isGallery(document.referrer) || history.length < 2) return;
    e.preventDefault();
    history.back();
  });

  // In the gallery, .through is on the painting you fly through, and the html element is
  // .returning while you fly out of a piece back into it. The pictures the browser takes are
  // the other way around then: the gallery is the new one, the piece the old one.
  const style = document.createElement('style');
  style.textContent = `
    @view-transition { navigation: auto; }

    /* The frame and the picture are layers of their own, so what is left is the shadow. */
    .through .painting { view-transition-name: portal-shadow; }
    .through .frame { view-transition-name: portal-frame; }
    .through .picture { view-transition-name: portal-picture; }
    body:has(.through) .rehang { visibility: hidden; }

    ::view-transition { background: #10151c; }
    /* Flying out, the gallery is drawn live, and Chrome only draws the part you can see. As
       the camera pulls back, what comes into view is empty for a moment before it is drawn.
       Then it should look like the wall, not like a hole. */
    :root.returning::view-transition { background: ${WALL_FROM_AFAR}; }
    ::view-transition-group(*),
    ::view-transition-old(*),
    ::view-transition-new(*) { animation: none; mix-blend-mode: normal; }
    :root:not(.returning)::view-transition-old(root),
    :root.returning::view-transition-new(root) {
      z-index: 1;
      /* More wallpaper all around, 60 stripes of it so that they line up. */
      border-image: repeating-linear-gradient(90deg, ${STRIPE} 0 34px, ${WALL} 34px 68px) fill 0 / 0 / 2040px;
    }
    ::view-transition-old(portal-frame),
    ::view-transition-new(portal-frame) { height: 100%; }
    ::view-transition-group(portal-shadow) { z-index: 1; }
    ::view-transition-group(portal-picture) { z-index: 2; }
    ::view-transition-group(portal-frame) { z-index: 3; background: 0 0 / 100% 100% no-repeat; will-change: transform; }
  `;
  document.head.append(style);

  const clamp = x => Math.max(0, Math.min(1, x));
  const smooth = x => x * x * (3 - 2 * x);
  const mix = (a, b, t) => a + (b - a) * t;

  // ---- The flight ----

  // Where the centre of the piece goes, along one axis: its focus in the middle of the
  // opening, or as close as it can be without its edge showing.
  function follow(opening, openingHalf, focus, size, screen) {
    const half = (size * screen) / 2;
    const wanted = opening - size * (focus - screen / 2);
    const least = Math.min(screen, opening + openingHalf) - half;
    const most = Math.max(0, opening - openingHalf) + half;
    return Math.max(least, Math.min(most, wanted));
  }

  // `hole` is the opening of the frame: its centre, size and angle on the screen.
  // `focus` is the middle of the piece, on its own page.
  // Returns the CSS transforms of the wall and of the piece behind it, per keyframe.
  function flight(hole, screen, focus) {
    const middle = { x: screen.w / 2, y: screen.h / 2 };
    const endScale = Math.max(screen.w / hole.w, screen.h / hole.h) * MARGIN;
    const pieceScale = Math.min(1, Math.max(hole.w / screen.w, hole.h / screen.h) * DEPTH);

    // The opening is in the middle of the screen, and upright, by the time it fills the
    // screen in one direction. The piece reaches its normal size at that same moment, so
    // from there on it stays put.
    const fillScale = Math.max(1, Math.min(screen.w / hole.w, screen.h / hole.h));
    const filled = (fillScale - 1) / (endScale - 1);
    const filledZoom = Math.log(fillScale) / Math.log(endScale);

    const wall = [];
    const piece = [];
    for (let i = 0; i <= KEYFRAMES; i++) {
      const t = i / KEYFRAMES;
      const zoom = mix(t * t, smooth(t), t); // sets off slowly, arrives gently
      const scale = endScale ** zoom; // so that it feels like a steady speed
      const along = (scale - 1) / (endScale - 1);
      const aimed = filledZoom > 0 ? smooth(clamp(zoom / filledZoom)) : 1;
      const x = mix(hole.x, middle.x, aimed);
      const y = mix(hole.y, middle.y, aimed);
      wall.push(
        `translate(${x}px, ${y}px) rotate(${-hole.angle * aimed}rad) scale(${scale}) translate(${-hole.x}px, ${-hole.y}px)`,
      );

      const near = 1 - (1 - (filled > 0 ? clamp(along / filled) : 1)) ** 1.4;
      const size = mix(pieceScale, 1, near);
      const px = follow(x, (hole.w * scale) / 2, mix(focus.x, middle.x, near), size, screen.w) - x;
      const py = follow(y, (hole.h * scale) / 2, mix(focus.y, middle.y, near), size, screen.h) - y;
      piece.push(
        `translate(${x}px, ${y}px) rotate(${hole.angle * (1 - aimed)}rad) translate(${px}px, ${py}px) scale(${size}) translate(${-middle.x}px, ${-middle.y}px)`,
      );
    }
    return { wall, piece };
  }

  // ---- Staying sharp ----

  // The browser takes its picture of the gallery at the size it has on the page, which
  // gets blurry when you fly up to it. So during the flight a larger photo of the frame
  // (frames/<name>-large.webp) takes its place. The frame's layer is laid out at the size
  // of that photo and starts out shrunk, so it only grows to its normal size. The gallery
  // fetches these photos in advance.
  const LARGE = 2700; // how wide they are, about
  const largePhoto = frame => frame.src.replace(/(-large)?\.webp$/, '-large.webp');

  addEventListener('load', () => {
    if (!supported) return;
    for (const frame of document.querySelectorAll('.project .frame')) {
      const link = document.createElement('link');
      link.rel = 'prefetch';
      link.as = 'image';
      link.href = largePhoto(frame);
      document.head.append(link);
    }
  });

  // ---- Where the mouse is ----

  // A page doesn't know where the mouse is until it moves. A piece that follows the mouse
  // can start from window.arrivedAt: where the painting was clicked, if it was.
  try {
    window.arrivedAt = JSON.parse(sessionStorage.getItem('portal-mouse'));
    sessionStorage.removeItem('portal-mouse');
  } catch {
    /* no storage here */
  }

  addEventListener('click', e => {
    if (e.pointerType !== 'mouse' || !e.target.closest?.('.project')) return;
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    try {
      sessionStorage.setItem('portal-mouse', JSON.stringify({ x: e.clientX, y: e.clientY }));
    } catch {
      /* no storage here */
    }
  });

  // ---- Leaving a page ----

  addEventListener('pageswap', e => {
    if (!e.viewTransition) return;
    const skip = () => {
      e.viewTransition.ready.catch(() => {}); // skipping is not an error
      e.viewTransition.skipTransition();
    };
    const to = e.activation?.entry?.url;
    if (!to || reducedMotion.matches) return skip();

    // A piece, going back to the gallery. The gallery flies you out, and needs to know which
    // piece this was, and where its middle is.
    if (!inGallery) {
      if (!isGallery(to)) return skip();
      const controls = controlsSelector && document.querySelector(controlsSelector);
      try {
        sessionStorage.setItem(
          'portal-back',
          JSON.stringify({ piece: location.href, controlsTop: controls ? controls.getBoundingClientRect().top : null }),
        );
      } catch {
        skip(); // no storage here, so the gallery wouldn't know where to fly out from
      }
      return;
    }

    // The gallery, going into a piece.
    const card = [...document.querySelectorAll('.project')].find(c => c.href === to);
    if (!card) return skip();
    try {
      sessionStorage.setItem('portal-frame', largePhoto(card.querySelector('.frame')));
    } catch {
      /* no storage here: the frame gets a bit blurry */
    }
    card.classList.add('through');
    const done = () => card.classList.remove('through');
    e.viewTransition.finished.then(done, done); // the page may be shown again, with the back button
  });

  // ---- The flight ----

  // A photo, decoded. Null if it can't be.
  async function decodePhoto(src) {
    try {
      const photo = new Image();
      photo.src = src;
      await photo.decode();
      return photo;
    } catch {
      return null; // the browser's picture of the frame stays, just not as sharp
    }
  }

  // Starting up a piece keeps the computer busy for a moment, and the flight would
  // stutter. Resolves once a few frames in a row were on time.
  const smoothFrames = () =>
    new Promise(resolve => {
      let last = null;
      let onTime = 0;
      const check = now => {
        onTime = last !== null && now - last < 22 ? onTime + 1 : 0;
        last = now;
        if (onTime >= 2) resolve();
        else requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    });

  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

  // Flies through the frame, once the browser has its pictures of both pages.
  // `out`: backwards, out of the piece and into the gallery.
  // `controlsTop`: where the piece's controls start on the screen, if it has any.
  // `photoLoading`: the large photo of the frame, or null.
  async function fly(transition, { out, controlsTop, photoLoading }) {
    const root = document.documentElement;
    const galleryPicture = out ? 'new' : 'old';
    const piecePicture = out ? 'old' : 'new';

    // Where a layer is in the gallery, as a matrix from its own top left corner.
    const layer = name => {
      const css = getComputedStyle(root, `::view-transition-group(${name})`);
      const [ox, oy] = css.transformOrigin.split(' ').map(parseFloat);
      const matrix = new DOMMatrix().translate(ox, oy).multiply(new DOMMatrix(css.transform)).translate(-ox, -oy);
      return { matrix, w: parseFloat(css.width), h: parseFloat(css.height) };
    };
    const frame = layer('portal-frame');
    const picture = layer('portal-picture');
    const all = getComputedStyle(root, '::view-transition');
    const screen = { w: parseFloat(all.width), h: parseFloat(all.height) };

    const { w, h, matrix } = picture;
    const at = (x, y) => matrix.transformPoint({ x, y });
    const centre = at(w / 2, h / 2);
    // Where the middle of the piece is: above its controls, if it has any.
    const focus = { x: screen.w / 2, y: (controlsTop ?? screen.h) / 2 };
    const hole = { x: centre.x, y: centre.y, w, h, angle: Math.atan2(matrix.b, matrix.a) };
    const { wall, piece } = flight(hole, screen, focus);

    // Everything waits at its first frame, which looks just like the page you left. Going out,
    // the flight runs backwards.
    const waiting = [];
    const animate = (pseudoElement, keyframes, options) => {
      const animation = root.animate(keyframes, {
        duration: DURATION,
        fill: 'both',
        direction: out ? 'reverse' : 'normal',
        pseudoElement,
        ...options,
      });
      animation.pause();
      waiting.push(animation);
    };
    const move = (pseudo, transform) => animate(pseudo, { transform, transformOrigin: ['0 0', '0 0'] });

    // The wall, without the part behind the frame.
    const far = 10 * Math.max(screen.w, screen.h);
    const outside = [at(0, 0), at(w, 0), at(w, h), at(0, h), at(0, 0)].map(p => `${p.x}px ${p.y}px`);
    const clipPath = `polygon(evenodd, ${-far}px ${-far}px, ${far}px ${-far}px, ${far}px ${far}px, ${-far}px ${far}px, ${-far}px ${-far}px, ${outside})`;
    animate(`::view-transition-${galleryPicture}(root)`, { clipPath: [clipPath, clipPath] });
    move(`::view-transition-${galleryPicture}(root)`, wall);

    move(`::view-transition-${piecePicture}(root)`, piece);
    const moveLayer = (name, { matrix }) =>
      move(
        `::view-transition-group(${name})`,
        wall.map(transform => `${transform} ${matrix}`),
      );
    moveLayer('portal-shadow', layer('portal-shadow'));
    moveLayer('portal-picture', picture);

    // The frame's layer, as large as its large photo.
    const big = Math.max(1, LARGE / (frame.w * devicePixelRatio));
    const same = value => [value, value];
    animate('::view-transition-group(portal-frame)', {
      width: same(`${frame.w * big}px`),
      height: same(`${frame.h * big}px`),
      transformOrigin: same('0 0'),
      transform: wall.map(transform => `${transform} ${frame.matrix} scale(${1 / big})`),
    });

    if (out) {
      // The piece turns back into the painting, at the very end.
      animate(
        '::view-transition-new(portal-picture)',
        { opacity: [0, 1] },
        { duration: DISSOLVE, delay: DURATION - DISSOLVE, easing: 'ease', direction: 'normal' },
      );
    } else {
      // The painting dissolves into the real thing. This doesn't wait, so that a click does
      // something right away: the portal opens, and then you fly in.
      root.animate(
        { opacity: [1, 0] },
        { duration: DISSOLVE, easing: 'ease', fill: 'both', pseudoElement: '::view-transition-old(portal-picture)' },
      );
    }

    // The large photo goes behind the browser's picture of the frame, in the same layer so
    // that they can't come apart. Going in, that picture fades away once the photo is there.
    // Going out, it is hidden until the very end, where it is as sharp as the photo.
    const photoShown = Promise.resolve(photoLoading).then(photo => {
      const late = waiting.length === 0; // the flight has left
      if (!photo || (out && late)) return;
      const image = `url("${photo.src}")`;
      const layer = { pseudoElement: '::view-transition-group(portal-frame)', duration: 1, fill: 'both' };
      root.animate({ backgroundImage: [image, image] }, layer);
      if (out) {
        animate(
          '::view-transition-new(portal-frame)',
          { opacity: [0, 0, 1], offset: [0, 0.95, 1] },
          { direction: 'normal' },
        );
        return;
      }
      const fade = { pseudoElement: '::view-transition-old(portal-frame)', duration: 150, delay: 50, fill: 'both' };
      const fading = root.animate({ opacity: [1, 0] }, fade);
      if (late) return;
      fading.pause();
      waiting.push(fading);
    });

    // Flying out, the gallery is drawn live, and Chrome only draws what you can see of it: at
    // first a small part, enlarged. Pulling back would show what isn't drawn yet as holes for
    // a moment. So while waiting, the whole gallery is on the screen, unzoomed and almost
    // invisible over the piece (Chrome doesn't draw what is hidden), to have it all drawn.
    const warmUp =
      out &&
      root.animate(
        { transform: ['none', 'none'], clipPath: ['none', 'none'], opacity: [0.01, 0.01] },
        { pseudoElement: '::view-transition-new(root)', duration: LONGEST_WAIT, fill: 'both' },
      );
    const ready = photoShown.then(smoothFrames);
    await Promise.race([out ? Promise.all([ready, wait(WARM_UP)]) : ready, wait(LONGEST_WAIT)]);
    if (warmUp) warmUp.cancel();
    const now = document.timeline.currentTime;
    waiting.splice(0).forEach(animation => {
      animation.startTime = now; // all in step
    });
  }

  // ---- Arriving in a piece ----

  // The large photo of the frame you came through, which the gallery left. Null if there is none.
  async function photoFromGallery() {
    let src = null;
    try {
      src = sessionStorage.getItem('portal-frame');
      sessionStorage.removeItem('portal-frame');
    } catch {
      /* no storage here */
    }
    return src ? decodePhoto(src) : null;
  }
  let photoLoading = inGallery ? null : photoFromGallery(); // right away: decoding takes a while
  let revealed = false;

  addEventListener('pagereveal', async e => {
    if (!e.viewTransition || inGallery) return;
    if (revealed) photoLoading = photoFromGallery(); // this page was kept, and is shown again
    revealed = true;
    try {
      await e.viewTransition.ready;
    } catch {
      return; // skipped: the piece is just there
    }
    const controls = controlsSelector && document.querySelector(controlsSelector);
    const controlsTop = controls ? controls.getBoundingClientRect().top : null;
    fly(e.viewTransition, { out: false, controlsTop, photoLoading });
  });

  // ---- Back in the gallery ----

  addEventListener('pagereveal', async e => {
    if (!e.viewTransition || !inGallery) return;
    const transition = e.viewTransition;
    let back = null;
    try {
      back = JSON.parse(sessionStorage.getItem('portal-back'));
      sessionStorage.removeItem('portal-back');
    } catch {
      /* no storage here */
    }
    // Two layers with the same name would stop the flight, so only this painting may have them.
    document.querySelectorAll('.through').forEach(card => card.classList.remove('through'));
    const card = back && [...document.querySelectorAll('.project')].find(c => pageOf(c.href) === pageOf(back.piece));
    if (!card || reducedMotion.matches) {
      transition.ready.catch(() => {}); // skipping is not an error
      transition.skipTransition();
      return;
    }

    // Coming back with the piece's link, the gallery is new and at the top, and the painting
    // may be further down.
    const picture = card.querySelector('.picture').getBoundingClientRect();
    if (picture.top < 0 || picture.bottom > innerHeight) {
      card.querySelector('.painting').scrollIntoView({ block: 'center', behavior: 'instant' });
    }

    const root = document.documentElement;
    card.classList.add('through');
    root.classList.add('returning');
    const done = () => {
      card.classList.remove('through');
      root.classList.remove('returning');
    };
    transition.finished.then(done, done);

    const photoLoading = decodePhoto(largePhoto(card.querySelector('.frame')));
    try {
      await transition.ready;
    } catch {
      return; // skipped: the gallery is just there
    }
    fly(transition, { out: true, controlsTop: back.controlsTop, photoLoading });
  });

  // ---- A piece that portal-firefox.js opened inside the gallery ----

  // Refreshing that leaves just the piece, but the browser still thinks the gallery is the
  // same page, and going back would only change the address. No other browser gets here.
  if (history.state?.piece) addEventListener('popstate', () => location.reload());
})();
