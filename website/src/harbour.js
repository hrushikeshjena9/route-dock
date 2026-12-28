// The 3D harbour on the home page. Plain WebGL 2, no library.
// Scrolling moves one number, t. Step k is complete at t = k, and every part of the scene is a function of t.
(() => {
  const root = document.body, stage = document.querySelector(".stage"), canvas = stage.querySelector("canvas"), sections = [...stage.querySelectorAll("[data-step]")];
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, k) => a + (b - a) * k, smooth = (a, b, x) => { const k = clamp((x - a) / (b - a)); return k * k * (3 - 2 * k); };

  // --- Scroll position to t. Each section holds its sheet in place while its part of the scene arrives.
  let marks = [];
  const measure = () => { const vh = innerHeight, y0 = scrollY; marks = sections.flatMap((s, k) => { const r = s.getBoundingClientRect(), top = r.top + y0, end = top + r.height - vh; return k ? [[top - vh * .35, k - .55], [mix(top, end, .62), k], [end + vh * .1, k + .28]] : [[0, 0], [end, .2]]; }); };
  const place = (y) => { if (y <= marks[0][0]) return marks[0][1]; for (let i = 1; i < marks.length; i++) if (y <= marks[i][0]) return mix(marks[i - 1][1], marks[i][1], (y - marks[i - 1][0]) / Math.max(1, marks[i][0] - marks[i - 1][0])); return marks.at(-1)[1]; };
  const film = document.querySelector(".film"), rail = [...document.querySelectorAll(".rail a")];
  const theme = (t) => {
    root.classList.toggle("night", t > 6.72); root.classList.toggle("ashore", stage.getBoundingClientRect().bottom < innerHeight * .6);
    root.classList.toggle("past", (root.classList.contains("no3d") || !film ? stage : film).getBoundingClientRect().bottom < 90);
    rail.forEach((a, i) => { if (Math.round(t) === i + 1) a.setAttribute("aria-current", "step"); else a.removeAttribute("aria-current"); });
  };

  const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "low-power" });
  if (!gl) { root.classList.add("no3d"); const f = () => theme(0); addEventListener("scroll", f, { passive: true }); f(); return; }

  // --- Small matrix helpers (column-major)
  const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; };
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); };
  const look = (eye, at) => { const z = unit(sub(eye, at)), x = unit(cross([0, 1, 0], z)), y = cross(z, x); return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]); };
  const persp = (fov, asp, n, f, sx, sy) => { const k = 1 / Math.tan(fov / 2); return new Float32Array([k / asp, 0, 0, 0, 0, k, 0, 0, -sx, -sy, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]); };
  const ortho = (r, n, f) => new Float32Array([1 / r, 0, 0, 0, 0, 1 / r, 0, 0, 0, 0, -2 / (f - n), 0, 0, 0, -(f + n) / (f - n), 1]);
  const move = (x, y, z, turn = 0, tall = 1) => { const c = Math.cos(turn), s = Math.sin(turn); return new Float32Array([c, 0, -s, 0, 0, tall, 0, 0, s, 0, c, 0, x, y, z, 1]); };

  // --- Words painted on things
  const sheet = document.createElement("canvas"); sheet.width = sheet.height = 2048;
  const pen = sheet.getContext("2d"); let penX = 4, penY = 4, rowH = 0; const words = new Map();
  function word(text, ink, size, weight = 600, stretch = "condensed") {
    const id = `${text}|${ink}|${size}`; if (words.has(id)) return words.get(id);
    pen.font = `${weight} ${size}px Plex, sans-serif`; pen.fontStretch = stretch; pen.textBaseline = "alphabetic";
    const w = Math.ceil(pen.measureText(text).width) + 16, h = Math.ceil(size * 1.16);
    if (penX + w > 2044) { penX = 4; penY += rowH + 6; rowH = 0; }
    pen.fillStyle = ink; pen.fillText(text, penX + 8, penY + size * .92);
    const o = { u0: penX / 2048, v0: penY / 2048, u1: (penX + w) / 2048, v1: (penY + h) / 2048, asp: w / h }; penX += w + 6; rowH = Math.max(rowH, h); words.set(id, o); return o;
  }

  // --- Shapes. Vertex: position 3, normal 3, colour 3, texture 2, glow 1. Glow: 0 none, up to 1 a window, 2 to 3 a light on the route, 4 a lamp.
  const rgb = (h) => [1, 3, 5].map((i) => (parseInt(h.slice(i, i + 2), 16) / 255) ** 2.2);
  const groups = [];
  function part(anim, make) {
    const v = []; let glow = 0;
    const put = (p, n, c, u = -1, w = -1) => v.push(...p, ...n, ...c, u, w, glow);
    const tri = (a, b, c, n, col) => { if (dot(cross(sub(b, a), sub(c, a)), n) < 0) [b, c] = [c, b]; for (const p of [a, b, c]) put(p, n, col); };
    const quad = (a, b, c, d, n, col) => { tri(a, b, c, n, col); tri(a, c, d, n, col); };
    const api = {
      lit: (g, f) => { glow = g; f(); glow = 0; },
      box(x, y, z, w, h, d, colour, bevel = .05) { // x and z are the middle, y is the bottom
        const col = rgb(colour), half = [w / 2, h / 2, d / 2], m = [x, y + h / 2, z], b = Math.min(bevel, ...half.map((q) => q * .9));
        const P = (s, a) => m.map((q, i) => q + s[i] * (half[i] - (i === a ? 0 : b)));
        for (let a = 0; a < 3; a++) for (const s of [-1, 1]) { const [p, q] = [0, 1, 2].filter((i) => i !== a), n = [0, 0, 0]; n[a] = s; const c = (i, j) => { const e = [0, 0, 0]; e[a] = s; e[p] = i; e[q] = j; return P(e, a); }; quad(c(-1, -1), c(1, -1), c(1, 1), c(-1, 1), n, col); }
        if (b < .008) return;
        for (let a = 0; a < 3; a++) { const [p, q] = [0, 1, 2].filter((i) => i !== a); for (const i of [-1, 1]) for (const j of [-1, 1]) { const e = (k, f) => { const s = [0, 0, 0]; s[a] = k; s[p] = i; s[q] = j; return P(s, f); }, n = [0, 0, 0]; n[p] = i * Math.SQRT1_2; n[q] = j * Math.SQRT1_2; quad(e(-1, p), e(1, p), e(1, q), e(-1, q), n, col); } }
        for (const i of [-1, 1]) for (const j of [-1, 1]) for (const k of [-1, 1]) tri(P([i, j, k], 0), P([i, j, k], 1), P([i, j, k], 2), unit([i, j, k]), col);
      },
      tube(x, y, z, r0, r1, h, colour, seg = 28, cap = true) {
        const col = rgb(colour), at = (i, r, yy) => { const a = i / seg * Math.PI * 2; return [x + Math.cos(a) * r, yy, z + Math.sin(a) * r]; }, nor = (i) => { const a = i / seg * Math.PI * 2; return unit([Math.cos(a), (r0 - r1) / h, Math.sin(a)]); };
        for (let i = 0; i < seg; i++) { const a = at(i, r0, y), b = at(i + 1, r0, y), c = at(i + 1, r1, y + h), d = at(i, r1, y + h), n = nor(i), m = nor(i + 1); put(a, n, col); put(c, m, col); put(b, m, col); put(a, n, col); put(d, n, col); put(c, m, col); if (cap) tri(at(i, r1, y + h), at(i + 1, r1, y + h), [x, y + h, z], [0, 1, 0], col); }
      },
      hull(L, W, H, colour, deck) { // bow towards +x
        const pts = [[-.5, -.5], [.22, -.5], [.4, -.3], [.5, 0], [.4, .3], [.22, .5], [-.5, .5]], col = rgb(colour), top = (p) => [p[0] * L, H, p[1] * W], low = (p) => [p[0] * L * .9 - .03 * L, -.25, p[1] * W * .7];
        pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length], n = unit([(q[1] - p[1]) * W, -.25, -(q[0] - p[0]) * L]); quad(low(p), low(q), top(q), top(p), n, col); tri(top(p), top(q), [0, H, 0], [0, 1, 0], rgb(deck)); });
      },
      say(text, x, y, z, h, side, base, ink, size = 150) { // the middle of the words; side is the direction they face
        const o = word(text, ink, size), w = h * o.asp, col = rgb(base), R = { z: [1, 0, 0], x: [0, 0, -1], y: [1, 0, 0], X: [0, 0, 1] }[side], U = side === "y" ? [0, 0, -1] : [0, 1, 0], n = cross(R, U);
        const c = (i, j) => [0, 1, 2].map((k) => [x, y, z][k] + R[k] * i * w / 2 + U[k] * j * h / 2 + n[k] * .014), A = [c(-1, -1), o.u0, o.v1], B = [c(1, -1), o.u1, o.v1], C = [c(1, 1), o.u1, o.v0], D = [c(-1, 1), o.u0, o.v0];
        for (const [p, u, w2] of [A, B, C, A, C, D]) put(p, n, col, u, w2);
      },
      wrap(text, x, y, z, r, h, base, ink, size = 150) { // words that follow the curve of a tube, facing the front
        const o = word(text, ink, size), w = h * o.asp, col = rgb(base), n = 16, half = w / r / 2;
        for (let i = 0; i < n; i++) { const e = [i / n, (i + 1) / n].map((k) => { const a = mix(-half, half, k); return { N: [Math.sin(a), 0, Math.cos(a)], u: mix(o.u0, o.u1, k) }; }), P = (q, j) => [x + q.N[0] * (r + .012), y + j * h / 2, z + q.N[2] * (r + .012)]; for (const [q, j] of [[0, -1], [1, -1], [1, 1], [0, -1], [1, 1], [0, 1]]) put(P(e[q], j), e[q].N, col, e[q].u, j < 0 ? o.v1 : o.v0); }
      },
    };
    make(api); groups.push({ anim, data: new Float32Array(v), count: v.length / 12 });
  }

  // --- The harbour
  const Q = 1.1, CONCRETE = "#d6d3c8", ORANGE = "#dc5f22", WHITE = "#f1f3f0", NAVY = "#1d3b4c", STEEL = "#8d9ea4", GLASS = "#38596a";
  /** On the dock in the opening view, lifted away, then lowered in at step k. "late" and "span" are parts of the half step before k. */
  const arrive = (k, late = 0, span = .55, from = 15) => (t) => {
    const gone = smooth(.2 + late * .16, .44 + late * .1, t), a = clamp((t - (k - .5 + late * .5 * (1 - span))) / (.5 * span)), here = 1 - (1 - a) ** 3, p = t < .8 ? 1 - gone : here;
    return { y: from * (1 - p), show: p > .004, p };
  };
  const GREEN = "#3f7d5a", BLUE = "#38607f";
  function scenery() {
    part(null, ({ box, tube }) => {
      box(0, -1.4, -2.2, 21, 1.4 + Q, 10.4, CONCRETE, .1); box(0, Q - .02, 2.86, 21, .16, .28, "#e8b33a", .04);
      for (let x = -10; x <= 10; x += 2.5) { tube(x, Q + .1, 2.5, .17, .13, .28, NAVY, 14); tube(x, Q + .36, 2.5, .22, .22, .09, NAVY, 14); }
      for (let x = -9.4; x <= 9.4; x += 1.45) box(x, -.5, 3.06, .2, 1.3, .16, "#33454d", .04);
      for (const x of [-9.3, -6.7, -4.1]) box(x, Q, -2.9, .05, .012, 5.4, "#f3f5f3", 0);
      box(12.9, -.3, -1.2, 5.2, .75, 1.5, "#a98f6d", .04); for (const x of [11.4, 13.2, 15]) for (const z of [-1.8, -.6]) tube(x, -1, z, .13, .13, 1.8, "#7d684d", 10);
    });
    // The two ports, as berth signs that light up
    for (const [text, x] of [["3100", -.9], ["4100", 3.7]]) part(null, ({ box, say, lit }) => { for (const d of [-.55, .55]) box(x + d, Q, 1.55, .09, .5, .09, STEEL, .02); box(x, Q + .42, 1.55, 1.75, .82, .14, NAVY, .05); say(text, x, Q + .84, 1.62, .74, "z", NAVY, "#ffffff", 200); lit(.4, () => box(x, Q + 1.24, 1.6, 1.5, .06, .16, STEEL, .02)); });
    // Before you start: the foundations
    part(arrive(1, 0, .6), ({ box }) => { box(1.4, Q, -2.5, 9.2, .5, 4.9, GREEN, .07); });
    part(arrive(1, 1, .6), ({ box }) => { box(8.15, Q, -2.5, 3.5, .5, 4.9, BLUE, .07); });
    // Find a model: names from the reviewed catalog
    const paint = ["#dc5f22", "#2b7d96", "#e8b33a", "#f1f3f0", "#8b3a33", "#4f6d7a"], ink = ["#ffffff", "#ffffff", "#13262f", "#13262f", "#ffffff", "#ffffff"];
    BOXES.forEach(([x, y, z, name, c], i) => part((t) => { const s = arrive(5, i / (BOXES.length - 1), .2, 6.6)(t); return { ...s, y: t < .8 ? s.y * 2.4 : s.y }; }, ({ box, say }) => {
      const by = Q + y * 1.02; box(x, by, z, 2.4, 1, 1, paint[c], .04);
      for (let k = -5; k <= 5; k++) if (name === null || Math.abs(k) > 9) box(x + k * .2, by + .1, z + .5, .07, .8, .04, paint[c], .01);
      for (let k = -4; k <= 4; k++) box(x + 1.2, by + .1, z + k * .1, .04, .8, .04, paint[c], .01);
      for (let k = -5; k <= 5; k++) box(x + k * .2, by + 1, z, .07, .03, .86, paint[c], .01);
      say(name, x, by + .5, z + .5, Math.min(.44, 4 / name.length), "z", paint[c], ink[c], 110);
    }));
    part((t) => ({ y: 0, z: craneZ(t), show: true }), ({ box }) => {
      for (const x of [-10.1, -3.05]) { for (const z of [-.75, .75]) box(x, Q, z, .24, 6.7, .24, ORANGE, .04); box(x, Q, 0, .42, .34, 2.1, NAVY, .05); box(x, Q + 3.2, 0, .14, .14, 1.4, ORANGE, .02); }
      for (const z of [-.45, .45]) box(-6.58, Q + 6.7, z, 8.1, .36, .22, ORANGE, .04);
      for (let x = -10; x <= -3; x += 1.4) box(x, Q + 6.78, 0, .1, .14, .8, ORANGE, .02);
    });
    part((t) => ({ x: load(t).x, y: 0, z: craneZ(t), show: true }), ({ box }) => { box(0, Q + 6.35, 0, .9, .42, .8, NAVY, .05); });
    part((t) => ({ x: load(t).x, y: load(t).y, z: craneZ(t), show: true }), ({ box }) => { box(0, 0, 0, 2.1, .12, .5, NAVY, .03); });
    part((t) => { const l = load(t); return { x: l.x, y: l.y + .1, z: craneZ(t), show: true, tall: Math.max(.05, Q + 6.4 - l.y - .1) }; }, ({ box }) => { for (const x of [-.4, .4]) box(x, 0, 0, .03, 1, .03, "#33454d", 0); });
    // Connect a provider: the safe
    part(arrive(4, .4, .75), ({ box, tube, say, lit }) => {
      box(8.2, Q, 1.15, 1.75, 1.5, 1.25, NAVY, .1); box(8.2, Q + .12, 1.8, 1.45, 1.24, .08, "#2c5367", .05);
      say("Your keys", 8.03, Q + 1.1, 1.85, .25, "z", "#2c5367", "#ffffff", 150);
      for (let k = 0; k < 3; k++) box(8.68, Q + .32 + k * .32, 1.86, .16, .1, .08, STEEL, .02);
      box(7.75, Q + .42, 1.87, .5, .09, .08, "#e8b33a", .02); tube(7.5, Q + .32, 1.87, .04, .04, .28, "#e8b33a", 10);
      lit(4, () => box(8.2, Q + 1.5, 1.15, .3, .12, .3, "#e8b33a", .03));
    });
    // npm start: your data, the app and the gateway
    for (let k = 0; k < 4; k++) part(arrive(2, k / 3, .4), ({ tube, wrap }) => {
      const y = Q + .5 + k * .92; tube(8.15, y, -2.5, 1.45, 1.45, .92, k % 2 ? "#dfe6e6" : WHITE, 44); tube(8.15, y + .84, -2.5, 1.5, 1.5, .08, BLUE, 44);
      if (k === 3) { tube(8.15, y + .92, -2.5, 1.45, .5, .42, BLUE, 44); tube(8.15, y + 1.34, -2.5, .3, .3, .22, STEEL, 20); }
      if (k === 2) wrap("Your data", 8.15, y + .42, -2.5, 1.45, .5, WHITE, NAVY, 150);
    });
    for (let k = 0; k < 4; k++) part(arrive(2, k / 3 * .7, .38), ({ box, say, lit }) => {
      const x = -1.05, z = -2.5, y = Q + .5 + k * 1.05;
      if (k === 3) { box(x, y, z, 3.75, .16, 3.55, STEEL, .04); box(x, y + .16, z + 1.45, 3.1, .74, .14, "#00618a", .04); say("RouteDock", x, y + .53, z + 1.52, .56, "z", "#00618a", "#ffffff", 160); box(x - .9, y + .16, z - .7, .9, .5, .9, STEEL, .05); return; }
      box(x, y, z, 3.6, 1.05, 3.4, WHITE, .04);
      for (let i = 0; i < 5; i++) if (k || i !== 2) lit(.12 + ((i * 7 + k * 5) % 11) / 13, () => box(x - 1.36 + i * .68, y + .22, z + 1.7, .5, .62, .05, GLASS, .01));
      for (let i = 0; i < 4; i++) lit(.2 + ((i * 5 + k * 3) % 9) / 12, () => box(x + 1.8, y + .22, z - 1.2 + i * .8, .05, .62, .56, GLASS, .01));
      if (!k) lit(.05, () => box(x, y, z + 1.71, .62, .86, .06, GLASS, .01));
    });
    part(arrive(2, .55, .4), ({ box, lit }) => {
      const x = 3.7, z = -2.5, y = Q + .5; box(x, y, z, 4, 2.2, 3.4, "#d5dcda", .05); for (let i = -9; i <= 9; i++) if (Math.abs(i) > 3) box(x + i * .2, y + .1, z + 1.7, .05, 2, .04, "#c0cac8", .01);
      lit(.3, () => box(x, y, z + 1.72, 1.25, 1.35, .05, GLASS, .01)); for (let i = 1; i < 5; i++) box(x, y + i * .27, z + 1.75, 1.25, .03, .03, STEEL, 0);
      for (let i = 0; i < 4; i++) lit(.25 + i * .12, () => box(x + 2, y + 1.3, z - 1.2 + i * .8, .05, .5, .5, GLASS, .01));
    });
    part(arrive(2, 1, .4), ({ box, tube, say, lit }) => {
      const x = 3.7, z = -2.5, y = Q + 2.7; box(x, y, z, 4.15, .16, 3.55, STEEL, .04); box(x, y + .16, z + 1.45, 3.5, .74, .14, ORANGE, .04); say("Gateway", x, y + .53, z + 1.52, .5, "z", ORANGE, "#ffffff", 160);
      tube(x + 1.3, y + .16, z - .8, .07, .04, 2.3, STEEL, 10); for (const h of [1.2, 1.7]) box(x + 1.3, y + h, z - .8, .8, .05, .05, STEEL, .01); lit(4, () => box(x + 1.3, y + 2.44, z - .8, .13, .13, .13, "#ff6b4a", .03));
    });
    // Lamps
    part(null, ({ box, tube, lit }) => { for (const x of LAMPS) { tube(x, Q, 1.9, .07, .05, 2.5, NAVY, 10); box(x, Q + 2.46, 2.1, .1, .07, .6, NAVY, .02); lit(4, () => box(x, Q + 2.4, 2.3, .22, .07, .26, "#ffe2a6", .02)); } });
    // Create your account: the browser. Connect your tool: the second boat.
    part((t) => boat(t, -.9, 0), ({ hull, box, lit, say }) => { lit(3.2, () => hull(3.1, 1.25, .62, WHITE, "#d9c7a5")); box(-.35, .62, 0, 1.45, .62, .82, "#00618a", .07); lit(.02, () => box(-.3, .78, .42, 1.1, .3, .03, GLASS, .01)); lit(3.2, () => say("Browser", .05, .3, .625, .34, "z", WHITE, NAVY, 110)); box(-.35, 1.24, 0, 1.2, .08, .7, WHITE, .03); });
    part((t) => boat(t, 3.7, 1), ({ hull, box, tube, lit, say }) => { hull(3.3, 1.4, .72, ORANGE, "#d9c7a5"); box(-.1, .72, 0, 1.05, .85, .86, WHITE, .06); lit(.02, () => box(-.05, 1.1, .44, .8, .3, .03, GLASS, .01)); tube(-1, .72, 0, .19, .17, .8, NAVY, 16); lit(3.2, () => say("Coding tool", .02, .34, .7, .36, "z", ORANGE, "#ffffff", 110)); });
    // Where requests go: the providers
    PROVIDERS.forEach(([name, x, z, c, turn], i) => part((t) => { const p = 1 - (1 - smooth(3.45 + i * .04, 3.88 + i * .02, t)) ** 2; return { x: x + (i === 5 ? 0 : (1 - p) * 20), y: i === 5 ? -3 * (1 - p) : bob(i), z, turn, show: p > .003, bobs: 1 }; }, ({ hull, box, say, lit }) => {
      hull(5.2, 1.9, .7, NAVY, "#6d7f86"); lit(3.2, () => { box(.35, .7, 0, 3.1, 1.25, 1.35, paint[c], .05); say(name, .35, 1.33, .675, .6, "z", paint[c], ink[c], 160); }); box(-1.85, .7, 0, .8, 1.5, 1.2, WHITE, .05); lit(.05, () => box(-1.85, 1.7, .61, .6, .26, .03, GLASS, .01));
    }));
    ROUTE.forEach(([x, z], i) => part((t) => ({ x, y: bob(i * 1.7) * .6, z, show: smooth(6.45, 6.95, t) > i / ROUTE.length }), ({ tube, lit }) => { tube(0, -.15, 0, .21, .21, .2, NAVY, 14); lit(2 + i / ROUTE.length, () => tube(0, .05, 0, .17, .08, .3, "#ffe2a6", 14)); }));
  }
  const NAMES = JSON.parse(canvas.dataset.models).slice(0, 12).reverse(); // The first ones end up in front.
  const BOXES = NAMES.map((n, i) => { const cell = [[-8.05, 0, -5.6], [-5.35, 0, -5.6], [-8.05, 0, -3.9], [-5.35, 0, -3.9], [-8.05, 1, -5.6], [-5.35, 1, -5.6], [-5.35, 0, -2.2], [-8.05, 0, -2.2], [-8.05, 1, -3.9], [-5.35, 1, -3.9], [-8.05, 2, -5.6], [-5.35, 1, -2.2]][i]; return [...cell, n, [0, 1, 2, 3, 4, 5, 3, 1, 0, 2, 5, 4][i]]; });
  const PROVIDERS = [["OpenAI", 14.2, 8.6, 3, -.08], ["Anthropic", 20.2, 4.9, 0, -.04], ["Google Gemini", 21.6, -1.4, 1, .03], ["DeepSeek", 20.2, -7.4, 5, .08], ["Groq", 14.6, -11.6, 2, .1], ["Ollama", 13.4, .75, 3, 0]];
  const LAMPS = [-9.9, 1.4, 6.1, 10.1], ROUTE = [];
  for (let i = 0; i < 26; i++) { const k = i / 25; ROUTE.push([mix(6, 18.2, k), mix(5.2, 1.7, k ** 1.4) + Math.sin(k * Math.PI) * .9]); }
  let clock = 0; const bob = (i) => Math.sin(clock * .9 + i * 2.1) * .05;
  const boat = (t, x, i) => { const p = 1 - (1 - smooth(i ? 5.45 : 2.45, i ? 5.97 : 2.97, t)) ** 2, first = 1 - smooth(.18, .5, t), q = t < .8 ? first : p; return { x: x + (1 - q) * (24 - i * 3), y: bob(i * 3), z: 4.35, turn: i ? Math.PI * 0 : 0, show: q > .003 }; };
  // The crane follows the container that is on its way down.
  const load = (t) => { const s = clamp((t - 4.5) / .5), n = BOXES.length, at = s * (n - 1) / (1 - .2) - .001, i = Math.round(clamp(at - .9, 0, n - 1)), b = BOXES[i], pose = arrive(5, i / (n - 1), .2, 6.6)(t), busy = t > 4.48 && t < 5.02; return { x: busy ? b[0] : mix(-5.35, -8.05, smooth(5.0, 5.4, t) || (t < .8 ? .6 : 0)), y: Q + (busy ? Math.min(6.1, b[1] * 1.02 + 1 + pose.y) : 5.4), z: b[2], busy }; };
  const craneZ = (t) => (t > 4.48 && t < 5.02 ? load(t).z : -3.9);

  // --- Shaders
  const program = (vs, fs) => { const p = gl.createProgram(); for (const [k, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const h = gl.createShader(k); gl.shaderSource(h, `#version 300 es\nprecision highp float;precision highp sampler2DShadow;${s}`); gl.compileShader(h); gl.attachShader(p, h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(h)); } gl.linkProgram(p); const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name.replace("[0]", ""); u[n] = gl.getUniformLocation(p, n); } return { p, u }; };
  const COMMON = `uniform vec3 eye,sun,sunCol,sky,low,fog;uniform float night,time,thin;uniform sampler2DShadow shade;uniform mat4 light;
    float shadow(vec3 w,float nl){vec4 q=light*vec4(w,1.);vec3 s=q.xyz*.5+.5;if(any(lessThan(s,vec3(.01)))||any(greaterThan(s,vec3(.99))))return 1.;s.z-=.0012+.0022*(1.-nl);float a=0.;for(int i=-1;i<2;i++)for(int j=-1;j<2;j++)a+=texture(shade,vec3(s.xy+vec2(i,j)*.75/2048.,s.z));return a/9.;}
    vec3 film(vec3 c){c=c/(1.+max(c-.75,0.)*.55);return pow(clamp(c,0.,1.),vec3(1./2.2));}
    vec3 haze(vec3 c,vec3 w){float d=length(w-eye);return mix(c,fog,1.-exp(-pow(d*thin,2.4)));}`;
  let solid, water, back, depth;
  function build() {
    solid = program(`layout(location=0) in vec3 a;layout(location=1) in vec3 n;layout(location=2) in vec3 c;layout(location=3) in vec2 u;layout(location=4) in float g;uniform mat4 vp,m;out vec3 w,N,C;out vec2 U;out float G;void main(){vec4 q=m*vec4(a,1.);w=q.xyz;N=mat3(m)*n;C=c;U=u;G=g;gl_Position=vp*q;}`,
      `in vec3 w,N,C;in vec2 U;in float G;out vec4 o;${COMMON}uniform float cut,lamps,head;uniform sampler2D ink;uniform vec3 lampAt[4];
      void main(){if(cut>.5&&w.y<0.)discard;vec3 n=normalize(N),col=C;float al=1.;if(U.x>=0.){vec4 t=texture(ink,U);al=clamp((t.a-.5)/max(fwidth(t.a),.001)+.5,0.,1.);if(al<.1)discard;col=pow(t.rgb/max(t.a,.001),vec3(2.2));}
      float nl=max(dot(n,sun),0.),s=nl>0.?shadow(w,nl):0.;vec3 l=sunCol*nl*s+mix(low,sky,n.y*.5+.5);l*=mix(.62,1.,smoothstep(-.4,1.7,w.y));
      for(int i=0;i<4;i++){vec3 d=lampAt[i]-w;float r=dot(d,d);l+=vec3(1.,.66,.32)*lamps*(max(dot(n,normalize(d)),0.)*5.2/(1.6+r));}
      vec3 e=vec3(0.);if(G>0.&&G<=1.){float on=smoothstep(G*.8,G*.8+.06,lamps);e=vec3(1.,.68,.3)*on*1.25;col=mix(col,vec3(.5,.36,.2),on);}
      else if(G>=2.&&G<3.){float d=fract(head-(G-2.));e=vec3(1.,.72,.34)*(.12*night+1.7*exp(-pow(min(d,1.-d)*11.,2.)));}
      else if(G>3.5)e=col*lamps*2.2;else if(G>3.)e=col*lamps*.6;
      vec3 v=normalize(eye-w),h=normalize(v+sun);float sp=pow(max(dot(n,h),0.),42.)*.22*s;
      o=vec4(film(haze(col*l+e+sunCol*sp,w)),al);}`);
    water = program(`layout(location=0) in vec2 a;uniform mat4 vp;out vec3 w;out vec4 q;void main(){w=vec3(a.x*190.,0.,a.y*190.);q=vp*vec4(w,1.);gl_Position=q;}`,
      `in vec3 w;in vec4 q;out vec4 o;${COMMON}uniform sampler2D mirror;
      vec2 wave(vec2 p){vec2 g=vec2(0.);float a=.042,f=1.05;vec2 d=vec2(.8,.6);for(int i=0;i<5;i++){float x=dot(p,d)*f+time*(.75+.22*float(i));g+=d*a*f*cos(x+sin(dot(p,d.yx)*f*.45));a*=.58;f*=1.83;d=mat2(.36,.93,-.93,.36)*d;}return g;}
      void main(){float dist=length(w-eye);vec2 g=wave(w.xz)/(1.+dist*.035);vec3 n=normalize(vec3(-g.x,1.,-g.y)),v=normalize(eye-w);float fr=.04+.96*pow(1.-max(dot(n,v),0.),4.2);
      vec2 uv=q.xy/q.w*.5+.5;vec3 r=pow(textureLod(mirror,clamp(uv+g*vec2(.05,.13),.002,.998),1.6+length(g)*2.).rgb,vec3(2.2));
      float s=shadow(w,1.);vec3 deep=mix(vec3(.018,.125,.17),vec3(.004,.014,.026),night)*(.62+.38*s);vec3 c=mix(deep,r,clamp(fr+.13+.12*night,0.,1.));
      c+=sunCol*pow(max(dot(n,normalize(v+sun)),0.),260.)*.8*s;o=vec4(film(haze(c,w)),1.);}`);
    back = program(`layout(location=0) in vec2 a;out vec2 p;void main(){p=a;gl_Position=vec4(a,.9999,1.);}`, `in vec2 p;out vec4 o;uniform vec3 fog,top;uniform float line,flip;void main(){float y=(p.y*flip-line);o=vec4(pow(mix(fog,top,smoothstep(0.,1.15,y)),vec3(1./2.2)),1.);}`);
    depth = program(`layout(location=0) in vec3 a;uniform mat4 vp,m;void main(){gl_Position=vp*m*vec4(a,1.);}`, `void main(){}`);
  }
  let flat, shadeTex, shadeBuf, mirTex, mirBuf, mirDepth, inkTex, W = 0, H = 0, mw = 0, mh = 0, scale = 1;
  function upload() {
    for (const g of groups) { g.vao = gl.createVertexArray(); gl.bindVertexArray(g.vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, g.data, gl.STATIC_DRAW); [[3, 0], [3, 12], [3, 24], [2, 36], [1, 44]].forEach(([n, at], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 48, at); }); }
    flat = gl.createVertexArray(); gl.bindVertexArray(flat); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    inkTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, inkTex); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const af = gl.getExtension("EXT_texture_filter_anisotropic"); if (af) gl.texParameterf(gl.TEXTURE_2D, af.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    shadeTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, shadeTex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, 2048, 2048); for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE]]) gl.texParameteri(gl.TEXTURE_2D, k, x);
    shadeBuf = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, shadeBuf); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadeTex, 0); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
    mirBuf = gl.createFramebuffer(); mirTex = gl.createTexture(); mirDepth = gl.createRenderbuffer(); W = 0;
  }
  function size() {
    const r = canvas.getBoundingClientRect(), k = Math.min(devicePixelRatio || 1, 1.75) * scale, w = Math.max(1, Math.round(r.width * k)), h = Math.max(1, Math.round(r.height * k));
    if (w === W && h === H) return; canvas.width = W = w; canvas.height = H = h; mw = w >> 1 || 1; mh = h >> 1 || 1;
    gl.bindTexture(gl.TEXTURE_2D, mirTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, mw, mh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); for (const [q, x] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, q, x);
    gl.bindRenderbuffer(gl.RENDERBUFFER, mirDepth); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, mw, mh); gl.bindFramebuffer(gl.FRAMEBUFFER, mirBuf); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, mirTex, 0); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, mirDepth);
  }

  // --- Camera: target x y z, distance, turn, height angle. One entry per step.
  const SHOTS = [[-.3, 3, -1, 36, .27, .18], [3.6, 1, -1.4, 23.5, .16, .46], [3.3, 2.7, -2, 23.5, -.12, .24], [-.6, 2.4, 1, 14, .24, .2], [13.6, .9, -.2, 29, -.2, .42], [-5.7, 2.6, -3.2, 17.5, .42, .34], [3.4, 2, 1.2, 14.5, .24, .2], [13.4, .6, -2, 41, -.06, .55]];
  const shot = (t) => { const i = clamp(Math.floor(t), 0, SHOTS.length - 1), j = Math.min(i + 1, SHOTS.length - 1), k = smooth(.12, .82, t - i); return SHOTS[i].map((a, n) => mix(a, SHOTS[j][n], k)); };
  const tone = (list, k) => { const i = Math.min(Math.floor(k), list.length - 2), f = k - i; return rgb(list[i]).map((a, n) => mix(a, rgb(list[i + 1])[n], f)); };

  function draw(t, seconds) {
    clock = seconds; size();
    const wide = innerWidth > 1152, asp = W / H, nightness = smooth(6.5, 6.98, t), lamps = smooth(6.68, 7, t), k = nightness * 2;
    let [x, y, z, d, turn, up] = shot(t); turn += lean.x * .05; up = Math.max(.08, up + lean.y * .025 + arrival * .1); d *= 1 + arrival * .22; const intro = 1 - smooth(.3, .7, t), squat = wide ? 0 : smooth(.7, 1.1, asp); if (!wide) d *= clamp(1.25 / Math.max(asp, .45), 1, 1.9) * mix(1, 1.42, intro * squat); else d *= clamp(1.72 / asp, 1, 1.5);
    const eye = [x + Math.sin(turn) * Math.cos(up) * d, y + Math.sin(up) * d, z + Math.cos(turn) * Math.cos(up) * d], V = look(eye, [x, y, z]);
    const P = wide ? persp(.56, asp, .5, 320, mix(.385, .36, smooth(.3, .9, t)), mix(-.1, 0, smooth(.2, .8, t))) : persp(.62, asp, .5, 320, 0, mix(.46, mix(-.34, -.5, squat), intro)), VP = mul(P, V);
    const fog = tone(["#e3ebeb", "#e7a988", "#21394a"], k), top = tone(["#a5c5d1", "#4d6b8c", "#0b1a27"], k), sun = unit([mix(.62, .9, nightness), mix(.95, .34, nightness), mix(.62, .5, nightness)]);
    const env = { eye, sun, sunCol: tone(["#fff6e6", "#ffb27a", "#33506b"], k).map((c) => c * mix(1.02, .5, nightness)), sky: tone(["#a9c0cc", "#8f8fae", "#476884"], k).map((c) => c * 1.02), low: tone(["#8b9391", "#7b6a72", "#2b4354"], k), fog };
    const LV = mul(ortho(17, 1, 70), look([sun[0] * 36, sun[1] * 36, sun[2] * 36 - 1.5], [0, 0, -1.5]));
    const list = groups.map((g) => ({ g, s: g.anim ? g.anim(t) : { show: true } })).filter((o) => o.s.show).map(({ g, s }) => ({ g, m: move(s.x ?? 0, s.y ?? 0, s.z ?? 0, s.turn ?? 0, s.tall ?? 1) }));
    const all = (u) => { for (const { g, m } of list) { gl.uniformMatrix4fv(u.m, false, m); gl.bindVertexArray(g.vao); gl.drawArrays(gl.TRIANGLES, 0, g.count); } };
    const set = ({ p, u }, vp) => { gl.useProgram(p); gl.uniformMatrix4fv(u.vp, false, vp); for (const [n, val] of Object.entries(env)) if (u[n]) gl.uniform3fv(u[n], val); if (u.night) gl.uniform1f(u.night, nightness); if (u.time) gl.uniform1f(u.time, seconds); if (u.thin) gl.uniform1f(u.thin, .0088 * Math.min(1, 38 / d)); if (u.light) gl.uniformMatrix4fv(u.light, false, LV); if (u.shade) gl.uniform1i(u.shade, 0); if (u.lampAt) { gl.uniform1i(u.ink, 1); gl.uniform1f(u.lamps, lamps); gl.uniform1f(u.head, seconds * .16); gl.uniform3fv(u.lampAt, LAMPS.flatMap((q) => [q, Q + 2.2, 2.4])); } return u; };
    const sky = (flip) => { gl.useProgram(back.p); const f = [x - eye[0], 0, z - eye[2]], far = [eye[0] + f[0] * 400, 0, eye[2] + f[2] * 400, 1], cy = VP[1] * far[0] + VP[5] * eye[1] + VP[9] * far[2] + VP[13], cw = VP[3] * far[0] + VP[7] * eye[1] + VP[11] * far[2] + VP[15]; gl.uniform1f(back.u.line, cy / cw); gl.uniform1f(back.u.flip, flip); gl.uniform3fv(back.u.fog, fog); gl.uniform3fv(back.u.top, top); gl.bindVertexArray(flat); gl.depthMask(false); gl.disable(gl.CULL_FACE); gl.drawArrays(gl.TRIANGLES, 0, 6); gl.enable(gl.CULL_FACE); gl.depthMask(true); };
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, inkTex); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null);
    // Shadows
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadeBuf); gl.viewport(0, 0, 2048, 2048); gl.clear(gl.DEPTH_BUFFER_BIT); gl.useProgram(depth.p); gl.uniformMatrix4fv(depth.u.vp, false, LV); gl.disable(gl.CULL_FACE); all(depth.u); gl.enable(gl.CULL_FACE);
    // Reflection
    gl.bindTexture(gl.TEXTURE_2D, shadeTex); gl.bindFramebuffer(gl.FRAMEBUFFER, mirBuf); gl.viewport(0, 0, mw, mh); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); { // The mirrored sky: what is above the horizon, turned upside down.
      const RV = mul(VP, new Float32Array([1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])); mirrorSky(fog, top, VP, eye, x, z); gl.frontFace(gl.CW); const u = set(solid, RV); gl.uniform1f(u.cut, 1); all(u); gl.frontFace(gl.CCW); }
    // The picture
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.clear(gl.DEPTH_BUFFER_BIT); sky(1);
    { const u = set(solid, VP); gl.uniform1f(u.cut, 0); all(u); }
    { const u = set(water, VP); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, mirTex); gl.generateMipmap(gl.TEXTURE_2D); gl.uniform1i(u.mirror, 2); gl.activeTexture(gl.TEXTURE0); gl.bindVertexArray(flat); gl.disable(gl.CULL_FACE); gl.drawArrays(gl.TRIANGLES, 0, 6); gl.enable(gl.CULL_FACE); }
  }
  function mirrorSky(fog, top, VP, eye, x, z) { gl.useProgram(back.p); const f = [(x - eye[0]) * 400 + eye[0], (z - eye[2]) * 400 + eye[2]], cy = VP[1] * f[0] + VP[5] * eye[1] + VP[9] * f[1] + VP[13], cw = VP[3] * f[0] + VP[7] * eye[1] + VP[11] * f[1] + VP[15]; gl.uniform1f(back.u.line, -cy / cw); gl.uniform1f(back.u.flip, -1); gl.uniform3fv(back.u.fog, fog); gl.uniform3fv(back.u.top, top); gl.bindVertexArray(flat); gl.depthMask(false); gl.disable(gl.CULL_FACE); gl.drawArrays(gl.TRIANGLES, 0, 6); gl.enable(gl.CULL_FACE); gl.depthMask(true); }

  // --- Run
  // The camera glides in once, and leans a little towards the pointer.
  const lean = { x: 0, y: 0, tx: 0, ty: 0 }; let arrival = 0, born = 0;
  if (matchMedia("(hover: hover) and (pointer: fine)").matches) addEventListener("pointermove", (e) => { lean.tx = 1 - e.clientX / innerWidth * 2; lean.ty = e.clientY / innerHeight * 2 - 1; }, { passive: true });
  let ready = false, now = 0, last = 0, busy = false, slow = 0, frames = 0;
  const visible = () => stage.getBoundingClientRect().bottom > 0 && !document.hidden;
  function frame(ms) {
    busy = false; if (!visible() || gl.isContextLost()) return;
    const goal = place(scrollY), dt = Math.min(.1, (ms - last) / 1000 || .016); last = ms;
    if (still.matches) now = Math.min(7, Math.round(goal + .22)); else now += (goal - now) * (1 - Math.exp(-dt * 9)); if (Math.abs(goal - now) < .0004) now = goal;
    born ||= ms; if (still.matches) { lean.x = lean.y = arrival = 0; } else { const k = 1 - Math.exp(-dt * 3); lean.x += (lean.tx - lean.x) * k; lean.y += (lean.ty - lean.y) * k; arrival = (1 - clamp((ms - born) / 2200)) ** 3; }
    theme(now); draw(now, still.matches ? 4 : ms / 1000);
    // A computer that cannot keep up gets a smaller picture instead of a stutter.
    if (!still.matches) { frames++; if (dt > .03) slow++; if (frames >= 50) { if (slow > 25 && scale > .55) scale *= .8; frames = slow = 0; } ask(); }
  }
  const ask = () => { if (ready && !busy) { busy = true; requestAnimationFrame(frame); } };
  const start = async () => {
    try { await Promise.all([document.fonts.load("600 100px Plex", "Aa0"), document.fonts.ready]); } catch { /* the system font is used */ }
    if (!groups.length) scenery();
    try { build(); upload(); } catch (e) { console.error(e); root.classList.add("no3d"); return; }
    ready = true; measure(); now = place(scrollY); ask();
  };
  addEventListener("scroll", () => { theme(now); ask(); }, { passive: true }); addEventListener("resize", () => { measure(); ask(); }); document.addEventListener("visibilitychange", ask); still.addEventListener("change", ask);
  new ResizeObserver(() => { measure(); ask(); }).observe(document.body);
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); ready = false; }); canvas.addEventListener("webglcontextrestored", start);
  start();
})();
