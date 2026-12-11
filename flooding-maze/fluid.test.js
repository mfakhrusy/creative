// Checks that the physics obeys the rules it claims to. Run from the project folder:
//     node --test flooding-maze/
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// The browser files are plain scripts, so load them as one.
const source = ['maze.js', 'fluid.js'].map(f => readFileSync(join(__dirname, f), 'utf8')).join('\n');
const {
  createMaze,
  createFluid,
  kernel,
  kernelGradient,
  wallCover,
  REACH,
  SPACING,
  TIME_STEP,
  CELL_SIZE,
  MARGIN_CELLS,
  MAZE_CELLS,
  GLASS_DRAG,
} = new Function(
  `${source}; return { createMaze, createFluid, kernel, kernelGradient, wallCover, REACH, SPACING, TIME_STEP, CELL_SIZE, MARGIN_CELLS, MAZE_CELLS, GLASS_DRAG };`,
)();

const still = { gravityX: 0, gravityY: 0, spin: 0, spinChange: 0, pipeSpeed: 0 };
const seconds = s => Math.round(s / TIME_STEP);
const meanSpeed = f => {
  let sum = 0;
  for (let i = 0; i < f.count; i++) sum += Math.hypot(f.velX[i], f.velY[i]);
  return sum / f.count;
};

function halfFull(maze) {
  const fluid = createFluid(maze, 8000);
  const end = MARGIN_CELLS + MAZE_CELLS;
  for (let row = end - MAZE_CELLS / 2; row < end; row++) {
    for (let col = MARGIN_CELLS; col < end; col++) {
      for (let a = 0; a < 5; a++)
        for (let b = 0; b < 5; b++) {
          fluid.placeParticle(col * CELL_SIZE + 4 + a * 5.5 + Math.random() * 0.1, row * CELL_SIZE + 4 + b * 5.5, 0, 0);
        }
    }
  }
  return fluid;
}

test('the kernel adds up to 1', () => {
  let sum = 0;
  const n = 20000,
    dr = REACH / n;
  for (let i = 0; i < n; i++) {
    const r = (i + 0.5) * dr;
    sum += kernel(r) * 2 * Math.PI * r * dr;
  }
  assert.ok(Math.abs(sum - 1) < 1e-6, `got ${sum}`);
});

test('the kernel gradient is the slope of the kernel', () => {
  for (const q of [0.1, 0.3, 0.5, 0.7, 0.9]) {
    const r = q * REACH,
      e = 1e-4;
    const slope = (kernel(r + e) - kernel(r - e)) / (2 * e);
    assert.ok(Math.abs(slope - kernelGradient(r) * r) < 1e-7);
  }
});

test('a wall you touch covers half the kernel', () => {
  assert.ok(Math.abs(wallCover[0] - 0.5) < 0.001, `got ${wallCover[0]}`);
});

test('particles pushing on each other never create momentum', () => {
  const maze = createMaze();
  const fluid = createFluid(maze, 200);
  // A squashed blob in the open margin, away from every wall.
  for (let i = 0; i < 10; i++)
    for (let j = 0; j < 10; j++) {
      fluid.placeParticle(90 + i * SPACING * 0.97, 90 + j * SPACING * 0.97, Math.random() * 40, Math.random() * 40);
    }
  const total = a => a.slice(0, fluid.count).reduce((x, y) => x + y, 0);
  const before = [total(fluid.velX), total(fluid.velY)];
  const steps = 60;
  for (let k = 0; k < steps; k++) fluid.step(still);
  assert.equal(fluid.count, 100);
  // Glass drag is the only thing allowed to change it, by a known amount.
  const left = (1 - GLASS_DRAG * TIME_STEP) ** steps;
  assert.ok(Math.abs(total(fluid.velX) - before[0] * left) < 1e-6);
  assert.ok(Math.abs(total(fluid.velY) - before[1] * left) < 1e-6);
});

test('water comes to rest, barely squashed, without overlapping', () => {
  const maze = createMaze();
  // Close the exit. The water starts tightly packed, and a lucky jet could reach it.
  const exit = MARGIN_CELLS + MAZE_CELLS - 1;
  maze.walls[MARGIN_CELLS * maze.size + exit] |= 4;
  maze.walls[(MARGIN_CELLS - 1) * maze.size + exit] |= 8;
  const fluid = halfFull(maze);
  const start = fluid.count;
  for (let k = 0; k < seconds(24); k++) fluid.step({ ...still, gravityY: 600 });
  assert.equal(fluid.count, start, 'no water lost');
  assert.ok(meanSpeed(fluid) < 1, `mean speed ${meanSpeed(fluid)}`);
  let densest = 0,
    overlapping = 0;
  for (let i = 0; i < fluid.count; i++) {
    densest = Math.max(densest, fluid.density[i]);
    for (let j = 0; j < i; j++) {
      if (Math.hypot(fluid.posX[i] - fluid.posX[j], fluid.posY[i] - fluid.posY[j]) < SPACING / 2) overlapping++;
    }
  }
  assert.ok(densest < 1.2, `densest ${densest}`);
  assert.ok(overlapping < fluid.count * 0.005, `${overlapping} overlapping pairs`);
});

test('scattered puddles lie still, at any tilt', () => {
  for (const degrees of [0, 20, 45, 130]) {
    const fluid = createFluid(createMaze(), 8000);
    for (let row = MARGIN_CELLS; row < MARGIN_CELLS + MAZE_CELLS; row++) {
      for (let col = MARGIN_CELLS; col < MARGIN_CELLS + MAZE_CELLS; col++) {
        if (Math.random() > 0.2) continue;
        for (let k = 0; k < 12; k++) {
          fluid.placeParticle(
            col * CELL_SIZE + 5 + (k % 4) * 6.2 + Math.random() * 0.1,
            row * CELL_SIZE + 5 + (k >> 2) * 6.2,
            0,
            0,
          );
        }
      }
    }
    const tilt = (degrees * Math.PI) / 180;
    for (let k = 0; k < seconds(24); k++)
      fluid.step({ ...still, gravityX: 600 * Math.sin(tilt), gravityY: 600 * Math.cos(tilt) });
    assert.ok(meanSpeed(fluid) < 1, `at ${degrees} degrees, mean speed ${meanSpeed(fluid)}`);
  }
});

test('the pipe never stops, at any tilt', () => {
  for (const degrees of [0, 90, 135, 180, 225, 270]) {
    const fluid = createFluid(createMaze(), 10000);
    const tilt = (degrees * Math.PI) / 180,
      world = { ...still, pipeSpeed: 120 };
    let added = 0;
    for (let k = 0; k < seconds(20); k++) {
      if (k === seconds(10)) {
        world.gravityX = 600 * Math.sin(tilt);
        world.gravityY = 600 * Math.cos(tilt);
      } else if (k === 0) world.gravityY = 600;
      const before = fluid.count;
      fluid.step(world);
      if (k >= seconds(10)) added += Math.max(0, fluid.count - before);
    }
    // It may ease off under pressure, but must keep going. 120 px/s would be 800.
    assert.ok(added > 150, `at ${degrees} degrees, only ${added} arrived in 10 seconds`);
  }
});

test('a full maze is barely squashed, and does not gush when the tap closes', () => {
  const maze = createMaze();
  const fluid = createFluid(maze, 10000);
  for (let row = MARGIN_CELLS; row < MARGIN_CELLS + MAZE_CELLS; row++) {
    for (let col = MARGIN_CELLS; col < MARGIN_CELLS + MAZE_CELLS; col++) {
      for (let a = 0; a < 4; a++)
        for (let b = 0; b < 5; b++) {
          fluid.placeParticle(col * CELL_SIZE + 5 + a * 6.5, row * CELL_SIZE + 4 + b * 5.5, 0, 0);
        }
    }
  }
  const first = MARGIN_CELLS * CELL_SIZE,
    end = first + MAZE_CELLS * CELL_SIZE;
  const inside = () => {
    let n = 0,
      sum = 0;
    for (let i = 0; i < fluid.count; i++) {
      if (fluid.posX[i] < first || fluid.posX[i] > end || fluid.posY[i] < first || fluid.posY[i] > end) continue;
      n++;
      sum += fluid.density[i];
    }
    return { n, density: sum / n };
  };
  for (let k = 0; k < seconds(25); k++) fluid.step({ ...still, gravityY: 600, pipeSpeed: 120 });
  const pouring = inside();
  for (let k = 0; k < seconds(8); k++) fluid.step({ ...still, gravityY: 600 });
  const closed = inside();
  assert.ok(pouring.density < 1.08, `average density ${pouring.density}`);
  assert.ok(closed.n > pouring.n * 0.97, `lost ${pouring.n - closed.n} of ${pouring.n}`);
});

test('falling drops do not stick to side walls', () => {
  let touching = 0,
    airborne = 0;
  for (let round = 0; round < 20; round++) {
    const maze = createMaze();
    const left = 8,
      right = 10,
      top = 8,
      bottom = 19; // a tall empty box, in cells
    for (let row = top; row <= bottom; row++) {
      for (let col = left; col <= right; col++) {
        maze.walls[row * maze.size + col] =
          (col === left && 1) | (col === right && 2) | (row === top && 4) | (row === bottom && 8);
      }
    }
    const fluid = createFluid(maze, 100);
    for (let k = 0; k < 12; k++) {
      const sideways = (round % 2 ? 1 : -1) * (150 + Math.random() * 150);
      fluid.placeParticle(279 + (k % 3) * 6 + Math.random(), 250 + (k >> 2) * 7, sideways, 0);
    }
    for (let k = 0; k < seconds(0.9); k++) {
      fluid.step({ ...still, gravityY: 600 });
      if (k < seconds(0.2)) continue;
      for (let i = 0; i < fluid.count; i++) {
        if (fluid.posY[i] > 560) continue;
        airborne++;
        if (Math.min(fluid.posX[i] - 240, 330 - fluid.posX[i]) < 3.5) touching++;
      }
    }
  }
  assert.ok(touching / airborne < 0.1, `${Math.round((100 * touching) / airborne)}% of the time`);
});

test('vorticity is right for flows with a known answer', () => {
  const flows = {
    'turning like a wheel at 3 rad/s': { vx: (x, y) => -3 * y, vy: x => 3 * x, expected: 6 },
    'turning the other way': { vx: (x, y) => 3 * y, vy: x => -3 * x, expected: -6 },
    'layers sliding past each other': { vx: (x, y) => 4 * y, vy: () => 0, expected: -4 },
    'all moving together': { vx: () => 50, vy: () => 20, expected: 0 },
  };
  for (const [name, { vx, vy, expected }] of Object.entries(flows)) {
    const fluid = createFluid(createMaze(), 500);
    for (let a = -8; a <= 8; a++)
      for (let b = -8; b <= 8; b++) {
        const x = a * SPACING,
          y = b * SPACING;
        fluid.placeParticle(120 + x, 120 + y, vx(x, y), vy(x, y));
      }
    fluid.measureVorticity();
    for (let i = 0; i < fluid.count; i++) {
      if (Math.hypot(fluid.posX[i] - 120, fluid.posY[i] - 120) > 25) continue; // the edge lacks neighbours
      assert.ok(Math.abs(fluid.vorticity[i] - expected) < 0.35, `${name}: ${fluid.vorticity[i]}, not ${expected}`);
    }
  }
});

test('no water passes through a wall, even when the maze is thrown around', () => {
  const maze = createMaze();
  const fluid = halfFull(maze);
  const last = new Map(); // where each particle was, by id, because sorting reorders them
  for (let k = 0; k < seconds(5); k++) {
    const t = k * TIME_STEP,
      angle = -0.83 * Math.cos(3 * t),
      spin = 2.5 * Math.sin(3 * t);
    fluid.step({
      gravityX: Math.sin(angle) * 600,
      gravityY: Math.cos(angle) * 600,
      spin,
      spinChange: 7.5 * Math.cos(3 * t),
      pipeSpeed: 120,
    });
    for (let i = 0; i < fluid.count; i++) {
      const x = fluid.posX[i],
        y = fluid.posY[i],
        before = last.get(fluid.id[i]);
      assert.ok(Number.isFinite(x + y), 'position is a number');
      if (before) assert.ok(maze.canSee(before[0], before[1], x, y), `particle ${fluid.id[i]} crossed a wall`);
      last.set(fluid.id[i], [x, y]);
    }
  }
});
