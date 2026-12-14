// The paintings are real objects: each hangs from its nail by a wire, and you
// can swing it, lift it off the nail, throw it, and knock it into the others.
//
// planck.js (a port of Box2D) moves the paintings and makes them collide, by the
// carved edges of their frames (frame-shape.js). The
// wire is two things at once:
//   - for the painting, a string of fixed length looped over the nail. It can
//     only pull, never push, and the painting can slide along it, so a painting
//     that is knocked ends up hanging crooked, like a real one;
//   - for the eye, a rope of small points and sticks tied to both screw eyes,
//     which drapes over the nail, goes slack, and dangles under a falling painting.
// The wire comes off the nail once the nail is no longer inside the loop the
// wire makes with the frame, for example when you lift the painting high enough,
// or when you pull it hard.
//
// The world is the whole page, in page pixels, with the skirting board as floor.

(() => {
  const pl = planck;

  const SCALE = 100; // page pixels per world unit
  const GRAVITY = 98; // a 580px painting falls like a 0.6m one would (1m ≈ 1000px)
  const STEP = 1 / 240;
  const ROPE_POINTS = 28;
  const NAIL_RADIUS = 3; // the shank the wire rests on
  const NAIL_GRIP = 0.8; // friction of the wire on the nail, as a share of its tension
  const YANK = 3; // pull the wire this many times tighter than the painting's weight and it comes off the nail

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // While you fly back out of a piece (portal.js), the browser draws the gallery live, much
  // enlarged, and anything that moves makes it flicker. So nothing moves until you're back.
  const returning = () => document.documentElement.classList.contains('returning');
  const wireLayer = document.querySelector('.wires');
  const rehangButton = document.querySelector('.rehang');

  const pieces = [...document.querySelectorAll('.project')].map(card => ({
    card,
    hanging: card.querySelector('.hanging'),
    painting: card.querySelector('.painting'),
    nail: card.querySelector('.nail'),
    wire: wireLayer.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'path')),
    shape: null, // the convex pieces of its frame, see frame-shape.js
  }));

  let world, builtWidth;
  let press = null; // a pointer is down on a painting, maybe about to drag it
  let drag = null; // a painting is being dragged
  let topZ = 1;

  const vec = (x, y) => new pl.Vec2(x / SCALE, y / SCALE);
  const onPage = el => {
    const r = el.getBoundingClientRect();
    return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
  };

  // ---- Building the room ----

  // `again`: carry on from where the paintings were left last time, if anywhere.
  function build(again = true) {
    builtWidth = innerWidth;
    endDrag();
    pieces.forEach(p => {
      p.painting.style.transform = p.pose = '';
      p.painting.style.zIndex = '';
    });

    world = new pl.World({ gravity: new pl.Vec2(0, GRAVITY) });
    const ground = world.createBody();
    world.ground = ground;

    // The skirting board, the ceiling and the two sides of the page.
    const width = document.documentElement.clientWidth;
    const floor = onPage(document.querySelector('footer')).y;
    world.floor = floor;
    world.width = width;
    const side = (a, b) => ground.createFixture(new pl.Edge(vec(...a), vec(...b)), { friction: 0.6 });
    side([0, floor], [width, floor]);
    side([0, 0], [width, 0]);
    side([0, 0], [0, floor]);
    side([width, 0], [width, floor]);

    pieces.forEach(hang);

    // Let everything settle before anyone sees it.
    for (let i = 0; i < 240; i++) step();
    pieces.forEach(p => {
      p.rest = p.body.getPosition().clone();
      p.restAngle = p.body.getAngle();
    });
    if (again) restore();

    wireLayer.querySelector('.early')?.remove(); // see index.html
    const size = onPage(document.documentElement);
    // As wide as the screen, not a number of pixels: turning a phone back upright, a drawing
    // still as wide as the screen was sideways would keep the page that wide too.
    wireLayer.setAttribute('width', '100%');
    wireLayer.setAttribute('height', Math.max(size.h, floor));
    render();
  }

  function traceFrame(p) {
    p.shape ??= frameShape(p.card.querySelector('.frame'));
  }

  function hang(p) {
    const box = onPage(p.painting);
    const card = onPage(p.hanging);
    const nail = onPage(p.nail);
    p.home = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    p.nailAt = { x: nail.x + nail.w / 2, y: nail.y + nail.h / 2 };

    p.body = world.createBody({
      type: 'dynamic',
      position: vec(p.home.x, p.home.y),
    });
    setHooked(p, true);
    // It collides with the carved edge of its frame...
    traceFrame(p);
    const shapes = p.shape
      ? p.shape.map(piece => new pl.Polygon(piece.map(({ x, y }) => vec((x - 0.5) * box.w, y * box.w - box.h / 2))))
      : [new pl.Box(box.w / 2 / SCALE, box.h / 2 / SCALE)];
    shapes.forEach(shape => p.body.createFixture(shape, { friction: 0.5, restitution: 0.15 }));
    // ...but it weighs as much as a plain board, and turns around its middle, which is
    // what the wire counts on.
    const mass = (box.w / SCALE) * (box.h / SCALE);
    p.body.setMassData({
      mass,
      center: new pl.Vec2(0, 0),
      I: (mass * (box.w ** 2 + box.h ** 2)) / 12 / SCALE ** 2,
    });

    // The screw eyes the wire is tied to, relative to the painting's centre (in pixels).
    const left = { x: card.x + card.w * 0.22, y: card.y + 112 };
    const right = { x: card.x + card.w * 0.78, y: card.y + 112 };
    p.eyes = [left, right].map(e => ({ x: e.x - p.home.x, y: e.y - p.home.y }));

    const over = { x: p.nailAt.x, y: p.nailAt.y - NAIL_RADIUS };
    p.wireLength = Math.hypot(over.x - left.x, over.y - left.y) + Math.hypot(right.x - over.x, right.y - over.y);

    // The rope you see starts out where the wire is: up to the nail, over it, and down again.
    p.rope = alongPath(drape(left, right, p.nailAt, NAIL_RADIUS + 1.5), ROPE_POINTS).map(({ x, y }) => ({
      x,
      y,
      oldX: x,
      oldY: y,
    }));
  }

  // A wire lying over a nail: straight from each eye to where it touches the nail (a circle
  // of `radius`), and around the top of the nail in between. It is never longer than the
  // straight wire, so the rope starts out with its slack. (Lifting it over the nail any
  // other way can make it too long: on a narrow screen, where the wire is short and steep,
  // it then snaps tight on the first step, cuts through the nail, and the painting falls.)
  function drape(left, right, nail, radius) {
    // Where the wire from an eye touches the nail, as an angle around it: the upper of the two.
    const touch = e => {
      const towards = Math.atan2(e.y - nail.y, e.x - nail.x);
      const spread = Math.acos(Math.min(1, radius / Math.hypot(e.x - nail.x, e.y - nail.y)));
      const a = towards + spread;
      const b = towards - spread;
      return Math.sin(a) < Math.sin(b) ? a : b; // up is negative y
    };
    const from = touch(left);
    let to = touch(right);
    while (to < from) to += 2 * Math.PI; // around the top, clockwise on the screen
    const arc = [];
    for (let i = 0; i <= 8; i++) {
      const angle = from + ((to - from) * i) / 8;
      arc.push({ x: nail.x + radius * Math.cos(angle), y: nail.y + radius * Math.sin(angle) });
    }
    return [left, ...arc, right];
  }

  // `count` points spread evenly along a path of points.
  function alongPath(path, count) {
    const lengths = path.slice(1).map((b, i) => Math.hypot(b.x - path[i].x, b.y - path[i].y));
    const total = lengths.reduce((a, b) => a + b, 0);
    const points = [];
    let piece = 0;
    let before = 0; // the length of the path before this piece
    for (let i = 0; i < count; i++) {
      const t = (i / (count - 1)) * total;
      while (piece < lengths.length - 1 && before + lengths[piece] < t) before += lengths[piece++];
      const s = lengths[piece] ? Math.min(1, (t - before) / lengths[piece]) : 0;
      const a = path[piece];
      const b = path[piece + 1];
      points.push({ x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s });
    }
    return points;
  }

  // A painting on its nail rubs against the wall, so it soon stops swinging.
  // One flying through the air hardly slows down.
  function setHooked(p, hooked) {
    p.hooked = hooked;
    p.body.setLinearDamping(hooked ? 0.8 : 0.05);
    p.body.setAngularDamping(hooked ? 1.2 : 0.1);
  }

  // Where a screw eye is now, in page pixels.
  function eye(p, i) {
    const at = p.body.getWorldPoint(vec(p.eyes[i].x, p.eyes[i].y));
    return { x: at.x * SCALE, y: at.y * SCALE };
  }

  // ---- The wire pulling on the painting ----

  // A string of fixed length from one eye, over the nail, to the other eye:
  // the two straight pieces together can never be longer than the wire.
  function pullWire(p) {
    const body = p.body;
    p.tension = 0;
    if (!p.hooked || !body.isAwake()) return;

    const centre = body.getPosition();
    const nail = vec(p.nailAt.x, p.nailAt.y);
    let stretch = -p.wireLength / SCALE;
    // How the painting's motion lengthens the wire (lin, turn), and how it
    // slides the wire over the nail, one side getting longer and the other shorter.
    let linX = 0,
      linY = 0,
      turn = 0;
    let slideX = 0,
      slideY = 0,
      slideTurn = 0;
    for (let i = 0; i < 2; i++) {
      const at = body.getWorldPoint(vec(p.eyes[i].x, p.eyes[i].y));
      const dx = nail.x - at.x,
        dy = nail.y - at.y;
      const length = Math.hypot(dx, dy) || 1e-9;
      const ux = dx / length,
        uy = dy / length; // from the eye towards the nail
      const rx = at.x - centre.x,
        ry = at.y - centre.y;
      const sign = i === 0 ? 1 : -1;
      stretch += length;
      linX -= ux;
      linY -= uy;
      turn -= rx * uy - ry * ux;
      slideX -= sign * ux;
      slideY -= sign * uy;
      slideTurn -= sign * (rx * uy - ry * ux);
    }
    if (stretch < 0) return; // slack: the wire does nothing

    const mass = body.getMass(),
      inertia = body.getInertia();
    const effective = (linX * linX + linY * linY) / mass + (turn * turn) / inertia;
    const push = (ix, iy, it, impulse) => {
      const v = body.getLinearVelocity();
      body.setLinearVelocity(new pl.Vec2(v.x + (ix * impulse) / mass, v.y + (iy * impulse) / mass));
      body.setAngularVelocity(body.getAngularVelocity() + (it * impulse) / inertia);
    };
    const speed = (ix, iy, it) => {
      const v = body.getLinearVelocity();
      return ix * v.x + iy * v.y + it * body.getAngularVelocity();
    };

    // Stop the painting moving further out...
    let tension = 0;
    const outward = speed(linX, linY, turn);
    if (outward > 0) {
      tension = outward / effective;
      push(linX, linY, turn, -tension);
    }
    p.tension = tension / STEP; // as a force

    // ...hold the wire where it is on the nail, as far as friction can, the
    // tighter the wire the more...
    const slideEffective = (slideX * slideX + slideY * slideY) / mass + (slideTurn * slideTurn) / inertia;
    const sliding = speed(slideX, slideY, slideTurn);
    const grip = Math.max(-NAIL_GRIP * tension, Math.min(NAIL_GRIP * tension, -sliding / slideEffective));
    push(slideX, slideY, slideTurn, grip);

    // ...and pull it back to where the wire is exactly taut.
    const move = -stretch / effective;
    body.setTransform(
      new pl.Vec2(centre.x + (linX * move) / mass, centre.y + (linY * move) / mass),
      body.getAngle() + (turn * move) / inertia,
    );
  }

  // ---- The wire you see ----

  function moveRope(p) {
    const rope = p.rope;
    const segment = (p.wireLength * 1.01) / (ROPE_POINTS - 1);
    const gravity = GRAVITY * SCALE * STEP * STEP;
    for (const r of rope) {
      const vx = (r.x - r.oldX) * 0.99,
        vy = (r.y - r.oldY) * 0.99;
      r.oldX = r.x;
      r.oldY = r.y;
      r.x += vx;
      r.y += vy + gravity;
    }
    const a = eye(p, 0),
      b = eye(p, 1);
    for (let round = 0; round < 12; round++) {
      Object.assign(rope[0], a);
      Object.assign(rope[rope.length - 1], b);
      for (let i = 0; i < rope.length - 1; i++) {
        const r = rope[i],
          s = rope[i + 1];
        const dx = s.x - r.x,
          dy = s.y - r.y;
        const d = Math.hypot(dx, dy) || 1e-9;
        const push = (d - segment) / d / 2;
        const firstFixed = i === 0,
          lastFixed = i + 1 === rope.length - 1;
        const kr = firstFixed ? 0 : lastFixed ? 2 : 1;
        const ks = lastFixed ? 0 : firstFixed ? 2 : 1;
        r.x += dx * push * kr;
        r.y += dy * push * kr;
        s.x -= dx * push * ks;
        s.y -= dy * push * ks;
      }
      // The wire cannot pass through the nail it hangs on, not even between two points.
      if (p.hooked) {
        const n = p.nailAt,
          clear = NAIL_RADIUS + 1;
        for (let i = 0; i < rope.length - 1; i++) {
          const r = rope[i],
            s = rope[i + 1];
          const sx = s.x - r.x,
            sy = s.y - r.y;
          const t = Math.max(0, Math.min(1, ((n.x - r.x) * sx + (n.y - r.y) * sy) / (sx * sx + sy * sy || 1e-9)));
          const cx = r.x + sx * t - n.x,
            cy = r.y + sy * t - n.y;
          const d = Math.hypot(cx, cy);
          if (d >= clear) continue;
          // Push the wire out from the nail; straight up if it is right on it.
          const [ox, oy] = d > 1e-6 ? [(cx / d) * (clear - d), (cy / d) * (clear - d)] : [0, -clear];
          if (i > 0) {
            r.x += ox;
            r.y += oy;
          }
          if (i + 1 < rope.length - 1) {
            s.x += ox;
            s.y += oy;
          }
        }
      }
      for (const r of rope) r.y = Math.min(r.y, world.floor - 1);
    }
    Object.assign(rope[0], a);
    Object.assign(rope[rope.length - 1], b);
  }

  // The wire is on the nail as long as the nail is inside the loop of wire and frame.
  function stillHooked(p) {
    const loop = p.rope; // closed by the frame, from the last point back to the first
    const { x, y } = p.nailAt;
    let inside = false;
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const a = loop[i],
        b = loop[j];
      if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }

  // ---- Remembering the mess ----

  // Where everything was is kept in this browser, so the paintings are as you
  // left them when you come back. The positions only fit the layout at the
  // same window width, so at any other width the paintings start out hung.
  const SAVED = 'gallery-paintings';

  function disturbed() {
    return pieces.some(
      p =>
        !p.hooked ||
        pl.Vec2.distance(p.body.getPosition(), p.rest) * SCALE > 40 ||
        Math.abs(p.body.getAngle() - p.restAngle) > 0.35,
    );
  }

  function save() {
    try {
      if (!world || !disturbed()) {
        localStorage.removeItem(SAVED);
        return;
      }
      const saved = { width: builtWidth, pieces: {} };
      pieces.forEach(p => {
        const at = p.body.getPosition();
        saved.pieces[p.card.getAttribute('href')] = {
          x: at.x,
          y: at.y,
          angle: p.body.getAngle(),
          hooked: p.hooked,
          z: Number(p.painting.style.zIndex) || 0,
          rope: p.rope.map(r => [Math.round(r.x * 10) / 10, Math.round(r.y * 10) / 10]),
        };
      });
      localStorage.setItem(SAVED, JSON.stringify(saved));
    } catch {
      /* no storage here: the paintings just start out hung */
    }
  }

  function restore() {
    let saved;
    try {
      saved = JSON.parse(localStorage.getItem(SAVED));
    } catch {
      return;
    }
    if (!saved || saved.width !== builtWidth) return;
    pieces.forEach(p => {
      const s = saved.pieces[p.card.getAttribute('href')];
      if (!s) return;
      p.body.setTransform(new pl.Vec2(s.x, s.y), s.angle);
      p.body.setLinearVelocity(new pl.Vec2(0, 0));
      p.body.setAngularVelocity(0);
      p.body.setAwake(true);
      setHooked(p, s.hooked);
      if (s.rope.length === p.rope.length) {
        s.rope.forEach(([x, y], i) => Object.assign(p.rope[i], { x, y, oldX: x, oldY: y }));
      }
      if (s.z) {
        p.painting.style.zIndex = s.z;
        topZ = Math.max(topZ, s.z);
      }
    });
  }

  // ---- Running ----

  function step() {
    if (drag) drag.joint.setTarget(pointerWorld(press.x, press.y));
    world.step(STEP, 10, 4);
    pieces.forEach(p => {
      pullWire(p);
      // Pulling a painting hard against its wire yanks the wire off the nail.
      if (drag && drag.piece === p && p.hooked && p.tension > YANK * drag.weight) setHooked(p, false);
      if (p.body.isAwake()) {
        moveRope(p);
        if (p.hooked && !stillHooked(p)) setHooked(p, false);
      }
    });
  }

  function render() {
    pieces.forEach(p => {
      const wire = 'M' + p.rope.map(r => `${r.x.toFixed(1)} ${r.y.toFixed(1)}`).join('L');
      const at = p.body.getPosition();
      const dx = at.x * SCALE - p.home.x;
      const dy = at.y * SCALE - p.home.y;
      const pose = `translate(${dx.toFixed(2)}px, ${dy.toFixed(2)}px) rotate(${p.body.getAngle().toFixed(5)}rad)`;
      // Only touch what moved: the wires are one drawing as large as the page.
      if (pose !== p.pose) p.painting.style.transform = p.pose = pose;
      if (wire !== p.drawnWire) p.wire.setAttribute('d', (p.drawnWire = wire));
    });

    rehangButton.hidden = !disturbed();
  }

  let last = 0,
    owed = 0,
    moving = false;
  function frame(now) {
    requestAnimationFrame(frame);
    owed = Math.min(owed + (now - last) / 1000, 0.05);
    last = now;
    const wasMoving = moving;
    const hidden = document.body.classList.contains('inside') || returning(); // a piece is open in front, see portal-firefox.js
    moving = Boolean(world && !hidden && (drag || pieces.some(p => p.body.isAwake())));
    if (wasMoving && !moving) save(); // everything has come to rest
    if (!moving) {
      owed = 0;
      return;
    }
    while (owed >= STEP) {
      step();
      owed -= STEP;
    }
    render();
  }

  // ---- Dragging ----

  function pointerWorld(clientX, clientY) {
    return vec(clientX + scrollX, clientY + scrollY);
  }

  function startDrag() {
    const p = press.piece;
    const mass = p.body.getMass();
    drag = {
      piece: p,
      weight: mass * GRAVITY,
      joint: world.createJoint(
        new pl.MouseJoint(
          {
            maxForce: 30 * mass * GRAVITY,
            frequencyHz: 6,
            dampingRatio: 0.9,
          },
          world.ground,
          p.body,
          pointerWorld(press.startX, press.startY),
        ),
      ),
    };
    press.dragged = true;
    p.body.setAwake(true);
    p.painting.style.zIndex = ++topZ;
    document.body.classList.add('dragging');
  }

  function endDrag() {
    if (drag && world) world.destroyJoint(drag.joint);
    drag = null;
    document.body.classList.remove('dragging');
  }

  pieces.forEach(p => {
    p.card.draggable = false;
    p.card.querySelectorAll('img').forEach(img => {
      img.draggable = false;
    });

    p.painting.addEventListener('pointerdown', e => {
      if (!world || (e.pointerType === 'mouse' && e.button !== 0)) return;
      press = {
        piece: p,
        id: e.pointerId,
        type: e.pointerType,
        startX: e.clientX,
        startY: e.clientY,
        x: e.clientX,
        y: e.clientY,
        dragged: false,
      };
      // A finger has to rest on a painting for a moment before it picks it up,
      // so that swiping over the paintings still scrolls the page.
      if (e.pointerType !== 'mouse') {
        press.timer = setTimeout(() => {
          if (press && !press.dragged) startDrag();
        }, 300);
      }
    });

    // You hold a painting by its frame, and go in through the picture.
    const onlyPicture = e => {
      if (e.target.closest('.painting') && !e.target.closest('.picture')) e.preventDefault();
    };
    p.card.addEventListener('click', onlyPicture);
    p.card.addEventListener('auxclick', onlyPicture); // the middle button

    // A drag is not a click on the link.
    p.card.addEventListener(
      'click',
      e => {
        if (p.justDragged) {
          e.preventDefault();
          p.justDragged = false;
        }
      },
      true,
    );

    // Brushing past a painting that hangs still sets it swinging a little.
    p.card.addEventListener('pointerenter', e => {
      if (reducedMotion || !world || e.pointerType !== 'mouse' || drag || !p.hooked || returning()) return;
      p.body.applyAngularImpulse(p.body.getInertia() * 0.25 * (Math.random() < 0.5 ? -1 : 1), true);
    });
  });

  addEventListener('pointermove', e => {
    if (!press || e.pointerId !== press.id) return;
    press.x = e.clientX;
    press.y = e.clientY;
    const moved = Math.hypot(press.x - press.startX, press.y - press.startY);
    if (!press.dragged) {
      if (press.type === 'mouse' && moved > 5) startDrag();
      else if (press.type !== 'mouse' && moved > 8) {
        clearTimeout(press.timer);
        press = null;
      }
    }
  });

  const release = e => {
    if (!press || e.pointerId !== press.id) return;
    clearTimeout(press.timer);
    if (press.dragged) {
      const p = press.piece;
      p.justDragged = true;
      // Let go away from the painting, and no click follows. Don't swallow the next one.
      setTimeout(() => {
        p.justDragged = false;
      }, 100);
    }
    press = null;
    endDrag();
  };
  addEventListener('pointerup', release);
  addEventListener('pointercancel', release);

  // While a finger holds a painting, the page must not scroll or open a menu.
  addEventListener(
    'touchmove',
    e => {
      if (drag) e.preventDefault();
    },
    { passive: false },
  );
  addEventListener('contextmenu', e => {
    if (press) e.preventDefault();
  });

  rehangButton.addEventListener('click', () => {
    build(false);
    save();
  });
  addEventListener('pagehide', save);
  addEventListener('visibilitychange', () => {
    if (document.hidden) save();
  });

  // The layout only changes with the width (the height changes as phone toolbars come and go).
  let resizeTimer;
  addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (innerWidth !== builtWidth) build();
    }, 200);
  });

  const ready = () =>
    document.fonts.ready.then(async () => {
      // This takes a moment on a slow phone, so let the page do other things in between.
      for (const p of pieces) {
        traceFrame(p);
        await new Promise(resolve => setTimeout(resolve));
      }
      while (returning()) await new Promise(resolve => requestAnimationFrame(resolve));
      build();
      requestAnimationFrame(t => {
        last = t;
        frame(t);
      });
    });
  if (document.readyState === 'complete') ready();
  else addEventListener('load', ready);
})();
