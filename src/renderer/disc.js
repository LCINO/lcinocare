'use strict';
/* LcinoCare — the 3D storage disc.
   One WebGL canvas, moved into whichever visible element has the class "disc".
   Every slice is real: violet is used space, dark is free space, magenta is
   what can be removed (data-bytes on the element). data-scan runs a light round
   the disc. It draws only while the window is in use, and at half speed when
   nothing is moving, so it stays easy on the battery. */
(() => {
  const FRAG = `precision highp float;
  uniform vec2 R, tilt; uniform float t, safe, free, lift, scan, fly, spin, grow;
  const float PI = 3.14159265;
  vec2 rot(vec2 p, float a) { float s = sin(a), c = cos(a); return vec2(c*p.x - s*p.y, s*p.x + c*p.y); }
  float pie(vec2 p, float a, float r) {
    vec2 c = vec2(sin(a), cos(a)); p.x = abs(p.x);
    float l = length(p) - r, m = length(p - c*clamp(dot(p, c), 0., r));
    return max(l, m*sign(c.y*p.x - c.x*p.y));
  }
  float slab(vec3 p, float mid, float h, float hy, float rOut, float rIn) {
    vec2 q = rot(p.xz, mid);
    float d = max(pie(q, h, rOut), rIn - length(p.xz)) + .063;
    vec2 w = vec2(d, abs(p.y) - hy + .035);
    return min(max(w.x, w.y), 0.) + length(max(w, 0.)) - .035;
  }
  vec3 parts(vec3 p) {
    float hS = max(safe, .0005)*PI, hU = max(1. - free - safe, .001)*PI*grow, hF = max(free*PI*grow, .0005);
    float a = slab(p, hS + hU, hU, .17, 1., .40);
    vec3 ps = p - vec3(0., .09*lift + fly*2.4, .17*lift + fly*.5); ps.xy = rot(ps.xy, fly*1.2);
    float b = safe < .004 || fly > .98 ? 9. : slab(ps, 0., hS, .25, 1.02, .40);
    float c = free < .004 ? 9. : slab(p + vec3(0., .07, 0.), -(hS + hF), hF, .07, .97, .43);
    return vec3(a, b, c);
  }
  vec3 obj(vec3 p) { return vec3(rot(p.xz, spin), p.y).xzy; }
  float map(vec3 p) { vec3 d = parts(obj(p)); return min(d.x, min(d.y, d.z)); }
  vec3 normal(vec3 p) {
    vec2 e = vec2(.0015, -.0015);
    return normalize(e.xyy*map(p + e.xyy) + e.yyx*map(p + e.yyx) + e.yxy*map(p + e.yxy) + e.xxx*map(p + e.xxx));
  }
  float soft(vec2 p, vec2 b, float s) { return 1. - smoothstep(0., s, length(max(abs(p) - b, 0.))); }
  vec3 env(vec3 d) {
    vec3 c = mix(vec3(.05, .015, .12), vec3(.34, .24, .62), smoothstep(-.3, 1., d.y));
    if (d.y > .05) c += vec3(1.25, 1.2, 1.4)*soft(d.xz/d.y - vec2(-.55, -.9), vec2(.5, .28), .25);
    c += vec3(1.08, .22, .76)*soft(vec2(atan(d.x, -d.z) - 1.2, d.y - .15), vec2(.22, .3), .35);
    return c + vec3(.4, .36, .96)*soft(vec2(atan(d.x, -d.z) + 1.7, d.y - .1), vec2(.2, .35), .35);
  }
  float occlusion(vec3 p, vec3 n) {
    float o = 0., s = 1.;
    for (int i = 1; i < 5; i++) { float h = .05*float(i); o += (h - map(p + n*h))*s; s *= .7; }
    return clamp(1. - 2.2*o, 0., 1.);
  }
  float shadow(vec3 p, vec3 l) {
    float r = 1., k = .03;
    for (int i = 0; i < 18; i++) { float h = map(p + l*k); r = min(r, 9.*h/k); k += clamp(h, .03, .16); if (h < .002 || k > 2.) break; }
    return clamp(r, 0., 1.);
  }
  void main() {
    vec2 u = (2.*gl_FragCoord.xy - R)/R.y;
    float ang = tilt.x*.22, el = .62 + tilt.y*.14;
    vec3 ro = 5.4*vec3(sin(ang)*cos(el), sin(el), cos(ang)*cos(el));
    vec3 f = normalize(vec3(0., -.02, 0.) - ro), r = normalize(cross(f, vec3(0, 1, 0))), up = cross(r, f);
    vec3 rd = normalize(f*3.55 + r*u.x + up*u.y);
    float k = 3.6, d, near = 9.; bool hit = false;
    for (int i = 0; i < 80; i++) { d = map(ro + rd*k); near = min(near, d/k); if (d < .0012) { hit = true; break; } k += d*.9; if (k > 8.5) break; }
    vec4 o = vec4(0.);
    vec3 L = normalize(vec3(-.45, .95, .35));
    if (hit) {
      vec3 p = ro + rd*k, n = normal(p), q = obj(p), pr = parts(q), rf = reflect(rd, n);
      float fr = .05 + .95*pow(1. - max(dot(n, -rd), 0.), 5.), df = max(dot(n, L), 0.), occ = occlusion(p, n), sh = mix(.35, 1., shadow(p + n*.01, L));
      vec3 alb, em = vec3(0.); float gloss = .75;
      if (pr.y < pr.x && pr.y < pr.z) { alb = vec3(.86, .045, .50); em = vec3(.42, .0, .24)*(.55 + .18*sin(t*1.6)); }
      else if (pr.x < pr.z) alb = mix(vec3(.24, .10, .66), vec3(.40, .22, .92), smoothstep(-.2, .2, q.y));
      else { alb = vec3(.10, .06, .24); gloss = 1.2; }
      vec3 c = alb*(.34 + 1.05*df*sh + .28*max(n.y, 0.))*mix(.35, 1., occ) + em;
      c += env(rf)*(fr + .09)*gloss*mix(.4, 1., occ);
      c += vec3(1., .95, 1.)*pow(max(dot(rf, L), 0.), 60.)*.7*sh;
      if (scan > .01) {
        float s = mod(t*3.2 - atan(q.x, q.z), 2.*PI);
        c += vec3(1., .28, .78)*scan*(exp(-s*2.4)*.85 + exp(-s*26.)*1.3)*(.35 + .65*max(n.y, 0.));
      }
      o = vec4(clamp(pow(c/(1. + .22*c), vec3(.92)), 0., 1.), 1.);
    } else {
      float a = clamp(1. - near*R.y*1.1, 0., 1.)*.6;
      o = vec4(vec3(.30, .17, .62)*a, a);
      float g = (-.36 - ro.y)/rd.y;
      if (g > 0.) {
        vec3 p = ro + rd*g;
        float s = exp(-max(length(p.xz + vec2(-.08, .02)) - .72, 0.)*4.2)*.62;
        float m = exp(-length(p.xz - rot(vec2(0., 1.05), -spin))*3.4)*.5*smoothstep(.0, .02, safe)*(1. - fly);
        o.rgb += (1. - o.a)*vec3(.85, .05, .55)*m; o.a += (1. - o.a)*s;
      }
    }
    gl_FragColor = o;
  }`;

  const NAMES = ['safe', 'free', 'lift', 'scan', 'fly', 'spin', 'grow', 't'];
  const now = { safe: 0, free: 0.1, lift: 1, scan: 0, tx: 0, ty: 0, grow: 0.02 };
  const goal = { ...now, grow: 1 };
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  let disk = null; // { totalBytes, freeBytes }
  let host = null, section = null, fly = 0, flying = null;
  let gl = null, loc = {}, last = 0, drawn = 0, queued = false, busyUntil = 0;

  function setup() {
    gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' });
    if (!gl) return false;
    const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const prog = gl.createProgram();
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, 'attribute vec2 p; void main() { gl_Position = vec4(p, 0, 1); }'));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { gl = null; return false; }
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    for (const n of [...NAMES, 'R', 'tilt']) loc[n] = gl.getUniformLocation(prog, n);
    return true;
  }

  const wake = (ms = 1500) => {
    busyUntil = Math.max(busyUntil, performance.now() + ms);
    if (!queued && gl && host) { queued = true; last = performance.now(); requestAnimationFrame(frame); }
  };

  function frame(ms) {
    queued = false;
    if (!host || !host.isConnected || document.hidden) return;
    const moving = Object.keys(now).some((n) => Math.abs(goal[n] - now[n]) > 0.004);
    const active = ms < busyUntil || moving || goal.scan > 0 || flying;
    // nothing to animate: keep the last picture until something changes
    if (!active && (still.matches || !document.hasFocus())) return;
    queued = true;
    requestAnimationFrame(frame);
    if (!active && ms - drawn < 30) return;
    const dt = Math.min(0.06, (ms - last) / 1000 || 0.016);
    last = drawn = ms;
    const rate = { grow: 2.6, safe: 6 };
    for (const n of Object.keys(now)) {
      const to = n === 'safe' && fly && !flying ? 0 : goal[n]; // the gap closes first
      now[n] = still.matches ? to : now[n] + (to - now[n]) * (1 - Math.exp(-dt * (rate[n] || 5)));
    }
    if (flying) {
      fly = still.matches ? 1 : Math.min(1, fly + dt * 1.25);
      if (fly >= 1) { const done = flying; flying = null; done(); wake(); }
    } else if (fly && now.safe < 0.004) fly = 0; // the gap has closed, a new slice may appear
    const dpr = Math.min(window.devicePixelRatio || 1, 2) * 1.35;
    const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const t = still.matches ? 0 : ms / 1000;
    const v = { ...now, t, fly: fly * fly, spin: -0.55 + Math.sin(t * 0.42) * 0.2 };
    gl.viewport(0, 0, w, h);
    gl.uniform2f(loc.R, w, h);
    gl.uniform2f(loc.tilt, now.tx, now.ty);
    for (const n of NAMES) gl.uniform1f(loc[n], v[n]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // Read the slices from the element that holds the disc right now.
  function read() {
    if (!host) return;
    const total = disk ? disk.totalBytes : 0;
    const bytes = Number(host.dataset.bytes) || 0;
    if (!flying) goal.safe = bytes > 0 && total ? Math.min(0.6, Math.max(0.02, bytes / total)) : 0; // a tiny slice still has to be visible
    goal.free = total ? Math.min(0.9, disk.freeBytes / total) : 0.1;
    goal.scan = host.hasAttribute('data-scan') ? 1 : 0;
    wake();
  }

  function attach() {
    const next = [...document.querySelectorAll('.view:not(.hidden) .disc')].pop() || null;
    if (next === host) return;
    host = next;
    if (!host) { canvas.remove(); section = null; return; }
    if (gl === null && !setup()) { document.body.classList.add('no-disc'); return; }
    host.appendChild(canvas);
    const view = host.closest('.view');
    if (view !== section) { section = view; now.grow = 0.02; now.safe = 0; if (!flying) fly = 0; } // a new page: the disc opens up
    read();
  }

  const api = {
    // Markup for a page. bytes = what the magenta slice stands for.
    html: (bytes = 0, cls = '') => `<div class="disc ${cls}" data-bytes="${bytes || 0}" aria-hidden="true"></div>`,
    set: (bytes) => { if (host) { host.dataset.bytes = bytes || 0; read(); } },
    setDisk: (d) => { if (d && d.totalBytes) { disk = d; read(); } },
    // The removable slice flies off. Resolves when it is gone.
    fly: () => {
      if (!gl || !host || !goal.safe || document.hidden) return Promise.resolve();
      fly = 0.001;
      return new Promise((done) => { flying = done; wake(2500); setTimeout(() => { if (flying === done) { flying = null; fly = 0; done(); } }, 2000); });
    }
  };
  window.LcinoDisc = api;

  document.addEventListener('DOMContentLoaded', () => {
    new MutationObserver(attach).observe(document.getElementById('content'), { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    document.addEventListener('pointermove', (e) => {
      const hero = host && host.closest('.hero');
      if (!hero) return;
      const over = hero.contains(e.target);
      const b = over && hero.getBoundingClientRect();
      const x = over ? ((e.clientX - b.left) / b.width - 0.5) * 2 : 0;
      const y = over ? ((e.clientY - b.top) / b.height - 0.5) * 2 : 0;
      if (x === goal.tx && y === goal.ty) return;
      goal.tx = x; goal.ty = y;
      wake(900);
    }, { passive: true });
    // background windows keep a still picture
    const awake = () => { document.body.classList.toggle('asleep', !document.hasFocus()); wake(); };
    window.addEventListener('focus', awake);
    window.addEventListener('blur', awake);
    window.addEventListener('resize', () => wake());
    document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
  });
})();
