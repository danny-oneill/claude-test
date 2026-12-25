/* The 3D relief map: every area is a block whose height and colour show its value.
   Plain WebGL2, no libraries except earcut (which cuts polygons into triangles). */
(function () {
  "use strict";
  const App = window.App, { h } = App;

  const VS = `#version 300 es
  precision highp float; precision highp int;
  in vec3 pos;            /* x, y in metres; z is 0 at the foot of a wall, 1 at the top */
  in vec2 nrm;            /* outward wall normal; 0,0 for roofs */
  in float area;
  uniform highp sampler2D hA, hB, cA, cB;
  uniform float t, lift, mode; uniform mat4 mvp; uniform vec3 sun;
  flat out int vArea; out vec3 vCol; out float vLight;
  void main() {
    int i = int(area + .5); ivec2 uv = ivec2(i, 0);
    float top = mix(texelFetch(hA, uv, 0).r, texelFetch(hB, uv, 0).r, t);
    vec3 p = vec3(pos.xy, pos.z > .5 ? top : 0.);
    if (mode > 1.5 && mode < 2.5) { p.xy += sun.xy * p.z; p.z = 0.; }   /* flattened on the table as a shadow */
    if (mode > 2.5) p.z += lift;                                         /* outlines sit just above the roof */
    vCol = mix(texelFetch(cA, uv, 0).rgb, texelFetch(cB, uv, 0).rgb, t);
    float wall = dot(nrm, nrm);
    float face = dot(nrm, normalize(-sun.xy));
    vLight = wall < .1 ? 1. : (.60 + .20 * face) * (pos.z > .5 ? 1. : .72);
    vArea = i;
    gl_Position = mvp * vec4(p, 1.);
  }`;
  const FS = `#version 300 es
  precision highp float; precision highp int;
  flat in int vArea; in vec3 vCol; in float vLight;
  uniform float mode; uniform int hot, sel; uniform vec3 gold, line, shade; uniform float lineA;
  out vec4 o;
  void main() {
    if (mode < .5) { int n = vArea + 1; o = vec4(float(n & 255) / 255., float(n >> 8) / 255., 0., 1.); return; }
    if (mode > 1.5 && mode < 2.5) { o = vec4(shade, .34); return; }
    if (mode > 2.5) { o = vec4(line, lineA); return; }
    vec3 c = vArea == sel ? gold : vCol;
    if (vArea == hot) c = mix(c, vec3(1.), .38);
    o = vec4(c * vLight * (vLight < .99 ? vec3(.92, .82, 1.06) : vec3(1.)), 1.);
  }`;

  /* --- tiny matrix kit (column-major) --- */
  const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };
  const persp = (fov, asp, n, f) => { const k = 1 / Math.tan(fov / 2); return new Float32Array([k / asp, 0, 0, 0, 0, k, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, (2 * f * n) / (n - f), 0]); };
  const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

  const cache = {};
  function geometry(level) {
    if (cache[level]) return cache[level];
    const codes = App.areas[level].c, tri = [], lin = [];
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    codes.forEach((code, i) => {
      for (const poly of App.geo[level][code].p) {
        const flat = [], holes = [];
        poly.forEach((r, k) => { if (k) holes.push(flat.length / 2); for (const v of r) flat.push(v); });
        const ix = earcut(flat, holes);
        for (const j of ix) tri.push(flat[2 * j], flat[2 * j + 1], 1, 0, 0, i);
        poly.forEach((r, k) => {
          const n = r.length / 2;
          let a = 0;
          for (let j = 0; j < n; j++) { const q = (j + 1) % n; a += r[2 * j] * r[2 * q + 1] - r[2 * q] * r[2 * j + 1]; }
          const s = (a > 0 ? 1 : -1) * (k ? -1 : 1);
          for (let j = 0; j < n; j++) {
            const q = (j + 1) % n, ax = r[2 * j], ay = r[2 * j + 1], bx = r[2 * q], by = r[2 * q + 1];
            const L = Math.hypot(bx - ax, by - ay) || 1, nx = (s * (by - ay)) / L, ny = (-s * (bx - ax)) / L;
            tri.push(ax, ay, 0, nx, ny, i, bx, by, 0, nx, ny, i, bx, by, 1, nx, ny, i, ax, ay, 0, nx, ny, i, bx, by, 1, nx, ny, i, ax, ay, 1, nx, ny, i);
            lin.push(ax, ay, 1, 0, 0, i, bx, by, 1, 0, 0, i);
            x0 = Math.min(x0, ax); x1 = Math.max(x1, ax); y0 = Math.min(y0, ay); y1 = Math.max(y1, ay);
          }
        });
      }
    });
    return (cache[level] = { tri: new Float32Array(tri), lin: new Float32Array(lin), box: [x0, y0, x1, y1], n: codes.length });
  }

  /* opts: onHover(i, event), onPick(i), offset() -> [x, y] shift of the model in screen halves */
  App.Relief = function (host, opts) {
    const canvas = h("canvas", { class: "relief-canvas", tabindex: 0, role: "img" });
    const labels = h("div", { class: "relief-labels", "aria-hidden": "true" });
    const gl = canvas.getContext("webgl2", { antialias: true, alpha: true, stencil: true, premultipliedAlpha: false });
    if (!gl) return null;
    host.append(canvas, labels);

    const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const prog = gl.createProgram();
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FS));
    ["pos", "nrm", "area"].forEach((n, i) => gl.bindAttribLocation(prog, i, n));
    gl.linkProgram(prog);
    gl.useProgram(prog);
    const U = {};
    for (const n of ["hA", "hB", "cA", "cB", "t", "lift", "mode", "mvp", "sun", "hot", "sel", "gold", "line", "lineA", "shade"]) U[n] = gl.getUniformLocation(prog, n);
    ["hA", "hB", "cA", "cB"].forEach((n, i) => gl.uniform1i(U[n], i));

    const tex = [0, 1, 2, 3].map((i) => {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, t);
      for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
      for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
      return t;
    });
    const setHeights = (slot, arr) => { gl.activeTexture(gl.TEXTURE0 + slot); gl.bindTexture(gl.TEXTURE_2D, tex[slot]); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, arr.length, 1, 0, gl.RED, gl.FLOAT, arr); };
    const setColors = (slot, arr) => { gl.activeTexture(gl.TEXTURE0 + slot); gl.bindTexture(gl.TEXTURE_2D, tex[slot]); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, arr.length / 4, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, arr); };

    const mesh = (data) => {
      const vao = gl.createVertexArray(), buf = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      [[0, 3, 0], [1, 2, 12], [2, 1, 20]].forEach(([i, n, off]) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 24, off); });
      return { vao, n: data.length / 6 };
    };
    const meshes = {};
    const pickFb = gl.createFramebuffer(), pickTex = gl.createTexture(), pickDepth = gl.createRenderbuffer();
    let pickSize = "";

    const cam = { yaw: -0.42, pitch: 0.82, zoom: 1 };
    const S = { level: null, hA: null, hB: null, cA: null, cB: null, t: 1, hot: -1, sel: -1, tags: [], anim: 0, flat: false };
    const calm = matchMedia("(prefers-reduced-motion: reduce)");
    let dirty = false, mvp = null, W = 0, H = 0;

    function camera() {
      const [x0, y0, x1, y1] = geometry(S.level).box, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const off = opts.offset ? opts.offset(W, H) : { x: 0, y: 0, w: 1, h: 1 };
      const size = Math.max((x1 - x0) / (off.w * Math.min(1.9, W / H)), (y1 - y0) / (off.h * 1.02));
      const fov = 0.5, dist = (size * 0.56) / Math.tan(fov / 2) / cam.zoom;
      const cyaw = Math.cos(cam.yaw), syaw = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
      const T = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -cx, -cy, -900, 1]);
      const Rz = new Float32Array([cyaw, syaw, 0, 0, -syaw, cyaw, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
      const Rx = new Float32Array([1, 0, 0, 0, 0, sp, -cp, 0, 0, cp, sp, 0, 0, 0, -dist, 1]);
      const P = persp(fov, W / H, dist * 0.2, dist * 3);
      const Off = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, off.x, off.y, 0, 1]);
      return mul(Off, mul(P, mul(Rx, mul(Rz, T))));
    }
    function pass(mode, m, kind) {
      gl.uniform1f(U.mode, mode);
      gl.bindVertexArray(m.vao);
      gl.drawArrays(kind, 0, m.n);
    }
    function setup() {
      mvp = camera();
      gl.uniformMatrix4fv(U.mvp, false, mvp);
      gl.uniform1f(U.t, S.t);
      gl.uniform3f(U.sun, 0.62, -0.5, 0);
    }
    function draw() {
      dirty = false;
      if (!S.level || !W || !canvas.isConnected) return;
      const M = meshes[S.level] || (meshes[S.level] = { tri: mesh(geometry(S.level).tri), lin: mesh(geometry(S.level).lin) });
      const dpr = Math.min(2, devicePixelRatio || 1), cw = Math.round(W * dpr), ch = Math.round(H * dpr);
      if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, cw, ch);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      setup();
      gl.uniform1i(U.hot, S.hot);
      gl.uniform1i(U.sel, S.sel);
      gl.uniform3fv(U.gold, opts.gold.map((v) => v / 255));
      gl.uniform3fv(U.line, opts.line.map((v) => v / 255));
      gl.uniform3fv(U.shade, opts.shade.map((v) => v / 255));
      gl.uniform1f(U.lineA, S.level === "lsoa" ? 0.32 : 0.6);
      gl.uniform1f(U.lift, 18);
      /* shadow on the table: drawn once per pixel using the stencil */
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.enable(gl.STENCIL_TEST);
      gl.stencilFunc(gl.EQUAL, 0, 255);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
      pass(2, M.tri, gl.TRIANGLES);
      gl.disable(gl.STENCIL_TEST);
      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
      pass(1, M.tri, gl.TRIANGLES);
      gl.enable(gl.BLEND);
      gl.depthMask(false);
      pass(3, M.lin, gl.LINES);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      place();
    }
    const ask = () => { if (!dirty) { dirty = true; requestAnimationFrame(draw); } };

    const heightNow = (i) => S.hA[i] + (S.hB[i] - S.hA[i]) * S.t;
    function project(i) {
      const c = App.geo[S.level][App.areas[S.level].c[i]].c, z = heightNow(i), m = mvp;
      const w = m[3] * c[0] + m[7] * c[1] + m[11] * z + m[15];
      return [((m[0] * c[0] + m[4] * c[1] + m[8] * z + m[12]) / w * 0.5 + 0.5) * W, (0.5 - (m[1] * c[0] + m[5] * c[1] + m[9] * z + m[13]) / w * 0.5) * H];
    }
    function place() {
      for (const t of S.tags) {
        const [x, y] = project(t.i), half = t.el.offsetWidth / 2 + 6;
        const cx = Math.max(half, Math.min(W - half, x));
        t.el.style.transform = `translate(${cx}px,${Math.max(58, y)}px)`;
      }
    }

    function pickAt(x, y) {
      if (!S.level || !meshes[S.level]) return -1;
      const pw = Math.ceil(W / 2), ph = Math.ceil(H / 2), key = pw + "x" + ph;
      gl.bindFramebuffer(gl.FRAMEBUFFER, pickFb);
      if (pickSize !== key) {
        pickSize = key;
        gl.activeTexture(gl.TEXTURE4);
        gl.bindTexture(gl.TEXTURE_2D, pickTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, pw, ph, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, pickTex, 0);
        gl.bindRenderbuffer(gl.RENDERBUFFER, pickDepth);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, pw, ph);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, pickDepth);
      }
      const px = Math.floor(x / 2), py = ph - 1 - Math.floor(y / 2), out = new Uint8Array(4);
      gl.viewport(0, 0, pw, ph);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(px, py, 1, 1);
      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      setup();
      pass(0, meshes[S.level].tri, gl.TRIANGLES);
      gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
      gl.disable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return out[0] + out[1] * 256 - 1;
    }

    /* --- pointer and keyboard --- */
    let drag = null, wait = 0;
    const local = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    canvas.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY, yaw: cam.yaw, pitch: cam.pitch, moved: false }; if (e.pointerType === "mouse") canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener("pointermove", (e) => {
      if (drag && (e.buttons || e.pointerType !== "mouse")) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (Math.hypot(dx, dy) > 5) drag.moved = true;
        if (drag.moved) {
          canvas.classList.add("turning");
          App.tip.hide();
          S.hot = -1;
          cam.yaw = drag.yaw + dx * 0.006;
          if (!S.flat) cam.pitch = Math.max(0.35, Math.min(1.5, drag.pitch + dy * 0.004));
          ask();
        }
        return;
      }
      if (e.pointerType !== "mouse" || wait) return;
      wait = requestAnimationFrame(() => {
        wait = 0;
        const i = pickAt(...local(e));
        if (i !== S.hot) { S.hot = i; ask(); }
        canvas.classList.toggle("over", i >= 0);
        opts.onHover(i, e);
      });
    });
    const release = (e) => {
      canvas.classList.remove("turning");
      if (drag && !drag.moved && e.type === "pointerup") {
        const i = pickAt(...local(e));
        if (e.pointerType !== "mouse" && i !== S.hot) { S.hot = i; ask(); opts.onHover(i, e); } /* first tap reads, second tap opens */
        else if (i >= 0) opts.onPick(i);
      }
      drag = null;
    };
    canvas.addEventListener("pointerup", release);
    canvas.addEventListener("pointercancel", release);
    canvas.addEventListener("pointerleave", () => { if (S.hot !== -1) { S.hot = -1; ask(); } App.tip.hide(); });
    canvas.addEventListener("wheel", (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); api.zoom(Math.exp(-e.deltaY * 0.01)); } }, { passive: false });
    canvas.addEventListener("keydown", (e) => {
      const k = { ArrowLeft: () => (cam.yaw -= 0.12), ArrowRight: () => (cam.yaw += 0.12), ArrowUp: () => (cam.pitch = Math.min(1.5, cam.pitch + 0.08)), ArrowDown: () => (cam.pitch = Math.max(0.35, cam.pitch - 0.08)), "+": () => api.zoom(1.15), "=": () => api.zoom(1.15), "-": () => api.zoom(1 / 1.15) }[e.key];
      if (k) { e.preventDefault(); k(); ask(); }
    });
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); if (opts.onLost) opts.onLost(); });
    new ResizeObserver(() => { W = host.clientWidth; H = host.clientHeight; ask(); }).observe(host);
    W = host.clientWidth; H = host.clientHeight;

    function run(ms, step) {
      cancelAnimationFrame(S.anim);
      if (calm.matches || ms <= 0) { step(1); draw(); return; }
      const t0 = performance.now();
      const tick = (now) => { const k = Math.min(1, (now - t0) / ms); step(ease(k)); draw(); if (k < 1) S.anim = requestAnimationFrame(tick); };
      S.anim = requestAnimationFrame(tick);
    }

    const api = {
      canvas,
      state: S,
      /* heights in metres, colours as RGBA bytes; tags: [{i, title, value}] */
      set({ level, heights, colors, sel, tags, label }) {
        const same = S.level === level, n = heights.length;
        const flat = S.flat ? new Float32Array(n).fill(60) : heights;
        if (same) {
          const k = S.t;
          S.hA = S.hA.map((v, i) => v + (S.hB[i] - v) * k);
          S.cA = S.cA.map((v, i) => v + (S.cB[i] - v) * k);
        } else {
          S.hA = new Float32Array(n).fill(60);
          S.cA = colors;
        }
        S.level = level; S.raw = heights; S.hB = flat; S.cB = colors; S.sel = sel; S.hot = -1; S.t = 0;
        setHeights(0, S.hA); setHeights(1, S.hB); setColors(2, S.cA); setColors(3, S.cB);
        canvas.setAttribute("aria-label", label || "");
        App.clear(labels);
        S.tags = tags.map((t) => { const el = h("div", { class: "peak" + (t.low ? " low" : "") }, h("b", null, t.value), h("span", null, t.title)); labels.append(el); return { i: t.i, el }; });
        run(same ? 900 : 1300, (k) => { S.t = k; });
      },
      select(i) { S.sel = i; ask(); },
      flat(on) {
        S.flat = on;
        const from = { yaw: cam.yaw, pitch: cam.pitch }, to = on ? { yaw: 0, pitch: 1.5707 } : { yaw: -0.42, pitch: 0.82 };
        const k = S.t;
        S.hA = S.hA.map((v, i) => v + (S.hB[i] - v) * k);
        S.cA = S.cB;
        S.hB = on ? new Float32Array(S.raw.length).fill(60) : S.raw;
        S.t = 0;
        setHeights(0, S.hA); setHeights(1, S.hB); setColors(2, S.cA);
        run(900, (e) => { S.t = e; cam.yaw = from.yaw + (to.yaw - from.yaw) * e; cam.pitch = from.pitch + (to.pitch - from.pitch) * e; });
      },
      turn(d) { const y = cam.yaw; run(500, (k) => { cam.yaw = y + d * k; if (S.t < 1) S.t = 1; }); },
      zoom(f) { cam.zoom = Math.max(0.7, Math.min(4, cam.zoom * f)); ask(); },
      redraw: ask,
    };
    return api;
  };
})();
