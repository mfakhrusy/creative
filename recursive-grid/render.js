// Draws the squares as 3D blocks seen from above, with shadows.
//
// Each frame is drawn twice. First from the light, keeping only how high the
// highest thing is in each spot: the shadow map. Then from the camera, where
// any point lower than what the light hit in that spot is in shadow.
//
// Things in the middle move so slowly that you would see their edges and shadows
// step from pixel to pixel. To hide that, every frame is drawn a fraction of a
// pixel off, and blended with the frames before it.

const NUMBERS_PER_BLOCK = 12; // x, y, size, height | hue, saturation, lightness, lift | four edges
const SHADOW_MAP_SIZE = 2048;
const SHADOW_SPANS = [1.6, 0.36]; // one map for everything, and a finer one for the tiny squares in the middle
const NEW_FRAME = 0.1; // how much of the picture is the newest frame; the rest is older ones

// How far along the way from a light (or the eye) to the ground something is,
// from -0.9 to 0.9. `w` is 1 on the ground and gets smaller higher up.
const DEPTH = `
float depthAt(float w, float height) {
  float nearest = 1.0 - highest / height;
  float a = -1.8 / (1.0 / nearest - 1.0);
  return 0.9 - a + a / w;
}
`;

// Shared by both passes. `corner` is a corner of a block going from 0 to 1.
const BLOCK = `#version 300 es
precision highp float;
layout(location = 0) in vec3 corner;
layout(location = 1) in vec3 side;      // which way this face points
layout(location = 2) in vec4 block;     // x, y, size, height
layout(location = 3) in vec4 color;     // hue, saturation, lightness, lift
layout(location = 4) in vec4 edges;     // left, top, right, bottom
uniform vec2 lampOnGrid;                // the spot right under the lamp
uniform float lampHeight, highest, reach;
${DEPTH}
vec3 blockPoint() {
  // A hair too big, so there are never gaps between neighbours.
  return vec3(block.xy + corner.xy * block.z + (corner.xy - 0.5) * 0.5, corner.z * block.w);
}
// Where a point lands in the shadow map: slide it along the light to the ground.
// Where a point lands in the shadow map: follow the ray from the lamp through the
// point, down to the ground. Divide the first two by the third to get the spot.
// The map is turned compared to the grid. If they lined up, the whole edge of a
// shadow would hop to the next row of the map at once.
vec3 toShadowMap(vec3 p) {
  float w = 1.0 - p.z / lampHeight;
  vec2 ground = mat2(0.88, 0.475, -0.475, 0.88) * (p.xy - lampOnGrid * p.z / lampHeight);
  return vec3(ground / reach, w);
}
`;

const SHADOW_VERTEX =
  BLOCK +
  `
uniform float span;
uniform vec2 shadowOffset;
void main() {
  vec3 p = toShadowMap(blockPoint());
  gl_Position = vec4(p.xy / span + shadowOffset * p.z, depthAt(p.z, lampHeight) * p.z, p.z);
}`;

const SHADOW_FRAGMENT = `#version 300 es
precision highp float;
void main() {}`;

const VERTEX =
  BLOCK +
  `
uniform vec2 halfScreen, turn, eye, offset;     // turn: cos and sin of the grid's angle
uniform float eyeHeight;
out vec2 inSquare, onScreen;
out vec3 inShadowMap, place;
out float up, belowTop;
flat out vec4 vColor, vEdges;
flat out vec3 vSide;
flat out float vSize;

void main() {
  vec3 p = blockPoint();
  vec2 q = vec2(p.x * turn.x - p.y * turn.y, p.x * turn.y + p.y * turn.x);

  // Perspective. The ground stays put, and the higher a point is, the more it
  // moves away from the spot right under the eye. That is the parallax.
  float w = 1.0 - p.z / eyeHeight;
  gl_Position = vec4((q - eye * p.z / eyeHeight) / halfScreen * vec2(1, -1), depthAt(w, eyeHeight) * w, w);

  inSquare = corner.xy * block.z;
  onScreen = gl_Position.xy / w * halfScreen;
  gl_Position.xy += offset * w;
  place = vec3(q, p.z);
  // Walls look up a point slightly in front of them, or they would shade themselves.
  inShadowMap = toShadowMap(p + vec3(side.xy * 1.5, 0));
  up = corner.z;
  belowTop = (1.0 - corner.z) * block.w;
  vColor = color;
  vEdges = edges;
  vSide = vec3(side.x * turn.x - side.y * turn.y, side.x * turn.y + side.y * turn.x, side.z);
  vSize = block.z;
}`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
uniform sampler2DShadow wideMap, fineMap;
uniform vec2 spans, shadowOffset, nudge;
uniform float reach, highest, lampHeight;
uniform vec3 lamp, viewer;              // where they are: x, y, height
in vec2 inSquare, onScreen;
in vec3 inShadowMap, place;
in float up, belowTop;
flat in vec4 vColor, vEdges;
flat in vec3 vSide;
flat in float vSize;
out vec4 result;
${DEPTH}
const vec3 LAMP_COLOR = vec3(1.0, 0.87, 0.63);
const vec3 DIM_COLOR = vec3(0.20, 0.29, 0.34);   // what little light there is in the shadows

vec3 hsl(float h, float s, float l) {
  vec3 k = mod(vec3(0, 8, 4) + h / 30.0, 12.0);
  return l - s * min(l, 1.0 - l) * clamp(min(k - 3.0, 9.0 - k), -1.0, 1.0);
}

// How much of the lamp can be seen from here, from 0 to 1. Averages a patch of
// the map, so that shadows have soft edges. The patch is smaller in the middle,
// like everything, but its steps are never smaller than a pixel of the map: that
// would make the edges crawl as the grid moves.
float readMap(sampler2DShadow map, float span, vec2 ground, float middle) {
  vec2 spot = (ground / span + shadowOffset) * 0.5 + 0.5;
  float stepSize = max(mix(0.25, 3.5, middle) / (reach * span * 2.0), 1.0 / float(textureSize(map, 0).x));
  float depth = depthAt(inShadowMap.z - 0.6 * mix(0.35, 1.0, span / spans.x) / lampHeight, lampHeight) * 0.5 + 0.5;
  float sum = 0.0;
  // 3 by 3 points, in a slightly different place each frame. Blending the frames
  // fills in the gaps between them.
  for (int y = 0; y < 3; y++) for (int x = 0; x < 3; x++) {
    sum += texture(map, vec3(spot + (vec2(x, y) - 1.0 + nudge) * stepSize * 1.5, depth));
  }
  return sum / 9.0;
}
float lampSeen(float middle) {
  vec2 ground = inShadowMap.xy / inShadowMap.z;
  // Fade from one map to the other, so there is no visible border.
  float wide = smoothstep(0.7, 0.95, max(abs(ground.x), abs(ground.y)) / spans.y);
  float seen = 0.0;
  if (wide > 0.0) seen += wide * readMap(wideMap, spans.x, ground, middle);
  if (wide < 1.0) seen += (1.0 - wide) * readMap(fineMap, spans.y, ground, middle);
  return seen;
}

void main() {
  float middle = clamp(length(onScreen) / reach, 0.0, 1.0);   // 0 in the middle, 1 in the corners
  vec3 paint = hsl(vColor.x, vColor.y / 100.0, vColor.z / 100.0);
  vec3 color;

  // The lamp is weaker further away, and where its light only grazes a surface.
  vec3 toLamp = lamp - place;
  float distance2 = dot(toLamp, toLamp) / (lamp.z * lamp.z);
  toLamp = normalize(toLamp);
  float strength = 4.0 / (1.0 + distance2);
  float topLight = strength * toLamp.z;

  if (vSide.z > 0.5) {
    // The top. Lower floors are dimmer.
    float lit = lampSeen(middle);
    vec3 light = DIM_COLOR + LAMP_COLOR * topLight * lit;
    color = paint * mix(0.8, 1.2, vColor.w) * light;

    // A soft sheen where the surface mirrors the lamp towards the viewer.
    vec3 between = normalize(toLamp + normalize(viewer - place));
    color += LAMP_COLOR * lit * (0.05 + paint * 0.5) * pow(between.z, 40.0);

    // Glowing lines along the edges. Each square draws its own half of them.
    vec4 away = max(vec4(inSquare, vSize - inSquare), 0.0);
    vec4 visible = floor(vEdges) / 4095.0, thickness = fract(vEdges) * 4.0;
    // Thin bright lines easily flicker from pixel to pixel as they move. So they
    // are never narrower than the screen can show (just fainter), and they sit a
    // little inside the block's edge instead of right on it.
    float pixel = length(fwidth(inSquare)) * 0.7071;
    vec4 halfWidth = thickness * 0.5, wide = max(halfWidth, vec4(pixel * 1.3));
    vec4 off = (away - pixel * 2.0) / wide;
    vec4 line = exp(-off * off) * min(vec4(1.0), halfWidth / wide + 0.25);
    vec4 glow = 0.16 * exp(-away / (thickness * 2.2 + 0.01));
    vec4 amount = visible * max(line, glow);
    float most = max(max(amount.x, amount.y), max(amount.z, amount.w));
    float thickest = max(max(thickness.x, thickness.y), max(thickness.z, thickness.w));
    color = mix(color, hsl(mix(172.0, 140.0, thickest / 2.2), 0.75, 0.68) * (0.45 + 0.6 * min(topLight, 1.3) * lit), most);
  } else {
    // A wall: lit if it faces the lamp, and darker further down. It starts out as
    // bright as the top, so a floor that has only just begun to rise doesn't get
    // a dark outline.
    float facing = max(0.0, dot(vSide, toLamp));
    float lit = facing > 0.0 ? lampSeen(middle) : 0.0;
    vec3 light = (DIM_COLOR + LAMP_COLOR * strength * facing * lit) * mix(0.45, 1.0, up);
    vec3 asTop = DIM_COLOR + LAMP_COLOR * topLight;
    color = paint * mix(0.8, 1.2, vColor.w) * mix(asTop, light, smoothstep(0.5, 5.0, belowTop));
  }

  color *= 1.0 - 0.3 * smoothstep(0.35, 1.0, middle);         // darker towards the corners
  result = vec4(1.0 - exp(-1.25 * color), 1.0);               // bright colours level off instead of going flat
}`;

const WHOLE_SCREEN = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3 : -1, gl_VertexID == 2 ? 3 : -1, 0, 1); }`;

// Blends the new frame into the older ones. Those are first turned and scaled by
// as much as the grid has turned and grown since, so that they line up.
const BLEND = `#version 300 es
precision highp float;
uniform sampler2D newFrame, oldFrames;
uniform vec2 halfScreen, sinceThen;     // sinceThen: cos and sin of the turn, times the scale
uniform float amount;
out vec4 result;

// Reads between pixels with a sharper curve than the usual one (Catmull-Rom).
// Otherwise the picture would get blurrier each time it is read.
vec3 sharpRead(vec2 uv) {
  vec2 size = vec2(textureSize(oldFrames, 0)), p = uv * size, c = floor(p - 0.5) + 0.5, f = p - c;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w[3] = vec2[3](w0, w1 + w2, w3);
  vec2 at[3] = vec2[3]((c - 1.0) / size, (c + w2 / (w1 + w2)) / size, (c + 2.0) / size);
  vec3 sum = vec3(0);
  for (int y = 0; y < 3; y++) for (int x = 0; x < 3; x++) {
    sum += texture(oldFrames, vec2(at[x].x, at[y].y)).rgb * w[x].x * w[y].y;
  }
  return clamp(sum, 0.0, 1.0);
}

void main() {
  vec2 uv = gl_FragCoord.xy / vec2(textureSize(newFrame, 0));
  vec3 now = texelFetch(newFrame, ivec2(gl_FragCoord.xy), 0).rgb;
  vec2 p = (uv * 2.0 - 1.0) * halfScreen * vec2(1, -1);
  vec2 before = vec2(p.x * sinceThen.x - p.y * sinceThen.y, p.x * sinceThen.y + p.y * sinceThen.x);
  vec2 oldUv = before / halfScreen * vec2(1, -1) * 0.5 + 0.5;
  bool known = oldUv == clamp(oldUv, 0.0, 1.0);
  result = vec4(known && amount < 1.0 ? mix(sharpRead(oldUv), now, amount) : now, 1);
}`;

// Blending softens the picture a little. This brings the detail back: push each
// pixel away from the average of its neighbours, but never beyond the brightest
// or darkest of them, so edges don't get halos.
const SHARPEN = `#version 300 es
precision highp float;
uniform sampler2D picture;
out vec4 result;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy), most = textureSize(picture, 0) - 1;
  vec3 c = texelFetch(picture, at, 0).rgb, sum = vec3(0), low = c, high = c;
  for (int k = 0; k < 4; k++) {
    ivec2 next = at + ivec2(k == 0 ? 1 : k == 1 ? -1 : 0, k == 2 ? 1 : k == 3 ? -1 : 0);
    vec3 n = texelFetch(picture, clamp(next, ivec2(0), most), 0).rgb;
    sum += n; low = min(low, n); high = max(high, n);
  }
  result = vec4(clamp(c + (c - sum / 4.0) * 0.9, low, high), 1);
}`;

function createRenderer(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false });
  if (!gl) return null;

  function program(vertex, fragment) {
    const p = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(p, shader);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const places = {};
    for (let k = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) - 1; k >= 0; k--) {
      const { name } = gl.getActiveUniform(p, k);
      places[name] = gl.getUniformLocation(p, name);
    }
    return { use: () => gl.useProgram(p), at: name => places[name] };
  }

  const shadowPass = program(SHADOW_VERTEX, SHADOW_FRAGMENT);
  const cameraPass = program(VERTEX, FRAGMENT);
  const blendPass = program(WHOLE_SCREEN, BLEND);
  const sharpenPass = program(WHOLE_SCREEN, SHARPEN);
  const nothing = gl.createVertexArray();
  const blockShape = gl.createVertexArray();
  gl.bindVertexArray(blockShape);

  // One block: a top and four walls, two triangles each.
  const faces = [
    [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
      [0, 0, 1],
    ],
    [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
      [0, -1, 0],
    ],
    [
      [0, 1, 0],
      [1, 1, 0],
      [1, 1, 1],
      [0, 1, 1],
      [0, 1, 0],
    ],
    [
      [0, 0, 0],
      [0, 1, 0],
      [0, 1, 1],
      [0, 0, 1],
      [-1, 0, 0],
    ],
    [
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
      [1, 0, 1],
      [1, 0, 0],
    ],
  ];
  const shape = new Float32Array(
    faces.flatMap(([a, b, c, d, side]) => [a, b, c, a, c, d].flatMap(p => [...p, ...side])),
  );
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, shape, gl.STATIC_DRAW);
  for (const k of [0, 1]) {
    gl.enableVertexAttribArray(k);
    gl.vertexAttribPointer(k, 3, gl.FLOAT, false, 24, k * 12);
  }

  // The list of blocks, sent again every frame into the same piece of memory.
  let room = 0;
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  for (const k of [0, 1, 2]) {
    gl.enableVertexAttribArray(2 + k);
    gl.vertexAttribPointer(2 + k, 4, gl.FLOAT, false, NUMBERS_PER_BLOCK * 4, k * 16);
    gl.vertexAttribDivisor(2 + k, 1);
  }

  const shadowMaps = SHADOW_SPANS.map(span => {
    const texture = gl.createTexture(),
      target = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
      gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, wrap, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texture, 0);
    return { span, texture, target };
  });
  const useTexture = (slot, texture) => {
    gl.activeTexture(gl.TEXTURE0 + slot);
    gl.bindTexture(gl.TEXTURE_2D, texture);
  };

  // Where the camera draws (4 samples per pixel, for smoother edges), the same
  // picture as a texture, and two pictures that take turns holding the blend.
  let sizeNow = '',
    pictures = [];
  const drawing = gl.createFramebuffer();
  const drawingColor = gl.createRenderbuffer(),
    drawingDepth = gl.createRenderbuffer();
  function makePictures() {
    const w = canvas.width,
      h = canvas.height;
    if (sizeNow === w + 'x' + h) return false;
    sizeNow = w + 'x' + h;
    gl.bindFramebuffer(gl.FRAMEBUFFER, drawing);
    for (const [buffer, format, place] of [
      [drawingColor, gl.RGB10_A2, gl.COLOR_ATTACHMENT0],
      [drawingDepth, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT],
    ]) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, format, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, place, gl.RENDERBUFFER, buffer);
    }
    for (const old of pictures) {
      gl.deleteTexture(old.texture);
      gl.deleteFramebuffer(old.target);
    }
    pictures = [0, 1, 2].map(() => {
      const texture = gl.createTexture(),
        target = gl.createFramebuffer();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGB10_A2, w, h);
      for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
        gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
      for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
        gl.texParameteri(gl.TEXTURE_2D, wrap, gl.CLAMP_TO_EDGE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      return { texture, target };
    });
    return true;
  }

  // Evenly spread offsets between -0.5 and 0.5 (a Halton sequence).
  function spread(n, base) {
    let value = 0,
      step = 1 / base;
    for (; n > 0; n = Math.floor(n / base), step /= base) value += (n % base) * step;
    return value - 0.5;
  }

  gl.clearColor(0.01, 0.03, 0.04, 1);
  let frame = 0,
    last = null;

  // `scene` holds the sizes and directions that the shaders need.
  return function render(blocks, count, scene) {
    const { width, height, reach, highest, eye, eyeHeight, zoom, angle, lamp } = scene;
    const cos = Math.cos(angle),
      sin = Math.sin(angle);
    const fresh = makePictures();
    const [newFrame, older, blended] = pictures;
    const w = canvas.width,
      h = canvas.height;
    frame = (frame % 16) + 1;
    const offsetX = spread(frame, 2),
      offsetY = spread(frame, 3);

    if (room < blocks.byteLength) {
      room = blocks.byteLength;
      gl.bufferData(gl.ARRAY_BUFFER, room, gl.DYNAMIC_DRAW);
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, blocks, 0, count * NUMBERS_PER_BLOCK);

    const pass = (shader, target, w, h) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.viewport(0, 0, w, h);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      shader.use();
      gl.uniform1f(shader.at('reach'), reach);
      gl.uniform1f(shader.at('highest'), highest);
      // The lamp doesn't turn with the grid, so seen from the grid it turns back.
      gl.uniform2f(shader.at('lampOnGrid'), lamp[0] * cos + lamp[1] * sin, lamp[1] * cos - lamp[0] * sin);
      gl.uniform1f(shader.at('lampHeight'), lamp[2]);
      gl.uniform2f(shader.at('shadowOffset'), (offsetY * 2) / SHADOW_MAP_SIZE, (offsetX * 2) / SHADOW_MAP_SIZE);
    };

    gl.enable(gl.DEPTH_TEST);
    gl.bindVertexArray(blockShape);
    useTexture(1, null); // can't read the maps while drawing them
    useTexture(0, null);
    for (const map of shadowMaps) {
      pass(shadowPass, map.target, SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
      gl.uniform1f(shadowPass.at('span'), map.span);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 30, count);
    }

    shadowMaps.forEach((map, k) => useTexture(k, map.texture));
    pass(cameraPass, drawing, w, h);
    gl.uniform2f(cameraPass.at('nudge'), spread(frame, 5), spread(frame, 7));
    gl.uniform1i(cameraPass.at('wideMap'), 0);
    gl.uniform1i(cameraPass.at('fineMap'), 1);
    gl.uniform2f(cameraPass.at('spans'), SHADOW_SPANS[0], SHADOW_SPANS[1]);
    gl.uniform3f(cameraPass.at('lamp'), lamp[0], lamp[1], lamp[2]);
    gl.uniform3f(cameraPass.at('viewer'), eye[0], eye[1], eyeHeight);
    gl.uniform2f(cameraPass.at('halfScreen'), width / 2, height / 2);
    gl.uniform2f(cameraPass.at('turn'), cos, sin);
    gl.uniform2f(cameraPass.at('eye'), eye[0], eye[1]);
    gl.uniform1f(cameraPass.at('eyeHeight'), eyeHeight);
    gl.uniform2f(cameraPass.at('offset'), (offsetX * 2) / w, (offsetY * 2) / h);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 30, count);

    // Average the 4 samples of each pixel.
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, drawing);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, newFrame.target);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]);

    // Blend. After a jump the older frames show something else, so skip them.
    const jumped = fresh || !last || Math.abs(zoom - last.zoom) > 0.05;
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(nothing);
    gl.bindFramebuffer(gl.FRAMEBUFFER, blended.target);
    blendPass.use();
    useTexture(0, newFrame.texture);
    useTexture(1, older.texture);
    gl.uniform1i(blendPass.at('newFrame'), 0);
    gl.uniform1i(blendPass.at('oldFrames'), 1);
    gl.uniform2f(blendPass.at('halfScreen'), width / 2, height / 2);
    gl.uniform1f(blendPass.at('amount'), jumped ? 1 : NEW_FRAME);
    const scale = jumped ? 1 : Math.pow(2, last.zoom - zoom),
      turned = jumped ? 0 : last.angle - angle;
    gl.uniform2f(blendPass.at('sinceThen'), Math.cos(turned) * scale, Math.sin(turned) * scale);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    sharpenPass.use();
    useTexture(0, blended.texture);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    pictures = [newFrame, blended, older];
    last = { zoom, angle };
  };
}
