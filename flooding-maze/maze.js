// The maze: a grid of cells, each remembering which of its four sides have walls.
// A margin of open cells surrounds it, so water can spill out and fall away.
// The second half of the file answers the questions the water solver asks.

const LEFT = 1,
  RIGHT = 2,
  TOP = 4,
  BOTTOM = 8; // one bit each, so a cell is one number

const CELL_SIZE = 30;
const WALL_THICKNESS = 3;
const MAZE_CELLS = 16;
const MARGIN_CELLS = 8;

function createMaze() {
  const size = MAZE_CELLS + MARGIN_CELLS * 2;
  const first = MARGIN_CELLS,
    last = MARGIN_CELLS + MAZE_CELLS - 1;
  const walls = new Uint8Array(size * size);

  const inMaze = (col, row) => col >= first && col <= last && row >= first && row <= last;
  const hasWall = (col, row, side) =>
    col >= 0 && row >= 0 && col < size && row < size && (walls[row * size + col] & side) !== 0;

  // ---------- building ----------

  const DIRECTIONS = [
    { dx: -1, dy: 0, side: LEFT, opposite: RIGHT },
    { dx: 1, dy: 0, side: RIGHT, opposite: LEFT },
    { dx: 0, dy: -1, side: TOP, opposite: BOTTOM },
    { dx: 0, dy: 1, side: BOTTOM, opposite: TOP },
  ];

  // A wall belongs to the cells on both sides of it.
  function setWall(col, row, { dx, dy, side, opposite }, present) {
    const here = row * size + col,
      there = (row + dy) * size + col + dx;
    if (present) {
      walls[here] |= side;
      walls[there] |= opposite;
    } else {
      walls[here] &= ~side;
      walls[there] &= ~opposite;
    }
  }

  // Depth-first search: wander to unvisited cells, knocking walls down on the way,
  // and back up at dead ends. Every cell ends up reachable.
  function generate() {
    walls.fill(0);
    for (let row = first; row <= last; row++) {
      for (let col = first; col <= last; col++) {
        for (const d of DIRECTIONS) setWall(col, row, d, true);
      }
    }

    const visited = new Set([first * size + first]);
    const path = [[first, first]];
    while (path.length) {
      const [col, row] = path[path.length - 1];
      const options = DIRECTIONS.filter(
        ({ dx, dy }) => inMaze(col + dx, row + dy) && !visited.has((row + dy) * size + col + dx),
      );
      if (!options.length) {
        path.pop();
        continue;
      }
      const d = options[Math.floor(Math.random() * options.length)];
      setWall(col, row, d, false);
      visited.add((row + d.dy) * size + col + d.dx);
      path.push([col + d.dx, row + d.dy]);
    }

    const [left, right, up, down] = DIRECTIONS;
    setWall(last, first, up, false); // way out: a gap in the top right

    // Way in: a pipe on the top left, one cell tall. Closed on top, open to the maze below.
    for (const d of [left, right, up]) setWall(first, first - 1, d, true);
    setWall(first, first - 1, down, false);
  }

  // ---------- questions from the solver ----------

  const cellOf = v => Math.floor(v / CELL_SIZE);

  // Can water at A feel water at B? Only used for points less than a cell apart.
  function canSee(ax, ay, bx, by) {
    const colA = cellOf(ax),
      rowA = cellOf(ay),
      colB = cellOf(bx),
      rowB = cellOf(by);
    if (colA === colB && rowA === rowB) return true;

    const sideways = colB > colA ? RIGHT : LEFT;
    const upDown = rowB > rowA ? BOTTOM : TOP;
    if (rowA === rowB) return !hasWall(colA, rowA, sideways);
    if (colA === colB) return !hasWall(colA, rowA, upDown);

    // Diagonal cells: is there a way around the corner, either way?
    return (
      (!hasWall(colA, rowA, sideways) && !hasWall(colB, rowA, upDown)) ||
      (!hasWall(colA, rowA, upDown) && !hasWall(colA, rowB, sideways))
    );
  }

  const inPipe = (x, y) => cellOf(x) === first && cellOf(y) === first - 1;

  // Calls visit(distance, awayX, awayY) for each wall within reach. (awayX, awayY) is
  // an arrow of length 1 pointing from the wall to the particle.
  //
  // The bare end of a wall counts exactly as much as its flat side. That matters: if it
  // counted less, pressure would jump as a particle drifts past the end, every jump
  // would add a little energy, and the water would never come to rest.
  function nearbyWalls(x, y, reach, visit) {
    const col = cellOf(x),
      row = cellOf(y);
    const left = x - col * CELL_SIZE,
      right = CELL_SIZE - left;
    const top = y - row * CELL_SIZE,
      bottom = CELL_SIZE - top;
    const limit = reach + WALL_THICKNESS / 2;

    const sideX = left < right ? LEFT : RIGHT,
      dx = Math.min(left, right);
    const sideY = top < bottom ? TOP : BOTTOM,
      dy = Math.min(top, bottom);
    const awayX = sideX === LEFT ? 1 : -1,
      awayY = sideY === TOP ? 1 : -1;
    const wallX = hasWall(col, row, sideX),
      wallY = hasWall(col, row, sideY);

    // Only the nearer wall of each opposite pair can be in reach.
    if (wallX && dx < limit) visit(dx - WALL_THICKNESS / 2, awayX, 0);
    if (wallY && dy < limit) visit(dy - WALL_THICKNESS / 2, 0, awayY);

    // Both sides open: a neighbour's wall may still end at this corner.
    if (!wallX && !wallY && dx < limit && dy < limit) {
      const corner = hasWall(col - awayX, row, sideY) || hasWall(col, row - awayY, sideX);
      const distance = Math.sqrt(dx * dx + dy * dy);
      if (corner && distance > 0.001 && distance < limit) {
        visit(distance - WALL_THICKNESS / 2, (awayX * dx) / distance, (awayY * dy) / distance);
      }
    }
  }

  // Where does a particle end up if it tries to move to `wanted`?
  const CLEARANCE = WALL_THICKNESS / 2 + 1;

  function stopAtWallX(x, y, wanted) {
    const col = cellOf(x),
      row = cellOf(y);
    const min = col * CELL_SIZE + CLEARANCE,
      max = (col + 1) * CELL_SIZE - CLEARANCE;
    if (wanted < min && hasWall(col, row, LEFT)) return min;
    if (wanted > max && hasWall(col, row, RIGHT)) return max;
    return wanted;
  }

  function stopAtWallY(x, y, wanted) {
    const col = cellOf(x),
      row = cellOf(y);
    const min = row * CELL_SIZE + CLEARANCE,
      max = (row + 1) * CELL_SIZE - CLEARANCE;
    if (wanted < min && hasWall(col, row, TOP)) return min;
    if (wanted > max && hasWall(col, row, BOTTOM)) return max;
    return wanted;
  }

  generate();

  return {
    size,
    walls,
    hasWall,
    generate,
    width: size * CELL_SIZE,
    height: size * CELL_SIZE,
    pipeX: (first + 0.5) * CELL_SIZE,
    pipeTop: (first - 1) * CELL_SIZE,
    inPipe,
    canSee,
    nearbyWalls,
    stopAtWallX,
    stopAtWallY,
  };
}
