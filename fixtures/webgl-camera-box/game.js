(() => {
  "use strict";

  const params = new URLSearchParams(window.location.search);
  const bug = params.get("bug") || "";
  const loseContextBug = bug === "context-loss";

  const canvas = document.getElementById("gl-canvas");
  const statusEl = document.getElementById("gl-status");

  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

  function viewportSize() {
    return {
      w: document.documentElement.clientWidth || window.innerWidth,
      h: document.documentElement.clientHeight || window.innerHeight,
    };
  }

  // ---- State ------------------------------------------------------------
  let gl = null;
  let webglAvailable = true;
  let contextLost = false;
  let frames = 0;
  const rotation = { x: 0.35, y: 0.6 };
  let cssSize = 0;
  let dpr = 1;
  let loseTimer = null;

  function showStatus(message) {
    statusEl.textContent = message;
    statusEl.hidden = false;
  }

  // ---- Mat4 helpers (column-major) --------------------------------------
  function mat4Identity() {
    const m = new Float32Array(16);
    m[0] = 1;
    m[5] = 1;
    m[10] = 1;
    m[15] = 1;
    return m;
  }

  function mat4Multiply(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c += 1) {
      for (let r = 0; r < 4; r += 1) {
        out[c * 4 + r] =
          a[r] * b[c * 4] +
          a[4 + r] * b[c * 4 + 1] +
          a[8 + r] * b[c * 4 + 2] +
          a[12 + r] * b[c * 4 + 3];
      }
    }
    return out;
  }

  function mat4Perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2);
    const nf = 1 / (near - far);
    const out = new Float32Array(16);
    out[0] = f / aspect;
    out[5] = f;
    out[10] = (far + near) * nf;
    out[11] = -1;
    out[14] = 2 * far * near * nf;
    return out;
  }

  function mat4RotateX(angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const out = mat4Identity();
    out[5] = c;
    out[6] = s;
    out[9] = -s;
    out[10] = c;
    return out;
  }

  function mat4RotateY(angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const out = mat4Identity();
    out[0] = c;
    out[2] = -s;
    out[8] = s;
    out[10] = c;
    return out;
  }

  function mat4Translate(x, y, z) {
    const out = mat4Identity();
    out[12] = x;
    out[13] = y;
    out[14] = z;
    return out;
  }

  // ---- Geometry: 24 vertices (6 faces × 4) + indices --------------------
  function buildCube() {
    const s = 0.85;
    const faces = [
      { n: [1, 0, 0], c: [0.95, 0.38, 0.32], v: [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]] },
      { n: [-1, 0, 0], c: [0.26, 0.62, 0.96], v: [[-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [-1, -1, -1]] },
      { n: [0, 1, 0], c: [0.34, 0.86, 0.52], v: [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]] },
      { n: [0, -1, 0], c: [0.96, 0.82, 0.28], v: [[-1, -1, 1], [-1, -1, -1], [1, -1, -1], [1, -1, 1]] },
      { n: [0, 0, 1], c: [0.78, 0.48, 0.96], v: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]] },
      { n: [0, 0, -1], c: [0.96, 0.58, 0.78], v: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]] },
    ];
    const vertices = [];
    const indices = [];
    for (const face of faces) {
      const base = vertices.length / 9;
      for (const p of face.v) {
        vertices.push(p[0] * s, p[1] * s, p[2] * s, face.n[0], face.n[1], face.n[2], face.c[0], face.c[1], face.c[2]);
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    return { vertices: new Float32Array(vertices), indices: new Uint16Array(indices) };
  }

  const VERTEX_SHADER = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec3 aColor;
uniform mat4 uModel;
uniform mat4 uView;
uniform mat4 uProj;
out vec3 vNormal;
out vec3 vColor;
void main() {
  vec4 world = uModel * vec4(aPos, 1.0);
  gl_Position = uProj * uView * world;
  vNormal = mat3(uModel) * aNormal;
  vColor = aColor;
}
`;

  const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec3 vColor;
out vec4 outColor;
void main() {
  vec3 n = normalize(vNormal);
  float diffuse = max(dot(n, normalize(vec3(0.45, 0.8, 0.55))), 0.0);
  float rim = max(dot(n, normalize(vec3(-0.4, -0.2, 0.9))), 0.0) * 0.2;
  outColor = vec4(vColor * (0.36 + 0.62 * diffuse + rim), 1.0);
}
`;

  let program = null;
  let vao = null;
  let indexCount = 0;
  let uniforms = { model: null, view: null, proj: null };
  const viewMatrix = mat4Translate(0, 0, -4.2);
  const projMatrix = mat4Perspective((45 * Math.PI) / 180, 1, 0.1, 100);

  function compileShader(type, source) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  function initWebGL() {
    try {
      gl = canvas.getContext("webgl2", {
        antialias: false,
        alpha: false,
        depth: true,
        powerPreference: "default",
      });
      if (!gl) {
        gl = canvas.getContext("webgl2");
      }
    } catch {
      gl = null;
    }

    if (!gl) {
      webglAvailable = false;
      showStatus("WebGL2 is not supported. Please use a browser that supports WebGL2.");
      return false;
    }

    const vs = compileShader(gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compileShader(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vs || !fs) {
      webglAvailable = false;
      showStatus("Failed to compile WebGL2 shaders. Scene cannot be displayed.");
      return false;
    }

    program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      webglAvailable = false;
      showStatus("Failed to link WebGL2 program. Scene cannot be displayed.");
      return false;
    }

    uniforms = {
      model: gl.getUniformLocation(program, "uModel"),
      view: gl.getUniformLocation(program, "uView"),
      proj: gl.getUniformLocation(program, "uProj"),
    };

    const cube = buildCube();
    indexCount = cube.indices.length;

    vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, cube.vertices, gl.STATIC_DRAW);

    const stride = 9 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 3 * 4);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 6 * 4);

    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, cube.indices, gl.STATIC_DRAW);

    gl.bindVertexArray(null);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.clearColor(0.05, 0.08, 0.14, 1);
    return true;
  }

  // ---- Context loss -----------------------------------------------------
  canvas.addEventListener("webglcontextlost", () => {
    // Intentionally do not call preventDefault(): loss is permanent.
    contextLost = true;
    showStatus("WebGL context lost");
  });

  function scheduleContextLoss() {
    loseTimer = window.setTimeout(() => {
      loseTimer = null;
      if (!gl) return;
      try {
        const ext = gl.getExtension("WEBGL_lose_context");
        if (ext && typeof ext.loseContext === "function") {
          ext.loseContext();
        } else {
          canvas.dispatchEvent(new Event("webglcontextlost"));
        }
      } catch {
        canvas.dispatchEvent(new Event("webglcontextlost"));
      }
    }, 1200);
  }

  // ---- Input: pointer drag + arrow keys ---------------------------------
  const pressed = new Set();
  let dragging = false;
  let dragPointer = null;
  let lastX = 0;
  let lastY = 0;

  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === "mouse") return;
    dragging = true;
    dragPointer = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* may not be supported */
    }
    e.preventDefault();
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!dragging || e.pointerId !== dragPointer) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    rotation.y += dx * 0.008;
    rotation.x = clamp(rotation.x + dy * 0.008, -1.45, 1.45);
    e.preventDefault();
  });

  function endDrag(e) {
    if (!dragging || (e && e.pointerId !== dragPointer)) return;
    dragging = false;
    dragPointer = null;
  }

  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("lostpointercapture", () => {
    dragging = false;
    dragPointer = null;
  });

  const ARROW_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);

  window.addEventListener("keydown", (e) => {
    if (!ARROW_KEYS.has(e.key)) return;
    e.preventDefault();
    pressed.add(e.key);
  });

  window.addEventListener("keyup", (e) => {
    pressed.delete(e.key);
  });

  window.addEventListener("blur", () => {
    pressed.clear();
  });

  // ---- Render loop ------------------------------------------------------
  function syncCanvas() {
    const rect = canvas.getBoundingClientRect();
    const size = rect.width;
    const ndpr = Math.min(window.devicePixelRatio || 1, 3);
    if (size > 0 && (Math.abs(size - cssSize) > 0.5 || ndpr !== dpr)) {
      cssSize = size;
      dpr = ndpr;
      canvas.width = Math.max(1, Math.round(size * ndpr));
      canvas.height = Math.max(1, Math.round(size * ndpr));
      return true;
    }
    return false;
  }

  let lastTime = 0;

  function frame(now) {
    window.requestAnimationFrame(frame);
    if (!gl || !program || contextLost) return;

    if (!lastTime) lastTime = now;
    const dt = clamp((now - lastTime) / 1000, 0, 0.05);
    lastTime = now;

    // Rotate with arrow keys
    const keySpeed = 1.4;
    if (pressed.has("ArrowLeft")) rotation.y -= keySpeed * dt;
    if (pressed.has("ArrowRight")) rotation.y += keySpeed * dt;
    if (pressed.has("ArrowUp")) rotation.x -= keySpeed * dt;
    if (pressed.has("ArrowDown")) rotation.x += keySpeed * dt;
    rotation.x = clamp(rotation.x, -1.45, 1.45);

    // Gentle auto-rotation (keeps scene alive)
    rotation.y += 0.25 * dt;

    syncCanvas();
    if (gl.isContextLost()) return;

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0.05, 0.08, 0.14, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    gl.useProgram(program);
    gl.bindVertexArray(vao);

    const model = mat4Multiply(mat4RotateY(rotation.y), mat4RotateX(rotation.x));
    gl.uniformMatrix4fv(uniforms.model, false, model);
    gl.uniformMatrix4fv(uniforms.view, false, viewMatrix);
    gl.uniformMatrix4fv(uniforms.proj, false, projMatrix);

    gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);

    frames += 1;
  }

  // ---- Probe (read-only snapshot) ---------------------------------------
  function computeHint() {
    if (!webglAvailable || contextLost) return null;
    const rect = canvas.getBoundingClientRect();
    const vp = viewportSize();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const cy = rect.top + rect.height / 2;
    return {
      kind: "drag",
      from: {
        x: clamp((rect.left + rect.width / 2) / vp.w, 0, 1),
        y: clamp(cy / vp.h, 0, 1),
      },
      to: {
        x: clamp((rect.left + rect.width * 0.78) / vp.w, 0, 1),
        y: clamp(cy / vp.h, 0, 1),
      },
      durationMs: 300,
    };
  }

  function snapshot() {
    return Object.freeze({
      ready: true,
      webgl: webglAvailable,
      contextLost,
      frames,
      rotation: Object.freeze({ x: rotation.x, y: rotation.y }),
      hint: computeHint(),
    });
  }

  Object.defineProperty(window, "__GAME_QA_PROBE__", {
    get: snapshot,
    enumerable: true,
    configurable: true,
  });

  window.addEventListener("resize", syncCanvas);
  if (typeof window.ResizeObserver === "function") {
    const ro = new ResizeObserver(syncCanvas);
    ro.observe(canvas);
  }

  syncCanvas();
  if (initWebGL()) {
    if (loseContextBug) scheduleContextLoss();
    window.requestAnimationFrame(frame);
  }

  window.addEventListener("pagehide", () => {
    if (loseTimer !== null) {
      clearTimeout(loseTimer);
      loseTimer = null;
    }
  });
})();
