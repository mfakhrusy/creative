// Clicking a painting in the gallery flies you through its frame, into the piece: the
// version for browsers without view transitions between pages, like Firefox and Waterfox.
// Where those exist, portal.js does it and this file does nothing. The two share no code on
// purpose, so that a change for one browser can't break the other.
//
// Here the piece opens in an iframe inside the gallery, and the address changes as if
// you went to its page. From back to front there are three things on the screen:
//
//   1. the gallery itself, zoomed in. Nothing is taken out of it, the frame included
//   2. the piece, seen through a window that lies exactly over the painting
//   3. the frame once more, from a larger photo, so that its carved edge is in front of
//      the piece and stays sharp
//
// place() puts all of them where they belong, for every frame of the flight. They are no
// CSS animations, because Firefox runs some of those apart from the page and others not,
// and then the wall slides around behind the frame.

(() => {
  // The same test as in portal.js, so that always exactly one of the two does it.
  if ('CSSViewTransitionRule' in window && 'onpageswap' in window && 'onpagereveal' in window) return;

  const DURATION = 1500;
  const DISSOLVE = 500; // for the painting to turn into the real thing
  const LONGEST_STEP = 50; // after a hiccup, go on from where you were instead of jumping ahead
  const LONGEST_LOAD = 600; // for the piece to load
  const LONGEST_WAIT = 300; // for the piece to run smoothly, before setting off
  const MARGIN = 1.2; // fly on until the opening is this much bigger than the screen, so the frame is out of sight
  const DEPTH = 1.25; // how much bigger than the opening the piece is at first: more looks further away
  const LARGE = 2700; // how wide the large photos are, about

  const style = document.createElement('style');
  style.textContent = `
    .portal { position: fixed; top: 0; left: 0; z-index: 1000; overflow: hidden; transform-origin: 0 0; background: #10151c; }
    .portal.loading { opacity: 0; pointer-events: none; }
    .portal iframe { position: absolute; top: 0; left: 0; width: 100vw; height: 100vh; border: none; transform-origin: 0 0; }
    .portal-frame { position: fixed; top: 0; left: 0; z-index: 1001; transform-origin: 0 0; pointer-events: none; }
    .flying .portal, .flying .portal iframe, .flying .portal-frame, .flying body { will-change: transform; }

    html:has(body.inside) { overflow: hidden; background: #551a22; }
    body.inside { overflow: visible; transform-origin: 0 0; background: none; }
    body.inside * { pointer-events: none; }
    body.inside .rehang { visibility: hidden; }
    body.inside .wires { display: none; }
    html:not(.flying) body.inside { visibility: hidden; }
    html:not(.flying) body.inside * { visibility: hidden; }

    /* The wallpaper from index.html, but 30 stripes further on every side. */
    body.inside::before {
      content: '';
      position: absolute;
      inset: -2040px;
      z-index: -1;
      background:
        radial-gradient(calc(1.2 * var(--wall)) 900px at 50% 2040px, rgba(255, 190, 120, 0.13), transparent 70%),
        repeating-linear-gradient(90deg, rgba(0, 0, 0, 0.1) 0 34px, transparent 34px 68px), #551a22;
    }
  `;
  document.head.append(style);

  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const clamp = x => Math.max(0, Math.min(1, x));
  const smooth = x => x * x * (3 - 2 * x);
  const mix = (a, b, t) => a + (b - a) * t;
  const degrees = angle => (angle * 180) / Math.PI;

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
  // Returns a function: how far along you are, from 0 to 1, to the matrices that put the
  // gallery and the piece on the screen.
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

    return t => {
      const zoom = mix(t * t, smooth(t), t); // sets off slowly, arrives gently
      const scale = endScale ** zoom; // so that it feels like a steady speed
      const aimed = filledZoom > 0 ? smooth(clamp(zoom / filledZoom)) : 1;
      const x = mix(hole.x, middle.x, aimed);
      const y = mix(hole.y, middle.y, aimed);
      const camera = new DOMMatrix()
        .translate(x, y)
        .rotate(degrees(-hole.angle * aimed))
        .scale(scale)
        .translate(-hole.x, -hole.y);

      const along = (scale - 1) / (endScale - 1);
      const near = 1 - (1 - (filled > 0 ? clamp(along / filled) : 1)) ** 1.4;
      const size = mix(pieceScale, 1, near);
      const px = follow(x, (hole.w * scale) / 2, mix(focus.x, middle.x, near), size, screen.w) - x;
      const py = follow(y, (hole.h * scale) / 2, mix(focus.y, middle.y, near), size, screen.h) - y;
      const piece = new DOMMatrix()
        .translate(x, y)
        .rotate(degrees(hole.angle * (1 - aimed)))
        .translate(px, py)
        .scale(size)
        .translate(-middle.x, -middle.y);
      return { camera, piece };
    };
  }

  // Where a part of a painting is on the screen: its size, centre and angle, and the matrix
  // from its own top left corner.
  function locate(element, angle) {
    const box = element.getBoundingClientRect();
    const css = getComputedStyle(element);
    const w = parseFloat(css.width);
    const h = parseFloat(css.height);
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const matrix = new DOMMatrix()
      .translate(x, y)
      .rotate(degrees(angle))
      .translate(-w / 2, -h / 2);
    return { x, y, w, h, angle, matrix };
  }

  // ---- The large photos of the frames ----

  const photos = new Map(); // by the frame in the gallery
  function photoOf(frame) {
    if (!photos.has(frame)) {
      const photo = new Image();
      photo.className = 'portal-frame';
      photo.alt = '';
      photo.src = frame.src.replace(/\.webp$/, '-large.webp');
      photos.set(frame, photo);
    }
    return photos.get(frame);
  }
  addEventListener('load', () => document.querySelectorAll('.project .frame').forEach(photoOf)); // in advance

  // ---- The wires ----

  // They are one drawing as large as the page, and Firefox draws it again whenever its size
  // on the screen changes. So during the flight there is a bitmap of each wire instead.
  const SHARP = 3; // how far you can zoom into those before they get blurry
  const wires = document.querySelector('.wires');
  let bitmaps = [];

  function freezeWires() {
    const { stroke, strokeWidth, strokeLinejoin } = getComputedStyle(wires);
    const margin = parseFloat(strokeWidth);
    const scale = SHARP * devicePixelRatio;
    bitmaps = [...wires.querySelectorAll('path')].map(wire => {
      const box = wire.getBBox();
      const x = Math.floor(box.x - margin);
      const y = Math.floor(box.y - margin);
      const w = Math.ceil(box.width + 2 * margin) + 1;
      const h = Math.ceil(box.height + 2 * margin) + 1;
      const canvas = document.createElement('canvas');
      canvas.width = w * scale;
      canvas.height = h * scale;
      canvas.style.cssText = `position: absolute; left: ${x}px; top: ${y}px; width: ${w}px; height: ${h}px`;
      const context = canvas.getContext('2d');
      context.scale(scale, scale);
      context.translate(-x, -y);
      Object.assign(context, { strokeStyle: stroke, lineWidth: margin, lineJoin: strokeLinejoin });
      context.stroke(new Path2D(wire.getAttribute('d') ?? ''));
      return canvas;
    });
    wires.before(...bitmaps);
  }

  function thawWires() {
    bitmaps.forEach(canvas => canvas.remove());
    bitmaps = [];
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

  // ---- Going in and out ----

  const root = document.documentElement;
  const body = document.body;
  const galleryTitle = document.title;
  let portal = null; // the window with the piece, while there is one
  let trip = null; // the flight through the frame of that piece, while there is one

  // Loads the piece, unseen and at its full size, while the gallery is still there.
  async function load(url) {
    const opening = document.createElement('div');
    opening.className = 'portal loading';
    opening.style.cssText = 'width: 100vw; height: 100vh';
    const iframe = document.createElement('iframe');
    iframe.allow = 'fullscreen';
    iframe.src = url;
    const loaded = new Promise(resolve => {
      iframe.addEventListener('load', () => {
        // Its links are for the whole window.
        const base = iframe.contentDocument?.createElement('base');
        if (base) {
          base.target = '_top';
          iframe.contentDocument.head.append(base);
        }
        resolve();
      });
    });
    opening.append(iframe);
    portal = opening;
    root.append(opening); // not in the body, because that is what gets zoomed
    await Promise.race([loaded, wait(LONGEST_LOAD)]);
  }

  // The middle of the piece: above its controls, if it has any.
  function focusOf(iframe, screen) {
    const page = iframe.contentDocument;
    const selector = page?.querySelector('script[data-controls]')?.dataset.controls;
    const controls = selector && page.querySelector(selector);
    return { x: screen.w / 2, y: (controls ? controls.getBoundingClientRect().top : screen.h) / 2 };
  }

  // Sets off: puts everything where it is at the start of the flight, which looks just like
  // the gallery. Returns the trip, which `travel` moves along.
  function takeOff(card, photo) {
    const opening = portal;
    const iframe = opening.firstChild;
    freezeWires();
    const scroll = { x: scrollX, y: scrollY };

    const width = `${body.offsetWidth}px`;
    body.style.width = width; // it stays as it is when the scrollbar goes
    body.style.setProperty('--wall', width);
    body.classList.add('inside'); // gallery-physics.js stops, too
    root.classList.add('flying');
    const screen = { w: root.clientWidth, h: root.clientHeight };

    const turn = new DOMMatrix(getComputedStyle(card.querySelector('.painting')).transform);
    const angle = Math.atan2(turn.b, turn.a);
    const picture = locate(card.querySelector('.picture'), angle);
    const frame = locate(card.querySelector('.frame'), angle);
    const at = flight(picture, screen, focusOf(iframe, screen));

    // As large as the photo, and shrunk, so that it only grows to its normal size.
    const big = Math.max(1, LARGE / (frame.w * devicePixelRatio));
    photo.style.width = `${frame.w * big}px`;
    photo.style.height = `${frame.h * big}px`;
    const shrunk = frame.matrix.scale(1 / big);

    // Where everything is after flying in for `elapsed` milliseconds.
    const place = elapsed => {
      const { camera, piece } = at(clamp(elapsed / DURATION));
      const seenThrough = camera.multiply(picture.matrix);
      body.style.transform = new DOMMatrix()
        .translate(scroll.x, scroll.y)
        .multiply(camera)
        .translate(-scroll.x, -scroll.y);
      opening.style.transform = seenThrough;
      opening.style.opacity = smooth(clamp(elapsed / DISSOLVE));
      iframe.style.transform = seenThrough.inverse().multiply(piece);
      photo.style.transform = camera.multiply(shrunk);
    };

    const trip = { opening, photo, picture, screen, place, elapsed: 0, direction: 1, running: null };
    show(trip);
    opening.classList.remove('loading');
    return trip;
  }

  // The flight on the screen: the window over the painting, and the large photo of the frame.
  function show(trip) {
    root.classList.add('flying');
    trip.opening.style.width = `${trip.picture.w}px`;
    trip.opening.style.height = `${trip.picture.h}px`;
    trip.place(trip.elapsed);
    root.append(trip.photo);
  }

  // Flies in (1) or out (-1), on from wherever the flight is, so that it can turn back
  // halfway. Resolves with the way it went once it reaches either end, or 0 if you left.
  function travel(direction) {
    const current = trip;
    current.direction = direction;
    current.running ??= new Promise(resolve => {
      let last = null;
      const step = now => {
        if (trip !== current) return resolve(0);
        if (last !== null) current.elapsed += current.direction * Math.min(now - last, LONGEST_STEP);
        last = now;
        current.elapsed = Math.max(0, Math.min(DURATION, current.elapsed));
        current.place(current.elapsed);
        if (current.elapsed === (current.direction > 0 ? DURATION : 0)) {
          current.running = null;
          resolve(current.direction);
        } else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    return current.running;
  }

  // The piece has the screen to itself. The frozen wires stay, hidden, for the way back.
  function land() {
    const iframe = portal.firstChild;
    root.classList.remove('flying');
    body.style.transform = '';
    portal.style.cssText = 'width: 100vw; height: 100vh';
    iframe.style.transform = '';
    trip.photo.remove();
    iframe.focus(); // for pieces that listen to the keyboard
  }

  // Back in the gallery.
  function leave() {
    portal?.remove();
    portal = null;
    trip?.photo.remove();
    trip = null;
    thawWires();
    root.classList.remove('flying');
    body.classList.remove('inside');
    body.style.transform = '';
    body.style.width = '';
    body.style.removeProperty('--wall');
    document.title = galleryTitle;
  }

  addEventListener('click', async e => {
    const card = e.target.closest?.('.project');
    if (!card || e.defaultPrevented || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (portal) return;

    const frame = card.querySelector('.frame');
    let photo = photoOf(frame);
    let decoded = false;
    const decoding = photo.decode().then(
      () => {
        decoded = true;
      },
      () => {}, // the small one has to do
    );
    const loading = load(card.href);
    const opening = portal;
    await loading;
    await Promise.race([Promise.all([decoding, smoothFrames()]), wait(LONGEST_WAIT)]);
    if (portal !== opening) return; // you went back already
    if (!decoded) {
      photo = frame.cloneNode();
      photo.className = 'portal-frame';
    }

    document.querySelectorAll('.project-video').forEach(video => video.pause());
    history.pushState({ piece: true }, '', card.href);
    document.title = opening.firstChild.contentDocument?.title || galleryTitle;
    trip = takeOff(card, photo);
    if ((await travel(1)) > 0) land();
  });

  // Back, with the browser's button or the piece's own link (portal.js): the same flight
  // backwards, out of the piece and into the painting.
  addEventListener('popstate', async e => {
    if (e.state?.piece) {
      location.reload(); // forward again: just open its page
      return;
    }
    const current = trip;
    const sameScreen = current && root.clientWidth === current.screen.w && root.clientHeight === current.screen.h;
    if (!sameScreen) {
      leave(); // the gallery isn't where it was, so there's nowhere to fly to
      return;
    }
    if (!current.running) show(current); // it had landed
    if ((await travel(-1)) < 0) leave();
  });
})();
