const room = document.querySelector('.room');
const toggleBtn = document.getElementById('toggle-rotation');
const speedSlider = document.getElementById('speed');
const wallButtons = document.querySelectorAll('[data-wall]');

// The room and the cube each turn with a CSS animation.
const spins = document.getAnimations().filter(a => a instanceof CSSAnimation);

let isPaused = false;

function setPaused(paused) {
  isPaused = paused;
  spins.forEach(a => (paused ? a.pause() : a.play()));
  toggleBtn.textContent = paused ? 'Play' : 'Pause';
}

toggleBtn.addEventListener('click', () => setPaused(!isPaused));

// Changing the rate (not the duration) keeps the room where it is.
speedSlider.addEventListener('input', () => {
  spins.forEach(a => a.updatePlaybackRate(Number(speedSlider.value)));
});

wallButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    const wall = document.querySelector(`.wall.${btn.dataset.wall}`);
    wall.classList.toggle('hidden');
    btn.classList.toggle('active');
  });
});

if (matchMedia('(prefers-reduced-motion: reduce)').matches) setPaused(true);

// Every surface is lit from where you stand: the more squarely you look at
// it, the brighter it is. Without that shading the room and the cube can be
// read as turning either way, like a Necker cube.
const surfaces = (selector, list) =>
  list.map(([name, x, y, z]) => ({
    el: document.querySelector(selector + '.' + name),
    outward: new DOMPoint(x, y, z, 0), // which way it faces, before anything turns
  }));
const walls = surfaces('.wall', [
  ['front', 0, 0, 1],
  ['back', 0, 0, -1],
  ['left', -1, 0, 0],
  ['right', 1, 0, 0],
  ['floor', 0, 1, 0],
  ['ceiling', 0, -1, 0],
]);
const cubeFaces = surfaces('.inner-face', [
  ['front', 0, 0, 1],
  ['back', 0, 0, -1],
  ['left', -1, 0, 0],
  ['right', 1, 0, 0],
  ['top', 0, -1, 0],
  ['bottom', 0, 1, 0],
]);
const cube = document.querySelector('.inner-cube');
const turnOf = el => new DOMMatrix(getComputedStyle(el).transform);

const stage = document.querySelector('.stage');

function lightRoom() {
  const roomTurn = turnOf(room);
  // You look from a point in front of the room, not from far away, so a pane
  // is edge on to you a little before it is side on to the middle of the room:
  // when its outside faces you this much (half a room over the camera distance).
  const edgeOn = room.offsetWidth / 2 / parseFloat(getComputedStyle(stage).perspective);
  walls.forEach(({ el, outward }) => {
    const towardYou = roomTurn.transformPoint(outward).z; // 1 = outside facing you head on
    // The walls are glass, so either side of one can face you...
    const facing = Math.abs(towardYou);
    el.style.setProperty('--dim', (0.62 * (1 - facing) ** 1.5).toFixed(3));
    // ...and which side it is shows (see .wall::before). The switch happens
    // just as the pane goes edge on to you, so you never see it.
    const t = Math.max(0, Math.min(1, (towardYou - edgeOn) / 0.03 + 0.5));
    el.style.setProperty('--outside', (t * t * (3 - 2 * t)).toFixed(3));
  });

  const cubeTurn = roomTurn.multiply(turnOf(cube));
  cubeFaces.forEach(({ el, outward }) => {
    const towardYou = cubeTurn.transformPoint(outward).z;
    el.style.setProperty('--dim', (0.55 * (1 - Math.max(0, towardYou)) ** 1.5).toFixed(3));
  });
}

function frame() {
  lightRoom();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
