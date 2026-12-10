// Records the clips the gallery plays when you hover a card (<piece>/preview.mp4).
//
//   npm install            once
//   npm run dev            in another terminal
//   npm run record         all pieces
//   npm run record -- recursive-grid      just one
//
// Needs ffmpeg and Google Chrome. Set CHROME if Chrome is somewhere unusual.
//
// The page's clock is driven by hand, one frame at a time, so a clip is always
// smooth no matter how slowly it records.

const puppeteer = require('puppeteer-core');
const { spawn } = require('child_process');
const { once } = require('events');
const path = require('path');

const SITE = 'http://localhost:8010';
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

// `size` is the window, always 3:2. `hide` is CSS for the recording only.
// `setup` runs once and `draw` runs before each frame, both inside the page.
// There, nextFrame(time) runs whatever the page last gave requestAnimationFrame.
// `quality` is ffmpeg's crf: lower looks better and makes a bigger file.
const PIECES = {
  'open-to-work': {
    size: [900, 600], fps: 30, frames: 210, quality: 24,
    hide: `.controls, .back-btn, footer { display: none !important }
           body { padding: 0 !important; background: rgb(10, 10, 20) !important }`,
    setup: () => { window.clock = 1; },
    draw: () => {
      for (let k = 0; k < 2; k++) { nextFrame(clock); clock += 1000 / 60; }
    },
  },

  // This one never repeats, so the last second dissolves into the second that
  // comes just before the first frame.
  'recursive-grid': {
    size: [720, 480], fps: 30, frames: 360, quality: 26,
    hide: '.info, .back { display: none }',
    setup: () => {
      window.start = 1;
      // A second canvas on top of the real one, for the dissolve.
      window.copy = document.createElement('canvas');
      copy.width = canvas.width;
      copy.height = canvas.height;
      copy.style.cssText = 'position: fixed; inset: 0; opacity: 0';
      document.body.append(copy);
    },
    draw: i => {
      // The page blends each frame with the ones before it, so draw those too.
      const drawFrame = n => {
        for (let before = 24; before >= 0; before--) {
          zoom = start + (n / 30 - before / 60) / SECONDS_PER_DOUBLING;
          draw();
        }
      };
      const dissolve = Math.max(0, (i - 330) / 30);
      if (dissolve > 0) {
        drawFrame(i - 360);
        copy.getContext('2d').drawImage(canvas, 0, 0);
      }
      copy.style.opacity = dissolve;
      drawFrame(i);
    },
  },

  // One full 20 second turn. The walls facing the viewer fade out, or they
  // would hide the cube.
  'rotating-3d-room': {
    size: [1020, 680], fps: 30, frames: 600, quality: 26,
    hide: '.controls { display: none !important } .wall { transition: none !important }',
    setup: () => {
      window.animations = document.getAnimations();
      animations.forEach(a => a.pause());
    },
    draw: i => {
      animations.forEach(a => { a.currentTime = i * 1000 / 30; });
      const turned = i / 600 * 360;
      ['front', 'left', 'back', 'right'].forEach((wall, k) => {
        const away = Math.abs((turned - k * 90 + 540) % 360 - 180);   // 0 = facing the viewer
        const t = Math.max(0, Math.min(1, (away - 60) / 25));
        document.querySelector('.wall.' + wall).style.opacity = t * t * (3 - 2 * t);
      });
    },
  },

  // Starts from a part-filled maze, then rocks it from side to side.
  'flooding-maze': {
    size: [1200, 800], fps: 30, frames: 300, quality: 27,
    hide: '.controls, .back { visibility: hidden }',
    setup: () => {
      const run = seconds => { for (let i = 0; i < seconds / TIME_STEP; i++) simulate(TIME_STEP); };
      run(60);
      wantedAngle = 0.35;
      run(0.9);
      Object.assign(camera, { zoom: 1.75, panX: 600, panY: 430 });
    },
    draw: i => {
      wantedAngle = 0.35 * Math.cos(i / 300 * Math.PI * 2);
      for (let t = 0; t < 1 / 30 - 1e-9; t += TIME_STEP) simulate(TIME_STEP);
      renderer.draw(fluid, { angle, ...camera }, view);
    },
  },
};

async function record(browser, name) {
  const piece = PIECES[name];
  const page = await browser.newPage();
  page.on('pageerror', error => { throw error; });
  await page.setCacheEnabled(false);
  await page.setViewport({ width: piece.size[0], height: piece.size[1] });
  await page.evaluateOnNewDocument(() => {
    // The same "random" numbers every time, so a new recording only differs
    // where the piece itself changed.
    let seed = 29;
    Math.random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    window.requestAnimationFrame = callback => { window.nextFrame = callback; return 1; };
  });
  await page.goto(`${SITE}/${name}/`, { waitUntil: 'networkidle0' });
  await page.addStyleTag({ content: piece.hide });
  await page.evaluate(piece.setup);

  const ffmpeg = spawn('ffmpeg', [
    '-y', '-loglevel', 'error',
    '-f', 'image2pipe', '-c:v', 'png', '-framerate', piece.fps, '-i', '-',
    '-vf', 'scale=720:480:flags=lanczos',
    '-c:v', 'libx264', '-preset', 'veryslow', '-crf', piece.quality,
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    path.join(__dirname, name, 'preview.mp4'),
  ].map(String), { stdio: ['pipe', 'inherit', 'inherit'] });
  const finished = once(ffmpeg, 'close');

  for (let i = 0; i < piece.frames; i++) {
    await page.evaluate(piece.draw, i);
    const image = await page.screenshot({ optimizeForSpeed: true });
    if (!ffmpeg.stdin.write(image)) await once(ffmpeg.stdin, 'drain');
  }
  ffmpeg.stdin.end();
  const [code] = await finished;
  if (code !== 0) throw new Error(`ffmpeg failed on ${name}`);
  await page.close();
  console.log(`recorded ${name}/preview.mp4`);
}

async function main() {
  const names = process.argv.slice(2);
  const unknown = names.filter(name => !PIECES[name]);
  if (unknown.length) throw new Error(`No recording set up for: ${unknown.join(', ')}`);

  const browser = await puppeteer.launch({
    executablePath: CHROME,
    protocolTimeout: 600000,
    args: ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])],
  });
  try {
    for (const name of names.length ? names : Object.keys(PIECES)) await record(browser, name);
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error.message); process.exit(1); });
