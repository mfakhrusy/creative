// Drawing. None of this affects the physics.
//
// Water is drawn in two passes on the graphics card:
//   1. Every particle adds a soft blob to an off-screen image. Where blobs overlap,
//      they add up. Red holds the amount of water, green the amount x value (speed or
//      pressure), blue the amount x how close the particle is to the open surface.
//   2. Wherever the amount passes a threshold, that pixel is water. Separate blobs
//      melt into one smooth surface.
// The walls are ordinary 2D canvas lines on top.

const BLOB_RADIUS = SPACING * 1.7;
const FULL_SPIN = 12; // vorticity (per second) that gets the strongest colour
const VIEWS = { water: 0, particles: 1, speed: 2, pressure: 3, vortex: 4 };

const BLOB_VERTEX = `#version 300 es
layout(location = 0) in vec2 corner;
layout(location = 1) in vec4 particle;      // x, y, value, walls of its cell
layout(location = 2) in float openness;
uniform vec2 centre, pan, screen;
uniform float angle, zoom, radius, cellSize;
out vec2 offset, inCell;
out float value, open;
flat out int walls;
void main() {
  offset = corner;
  value = particle.z;
  open = openness;
  walls = int(particle.w);
  vec2 p = particle.xy + corner * radius;
  inCell = p - floor(particle.xy / cellSize) * cellSize;
  p -= centre;
  float c = cos(angle), s = sin(angle);
  p = vec2(p.x * c - p.y * s, p.x * s + p.y * c) * zoom + pan;
  gl_Position = vec4(p / screen * 2.0 - 1.0, 0, 1);
  gl_Position.y *= -1.0;
}`;

const BLOB_FRAGMENT = `#version 300 es
precision highp float;
in vec2 offset, inCell;
in float value, open;
flat in int walls;
uniform float cellSize, radius, wallHalf;
uniform bool dots;
out vec4 colour;

vec3 heat(float t) {
  vec3 c = mix(vec3(0.10, 0.22, 0.55), vec3(0.10, 0.62, 0.75), smoothstep(0.0, 0.35, t));
  c = mix(c, vec3(0.98, 0.83, 0.30), smoothstep(0.3, 0.65, t));
  return mix(c, vec3(0.93, 0.27, 0.20), smoothstep(0.65, 1.0, t));
}

float blob(vec2 away) {
  return 0.31 * pow(max(0.0, 1.0 - dot(away, away) / (radius * radius)), 3.0);
}

void main() {
  float d = dot(offset, offset);
  if (d > 1.0) discard;
  if (dots) {
    float edge = fwidth(d);
    colour = vec4(heat(value), 1) * (1.0 - smoothstep(1.0 - 2.0 * edge, 1.0, d));
    return;
  }
  // Cut the blob off at walls (1 left, 2 right, 4 top, 8 bottom), or water
  // would show through into the next corridor.
  if (inCell.x < 0.0 && (walls & 1) != 0) discard;
  if (inCell.x > cellSize && (walls & 2) != 0) discard;
  if (inCell.y < 0.0 && (walls & 4) != 0) discard;
  if (inCell.y > cellSize && (walls & 8) != 0) discard;

  // Reflect the blob in nearby walls, so the water reaches right up to them. Loose drops
  // are not reflected: they would look twice as big and smeared onto the wall.
  vec2 p = inCell - offset * radius;        // the particle's own place in its cell
  float amount = blob(inCell - p);
  // Where the mirror image is, for the nearer wall of each pair (if there is one).
  bool onLeft = p.x < cellSize / 2.0, onTop = p.y < cellSize / 2.0;
  bool wallX = (walls & (onLeft ? 1 : 2)) != 0, wallY = (walls & (onTop ? 4 : 8)) != 0;
  float imageX = 2.0 * (onLeft ? wallHalf : cellSize - wallHalf) - p.x;
  float imageY = 2.0 * (onTop ? wallHalf : cellSize - wallHalf) - p.y;
  float mirrored = 0.0;
  if (wallX) mirrored += blob(inCell - vec2(imageX, p.y));
  if (wallY) mirrored += blob(inCell - vec2(p.x, imageY));
  if (wallX && wallY) mirrored += blob(inCell - vec2(imageX, imageY));    // fills the corner
  amount += mirrored * (1.0 - open);
  colour = vec4(amount, amount * value, amount * open, 0);
}`;

const SURFACE_VERTEX = `#version 300 es
layout(location = 0) in vec2 corner;
out vec2 uv;
void main() { uv = corner * 0.5 + 0.5; gl_Position = vec4(corner, 0, 1); }`;

const SURFACE_FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D field;
uniform int view;
out vec4 colour;

vec3 heat(float t) {
  vec3 c = mix(vec3(0.10, 0.22, 0.55), vec3(0.10, 0.62, 0.75), smoothstep(0.0, 0.35, t));
  c = mix(c, vec3(0.98, 0.83, 0.30), smoothstep(0.3, 0.65, t));
  return mix(c, vec3(0.93, 0.27, 0.20), smoothstep(0.65, 1.0, t));
}

void main() {
  vec3 f = texture(field, uv).rgb;
  float value = f.g / max(f.r, 0.004);
  float edge = max(fwidth(f.r), 0.01);
  float water = smoothstep(0.2 - edge, 0.2 + edge, f.r);

  vec3 c;
  if (view == 0) {
    // Light where the water thins out (the surface) and in loose spray.
    float rim = smoothstep(0.5, 0.25, f.r);
    float spray = smoothstep(0.35, 0.9, f.b / max(f.r, 0.004)) * smoothstep(0.75, 0.3, f.r);
    float surface = max(rim, spray);
    c = mix(vec3(0.09, 0.42, 0.78), vec3(0.28, 0.66, 0.95), smoothstep(0.1, 0.7, value));
    c = mix(c, vec3(0.80, 0.94, 1.0), surface * 0.8);
  } else if (view == 4) {
    // 0.5 is no spin. Orange spins clockwise, blue the other way.
    float spin = value * 2.0 - 1.0;
    vec3 side = spin > 0.0 ? vec3(1.0, 0.56, 0.16) : vec3(0.22, 0.72, 1.0);
    c = mix(vec3(0.13, 0.17, 0.25), side, smoothstep(0.04, 0.8, abs(spin)));
  } else {
    c = heat(value);
  }
  colour = vec4(c, 1) * water;
}`;

function createRenderer(waterCanvas, wallCanvas, maze, maxParticles) {
  const gl = waterCanvas.getContext('webgl2', { antialias: false });
  if (!gl) return null;
  const ctx = wallCanvas.getContext('2d');

  function program(vertex, fragment) {
    const p = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(p, shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    }
    gl.linkProgram(p);
    const uniforms = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const { name } = gl.getActiveUniform(p, i);
      uniforms[name] = gl.getUniformLocation(p, name);
    }
    return { p, uniforms };
  }
  const blobs = program(BLOB_VERTEX, BLOB_FRAGMENT);
  const surface = program(SURFACE_VERTEX, SURFACE_FRAGMENT);

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const data = new Float32Array(maxParticles * 5);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 20, 0);
  gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 20, 16);
  gl.vertexAttribDivisor(1, 1);
  gl.vertexAttribDivisor(2, 1);

  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  for (const [k, v] of [
    [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
    [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
  ])
    gl.texParameteri(gl.TEXTURE_2D, k, v);
  const fieldBuffer = gl.createFramebuffer();
  gl.enable(gl.BLEND);

  let width = 0,
    height = 0,
    pixelRatio = 1,
    fieldWidth = 0,
    fieldHeight = 0;

  function resize() {
    width = innerWidth;
    height = innerHeight;
    pixelRatio = Math.min(2, devicePixelRatio || 1);
    for (const c of [waterCanvas, wallCanvas]) {
      c.width = Math.round(width * pixelRatio);
      c.height = Math.round(height * pixelRatio);
    }
    // Blobs are soft, so the off-screen image can be coarser than the screen.
    fieldWidth = Math.round(width * Math.min(pixelRatio, 1.25));
    fieldHeight = Math.round(height * Math.min(pixelRatio, 1.25));
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, fieldWidth, fieldHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fieldBuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  }

  // camera = { angle, zoom, panX, panY }, with pan measured from the top left of the screen
  function draw(fluid, camera, view) {
    if (view === 'vortex') fluid.measureVorticity();
    const n = fluid.count;
    for (let i = 0; i < n; i++) {
      const x = fluid.posX[i],
        y = fluid.posY[i];
      let value = Math.sqrt(fluid.velX[i] ** 2 + fluid.velY[i] ** 2) / 320;
      if (view === 'pressure') value = fluid.pressure[i] / 260000;
      if (view === 'vortex') value = 0.5 + fluid.vorticity[i] / 2 / FULL_SPIN;
      data[i * 5] = x;
      data[i * 5 + 1] = y;
      data[i * 5 + 2] = Math.max(0, Math.min(1, value));
      data[i * 5 + 3] = maze.walls[Math.floor(y / CELL_SIZE) * maze.size + Math.floor(x / CELL_SIZE)];
      // Surface particles have neighbours on one side only, so their density is low.
      data[i * 5 + 4] = Math.max(0, Math.min(1, (0.98 - fluid.density[i]) / 0.2));
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, n * 5);

    const dots = view === 'particles';
    gl.clearColor(0, 0, 0, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dots ? null : fieldBuffer);
    if (dots) gl.viewport(0, 0, waterCanvas.width, waterCanvas.height);
    else gl.viewport(0, 0, fieldWidth, fieldHeight);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.blendFunc(gl.ONE, dots ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE);
    gl.useProgram(blobs.p);
    const u = blobs.uniforms;
    gl.uniform2f(u.centre, maze.width / 2, maze.height / 2);
    gl.uniform2f(u.pan, camera.panX, camera.panY);
    gl.uniform2f(u.screen, width, height);
    gl.uniform1f(u.angle, camera.angle);
    gl.uniform1f(u.zoom, camera.zoom);
    gl.uniform1f(u.radius, dots ? SPACING * 0.42 : BLOB_RADIUS);
    gl.uniform1f(u.cellSize, CELL_SIZE);
    gl.uniform1f(u.wallHalf, WALL_THICKNESS / 2);
    gl.uniform1i(u.dots, dots ? 1 : 0);
    gl.enableVertexAttribArray(1);
    gl.enableVertexAttribArray(2);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
    gl.disableVertexAttribArray(1);
    gl.disableVertexAttribArray(2);

    if (!dots) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, waterCanvas.width, waterCanvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(surface.p);
      gl.uniform1i(surface.uniforms.view, VIEWS[view]);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    drawWalls(camera);
  }

  function drawWalls(camera) {
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.translate(camera.panX, camera.panY);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.rotate(camera.angle);
    ctx.translate(-maze.width / 2, -maze.height / 2);
    ctx.strokeStyle = '#e8edf3';
    ctx.lineWidth = WALL_THICKNESS;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let row = 0; row < maze.size; row++) {
      for (let col = 0; col < maze.size; col++) {
        const x = col * CELL_SIZE,
          y = row * CELL_SIZE;
        if (maze.hasWall(col, row, LEFT)) {
          ctx.moveTo(x, y);
          ctx.lineTo(x, y + CELL_SIZE);
        }
        if (maze.hasWall(col, row, TOP)) {
          ctx.moveTo(x, y);
          ctx.lineTo(x + CELL_SIZE, y);
        }
      }
    }
    ctx.stroke();
  }

  return { resize, draw };
}
