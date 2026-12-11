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

// Walls between you and the cube fade out, so you can always see in.
// Each wall's outward direction, before the room turns:
const walls = [
  ['front', 0, 0, 1],
  ['back', 0, 0, -1],
  ['left', -1, 0, 0],
  ['right', 1, 0, 0],
  ['floor', 0, 1, 0],
  ['ceiling', 0, -1, 0],
].map(([name, x, y, z]) => ({ el: document.querySelector('.wall.' + name), outward: new DOMPoint(x, y, z, 0) }));

function fadeWalls() {
  const turn = new DOMMatrix(getComputedStyle(room).transform);
  walls.forEach(({ el, outward }) => {
    const towardYou = turn.transformPoint(outward).z;              // 1 = facing you head on
    const away = Math.acos(Math.max(-1, Math.min(1, towardYou))) * 180 / Math.PI;
    const t = Math.max(0, Math.min(1, (away - 60) / 25));            // clear up to 60°, solid from 85°
    el.style.setProperty('--fade', t * t * (3 - 2 * t));
  });
}

function frame() {
  fadeWalls();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
