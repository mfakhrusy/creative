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
// Browsers that can't do this between pages zoom into the painting first, and
// then open the piece.

(() => {
  const DURATION = 1500;
  const KEYFRAMES = 60;
  const LONGEST_WAIT = 300; // for the piece to run smoothly, before setting off
  const MARGIN = 1.2; // fly on until the opening is this much bigger than the screen, so the frame is out of sight
  const DEPTH = 1.25; // how much bigger than the opening the piece is at first: more looks further away
  const WALL = '#551a22'; // the wallpaper in index.html, to continue it past the edges of the gallery's picture
  const STRIPE = '#4d171f';

  // The piece's controls, if it has any: <script src="../portal.js" data-controls=".controls">
  const controlsSelector = document.currentScript.dataset.controls;

  const supported = 'CSSViewTransitionRule' in window && 'onpagereveal' in window;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  const style = document.createElement('style');
  style.textContent = `
    @view-transition { navigation: auto; }

    /* The frame and the picture are layers of their own, so what is left is the shadow. */
    .entering .painting { view-transition-name: portal-shadow; }
    .entering .frame { view-transition-name: portal-frame; }
    .entering .picture { view-transition-name: portal-picture; }
    body:has(.entering) .rehang { visibility: hidden; }

    ::view-transition { background: #10151c; }
    ::view-transition-group(*),
    ::view-transition-old(*),
    ::view-transition-new(*) { animation: none; mix-blend-mode: normal; }
    ::view-transition-old(root) {
      z-index: 1;
      /* More wallpaper all around, 60 stripes of it so that they line up. */
      border-image: repeating-linear-gradient(90deg, ${STRIPE} 0 34px, ${WALL} 34px 68px) fill 0 / 0 / 2040px;
    }
    ::view-transition-old(portal-frame) { height: 100%; }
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

  addEventListener('load', async () => {
    for (const frame of document.querySelectorAll('.project .frame')) {
      if (supported) {
        const link = document.createElement('link');
        link.rel = 'prefetch';
        link.as = 'image';
        link.href = largePhoto(frame);
        document.head.append(link);
      } else {
        // Here the gallery itself is zoomed, so the photo has to be in it.
        const large = new Image();
        large.src = largePhoto(frame);
        await large.decode().then(
          () => {
            frame.src = large.src;
          },
          () => {}, // keep the small one
        );
      }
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

  // ---- Leaving the gallery ----

  addEventListener('pageswap', e => {
    if (!e.viewTransition) return;
    const to = e.activation?.entry?.url;
    const card = [...document.querySelectorAll('.project')].find(c => c.href === to);
    if (!card || reducedMotion.matches) {
      e.viewTransition.ready.catch(() => {}); // skipping is not an error
      e.viewTransition.skipTransition();
      return;
    }
    try {
      sessionStorage.setItem('portal-frame', largePhoto(card.querySelector('.frame')));
    } catch {
      /* no storage here: the frame gets a bit blurry */
    }
    card.classList.add('entering');
    const done = () => card.classList.remove('entering');
    e.viewTransition.finished.then(done, done); // the page may be shown again, with the back button
  });

  // ---- Arriving in the piece ----

  // The large photo of the frame, decoded. Null if there is none.
  async function loadPhoto() {
    try {
      const src = sessionStorage.getItem('portal-frame');
      if (!src) return null;
      sessionStorage.removeItem('portal-frame');
      const photo = new Image();
      photo.src = src;
      await photo.decode();
      return photo;
    } catch {
      return null; // the browser's picture of the frame stays, just not as sharp
    }
  }
  let photoLoading = loadPhoto(); // right away: decoding takes a while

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

  let revealed = false;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

  addEventListener('pagereveal', async e => {
    if (!e.viewTransition) return;
    if (revealed) photoLoading = loadPhoto(); // this page was kept, and is shown again
    revealed = true;
    try {
      await e.viewTransition.ready;
    } catch {
      return; // skipped: the piece is just there
    }
    const root = document.documentElement;

    // Where a layer was in the gallery, as a matrix from its own top left corner.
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
    const controls = controlsSelector && document.querySelector(controlsSelector);
    const focus = { x: screen.w / 2, y: (controls ? controls.getBoundingClientRect().top : screen.h) / 2 };
    const hole = { x: centre.x, y: centre.y, w, h, angle: Math.atan2(matrix.b, matrix.a) };
    const { wall, piece } = flight(hole, screen, focus);

    // Everything waits at its first frame, which looks just like the gallery did.
    const waiting = [];
    const animate = (pseudoElement, keyframes, options) => {
      const animation = root.animate(keyframes, { duration: DURATION, fill: 'both', pseudoElement, ...options });
      animation.pause();
      waiting.push(animation);
    };
    const move = (pseudo, transform) => animate(pseudo, { transform, transformOrigin: ['0 0', '0 0'] });

    // The wall, without the part behind the frame.
    const far = 10 * Math.max(screen.w, screen.h);
    const outside = [at(0, 0), at(w, 0), at(w, h), at(0, h), at(0, 0)].map(p => `${p.x}px ${p.y}px`);
    const clipPath = `polygon(evenodd, ${-far}px ${-far}px, ${far}px ${-far}px, ${far}px ${far}px, ${-far}px ${far}px, ${-far}px ${-far}px, ${outside})`;
    animate('::view-transition-old(root)', { clipPath: [clipPath, clipPath] });
    move('::view-transition-old(root)', wall);

    move('::view-transition-new(root)', piece);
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

    // The painting dissolves into the real thing. This doesn't wait, so that a click does
    // something right away: the portal opens, and then you fly in.
    root.animate(
      { opacity: [1, 0] },
      { duration: 500, easing: 'ease', fill: 'both', pseudoElement: '::view-transition-old(portal-picture)' },
    );

    // The large photo goes behind the browser's picture of the frame, in the same layer so
    // that they can't come apart, and then that picture fades away.
    const photoShown = photoLoading.then(photo => {
      if (!photo) return;
      const image = `url("${photo.src}")`;
      const layer = { pseudoElement: '::view-transition-group(portal-frame)', duration: 1, fill: 'both' };
      root.animate({ backgroundImage: [image, image] }, layer);
      const fade = { pseudoElement: '::view-transition-old(portal-frame)', duration: 150, delay: 50, fill: 'both' };
      const fading = root.animate({ opacity: [1, 0] }, fade);
      if (waiting.length === 0) return; // it came late, and the flight has left
      fading.pause();
      waiting.push(fading);
    });

    await Promise.race([photoShown.then(smoothFrames), wait(LONGEST_WAIT)]);
    const now = document.timeline.currentTime;
    waiting.splice(0).forEach(animation => {
      animation.startTime = now; // all in step
    });
  });

  // ---- Browsers without view transitions between pages ----

  if (!supported) {
    let zooming = null;

    addEventListener('click', e => {
      const card = e.target.closest?.('.project');
      if (!card || e.defaultPrevented || reducedMotion.matches) return;
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (zooming) return;

      const picture = card.querySelector('.picture');
      const box = picture.getBoundingClientRect();
      const turn = new DOMMatrix(getComputedStyle(card.querySelector('.painting')).transform);
      const { wall } = flight(
        {
          x: box.left + box.width / 2,
          y: box.top + box.height / 2,
          w: picture.offsetWidth,
          h: picture.offsetHeight,
          angle: Math.atan2(turn.b, turn.a),
        },
        { w: innerWidth, h: innerHeight },
        { x: innerWidth / 2, y: innerHeight / 2 },
      );
      card.classList.add('entering');
      document.documentElement.style.background = WALL; // or the wallpaper would stay behind
      const transform = wall.map(
        camera => `translate(${scrollX}px, ${scrollY}px) ${camera} translate(${-scrollX}px, ${-scrollY}px)`,
      );
      zooming = document.body.animate(
        { transform, transformOrigin: ['0 0', '0 0'] },
        { duration: DURATION * 0.8, fill: 'forwards' },
      );
      zooming.finished.then(
        () => {
          location.href = card.href;
        },
        () => {},
      );
    });

    // Coming back with the back button shows this page as it was left: zoomed in.
    addEventListener('pageshow', () => {
      zooming?.cancel();
      zooming = null;
      document.documentElement.style.background = '';
      document.querySelector('.entering')?.classList.remove('entering');
    });
  }
})();
