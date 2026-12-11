// An endless, slowly turning descent into a grid that keeps dividing itself.
//
// Every square splits into four once it has grown big enough, and so do those
// four, forever. Each one settles on its own floor, higher or lower than its
// neighbours. Nothing is stored: a square's colour, its floor and the moment it
// splits come from a hash of its level and position, so they can be worked out
// again each frame, and there is always another level waiting in the middle.
//
// This file decides what the squares are. render.js draws them.

const canvas = document.getElementById('canvas');
const render = createRenderer(canvas);

const SECONDS_PER_DOUBLING = 5; // how long everything takes to become twice as big
const SECONDS_PER_TURN = 300; // one full rotation
const SPLIT_TIME = 2; // how long a split takes, in doublings: slow enough to go unnoticed
const FLOORS = 4; // how many different heights squares can settle at
const HEIGHT = 0.5; // the top floor, compared to the width of a square
const EYE_HEIGHT = 1.6; // lower means stronger perspective (1 = centre to corner of the screen)
const DRIFT = 0.35; // how far the eye wanders on its own
const FOLLOW = 0.25; // how far it leans towards the mouse
const LAMP = [-0.62, -0.5, 0.8]; // where the lamp hangs: right, down, and height above the ground
const LAMP_FOLLOW = 0.4; // how much it moves along with the eye. At 1 it would sometimes end up
// right above the middle, where it casts hardly any shadows

const MOST_PIXELS = 7e6; // enough for a full window on a 15 inch Retina screen

const seed = Math.floor(Math.random() * 1e9);
let zoom = 0; // in doublings
let cos = 1,
  sin = 0; // of the angle the grid is turned by
let width, height;
let quality = 1; // goes down on a computer that can't keep up
let reach; // from the centre of the screen to a corner
const mouse = { x: 0, y: 0 }; // -1 to 1
const lean = { x: 0, y: 0 }; // follows the mouse smoothly
// Coming from the gallery, the mouse is still where it clicked the painting (see portal.js).
// Lean that way from the start, or the view would slide there once the mouse moves.
if (window.arrivedAt) {
  lean.x = mouse.x = (window.arrivedAt.x / window.innerWidth) * 2 - 1;
  lean.y = mouse.y = (window.arrivedAt.y / window.innerHeight) * 2 - 1;
}

function resize() {
  width = window.innerWidth;
  height = window.innerHeight;
  reach = Math.hypot(width, height) / 2;
  // Draw a bit finer than an ordinary screen, for steadier edges, but never so
  // many pixels that it gets slow or fills up the graphics memory.
  const sharpness =
    quality * Math.min(2, (window.devicePixelRatio || 1) * 1.5, Math.sqrt(MOST_PIXELS / (width * height)));
  canvas.width = Math.round(width * sharpness);
  canvas.height = Math.round(height * sharpness);
}

// ---------- numbers ----------

const clamp = x => Math.max(0, Math.min(1, x));
const smooth = x => x * x * (3 - 2 * x);
const mix = (a, b, t) => a + (b - a) * t;

// A random-looking number from 0 to 1 that is always the same for the same square.
function hash(level, i, j, salt) {
  let h =
    seed ^
    Math.imul(level, 0x9e3779b1) ^
    Math.imul(i, 0x85ebca6b) ^
    Math.imul(j, 0xc2b2ae35) ^
    Math.imul(salt, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

// ---------- what a square is like ----------

// Hue, saturation and lightness. Mostly deep greens and teals, with a few
// squares lit up.
function squareColor(level, i, j) {
  const pick = hash(level, i, j, 1),
    hue = mix(128, 192, hash(level, i, j, 2));
  if (pick > 0.965) return [mix(72, 95, hash(level, i, j, 3)), 85, 62]; // lime
  if (pick > 0.9) return [hue, 70, 42];
  if (pick > 0.7) return [hue, 60, 26];
  return [hue + 12, 50, mix(8, 18, pick / 0.7)];
}

// Which floor it settles on, from 0 (lowest) to 1 (highest).
const squareLift = (level, i, j) => Math.floor(hash(level, i, j, 5) * FLOORS) / (FLOORS - 1);

// How high the top floor is for squares of this size. Bigger squares have
// higher floors, so the whole thing gets deeper towards the middle.
const topFloor = size => (HEIGHT * size) / (1 + size / reach);

// How far it has split: 0 is whole, 1 is completely four squares.
// Squares split later the further out they are, so the middle stays finest.
// Every square must start from 0 and get to 1 gradually, even the tiniest ones
// in the middle, or they would pop.
function splitProgress(level, i, j, size, distance) {
  const splitSize = mix(0.05, 0.24, hash(level, i, j, 4)) * (24 + reach * Math.pow(distance / reach, 0.75));
  return clamp(Math.log2(size / splitSize) / SPLIT_TIME);
}

// The line between squares, with its strength and thickness packed into one
// number: whole part and fraction. It only depends on the size on screen, so it
// changes gradually and never jumps.
const packEdge = (strength, thickness) => Math.floor(clamp(strength) * 4095) + thickness / 4;
// It fades out on the smallest squares, where lots of bright lines look restless.
function splitEdge(size, shown) {
  const big = clamp(Math.log2(size / 5) / 7); // 0 at 5 pixels, 1 at 640
  return packEdge(mix(0.25, 0.8, big) * smooth(clamp(size / 50)) * shown, mix(0.5, 2.2, big));
}

// ---------- collecting the blocks to draw ----------

let blocks = new Float32Array(NUMBERS_PER_BLOCK * 4096);
let count = 0;

function addBlock(x, y, size, high, color, lift, left, top, right, bottom) {
  if ((count + 1) * NUMBERS_PER_BLOCK > blocks.length) {
    const bigger = new Float32Array(blocks.length * 2);
    bigger.set(blocks);
    blocks = bigger;
  }
  let n = count++ * NUMBERS_PER_BLOCK;
  blocks[n++] = x;
  blocks[n++] = y;
  blocks[n++] = size;
  blocks[n++] = high;
  blocks[n++] = color[0];
  blocks[n++] = color[1];
  blocks[n++] = color[2];
  blocks[n++] = lift;
  blocks[n++] = left;
  blocks[n++] = top;
  blocks[n++] = right;
  blocks[n++] = bottom;
}

function isNearScreen(x, y, size) {
  const middleX = x + size / 2,
    middleY = y + size / 2;
  const half =
    (size / 2) * (Math.abs(cos) + Math.abs(sin)) + // a turned square takes more room
    topFloor(size * 4); // and can lean or cast a shadow into view
  return (
    Math.abs(middleX * cos - middleY * sin) < width / 2 + half &&
    Math.abs(middleX * sin + middleY * cos) < height / 2 + half
  );
}

// Adds square (i, j) of a level, or the squares it has split into. (0, 0) has
// its top left corner at the centre of the screen. `look` is what it is like
// before it splits: its colour, lift, height and four edges.
function addSquare(level, i, j, size, look, parentProgress) {
  const x = i * size,
    y = j * size;
  if (!isNearScreen(x, y, size)) return;

  const distance = Math.hypot(x + size / 2, y + size / 2);
  const progress = splitProgress(level, i, j, size, distance) * parentProgress;
  const { color, lift, high, left, top, right, bottom } = look;

  if (progress === 0) {
    // The lines through the centre of the screen belong to no split. They get
    // fainter towards the middle.
    const axis = packEdge(0.1 + 0.5 * clamp((distance / reach) * 2), 1.4);
    // Neighbours are often exactly as high as each other. A tiny difference
    // settles which one is on top where they touch, or the seam would flicker.
    const nudge = 0.05 * hash(level, i, j, 6);
    addBlock(
      x,
      y,
      size,
      high + nudge,
      color,
      lift,
      i === 0 ? axis : left,
      j === 0 ? axis : top,
      i === -1 ? axis : right,
      j === -1 ? axis : bottom,
    );
    return;
  }

  // The lines surface, the colours drift apart and the floors rise and sink
  // together, from nothing, so there is no moment when the split "happens".
  const shown = smooth(progress);
  const edge = splitEdge(size, shown);
  for (let k = 0; k < 4; k++) {
    const a = k & 1,
      b = k >> 1;
    const ci = i * 2 + a,
      cj = j * 2 + b;
    const own = squareColor(level + 1, ci, cj),
      ownLift = squareLift(level + 1, ci, cj);
    addSquare(
      level + 1,
      ci,
      cj,
      size / 2,
      {
        color: [mix(color[0], own[0], shown), mix(color[1], own[1], shown), mix(color[2], own[2], shown)],
        lift: mix(lift, ownLift, shown),
        high: mix(high, ownLift * topFloor(size / 2), shown),
        left: a ? edge : left,
        right: a ? right : edge,
        top: b ? edge : top,
        bottom: b ? bottom : edge,
      },
      progress,
    );
  }
}

// ---------- drawing ----------

function draw() {
  const seconds = zoom * SECONDS_PER_DOUBLING;
  const angle = (seconds / SECONDS_PER_TURN) * Math.PI * 2;
  cos = Math.cos(angle);
  sin = Math.sin(angle);

  // Start from four squares so big that they cover the screen and have long
  // finished splitting, so it doesn't matter what they look like.
  count = 0;
  const level = Math.floor(zoom);
  const size = reach * 16 * Math.pow(2, zoom - level);
  const look = { color: [0, 0, 0], lift: 0, high: 0, left: 0, top: 0, right: 0, bottom: 0 };
  for (const [i, j] of [
    [-1, -1],
    [0, -1],
    [-1, 0],
    [0, 0],
  ])
    addSquare(level, i, j, size, look, 1);

  const eyeX = reach * (DRIFT * Math.sin(seconds / 7) + FOLLOW * lean.x);
  const eyeY = reach * (DRIFT * Math.cos(seconds / 9) + FOLLOW * lean.y);
  render(blocks, count, {
    width,
    height,
    reach,
    zoom,
    angle,
    highest: HEIGHT * reach,
    eye: [eyeX, eyeY],
    eyeHeight: EYE_HEIGHT * reach,
    lamp: [eyeX * LAMP_FOLLOW + LAMP[0] * reach, eyeY * LAMP_FOLLOW + LAMP[1] * reach, LAMP[2] * reach],
  });
}

// ---------- loop ----------

let lastTime = null;
let slowness = 0;
function animate(now) {
  const seconds = lastTime === null ? 0 : Math.min(100, now - lastTime) / 1000;
  lastTime = now;

  // After about a second of mostly slow frames, draw fewer pixels.
  slowness = Math.max(0, slowness + (seconds > 0.022 ? 1 : -1));
  if (slowness > 45 && quality > 0.5) {
    quality *= 0.8;
    slowness = 0;
    resize();
  }
  zoom += seconds / SECONDS_PER_DOUBLING;
  const catchUp = 1 - Math.exp(-seconds * 1.2);
  lean.x += (mouse.x - lean.x) * catchUp;
  lean.y += (mouse.y - lean.y) * catchUp;
  draw();
  requestAnimationFrame(animate);
}

if (render) {
  window.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    mouse.x = (e.clientX / width) * 2 - 1;
    mouse.y = (e.clientY / height) * 2 - 1;
  });
  document.documentElement.addEventListener('pointerleave', () => {
    mouse.x = mouse.y = 0;
  });
  window.addEventListener('resize', () => {
    resize();
    draw();
  });
  resize();
  requestAnimationFrame(animate);
} else {
  document.querySelector('.info').textContent =
    'This needs WebGL 2, which this browser has turned off or does not support.';
  document.body.style.background = '#04100f';
}
