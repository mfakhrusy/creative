// Ties it together: opens the tap, turns the maze, runs the solver, draws.

const GRAVITY = 600; // px per second squared
const PIPE_SPEED = 120; // px per second, when nothing is in the way
const MAX_PARTICLES = 10000; // a completely full maze holds about 7000
const MAX_SPIN = 2.5; // radians per second
const MAX_LEAD = 0.5; // radians the pointer may get ahead of the maze

const waterCanvas = document.getElementById('water');
const wallCanvas = document.getElementById('walls');
const tapButton = document.getElementById('tap');
const viewButtons = document.querySelectorAll('[data-view]');

const maze = createMaze();
const fluid = createFluid(maze, MAX_PARTICLES);
const renderer = createRenderer(waterCanvas, wallCanvas, maze, MAX_PARTICLES);

let view = 'water';
let pouring = true;

// The maze chases `wantedAngle` like a heavy object, so the water feels a smooth turn.
let angle = 0,
  spin = 0,
  wantedAngle = 0;
const keys = new Set();

// ---------- simulation ----------

function turnMaze(dt) {
  wantedAngle += (keys.has('ArrowRight') - keys.has('ArrowLeft')) * 1.5 * dt;
  // Without this limit, fast dragging queues up whole turns, and the maze keeps
  // spinning through them long after you let go.
  wantedAngle = Math.max(angle - MAX_LEAD, Math.min(angle + MAX_LEAD, wantedAngle));
  const pull = (wantedAngle - angle) * 90 - spin * 19;
  const newSpin = Math.max(-MAX_SPIN, Math.min(MAX_SPIN, spin + Math.max(-20, Math.min(20, pull)) * dt));
  const spinChange = (newSpin - spin) / dt;
  spin = newSpin;
  angle += spin * dt;
  return spinChange;
}

function simulate(dt) {
  const spinChange = turnMaze(dt);
  fluid.step({
    gravityX: Math.sin(angle) * GRAVITY,
    gravityY: Math.cos(angle) * GRAVITY,
    spin,
    spinChange,
    pipeSpeed: pouring ? PIPE_SPEED : 0,
  });
}

let lastTime = 0,
  owed = 0;
function frame(now) {
  owed += Math.min(0.034, (now - lastTime) / 1000);
  lastTime = now;
  const started = performance.now();
  while (owed >= TIME_STEP) {
    simulate(TIME_STEP);
    owed -= TIME_STEP;
    // On a slow computer, run in slow motion instead of stuttering.
    if (performance.now() - started > 14) owed = 0;
  }
  renderer.draw(fluid, { angle, ...camera }, view);
  requestAnimationFrame(frame);
}

// ---------- camera ----------

const camera = { zoom: 1, panX: 0, panY: 0 };
let fitZoom = 1;

function fit() {
  renderer.resize();
  const top = 20,
    bottom = innerHeight - document.querySelector('.controls').offsetHeight - 28;
  const half = (MAZE_CELLS * CELL_SIZE) / 2;
  const diagonal = 2 * Math.hypot(half, half + CELL_SIZE) + 8; // maze and pipe fit at any angle
  fitZoom = Math.min(innerWidth - 12, bottom - top) / diagonal;
  camera.zoom = fitZoom;
  camera.panX = innerWidth / 2;
  camera.panY = (top + bottom) / 2;
}

wallCanvas.addEventListener(
  'wheel',
  e => {
    e.preventDefault();
    const zoom = Math.max(fitZoom, Math.min(fitZoom * 6, camera.zoom * Math.exp(-e.deltaY * 0.002)));
    if (zoom === fitZoom) return fit();
    // Keep the point under the cursor where it is.
    camera.panX = e.clientX - ((e.clientX - camera.panX) * zoom) / camera.zoom;
    camera.panY = e.clientY - ((e.clientY - camera.panY) * zoom) / camera.zoom;
    camera.zoom = zoom;
  },
  { passive: false },
);

// ---------- turning ----------

let drag = null;
const pointerAngle = e => Math.atan2(e.clientY - camera.panY, e.clientX - camera.panX);

wallCanvas.addEventListener('pointerdown', e => {
  if (drag) return;
  wallCanvas.setPointerCapture(e.pointerId);
  wallCanvas.classList.add('dragging');
  drag = { id: e.pointerId, angle: pointerAngle(e) };
  wantedAngle = angle; // grabbing the maze stops it
});
wallCanvas.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  const now = pointerAngle(e);
  const change = now - drag.angle;
  // Angles jump from +180 to -180 degrees; take the short way round.
  wantedAngle += Math.atan2(Math.sin(change), Math.cos(change));
  drag.angle = now;
});
function endDrag(e) {
  if (!drag || e.pointerId !== drag.id) return;
  drag = null;
  wallCanvas.classList.remove('dragging');
}
wallCanvas.addEventListener('pointerup', endDrag);
wallCanvas.addEventListener('pointercancel', endDrag);

wallCanvas.addEventListener('keydown', e => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  keys.add(e.key);
});
wallCanvas.addEventListener('keyup', e => keys.delete(e.key));
wallCanvas.addEventListener('blur', () => keys.clear());

// ---------- buttons ----------

viewButtons.forEach(button =>
  button.addEventListener('click', () => {
    view = button.dataset.view;
    viewButtons.forEach(b => b.setAttribute('aria-pressed', b === button));
    showHint();
  }),
);

const hint = document.getElementById('hint');
function showHint() {
  if (view === 'vortex') hint.textContent = 'Orange spins clockwise, blue counterclockwise';
  else
    hint.textContent = matchMedia('(pointer: coarse)').matches
      ? 'Drag to turn the maze'
      : 'Drag to turn the maze, scroll to zoom';
}

function setPouring(on) {
  pouring = on;
  tapButton.textContent = on ? 'Stop water' : 'Pour water';
}
tapButton.addEventListener('click', () => setPouring(!pouring));

document.getElementById('regenerate').addEventListener('click', () => {
  maze.generate();
  fluid.clear();
  angle = spin = wantedAngle = 0;
  setPouring(true);
  fit();
});

// ---------- start ----------

if (renderer) {
  showHint();
  fit();
  addEventListener('resize', fit);
  requestAnimationFrame(frame);
} else {
  hint.textContent = 'This needs WebGL 2, which this browser has turned off or does not support.';
}
