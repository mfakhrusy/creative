// The shape of a picture frame, for gallery-physics.js to let the paintings collide with.
//
// A carved frame is not a rectangle, so its outline is traced from the photo: the edge
// of what is not transparent. The physics can only handle convex shapes, so that outline
// is then cut into convex pieces, wherever it has a dent too deep to ignore.
//
// Everything is measured in widths of the frame: x from 0 to 1, y from 0 to its height.

(() => {
  const CELLS = 200; // how many squares across the photo is traced with
  const DETAIL = 0.008; // bumps smaller than this are smoothed away (4px on a 540px frame)
  const DENT = 0.012; // dents shallower than this are filled in
  const CUTS_TO_TRY = 8;
  const MOST_CORNERS = 12; // of one piece, set by planck.js

  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const area = points => points.reduce((sum, p, i) => sum + cross({ x: 0, y: 0 }, points.at(i - 1), p), 0) / 2;

  function distanceToLine(p, a, b) {
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
  }

  // ---- Tracing ----

  // Walks along the sides of the squares, with the frame always on the right hand. The
  // longest way round is the outside. The opening is ignored: there is a picture in it.
  function trace(image) {
    const w = CELLS,
      h = Math.round((CELLS * image.naturalHeight) / image.naturalWidth);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0, w, h);
    const { data } = context.getImageData(0, 0, w, h);
    const solid = (x, y) => x >= 0 && y >= 0 && x < w && y < h && data[(y * w + x) * 4 + 3] > 127;

    const steps = new Map(); // from a corner of a square to the directions you can leave in
    const id = (x, y) => y * (w + 1) + x;
    const add = (x, y, dx, dy) => {
      if (!steps.has(id(x, y))) steps.set(id(x, y), []);
      steps.get(id(x, y)).push({ dx, dy });
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!solid(x, y)) continue;
        if (!solid(x, y - 1)) add(x, y, 1, 0);
        if (!solid(x + 1, y)) add(x + 1, y, 0, 1);
        if (!solid(x, y + 1)) add(x + 1, y + 1, -1, 0);
        if (!solid(x - 1, y)) add(x, y + 1, 0, -1);
      }
    }

    let outside = [];
    for (const start of steps.keys()) {
      const loop = [];
      let x = start % (w + 1),
        y = Math.floor(start / (w + 1));
      let last = { dx: 0, dy: 0 };
      for (let ways; (ways = steps.get(id(x, y)))?.length;) {
        // Where two squares only touch at a corner, turn right, to stay on the same one.
        const right = ways.findIndex(s => s.dx === -last.dy && s.dy === last.dx);
        [last] = ways.splice(Math.max(0, right), 1);
        loop.push({ x: x / w, y: y / w });
        x += last.dx;
        y += last.dy;
      }
      if (loop.length && area(loop) > area(outside)) outside = loop;
    }
    return outside;
  }

  // Leaves out every point that is close to the line between the ones that stay.
  function simplify(points) {
    const keep = (from, to) => {
      let furthest = 0,
        at = -1;
      for (let i = from + 1; i < to; i++) {
        const d = distanceToLine(points[i], points[from], points[to % points.length]);
        if (d > furthest) [furthest, at] = [d, i];
      }
      return furthest > DETAIL ? [...keep(from, at), ...keep(at, to)] : [points[from]];
    };
    const half = Math.floor(points.length / 2);
    return [...keep(0, half), ...keep(half, points.length)];
  }

  // ---- Cutting into convex pieces ----

  // The shape of a rubber band around the points.
  function hull(points) {
    const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
    const side = list => {
      const line = [];
      for (const p of list) {
        while (line.length > 1 && cross(line.at(-2), line.at(-1), p) <= 0) line.pop();
        line.push(p);
      }
      return line.slice(0, -1);
    };
    return [...side(sorted), ...side(sorted.reverse())];
  }

  // How deep the deepest dent is, and at which corner.
  function deepestDent(points) {
    const band = hull(points);
    let depth = 0,
      at = -1;
    points.forEach((p, i) => {
      if (cross(points.at(i - 1), p, points[(i + 1) % points.length]) >= 0) return; // not a dent
      const d = Math.min(...band.map((b, k) => distanceToLine(p, band.at(k - 1), b)));
      if (d > depth) [depth, at] = [d, i];
    });
    return { depth, at };
  }

  function contains(points, p) {
    let inside = false;
    points.forEach((a, i) => {
      const b = points.at(i - 1);
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    });
    return inside;
  }

  // Can you cut straight from one corner to the other without leaving the shape?
  function canCut(points, i, j) {
    const a = points[i],
      b = points[j];
    if (!contains(points, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })) return false;
    return points.every((c, k) => {
      const d = points.at(k - 1);
      if ([c, d].some(p => p === a || p === b)) return true;
      return cross(a, b, c) * cross(a, b, d) > 0 || cross(c, d, a) * cross(c, d, b) > 0;
    });
  }

  function cut(points) {
    const { depth, at } = deepestDent(points);
    if (depth > DENT) {
      // From the deepest dent, cut to a corner nearby, whichever leaves the shallowest dents.
      const turned = [...points.slice(at), ...points.slice(0, at)];
      const distance = j => Math.hypot(turned[j].x - turned[0].x, turned[j].y - turned[0].y);
      const nearby = turned.map((_, j) => j).slice(2, -1);
      nearby.sort((a, b) => distance(a) - distance(b));
      let best = null,
        tried = 0;
      for (const j of nearby) {
        if (tried === CUTS_TO_TRY) break;
        if (!canCut(turned, 0, j)) continue;
        tried++;
        const parts = [turned.slice(0, j + 1), [...turned.slice(j), turned[0]]];
        const cost = deepestDent(parts[0]).depth + deepestDent(parts[1]).depth + distance(j) * 0.1;
        if (!best || cost < best.cost) best = { cost, parts };
      }
      if (best) return best.parts.flatMap(cut);
    }

    const piece = hull(points);
    while (piece.length > MOST_CORNERS) {
      // Drop the corner that matters least.
      const sizes = piece.map((p, i) => cross(piece.at(i - 1), p, piece[(i + 1) % piece.length]));
      piece.splice(sizes.indexOf(Math.min(...sizes)), 1);
    }
    return area(piece) > 1e-5 ? [piece] : []; // a sliver is no use
  }

  // The convex pieces of a frame, as lists of points. Null if the photo can't be read.
  window.frameShape = image => {
    try {
      const pieces = cut(simplify(trace(image)));
      return pieces.length ? pieces : null;
    } catch {
      return null;
    }
  };
})();
