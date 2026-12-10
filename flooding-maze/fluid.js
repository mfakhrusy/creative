/*
  SPH WATER SOLVER
  ================
  SPH = Smoothed Particle Hydrodynamics. Read this file top to bottom.

  The idea: water is a set of particles, each carrying a fixed mass. To know a
  property of the water at some point (say, its density) you average over the
  particles nearby, giving close ones more say than far ones. The weighting
  function is called the KERNEL, written W.

  Particles never "collide". Instead:

      too many neighbours -> density rises -> pressure rises -> they push apart

  That one chain is what makes it behave like water and not like a pile of balls.

  Every step does this (see `step` at the bottom):

      1. findNeighbours    who is close enough to matter?
      2. computeDensity    how crowded is each particle?
      3. computePressure   how hard does it push back?
      4. computeForces     pressure + viscosity + gravity + drag = acceleration
      5. moveParticles     acceleration -> velocity -> position

  Together, steps 2-5 solve the Navier-Stokes momentum equation:

      dv/dt = -(1/density) * grad(pressure) + viscosity + gravity

  Units are pixels and seconds. Water at rest has density 1.
*/

// ---------------------------------------------------------------- settings
// Good ones to play with first: VISCOSITY (try 0.5 for syrup) and GLASS_DRAG.

const SPACING = 6;            // distance between particles at rest
const REACH = SPACING * 2.2;  // how far a particle can feel others (the kernel radius)
const MASS = SPACING ** 2;    // each particle stands for a SPACING x SPACING patch of water

const TIME_STEP = 1 / 480;    // seconds. Too large and the water explodes.
const SOUND_SPEED = 3000;     // stiffness of the water. Higher = harder to squash, but
                              // pressure waves move faster, so TIME_STEP must shrink too.
const VISCOSITY = 0.08;       // friction between neighbouring particles
const GLASS_DRAG = 1;         // friction against the front and back glass of the tank
const WALL_STRENGTH = 1.5;    // how firmly walls keep water at a natural distance
const BOUNCE = 0.25;          // share of its speed a drop keeps when it hits a wall
const MAX_SPEED = 1200;       // safety limit


// ---------------------------------------------------------------- the kernel
// Wendland C2. It is 1 bump: highest at distance 0, fading smoothly to 0 at REACH.
// With q = distance / REACH:
//
//     W(q) = 7 / (pi REACH^2) * (1 - q)^4 * (1 + 4q)
//
// The constant in front makes its total area exactly 1, so it is a fair average.

const KERNEL_SCALE = 7 / (Math.PI * REACH ** 2);

function kernel(distance) {
  const q = distance / REACH;
  if (q >= 1) return 0;
  const a = (1 - q) * (1 - q);
  return KERNEL_SCALE * a * a * (1 + 4 * q);
}

// The slope of W, divided by distance. Multiplying it by the vector (dx, dy) between
// two particles gives the full gradient without ever dividing by zero.
function kernelGradient(distance) {
  const q = distance / REACH;
  if (q >= 1) return 0;
  const a = 1 - q;
  return -20 * KERNEL_SCALE / (REACH * REACH) * a * a * a;
}


// ---------------------------------------------------------------- the solver
// `maze` comes from maze.js. The solver asks it which cells have walls.

function createFluid(maze, maxParticles) {
  // One array per property, so particle i is posX[i], posY[i], velX[i]...
  // This is much faster than an array of objects.
  const array = () => new Float64Array(maxParticles);
  const posX = array(), posY = array();
  const velX = array(), velY = array();
  const accX = array(), accY = array();
  const density = array(), pressure = array();
  const wallPushX = array(), wallPushY = array();
  const id = array();           // a name tag: sorting moves particles around in the arrays
  let count = 0, nextId = 0;


  // ---------- 1. neighbours ----------
  // Comparing every particle with every other would take millions of checks. Instead,
  // divide the world into square bins and only compare particles in touching bins.
  //
  // First sort the particles by bin, row by row like words on a page. Then each bin is
  // one unbroken run of particles, and so is a strip of bins next to each other. That is
  // also very fast, because the computer loves reading memory in order.
  //
  // The search reaches slightly further than needed (SLACK). The list then stays
  // valid until some particle has moved half that slack, which saves many rebuilds.

  const SLACK = SPACING * 0.5;
  const BIN = REACH + SLACK;
  const binCols = Math.ceil(maze.width / BIN) + 2;        // one spare column on each side
  const binRows = Math.ceil(maze.height / BIN) + 2;       // and one spare row
  const binStart = new Int32Array(binCols * binRows + 1); // bin b holds particles binStart[b]
  const binOf = new Int32Array(maxParticles);             // up to, not including, binStart[b + 1]
  const newPlace = new Int32Array(maxParticles);
  const spare = array();
  const listedX = array(), listedY = array();             // positions when the list was made

  const MAX_PAIRS = maxParticles * 30;
  const pairA = new Int32Array(MAX_PAIRS);                // pair k is particles
  const pairB = new Int32Array(MAX_PAIRS);                // pairA[k] and pairB[k]
  const pairDistance = new Float64Array(MAX_PAIRS);       // measured in step 2, reused in step 4
  let pairCount = 0;
  let listIsOld = true;

  function sortIntoBins() {
    // Count how many particles each bin holds, then add up to find where each bin ends.
    binStart.fill(0);
    for (let i = 0; i < count; i++) {
      binOf[i] = (Math.floor(posY[i] / BIN) + 1) * binCols + Math.floor(posX[i] / BIN) + 1;
      binStart[binOf[i]]++;
    }
    for (let b = 1; b < binStart.length; b++) binStart[b] += binStart[b - 1];

    // Fill each bin from its end backwards. Afterwards binStart points at its start.
    for (let i = count - 1; i >= 0; i--) newPlace[i] = --binStart[binOf[i]];
    for (const values of [posX, posY, velX, velY, density, pressure, id]) {
      for (let i = 0; i < count; i++) spare[newPlace[i]] = values[i];
      for (let i = 0; i < count; i++) values[i] = spare[i];
    }
  }

  function findNeighbours() {
    sortIntoBins();
    pairCount = 0;
    for (let row = 1; row < binRows - 1; row++) {
      for (let col = 1; col < binCols - 1; col++) {
        const bin = row * binCols + col, below = bin + binCols;
        for (let i = binStart[bin]; i < binStart[bin + 1]; i++) {
          // Only look onwards: the rest of this bin and the one to the right, then the three
          // bins below. The others have already looked at us, so each pair is found once.
          addPairs(i, i + 1, binStart[bin + 2]);
          addPairs(i, binStart[below - 1], binStart[below + 2]);
        }
      }
    }
    listedX.set(posX);
    listedY.set(posY);
    listIsOld = false;
  }

  function addPairs(i, from, to) {
    const x = posX[i], y = posY[i];
    for (let j = from; j < to; j++) {
      const dx = x - posX[j], dy = y - posY[j];
      if (dx * dx + dy * dy > BIN * BIN || pairCount === MAX_PAIRS) continue;
      // Walls are thinner than REACH. Without this check, water would
      // push on water in the next corridor, straight through the wall.
      if (!maze.canSee(x, y, posX[j], posY[j])) continue;
      pairA[pairCount] = i;
      pairB[pairCount] = j;
      pairCount++;
    }
  }


  // ---------- 2. density ----------
  //     density_i = sum over neighbours j of  MASS * W(distance_ij)
  //
  // A particle next to a wall has no neighbours on that side, so it would look
  // half-empty and get squashed flat. So we pretend the wall is filled with still
  // water and add the part of the kernel that the wall covers.

  function computeDensity() {
    for (let i = 0; i < count; i++) {
      density[i] = MASS * kernel(0);                      // a particle counts itself
      wallPushX[i] = 0;
      wallPushY[i] = 0;
      maze.nearbyWalls(posX[i], posY[i], REACH, (distance, awayX, awayY) => {
        density[i] += WALL_STRENGTH * lookUp(wallCover, distance);
        wallPushX[i] += WALL_STRENGTH * lookUp(wallSlope, distance) * awayX;   // saved for step 4
        wallPushY[i] += WALL_STRENGTH * lookUp(wallSlope, distance) * awayY;
      });
    }

    for (let k = 0; k < pairCount; k++) {
      const i = pairA[k], j = pairB[k];
      const dx = posX[i] - posX[j], dy = posY[i] - posY[j];
      const distance = Math.sqrt(dx * dx + dy * dy);
      pairDistance[k] = distance;
      if (distance >= REACH) continue;
      const amount = MASS * kernel(distance);
      density[i] += amount;                               // the pair works both ways
      density[j] += amount;
    }
  }


  // ---------- 3. pressure ----------
  // The Tait equation links density to pressure:
  //
  //     pressure = stiffness * (density^7 - 1)
  //
  // The 7th power means squeezing water by 1% is easy and by 10% is very hard.
  // Negative pressure would make particles suck together into clumps, so it stops at 0.

  const STIFFNESS = SOUND_SPEED ** 2 / 7;

  function computePressure() {
    for (let i = 0; i < count; i++) {
      pressure[i] = Math.max(0, STIFFNESS * (density[i] ** 7 - 1));
    }
  }


  // ---------- 4. forces ----------
  // `world` describes what the maze is doing:
  //   gravityX, gravityY   which way is down, seen from inside the maze
  //   spin, spinChange     how fast the maze is turning, and how fast that changes
  //   pipeSpeed            how fast water comes down the pipe at most (0 = tap closed)

  function computeForces(world) {
    const { gravityX, gravityY, spin, spinChange } = world;

    for (let i = 0; i < count; i++) {
      // Gravity, and drag from the glass.
      accX[i] = gravityX - GLASS_DRAG * velX[i];
      accY[i] = gravityY - GLASS_DRAG * velY[i];

      // We simulate from inside the turning maze, so we feel what you feel in a
      // turning car: flung outward (centrifugal), pushed sideways while moving
      // (Coriolis), and left behind when the turn starts (Euler).
      const fromCentreX = posX[i] - maze.width / 2, fromCentreY = posY[i] - maze.height / 2;
      accX[i] += spin * spin * fromCentreX + 2 * spin * velY[i] + spinChange * fromCentreY;
      accY[i] += spin * spin * fromCentreY - 2 * spin * velX[i] - spinChange * fromCentreX;

      // Walls push back. This must be exactly p / density^2: the force that matches how
      // step 2 counted the wall. Squeezing water against a wall stores energy, and letting
      // go returns the same amount. With any other formula the two don't match, the water
      // gains a little energy each time it bounces, and still puddles shake forever.
      const push = pressure[i] / density[i] ** 2;
      accX[i] -= push * wallPushX[i];
      accY[i] -= push * wallPushY[i];
    }

    for (let k = 0; k < pairCount; k++) {
      const i = pairA[k], j = pairB[k];
      const distance = pairDistance[k];
      if (distance >= REACH) continue;
      const dx = posX[i] - posX[j], dy = posY[i] - posY[j];

      // Pressure: pushes from crowded places to empty ones.
      //     -MASS * (p_i / density_i^2 + p_j / density_j^2) * gradient of W
      const pressureTerm = pressure[i] / (density[i] * density[i]) + pressure[j] / (density[j] * density[j]);

      // Viscosity (Monaghan): resists particles approaching or parting.
      // `closing` is negative when the two are getting closer.
      const closing = (velX[i] - velX[j]) * dx + (velY[i] - velY[j]) * dy;
      const averageDensity = (density[i] + density[j]) / 2;
      const viscosityTerm = -VISCOSITY * SOUND_SPEED * (REACH / 2) * closing
        / ((distance * distance + 0.0025 * REACH * REACH) * averageDensity);

      const force = -MASS * (pressureTerm + viscosityTerm) * kernelGradient(distance);

      // Equal and opposite (Newton's third law), so momentum is never invented.
      accX[i] += force * dx;  accY[i] += force * dy;
      accX[j] -= force * dx;  accY[j] -= force * dy;
    }
  }


  // ---------- 5. movement ----------
  // Velocity first, then position using the NEW velocity. This small ordering
  // trick (symplectic Euler) keeps the energy from slowly growing.

  // A drop that simply stopped at a wall would slide down it as if glued on, so it
  // bounces off a little. Slow contact just stops, so resting water stays at rest.
  function bounce(speed) {
    return Math.abs(speed) > 40 ? -BOUNCE * speed : 0;
  }

  function moveParticles() {
    // Backwards, because removing a particle moves the last one into its place.
    for (let i = count - 1; i >= 0; i--) {
      velX[i] += accX[i] * TIME_STEP;
      velY[i] += accY[i] * TIME_STEP;

      // Water in the pipe is a piston: it ignores every force and moves at one speed,
      // pushing whatever is in front of it. Nothing can hold it back or flow up into it.
      if (maze.inPipe(posX[i], posY[i])) {
        velX[i] = 0;
        velY[i] = flowSpeed;
      }

      const speed = Math.sqrt(velX[i] * velX[i] + velY[i] * velY[i]);
      if (speed > MAX_SPEED) {
        velX[i] *= MAX_SPEED / speed;
        velY[i] *= MAX_SPEED / speed;
      }

      // Pressure normally keeps water off the walls; this catches fast drops.
      // One axis at a time, so a blocked particle can still slide along the wall.
      const wantedX = posX[i] + velX[i] * TIME_STEP;
      const newX = maze.stopAtWallX(posX[i], posY[i], wantedX);
      if (newX !== wantedX) velX[i] = bounce(velX[i]);

      const wantedY = posY[i] + velY[i] * TIME_STEP;
      const newY = maze.stopAtWallY(newX, posY[i], wantedY);
      if (newY !== wantedY) velY[i] = bounce(velY[i]);

      if (newX <= 0 || newY <= 0 || newX >= maze.width || newY >= maze.height) {
        removeParticle(i);                                // spilled out of the world
        continue;
      }
      posX[i] = newX;
      posY[i] = newY;

      const movedX = newX - listedX[i], movedY = newY - listedY[i];
      if (movedX * movedX + movedY * movedY > (SLACK / 2) ** 2) listIsOld = true;
    }
  }


  // ---------- the pipe ----------
  // An endless source: each time the water in the pipe has moved down by one SPACING,
  // a new row fits in behind it at the top.

  const ROW = [-1.5, -0.5, 0.5, 1.5].map(place => place * SPACING * 1.08);
  let movedInPipe = 0, pipePressure = 0, flowSpeed = 0;

  // Pushing water through a long, winding maze takes a lot of pressure, and enough of it
  // would visibly squash the water. So the harder it is to push, the slower the pipe goes.
  // Dividing can make the speed small but never zero: the water always flows.
  const EASE_OFF = 150000;      // the pressure at which the pipe runs at half speed

  function feedPipe(world) {
    let sum = 0, found = 0;
    for (let i = 0; i < count; i++) {
      if (maze.inPipe(posX[i], posY[i])) { sum += pressure[i]; found++; }
    }
    const measured = found ? sum / found : 0;
    pipePressure += (measured - pipePressure) * 0.01;     // smooth out the flicker
    flowSpeed = world.pipeSpeed / (1 + pipePressure / EASE_OFF);

    movedInPipe += flowSpeed * TIME_STEP;
    if (movedInPipe < SPACING) return;
    movedInPipe -= SPACING;
    for (const offset of ROW) {
      placeParticle(maze.pipeX + offset, maze.pipeTop + SPACING, 0, flowSpeed);
    }
  }


  // ---------- the whole method ----------

  function step(world) {
    feedPipe(world);
    if (listIsOld) findNeighbours();
    computeDensity();
    computePressure();
    computeForces(world);
    moveParticles();
  }


  // ---------- measuring: vorticity ----------
  // How fast is the water spinning at each particle? Imagine a tiny paddle wheel there.
  //
  //     vorticity = d(velY)/dx - d(velX)/dy
  //
  // SPH gets a slope the same way it gets a density, by summing over neighbours, but with
  // the gradient of W and the DIFFERENCE in velocity:
  //
  //     slope of v at i = sum of  MASS / density_j * (v_j - v_i) * gradient of W
  //
  // Positive is clockwise on screen (because y points down). A wheel turning at w radians
  // per second has vorticity 2w. The physics doesn't use this; it is only for looking at.

  const vorticity = array();

  function measureVorticity() {
    if (listIsOld) findNeighbours();
    vorticity.fill(0, 0, count);
    for (let k = 0; k < pairCount; k++) {
      const i = pairA[k], j = pairB[k];
      const dx = posX[i] - posX[j], dy = posY[i] - posY[j];
      const gradient = kernelGradient(Math.sqrt(dx * dx + dy * dy));
      const turn = MASS * gradient * ((velY[j] - velY[i]) * dx - (velX[j] - velX[i]) * dy);
      vorticity[i] += turn / density[j];
      vorticity[j] += turn / density[i];
    }
  }


  // ---------- adding and removing water ----------

  function placeParticle(x, y, vx, vy) {
    if (count === maxParticles) return;
    posX[count] = x;   posY[count] = y;
    velX[count] = vx;  velY[count] = vy;
    density[count] = 1;
    pressure[count] = 0;
    id[count] = nextId++;
    count++;
    listIsOld = true;
  }

  function removeParticle(i) {
    count--;
    for (const a of [posX, posY, velX, velY, density, pressure, id]) a[i] = a[count];
    listIsOld = true;
  }

  function clear() {
    count = 0;
    movedInPipe = pipePressure = 0;
    listIsOld = true;
  }

  return {
    posX, posY, velX, velY, density, pressure, vorticity, id,
    get count() { return count; },
    step, measureVorticity, placeParticle, clear,
  };
}


// ---------------------------------------------------------------- wall tables
// How much of the kernel does a flat wall cover, at a given distance?
// There is no tidy formula, so add it up once in thin strips and look it up later.
//   wallSlope = how quickly the cover changes with distance (negative: further = less)
//   wallCover = the covered share: 0.5 when touching the wall, 0 at REACH

const TABLE_SIZE = 128;
const wallCover = new Float64Array(TABLE_SIZE + 2);
const wallSlope = new Float64Array(TABLE_SIZE + 2);

for (let i = TABLE_SIZE - 1; i >= 0; i--) {
  const distance = i / TABLE_SIZE * REACH;
  const strip = REACH / 400;
  let sum = 0;
  for (let along = strip / 2; along < REACH; along += strip) {
    sum += 2 * kernel(Math.hypot(distance, along)) * strip;
  }
  wallSlope[i] = -sum;
  wallCover[i] = wallCover[i + 1] + (sum - wallSlope[i + 1]) / 2 * (REACH / TABLE_SIZE);
}

function lookUp(table, distance) {
  const place = Math.max(0, distance) / REACH * TABLE_SIZE;
  const i = Math.floor(place);
  if (i >= TABLE_SIZE) return 0;
  return table[i] + (table[i + 1] - table[i]) * (place - i);
}
