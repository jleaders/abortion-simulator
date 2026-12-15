/* =====================================================================
   ABORTION SIMULATOR — "a healthcare simulator"
   three.js r149 (UMD via CDN) · no build step · open index.html
   ===================================================================== */
(function () {
'use strict';

if (typeof THREE === 'undefined') {
  document.getElementById('nocdn').classList.remove('hidden');
  return;
}

/* ---------------- constants (single source of truth) ---------------- */
const AVG_FEE         = 560;            // avg US first-trimester abortion cost ($)
const ABORTS_PER_YEAR = 900000;         // US per-year scale
const YEARS_SINCE_ROE = 2026 - 1973;    // 53 years
const ABORTS_SINCE_ROE = ABORTS_PER_YEAR * YEARS_SINCE_ROE; // ≈ 47.7 M

const FETUS_Y = 1.15;               // fetus hangs suspended at this height inside the cavity
const CUT_TIME    = 1.35;               // seconds of held mouse to sever one part
const fmt = n => n.toLocaleString('en-US');

/* ---------------- DOM ---------------- */
const $ = id => document.getElementById(id);
const canvas = $('c'), fadeEl = $('fade'), vignetteEl = $('vignette');
const hudEl = $('hud'), hintEl = $('hud-hint'), cutuiEl = $('cutui'),
      cutLabelEl = $('cut-label'), cutFillEl = $('cut-fill');
const epiCapEl = $('epi-cap');
const uiIntro = $('ui-intro'), payoutEl = $('payout'), endEl = $('end');
let capTimer = 0;
function epiFlash(txt, ms) {
  epiCapEl.textContent = txt;
  epiCapEl.classList.add('show');
  clearTimeout(capTimer);
  capTimer = setTimeout(() => epiCapEl.classList.remove('show'), ms);
}

/* ---------------- renderer ---------------- */
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputEncoding = THREE.sRGBEncoding;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

/* ---------------- game state ---------------- */
let state = 'intro';                    // intro | surgery | payout | epilogue | end
let tally = 0, patientNum = 1;
const clock = new THREE.Clock();

function fadeTo(fn) {
  fadeEl.classList.add('on');
  setTimeout(() => { fn(); fadeEl.classList.remove('on'); }, 480);
}
const show = el => el.classList.remove('hidden');
const hide = el => el.classList.add('hidden');

/* ---------------- audio (synthesized — no assets) ---------------- */
const Sfx = {
  ctx: null, master: null, noiseBuf: null, muted: false, drone: null,
  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.55;
    this.master.connect(this.ctx.destination);
    const len = this.ctx.sampleRate;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  },
  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); },
  tone(f, dur, type, vol, when, glide) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + (when || 0);
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t0);
    if (glide) o.frequency.exponentialRampToValueAtTime(Math.max(1, glide), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(this.master);
    o.start(t0); o.stop(t0 + dur + 0.05);
  },
  noise(dur, vol, type, freq, when) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + (when || 0);
    const s = this.ctx.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
    const f = this.ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    s.connect(f); f.connect(g); g.connect(this.master);
    s.start(t0); s.stop(t0 + dur + 0.05);
  },
  thump()  { this.tone(58, 0.16, 'sine', 0.5, 0, 40); this.tone(50, 0.2, 'sine', 0.38, 0.24, 36); },
  tick()   { this.noise(0.05, 0.14, 'bandpass', 2400); },
  squelch(){ this.noise(0.14, 0.28, 'lowpass', 700); this.tone(160, 0.18, 'triangle', 0.16, 0, 70); },
  pop()    { this.noise(0.1, 0.45, 'lowpass', 420); this.tone(120, 0.3, 'sine', 0.5, 0, 38); },
  cash()   { this.tone(1250, 0.09, 'square', 0.09); this.tone(1650, 0.14, 'square', 0.08, 0.1); this.noise(0.05, 0.16, 'highpass', 3000); },
  chime()  { [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 1.6, 'sine', 0.06, i * 0.18)); },
  rumble() { this.noise(2.2, 0.35, 'lowpass', 140); },
  droneOn() {
    if (!this.ctx || this.drone) return;
    const o = this.ctx.createOscillator(); o.type = 'sine'; o.frequency.value = 46;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, this.ctx.currentTime);
    g.gain.linearRampToValueAtTime(0.05, this.ctx.currentTime + 2);
    o.connect(g); g.connect(this.master); o.start();
    this.drone = { o, g };
  },
  droneOff() {
    if (!this.drone) return;
    const d = this.drone; this.drone = null;
    d.g.gain.linearRampToValueAtTime(0.0001, this.ctx.currentTime + 0.8);
    d.o.stop(this.ctx.currentTime + 1);
  },
  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.55;
    return this.muted;
  },
};

/* ---------------- canvas-texture helpers (signage) ---------------- */
function drawHeart(g, x, y, s, color) {
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(x, y + s * 0.72);
  g.bezierCurveTo(x - s * 1.5, y - s * 0.25, x - s * 0.8, y - s * 1.1, x, y - s * 0.35);
  g.bezierCurveTo(x + s * 0.8, y - s * 1.1, x + s * 1.5, y - s * 0.25, x, y + s * 0.72);
  g.fill();
}
function drawCross(g, x, y, s, color) {
  g.fillStyle = color;
  const t = s * 0.36;
  g.fillRect(x - t / 2, y - s, t, s * 2);
  g.fillRect(x - s, y - t / 2, s * 2, t);
}
function makeSignTexture(o) {
  const w = o.w || 512, h = o.h || 128;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = o.bg || '#ffffff'; g.fillRect(0, 0, w, h);
  if (o.border !== false) {
    g.strokeStyle = o.borderColor || '#cfe3e0'; g.lineWidth = 6;
    g.strokeRect(4, 4, w - 8, h - 8);
  }
  let textX = w / 2;
  if (o.glyph) {
    const gc = o.glyph === 'heart' ? '#e2574c' : '#2a9d8f';
    const gs = Math.min(h * 0.3, 34);
    if (o.glyphTop) {
      if (o.glyph === 'heart') drawHeart(g, w / 2, h * 0.22, gs * 1.25, gc);
      else drawCross(g, w / 2, h * 0.22, gs * 1.25, gc);
    } else {
      if (o.glyph === 'heart') drawHeart(g, 52, h / 2, gs, gc);
      else drawCross(g, 52, h / 2, gs, gc);
      textX = (w + 92) / 2;
    }
  }
  const fs = o.fontSize || 44;
  g.fillStyle = o.fg || '#166e66';
  g.font = fs + 'px ' + (o.font || 'Georgia, serif');
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const lines = o.lines || [''];
  const lh = fs * 1.18;
  const y0 = h / 2 - (lines.length - 1) * lh / 2 + (o.glyphTop ? h * 0.14 : 0);
  lines.forEach((ln, i) => g.fillText(ln, textX, y0 + i * lh));
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  return t;
}
function signPlane(tex, w, h, doubleSide) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map: tex, side: doubleSide ? THREE.DoubleSide : THREE.FrontSide })
  );
  return m;
}

/* =====================================================================
   INTRO SCENE — wholesome clinic exterior
   Frames: y-up, right-handed. Ground plane rotated -PI/2 about x faces +y.
   Camera sits on +z looking toward -z, so screen-right == world +x.
   ===================================================================== */
const introScene = new THREE.Scene();
introScene.background = new THREE.Color(0xbfe3f2);
introScene.fog = new THREE.Fog(0xdcecf4, 45, 150);
const introCam = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 400);

let heartPoints = null, heartVel = null;
const npcs = [];
function bubbleTexture(text) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 170;
  const g = c.getContext('2d');
  g.font = '600 38px Georgia, serif';
  const w = Math.min(504, g.measureText(text).width + 56);
  const x0 = (512 - w) / 2, y0 = 6, hh = 112;
  g.fillStyle = 'rgba(255,255,255,0.96)';
  g.beginPath();
  if (g.roundRect) g.roundRect(x0, y0, w, hh, 26); else g.rect(x0, y0, w, hh);
  g.fill();
  g.beginPath();
  g.moveTo(242, y0 + hh); g.lineTo(270, y0 + hh); g.lineTo(256, y0 + hh + 24);
  g.closePath(); g.fill();
  g.fillStyle = '#155e63'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 256, y0 + hh / 2, 470);
  return new THREE.CanvasTexture(c);
}
function makeNPC(S, x, z, rotY, color, coat, clip, lines) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.85, 10), new THREE.MeshLambertMaterial({ color }));
  body.position.y = 0.62; body.castShadow = true; g.add(body);
  if (coat) {
    const cm = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.26, 0.72, 10), new THREE.MeshLambertMaterial({ color: 0xf4f6f7 }));
    cm.position.y = 0.58; cm.castShadow = true; g.add(cm);
  }
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10), new THREE.MeshLambertMaterial({ color: 0xe8b48f }));
  head.position.y = 1.22; head.castShadow = true; g.add(head);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.185, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.42), new THREE.MeshLambertMaterial({ color: 0x4a3226 }));
  hair.position.y = 1.24; hair.castShadow = true; g.add(hair);
  for (const s of [1, -1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.028, 6, 6), new THREE.MeshLambertMaterial({ color: 0x2a1a16 }));
    eye.position.set(0.062 * s, 1.2, 0.155); g.add(eye);
  }
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.035, 6, 12), new THREE.MeshLambertMaterial({ color: 0xf4f6f7 }));
  collar.position.y = 1.02; collar.rotation.x = Math.PI / 2; g.add(collar);
  for (const s of [1, -1]) {
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.42, 2, 8), new THREE.MeshLambertMaterial({ color: coat ? 0xf4f6f7 : color }));
    arm.position.set(0.24 * s, 0.78, 0); arm.rotation.z = 0.18 * s; arm.castShadow = true; g.add(arm);
  }
  if (clip) {
    const cb = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.3, 0.02), new THREE.MeshLambertMaterial({ color: 0xb98d5f }));
    cb.position.set(0.26, 0.86, 0.14); cb.rotation.x = -0.5; g.add(cb);
  }
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false }));
  sp.position.y = 1.74; sp.scale.set(1.5, 0.5, 1); sp.visible = false;
  g.add(sp);
  g.position.set(x, 0, z); g.rotation.y = rotY;
  S.add(g);
  npcs.push({ sp, lines, li: 0, t: 0.8 + npcs.length * 1.3 });
}
const bubbleNdc = new THREE.Vector3();
function introBubbleOnScreen(n) {
  n.sp.getWorldPosition(bubbleNdc).project(introCam);
  const x = bubbleNdc.x, y = bubbleNdc.y;
  if (Math.abs(x) > 0.72 || bubbleNdc.z >= 1) return false;
  return !(Math.abs(x) < 0.36 && y > -0.45 && y < 0.5);   // behind the title card
}
function updateIntroNPCs(dt) {
  for (const n of npcs) {
    n.t -= dt;
    if (n.t > 0) continue;
    if (n.sp.visible) { n.sp.visible = false; n.t = 1.6 + Math.random() * 3.2; continue; }
    const old = n.sp.material.map;
    n.sp.material.map = bubbleTexture(n.lines[n.li]);
    if (old) old.dispose();
    n.sp.material.needsUpdate = true;
    n.li = (n.li + 1) % n.lines.length;
    n.t = 3.4;
    n.sp.visible = introBubbleOnScreen(n);
  }
}

function buildIntro() {
  const S = introScene;
  S.add(new THREE.HemisphereLight(0xcfe8ff, 0x9db98a, 0.72));
  const sun = new THREE.DirectionalLight(0xfff2dd, 1.18);
  sun.position.set(9, 13, 7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -16; sc.right = 16; sc.top = 16; sc.bottom = -16; sc.far = 45;
  sc.updateProjectionMatrix();
  S.add(sun);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(300, 300),
    new THREE.MeshLambertMaterial({ color: 0x86b96b }));
  ground.rotation.x = -Math.PI / 2;      // faces +y (verified: R_x(-90°) sends +z normal to +y)
  ground.receiveShadow = true;
  S.add(ground);

  const path = new THREE.Mesh(
    new THREE.PlaneGeometry(3.2, 15),
    new THREE.MeshLambertMaterial({ color: 0xcfc8ba }));
  path.rotation.x = -Math.PI / 2;
  path.position.set(0, 0.012, 7.8);
  path.receiveShadow = true;
  S.add(path);

  const white = new THREE.MeshLambertMaterial({ color: 0xf6f8f9 });
  const main = new THREE.Mesh(new THREE.BoxGeometry(13, 4.6, 6), white);
  main.position.set(0, 2.3, -3);
  main.castShadow = main.receiveShadow = true;
  S.add(main);

  const entry = new THREE.Mesh(new THREE.BoxGeometry(5, 3.9, 3), white);
  entry.position.set(0, 1.95, -0.5);     // front face at z = 1.0
  entry.castShadow = entry.receiveShadow = true;
  S.add(entry);

  const glass = new THREE.MeshBasicMaterial({ color: 0xa8d4ea });
  // main-building windows (front face z = 0)
  for (const x of [-5.4, -3.6, 3.6, 5.4]) {
    const win = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.1), glass);
    win.position.set(x, 2.7, 0.02);
    S.add(win);
  }
  // entry side lights
  for (const x of [-1.7, 1.7]) {
    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 1.5), glass);
    win.position.set(x, 1.9, 1.02);
    S.add(win);
  }

  const door = new THREE.Mesh(
    new THREE.BoxGeometry(1.7, 2.5, 0.1),
    new THREE.MeshLambertMaterial({ color: 0x9fc9e8 }));
  door.position.set(0, 1.25, 1.03);
  S.add(door);

  const awning = new THREE.Mesh(
    new THREE.BoxGeometry(3.6, 0.16, 1.5),
    new THREE.MeshLambertMaterial({ color: 0x3aa6a0 }));
  awning.position.set(0, 2.9, 1.7);
  awning.castShadow = true;
  S.add(awning);
  const trim = new THREE.Mesh(new THREE.BoxGeometry(13.2, 0.24, 6.2), new THREE.MeshLambertMaterial({ color: 0x329c91 }));
  trim.position.set(0, 4.66, -3); trim.castShadow = true; S.add(trim);
  const step = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.16, 1.2), new THREE.MeshLambertMaterial({ color: 0xcfc8ba }));
  step.position.set(0, 0.08, 1.7); step.receiveShadow = true; S.add(step);
  for (const x of [-2.5, 2.5]) {
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.26, 0.42, 10), new THREE.MeshLambertMaterial({ color: 0xb98d5f }));
    pot.position.set(x, 0.21, 1.9); pot.castShadow = true; S.add(pot);
    const fl = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 6), new THREE.MeshLambertMaterial({ color: 0xe77fa3 }));
    fl.position.set(x, 0.55, 1.9); fl.castShadow = true; S.add(fl);
  }

  // signage — pro-health everywhere
  const bigSign = signPlane(
    makeSignTexture({ lines: ["PEOPLE'S", 'HEALTH COLLECTIVE'], fontSize: 36, glyph: 'heart' }),
    5.6, 1.15);
  bigSign.position.set(0, 3.35, 1.03);
  S.add(bigSign);

  const awningSign = signPlane(
    makeSignTexture({ w: 640, h: 96, lines: ['CARE · WELLNESS · FAMILY PLANNING'], fontSize: 34, glyph: 'cross', border: false }),
    3.3, 0.5, true);
  awningSign.position.set(0, 2.55, 2.35);
  S.add(awningSign);

  const doorSign = signPlane(
    makeSignTexture({ w: 384, h: 128, lines: ['ALL ARE', 'WELCOME'], fontSize: 38, glyph: 'cross' }),
    1.4, 0.47);
  doorSign.position.set(1.62, 1.62, 1.03);
  S.add(doorSign);

  // banner flags flanking the path
  const bannerTexA = makeSignTexture({ w: 256, h: 512, glyph: 'heart', glyphTop: true, lines: ['WELLNESS'], fontSize: 40, fg: '#17677a' });
  const bannerTexB = makeSignTexture({ w: 256, h: 512, glyph: 'cross', glyphTop: true, lines: ['FAMILY', 'PLANNING'], fontSize: 40, fg: '#17677a' });
  for (const [x, tex] of [[-3.9, bannerTexA], [3.9, bannerTexB]]) {
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.06, 4.2, 8),
      new THREE.MeshLambertMaterial({ color: 0x8d979c }));
    pole.position.set(x, 2.1, 6.5);
    pole.castShadow = true;
    S.add(pole);
    const ban = signPlane(tex, 1.1, 2.3, true);
    ban.position.set(x, 2.75, 6.5);
    S.add(ban);
  }

  // trees + bushes
  const trunkM = new THREE.MeshLambertMaterial({ color: 0x8a6a4f });
  const leafM1 = new THREE.MeshLambertMaterial({ color: 0x6ea85e });
  const leafM2 = new THREE.MeshLambertMaterial({ color: 0x7fb968 });
  for (const [x, z] of [[-6.5, 3], [-8, 7.5], [6.5, 3.5], [8, 8], [-5, 11], [5.5, 11]]) {
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 1.3, 8), trunkM);
    trunk.position.set(x, 0.65, z); trunk.castShadow = true; S.add(trunk);
    const f1 = new THREE.Mesh(new THREE.SphereGeometry(0.95, 10, 8), leafM1);
    f1.position.set(x, 1.9, z); f1.castShadow = true; S.add(f1);
    const f2 = new THREE.Mesh(new THREE.SphereGeometry(0.68, 10, 8), leafM2);
    f2.position.set(x, 2.6, z); f2.castShadow = true; S.add(f2);
  }
  const bushM = new THREE.MeshLambertMaterial({ color: 0x77ab5f });
  for (const [x, z] of [[-2.1, 5], [2.1, 5], [-2.1, 8.5], [2.1, 8.5], [-2.1, 12], [2.1, 12]]) {
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.42, 9, 7), bushM);
    b.position.set(x, 0.3, z); b.castShadow = true; S.add(b);
  }
  const shrubs = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(1, 0),
    new THREE.MeshLambertMaterial({ color: 0xffffff }), 36);
  const sd = new THREE.Object3D(); const shrubColor = new THREE.Color();
    for (let i = 0; i < 36; i++) {
      const side = i % 2 ? 1 : -1;
      const s = 0.16 + Math.random() * 0.26;
      sd.position.set(side * (2.3 + Math.random() * 1.1), s * 0.7, 6.5 + (i / 36) * 8 + Math.random());
      sd.scale.set(s, s * 0.8, s);
      sd.rotation.y = Math.random() * 3;
      sd.updateMatrix();
      shrubs.setMatrixAt(i, sd.matrix);
      shrubs.setColorAt(i, shrubColor.setHSL(0.26 + Math.random() * 0.06, 0.42, 0.4 + Math.random() * 0.14));
    }
    shrubs.instanceColor.needsUpdate = true;
    shrubs.castShadow = shrubs.receiveShadow = true;
    S.add(shrubs);

  // floating hearts (subtle "wholesome" particles)
  const N = 60;
  const hp = new Float32Array(N * 3);
  heartVel = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    hp[i * 3] = (Math.random() - 0.5) * 16;
    hp[i * 3 + 1] = 0.5 + Math.random() * 4;
    hp[i * 3 + 2] = 1 + Math.random() * 12;
    heartVel[i] = 0.18 + Math.random() * 0.3;
  }
  const hGeo = new THREE.BufferGeometry();
  hGeo.setAttribute('position', new THREE.BufferAttribute(hp, 3).setUsage(THREE.DynamicDrawUsage));
  const hc = document.createElement('canvas'); hc.width = hc.height = 64;
  const hg = hc.getContext('2d');
  drawHeart(hg, 32, 30, 20, '#ffffff');
  const hMat = new THREE.PointsMaterial({
    map: new THREE.CanvasTexture(hc), size: 0.3, transparent: true,
    depthWrite: false, color: 0xf2a0b5,
  });
  heartPoints = new THREE.Points(hGeo, hMat);
  heartPoints.frustumCulled = false;
  S.add(heartPoints);
  // staff on the sidewalk: nurses, a doctor, front-desk and waiting staff
  const desk = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.85, 0.6), new THREE.MeshLambertMaterial({ color: 0xc9b39a }));
  desk.position.set(4.4, 0.425, 8.4); desk.castShadow = desk.receiveShadow = true;
  S.add(desk);
  makeNPC(S, -3.0, 4.4, 0.3, 0x2f8f8a, false, false, [
    "You're so brave, sweetie ♥", 'How are you feeling today?', 'Deep breaths — we are with you.']);
  makeNPC(S, 3.0, 5.2, -0.3, 0x2f8f8a, false, false, [
    'The baby kicked twice today!', 'Warm blankets and warm hands.', 'You are not alone in this.']);
  makeNPC(S, -3.6, 5.6, 0.5, 0x2f8f8a, true, true, [
    'That heartbeat is perfect.', 'Routine procedure. Nothing to worry about.', 'You and the baby are both healthy!']);
  makeNPC(S, 3.6, 6.6, 0, 0x8f7fb8, false, false, [
    'Your number is 4,770,000.', 'We validate your parking ♥', 'Free wellness snacks in the lobby.']);
  makeNPC(S, -3.8, 7.2, -0.4, 0x6d8f4e, false, false, [
    'The coffee cart is out back.', 'Group wellness circle at three.', 'Wait will only be a moment.']);
}

function updateIntro(dt, t) {
  // slow wholesome dolly-in, ping-pong
  const p = (Math.sin(t * 0.1 - Math.PI / 2) + 1) / 2;   // 0..1..0
  introCam.position.set(
    Math.sin(t * 0.11) * 1.1,
    2.6 - 0.6 * p,
    14.0 - 7.5 * p);
  introCam.lookAt(0, 1.75 - 0.25 * p, 0.5);
  updateIntroNPCs(dt);
  if (heartPoints) {
    const a = heartPoints.geometry.attributes.position;
    const arr = a.array;
    for (let i = 0; i < heartVel.length; i++) {
      arr[i * 3 + 1] += heartVel[i] * dt;
      arr[i * 3] += Math.sin(t * 0.8 + i) * dt * 0.12;
      if (arr[i * 3 + 1] > 4.8) arr[i * 3 + 1] = 0.4;
    }
    a.needsUpdate = true;
  }
}

/* =====================================================================
   SURGERY SCENE — the "procedure room"
   ===================================================================== */
const surgeryScene = new THREE.Scene();
surgeryScene.background = new THREE.Color(0x38100e);
surgeryScene.fog = new THREE.FogExp2(0x38100e, 0.15);
const surgeryCam = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 60);
const CAM_BASE = new THREE.Vector3(0, 2.3, 3.4);
surgeryCam.position.copy(CAM_BASE);
surgeryCam.lookAt(0, 1.35, 0);

let cutsDone = 0, deathEase = 1, shake = 0;
let hbTimer = 0.6, tickTimer = 0;
const parts = [];          // {name, pivot, mesh, cut, basePos, baseRot, baseColor, phase, fq, vel, ang, resting, lieX}
let fetus = null;
const stumps = [];         // {pos, t, acc, burstT}
let wombWall = null, placentaPos = null, cordMesh = null, wombMotes = null;

/* Inside the womb: fleshy cavity, villi, placenta, floating fetus on an umbilical cord.
   Deliberately stylized (low-poly, soft light) — tasteful, not grotesque. */
function buildWomb() {
  const S = surgeryScene;
  S.add(new THREE.AmbientLight(0x8a3a32, 0.55));
  S.add(new THREE.HemisphereLight(0xffb8ad, 0x702035, 0.38));
  const spot = new THREE.SpotLight(0xffd5b5, 1.5, 18, 0.75, 0.75, 1);
  spot.position.set(0.6, 5.6, 1.4);
  spot.castShadow = true;
  spot.shadow.mapSize.set(1024, 1024);
  spot.shadow.bias = -0.0004;
  spot.shadow.normalBias = 0.02;
  const spotTarget = new THREE.Object3D();
  spotTarget.position.set(0, FETUS_Y, 0);
  S.add(spotTarget);
  spot.target = spotTarget;
  S.add(spot);
  const glow = new THREE.PointLight(0xff5f4a, 0.5, 12);
  glow.position.set(-4.0, 2.6, -3.6);
  S.add(glow);

  // cavity: big inverted fleshy sphere enclosing camera and fetus
  wombWall = new THREE.Mesh(
    new THREE.SphereGeometry(7, 28, 20),
    new THREE.MeshStandardMaterial({ color: 0xb65361, roughness: 0.9, metalness: 0, side: THREE.BackSide, vertexColors: true }));
  { // organic mottling baked into vertex colors (±15%) + radial undulation
    const pos = wombWall.geometry.attributes.position;
    const cols = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const f = 1 + 0.04 * Math.sin(x * 0.8 + Math.sin(z * 1.1)) * Math.cos(y * 0.7)
              + 0.03 * Math.sin(z * 1.3 + y * 0.5);
      pos.setXYZ(i, x * f, y * f, z * f);
      const m = 0.85 + 0.15 * Math.sin(x * 1.7 + Math.sin(z * 2.3) * 1.5) * Math.cos(y * 1.3);
      cols[i * 3] = m; cols[i * 3 + 1] = m * 0.96; cols[i * 3 + 2] = m * 0.96;
    }
    wombWall.geometry.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    wombWall.geometry.computeVertexNormals();
  }
  wombWall.position.set(0, 1.8, 0);
  wombWall.scale.set(1, 0.82, 1);
  S.add(wombWall);

  const floorGeo = new THREE.PlaneGeometry(24, 24, 28, 28);
  {
    const fp = floorGeo.attributes.position;
    for (let vi = 0; vi < fp.count; vi++) {
      const fx = fp.getX(vi), fy = fp.getY(vi);
      const fr = Math.sqrt(fx * fx + fy * fy);
      fp.setZ(vi, Math.pow(Math.min(1, fr / 12), 2.2) * 2.4);   // bowl: lifts toward cavity wall
    }
    floorGeo.computeVertexNormals();
  }
  const floor = new THREE.Mesh(floorGeo,
    new THREE.MeshLambertMaterial({ color: 0x7c312c }));
  floor.rotation.x = -Math.PI / 2;                      // faces +y ✓
  floor.receiveShadow = true;
  S.add(floor);

  // villi: clustered tissue folds stud the inner wall
  const villi = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshLambertMaterial({ color: 0xffffff }), 600);
  const d = new THREE.Object3D();
  const dir = new THREE.Vector3();
  const vc = new THREE.Color();
  let placed = 0;
  for (let cl = 0; cl < 18 && placed < 600; cl++) {
    const th = (cl / 18) * Math.PI * 2 + Math.random() * 0.5;
    const cy = 0.15 + Math.random() * 0.75;
    const rr = Math.sqrt(Math.max(0, 1 - cy * cy));
    const bx = rr * Math.cos(th), bz = rr * Math.sin(th), by = cy;
    for (let k = 0; k < 40 && placed < 600; k++) {
      dir.set(bx + (Math.random() - 0.5) * 0.22, by + (Math.random() - 0.5) * 0.18, bz + (Math.random() - 0.5) * 0.22).normalize();
      d.position.set(dir.x * 6.85, 1.8 + dir.y * 6.85 * 0.82, dir.z * 6.85);
      d.lookAt(0, d.position.y, 0);
      const s = 0.1 + Math.random() * 0.2;
      d.scale.set(s, s, s * 1.25);
      d.updateMatrix();
      villi.setMatrixAt(placed, d.matrix);
      villi.setColorAt(placed, vc.setHSL(0.02 + Math.random() * 0.02, 0.5, 0.42 + Math.random() * 0.16));
      placed++;
    }
  }
  villi.instanceColor.needsUpdate = true;
  S.add(villi);

  // placenta: flattened mass on the wall; the cord runs from it to the fetus
  placentaPos = new THREE.Vector3(-4.8, 2.0, -4.6);
  const pl = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(0.5, 1),
    new THREE.MeshLambertMaterial({ color: 0xffffff }), 24);
  const pd = new THREE.Object3D();
  const pc = new THREE.Color();
  for (let i = 0; i < 24; i++) {
    pd.position.copy(placentaPos);
    pd.lookAt(0, FETUS_Y, 0);
    pd.translateX((Math.random() - 0.5) * 1.6);
    pd.translateY((Math.random() - 0.5) * 1.2);
    pd.translateZ((Math.random() - 0.5) * 0.5);
    pd.scale.set(0.5 + Math.random() * 0.5, 0.35 + Math.random() * 0.35, 0.28 + Math.random() * 0.22);
    pd.updateMatrix();
    pl.setMatrixAt(i, pd.matrix);
    pl.setColorAt(i, pc.setHSL(0.99 + Math.random() * 0.03, 0.45, 0.32 + Math.random() * 0.14));
  }
  pl.instanceColor.needsUpdate = true;
  S.add(pl);
  const cordGeo = new THREE.CylinderGeometry(0.05, 0.05, 1, 8);
  cordGeo.translate(0, 0.5, 0);                         // base at origin, extends +y
  cordMesh = new THREE.Mesh(cordGeo, new THREE.MeshLambertMaterial({ color: 0xc98f84 }));
  S.add(cordMesh);
  // suspended motes: slow-turning particulate for fluid depth
  const moteN = 220;
  const mp = new Float32Array(moteN * 3);
  for (let i = 0; i < moteN; i++) {
    const th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
    const r = 2 + Math.random() * 4;
    mp[i * 3] = r * Math.sin(ph) * Math.cos(th);
    mp[i * 3 + 1] = 1.8 + r * Math.cos(ph) * 0.7;
    mp[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(mp, 3));
  const moteTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g2 = c.getContext('2d');
    const grad = g2.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.45)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g2.fillStyle = grad; g2.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  })();
  wombMotes = new THREE.Points(moteGeo, new THREE.PointsMaterial({
    color: 0xffb4ac, size: 0.08, map: moteTex, transparent: true, opacity: 0.3, depthWrite: false, sizeAttenuation: true,
  }));
  wombMotes.frustumCulled = false;
  S.add(wombMotes);
}

let cordT = 0;
function updateCord(dt) {
  cordT -= dt;
  if (cordT > 0) return;
  cordT = 0.12;                                        // fetal bob is slow; refresh the tube every 0.12 s
  const b = new THREE.Vector3(fetus.position.x, fetus.position.y + 0.45, fetus.position.z);
  const mid = placentaPos.clone().lerp(b, 0.5);
  mid.y -= 0.35;                                      // gentle sag
  const curve = new THREE.CatmullRomCurve3([placentaPos.clone(), mid, b]);
  const geo = new THREE.TubeGeometry(curve, 10, 0.045, 6, false);
  cordMesh.geometry.dispose();
  cordMesh.geometry = geo;
}

function addPart(name, pivot, mesh) {
  parts.push({
    name, pivot, mesh,
    cut: false,
    basePos: pivot.position.clone(),
    baseRot: pivot.rotation.clone(),
    baseColor: mesh.material.color.getHex(),
    phase: Math.random() * Math.PI * 2,
    fq: 5 + Math.random() * 3,
    vel: new THREE.Vector3(),
    ang: new THREE.Vector3(),
    resting: true,
    lieX: 0,
  });
}

function buildFetus() {
  while (fetus.children.length) fetus.remove(fetus.children[0]);
  parts.length = 0;
  const skinM = c => new THREE.MeshLambertMaterial({ color: c, emissive: 0x401416, emissiveIntensity: 0.18 });

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 0.28, 3, 12), skinM(0xefaf97));
  torso.position.y = 0.44;
  torso.castShadow = true;
  fetus.add(torso);

  const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.16, 8), skinM(0xd98f76));
  cord.position.set(0, 0.24, 0.24);
  cord.rotation.x = 0.6;
  fetus.add(cord);

  // arms (patient faces +z, toward the camera; patient's left is at +x)
  for (const s of [1, -1]) {
    const pv = new THREE.Group();
    pv.position.set(0.25 * s, 0.7, 0);
    pv.rotation.z = 0.45 * s;                        // hangs down-and-out ✓
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.34, 3, 10), skinM(0xeea98f));
    arm.position.set(0.05 * s, -0.24, 0);
    arm.castShadow = true;
    pv.add(arm);
    fetus.add(pv);
    addPart(s > 0 ? 'LEFT ARM' : 'RIGHT ARM', pv, arm);
  }
  // legs
  for (const s of [1, -1]) {
    const pv = new THREE.Group();
    pv.position.set(0.15 * s, 0.42, 0);
    pv.rotation.z = 0.3 * s;
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.26, 3, 10), skinM(0xeda68c));
    leg.position.set(0.04 * s, -0.2, 0);
    leg.castShadow = true;
    pv.add(leg);
    fetus.add(pv);
    addPart(s > 0 ? 'LEFT LEG' : 'RIGHT LEG', pv, leg);
  }
  // head (with a face — the camera is on +z, so features go on +z)
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.92, 0);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.30, 18, 14), skinM(0xf0b49e));
  head.castShadow = true;
  headPivot.add(head);
  const eyeM = skinM(0x2a1518);
  const eL = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 8), eyeM);
  eL.position.set(0.1, 0.06, 0.245);
  headPivot.add(eL);
  const eR = eL.clone();
  eR.position.x = -0.1;
  headPivot.add(eR);
  const mouth = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), skinM(0x5c1212));
  mouth.scale.set(1, 1.35, 0.6);
  mouth.position.set(0, -0.11, 0.245);
  headPivot.add(mouth);
  fetus.add(headPivot);
  addPart('HEAD', headPivot, head);
}

/* ---------------- blood: particles + stains + pool ---------------- */
const P_MAX = 2600;
const pPos = new Float32Array(P_MAX * 3);
const pVel = new Float32Array(P_MAX * 3);
const pLife = new Float32Array(P_MAX);
for (let i = 0; i < P_MAX; i++) pPos[i * 3 + 1] = -999;
let pCursor = 0;
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage));
function makeBloodSprite() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const rg = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  rg.addColorStop(0, 'rgba(255,255,255,1)');
  rg.addColorStop(0.55, 'rgba(255,255,255,0.9)');
  rg.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = rg; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
const bloodPoints = new THREE.Points(pGeo, new THREE.PointsMaterial({
  color: 0xb31212, size: 0.075, map: makeBloodSprite(), transparent: true, opacity: 0.95, depthWrite: false,
}));
bloodPoints.frustumCulled = false;
bloodPoints.renderOrder = 2;

const circleGeo = new THREE.CircleGeometry(1, 10);
circleGeo.rotateX(-Math.PI / 2);                     // lies flat, faces +y ✓
const stainDummy = new THREE.Object3D();

function makeStainLayer(count, color, yBase, yJitter) {
  const m = new THREE.InstancedMesh(circleGeo,
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false }), count);
  m.frustumCulled = false;
  m.renderOrder = 1;
  stainDummy.position.set(0, -10, 0);
  stainDummy.scale.setScalar(0);
  stainDummy.updateMatrix();
  for (let i = 0; i < count; i++) m.setMatrixAt(i, stainDummy.matrix);
  m.userData = { count, cursor: 0, yBase, yJitter };
  surgeryScene.add(m);
  return m;
}
let floorStains, pool, poolTarget = 0.001;

function addStain(layer, x, z, r) {
  const u = layer.userData;
  const i = u.cursor % u.count;
  u.cursor++;
  stainDummy.position.set(x, u.yBase + Math.random() * u.yJitter, z);
  stainDummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
  stainDummy.scale.set(r * (0.8 + Math.random() * 0.6), 1, r * (0.8 + Math.random() * 0.6));
  stainDummy.updateMatrix();
  layer.setMatrixAt(i, stainDummy.matrix);
  layer.instanceMatrix.needsUpdate = true;
}
function zeroStains(layer) {
  stainDummy.position.set(0, -10, 0);
  stainDummy.scale.setScalar(0);
  stainDummy.updateMatrix();
  for (let i = 0; i < layer.userData.count; i++) layer.setMatrixAt(i, stainDummy.matrix);
  layer.instanceMatrix.needsUpdate = true;
  layer.userData.cursor = 0;
}

function spawnBlood(pos, n, speed) {
  for (let k = 0; k < n; k++) {
    const i = pCursor;
    pCursor = (pCursor + 1) % P_MAX;
    pPos[i * 3]     = pos.x + (Math.random() - 0.5) * 0.1;
    pPos[i * 3 + 1] = pos.y + (Math.random() - 0.5) * 0.1;
    pPos[i * 3 + 2] = pos.z + (Math.random() - 0.5) * 0.1;
    const a = Math.random() * Math.PI * 2, r = Math.random();
    pVel[i * 3]     = Math.cos(a) * r * speed * 0.7;
    pVel[i * 3 + 1] = (0.35 + Math.random() * 0.85) * speed;
    pVel[i * 3 + 2] = Math.sin(a) * r * speed * 0.7;
    pLife[i] = 2.5 + Math.random() * 1.5;
  }
}

function updateBlood(dt) {
  for (let i = 0; i < P_MAX; i++) {
    if (pLife[i] <= 0) continue;
    pLife[i] -= dt;
    pVel[i * 3 + 1] -= 7.8 * dt;
    pPos[i * 3]     += pVel[i * 3] * dt;
    pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt;
    pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
    const x = pPos[i * 3], y = pPos[i * 3 + 1], z = pPos[i * 3 + 2];
    if (pVel[i * 3 + 1] < 0) {
      if (y <= 0.02 && x * x + z * z < 40) {
        addStain(floorStains, x, z, 0.16 + Math.random() * 0.4);
        pLife[i] = 0;
      } else if (y < -2) {
        pLife[i] = 0;
      }
    }
    if (pLife[i] <= 0) pPos[i * 3 + 1] = -999;
  }
  pGeo.attributes.position.needsUpdate = true;
}

function updateStumps(dt) {
  for (let s = stumps.length - 1; s >= 0; s--) {
    const st = stumps[s];
    st.t += dt;
    if (st.t > 22) { stumps.splice(s, 1); continue; }
    const rate = st.t < 2 ? 240 : st.t < 6 ? 100 : 26;
    st.acc += rate * dt;
    while (st.acc >= 1) { st.acc--; spawnBlood(st.pos, 1, 2.0 + Math.random() * 3.2); }
    st.burstT -= dt;
    if (st.burstT <= 0 && st.t < 8) {
      st.burstT = 0.85 + Math.random() * 0.3;
      spawnBlood(st.pos, 55, 5.2 + Math.random() * 2);
    }
  }
}

/* ---------------- tools (cursor) ---------------- */
let toolGroup, toolScalpel, toolSaw;
function buildTools() {
  toolGroup = new THREE.Group();
  toolScalpel = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.3, 8),
    new THREE.MeshLambertMaterial({ color: 0x9aa4a8 }));
  handle.position.y = 0.14;
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.3, 0.075),
    new THREE.MeshLambertMaterial({ color: 0xd7dee2 }));
  blade.position.y = -0.14;
  toolScalpel.add(handle, blade);
  toolSaw = new THREE.Group();
  const sawBlade = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.38, 0.11),
    new THREE.MeshLambertMaterial({ color: 0xc4ccd0 }));
  sawBlade.position.y = -0.16;
  const sawHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.034, 0.18, 8),
    new THREE.MeshLambertMaterial({ color: 0x6d4c33 }));
  sawHandle.position.y = 0.12;
  toolSaw.add(sawBlade, sawHandle);
  toolGroup.add(toolScalpel, toolSaw);
  toolGroup.rotation.x = -1.05;                      // blade tips tilt toward the table/camera ✓
  toolGroup.visible = false;
  surgeryScene.add(toolGroup);
}

/* =====================================================================
   SURGERY — interaction, writhing, severing, piece physics, payout
   ===================================================================== */
const raycaster = new THREE.Raycaster();
const mouseNdc = new THREE.Vector2(0, 0);
const mouseDown = { v: false };
let hoverPart = null, cutProgress = 0, payoutTimer = -1;
let mouseInside = false;

function setMouse(e) {
  mouseNdc.x = (e.clientX / window.innerWidth) * 2 - 1;
  mouseNdc.y = -(e.clientY / window.innerHeight) * 2 + 1;
}
canvas.addEventListener('mousemove', e => { setMouse(e); mouseInside = true; });
canvas.addEventListener('mouseleave', () => { mouseInside = false; mouseDown.v = false; });
canvas.addEventListener('mousedown', e => { setMouse(e); mouseDown.v = true; });
window.addEventListener('mouseup', () => { mouseDown.v = false; cutProgress = 0; });

const toolPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -1.45);
const toolTarget = new THREE.Vector3(0, 1.45, 0);
const toolHit = new THREE.Vector3();

function updateTool(dt) {
  raycaster.setFromCamera(mouseNdc, surgeryCam);
  if (raycaster.ray.intersectPlane(toolPlane, toolHit)) toolTarget.copy(toolHit);
  toolGroup.position.lerp(toolTarget, 1 - Math.pow(0.0001, dt));
  const cutting = mouseDown.v && hoverPart;
  toolGroup.position.y += cutting ? Math.sin(clock.elapsedTime * 40) * 0.012 : 0;
}

function pickPart() {
  hoverPart = null;
  raycaster.setFromCamera(mouseNdc, surgeryCam);
  const wp = new THREE.Vector3();
  let best = 0.30;                                   // world-space pick radius
  for (const p of parts) {
    if (p.cut) continue;
    p.mesh.getWorldPosition(wp);
    const d = Math.sqrt(raycaster.ray.distanceSqToPoint(wp));
    if (d < best) { best = d; hoverPart = p; }
  }
}

function worldPos(obj) { const v = new THREE.Vector3(); obj.getWorldPosition(v); return v; }

function sever(p) {
  p.cut = true;
  cutsDone++;
  const wp = worldPos(p.pivot);
  surgeryScene.attach(p.pivot);                      // keep world transform, reparent ✓
  const away = wp.x >= 0 ? 1 : -1;
  p.vel.set(away * (1.6 + Math.random()), 2.2 + Math.random() * 1.4, (Math.random() - 0.3) * 1.4);
  p.ang.set((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 7, (Math.random() - 0.5) * 9);
  p.resting = false;
  p.bounces = 0;
  stumps.push({ pos: wp.clone(), t: 0, acc: 0, burstT: 0.12 });
  spawnBlood(wp, 240, 5.6);
  for (let i = 0; i < 10; i++) addStain(floorStains, wp.x * 0.8 + (Math.random() - 0.5) * 0.6, wp.z * 0.8 + (Math.random() - 0.5) * 0.6, 0.14 + Math.random() * 0.3);
  poolTarget = Math.min(2.4, poolTarget + 0.34);
  tally += AVG_FEE;
  $('tally').textContent = '$' + fmt(tally);
  Sfx.pop(); Sfx.squelch();
  shake = Math.min(0.6, shake + 0.5);
  vignetteEl.style.opacity = Math.min(0.9, 0.12 + cutsDone * 0.14);
  if (parts.every(q => q.cut)) payoutTimer = 2.4;
  else hintEl.textContent = cutsDone < 3 ? 'KEEP GOING. THE BILL DOESN\'T STOP.' : 'ALMOST DONE WITH THIS ONE.';
}

function updateCutting(dt) {
  if (!mouseDown.v || !hoverPart || hoverPart.cut) { cutProgress = 0; }
  if (hoverPart && !hoverPart.cut) {
    cutLabelEl.textContent = 'SEVERING — ' + hoverPart.name;
    show(cutuiEl);
    if (mouseDown.v) {
      cutProgress += dt / CUT_TIME;
      tickTimer -= dt;
      if (tickTimer <= 0) { tickTimer = 0.13; Sfx.tick(); }
      const wp = worldPos(hoverPart.mesh);
      if (Math.random() < 0.7) spawnBlood(wp, 4, 2.6);
      shake = Math.min(0.35, shake + dt * 0.9);
      if (cutProgress >= 1) { sever(hoverPart); hoverPart = null; cutProgress = 0; hide(cutuiEl); }
    }
  } else {
    hide(cutuiEl);
  }
  cutFillEl.style.width = (Math.max(0, Math.min(1, cutProgress)) * 100).toFixed(1) + '%';
}

const allDead = () => parts.every(p => p.cut);

function updateWrithing(dt, t) {
  const amp = (0.5 + cutsDone * 0.5) * deathEase;
  fetus.position.y = FETUS_Y + Math.sin(t * 0.9) * 0.07 * (0.35 + 0.65 * deathEase);   // float in fluid
  fetus.position.x = Math.sin(t * 13.7) * 0.014 * amp;
  fetus.position.z = Math.cos(t * 11.3) * 0.012 * amp;
  fetus.rotation.z = Math.sin(t * 9.1 + 1) * 0.03 * amp;
  fetus.rotation.y = Math.sin(t * 7.7) * 0.05 * amp;
  fetus.rotation.x = -0.12 + Math.sin(t * 1.3) * 0.03;   // gentle fetal tuck
  for (const p of parts) {
    if (p.cut || p.resting === false) continue;
    p.pivot.rotation.z = p.baseRot.z + Math.sin(t * p.fq + p.phase) * 0.2 * amp;
    p.pivot.rotation.x = p.baseRot.x + Math.sin(t * (p.fq * 0.8) + p.phase * 2) * 0.14 * amp;
  }
  hbTimer -= dt * (1 + cutsDone * 0.3);
  if (hbTimer <= 0) { hbTimer = 0.85; Sfx.thump(); }
}

function updatePieces(dt) {
  for (const p of parts) {
    if (!p.cut || p.resting) continue;
    p.vel.y -= 9.8 * dt;
    p.pivot.position.addScaledVector(p.vel, dt);
    p.pivot.rotation.x += p.ang.x * dt;
    p.pivot.rotation.y += p.ang.y * dt;
    p.pivot.rotation.z += p.ang.z * dt;
    const restY = 0.07;
    if (p.pivot.position.y <= restY) {
      p.pivot.position.y = restY;
      if (p.bounces === 0) {
        p.bounces++;
        p.vel.y = -p.vel.y * 0.32;
        p.vel.x *= 0.55; p.vel.z *= 0.55;
        p.ang.multiplyScalar(0.5);
        spawnBlood(p.pivot.position, 90, 3.4);
        Sfx.squelch();
      } else {
        p.resting = true;
        p.vel.set(0, 0, 0); p.ang.set(0, 0, 0);
        p.lieX = (Math.random() - 0.5) * 0.6;
      }
    }
    p.pivot.position.x = Math.max(-5, Math.min(5, p.pivot.position.x));
    p.pivot.position.z = Math.max(-3.6, Math.min(3.6, p.pivot.position.z));
    if (p.resting && Math.random() < dt * 0.6) spawnBlood(p.pivot.position, 2, 1.2);
  }
}

function updateSurgery(dt, t) {
  if (allDead()) deathEase += (0 - deathEase) * Math.min(1, dt * 2.2);
  shake = Math.max(0, shake - dt * 1.4);
  surgeryCam.position.set(
    CAM_BASE.x + (Math.random() - 0.5) * shake * 0.09,
    CAM_BASE.y + (Math.random() - 0.5) * shake * 0.09,
    CAM_BASE.z);
  const pulse = Math.sin(t * 1.5) * 0.008;               // the cavity breathes
  wombWall.scale.set(1 + pulse, 0.82 * (1 + pulse * 1.6), 1 + pulse);
  updateCord(dt);
  if (wombMotes) wombMotes.rotation.y = t * 0.02;
  surgeryCam.lookAt(0, 1.35, 0);

  if (state === 'surgery') {
    pickPart();
    toolScalpel.visible = !hoverPart || hoverPart.name !== 'HEAD';
    toolSaw.visible = !!hoverPart && hoverPart.name === 'HEAD';
    toolGroup.visible = mouseInside;
    canvas.style.cursor = 'none';
    updateWrithing(dt, t);
    updateCutting(dt);
  } else {
    hide(cutuiEl);
    canvas.style.cursor = 'default';
  }
  updateTool(dt);
  updatePieces(dt);
  updateStumps(dt);
  updateBlood(dt);

  // fresh blood keeps welling around the fetus
  if (cutsDone > 0 && Math.random() < dt * (2 + cutsDone * 2)) {
    const a = Math.random() * Math.PI * 2, r = 0.8 + Math.random() * 1.8;
    addStain(floorStains, Math.cos(a) * r, Math.sin(a) * r, 0.12 + Math.random() * 0.3);
    poolTarget = Math.min(2.6, poolTarget + 0.004);
  }
  const pr = pool.scale.x + (poolTarget - pool.scale.x) * Math.min(1, dt * 0.8);
  pool.scale.set(pr, 1, pr);

  if (payoutTimer > 0) {
    payoutTimer -= dt;
    if (payoutTimer <= 0) showPayout();
  }
}

function showPayout() {
  state = 'payout';
  toolGroup.visible = false;
  hide(cutuiEl);
  hide(hudEl);
  $('payout-fee').textContent = '$' + AVG_FEE.toFixed(2);
  $('payout-total').textContent = '$' + fmt(tally);
  show(payoutEl);
  Sfx.cash();
  setTimeout(() => Sfx.chime(), 500);
}

function resetSurgery() {
  cutsDone = 0; deathEase = 1; shake = 0; payoutTimer = -1;
  cutProgress = 0; hoverPart = null; hbTimer = 0.6;
  stumps.length = 0;
  poolTarget = 0.001;
  buildFetus();
  zeroStains(floorStains);
  pool.scale.set(0.001, 1, 0.001);
  for (let i = 0; i < P_MAX; i++) { pLife[i] = 0; pPos[i * 3 + 1] = -999; }
  vignetteEl.style.opacity = 0.12;
  hintEl.textContent = 'HOVER A LIMB — HOLD THE MOUSE BUTTON TO CUT';
}

/* =====================================================================
   EPILOGUE — one body becomes a pile becomes a statistic
   ===================================================================== */
const epiScene = new THREE.Scene();
epiScene.background = new THREE.Color(0x0d0f16);
epiScene.fog = new THREE.Fog(0x0d0f16, 32, 95);
const epiCam = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 500);
epiCam.position.set(0, 2.0, 4.6);
epiCam.lookAt(0, 0.8, 0);

const PILE_MAX = 46000;                              // one instance ≈ ABORTS_SINCE_ROE / PILE_MAX ≈ 1037 lives
let pile, pileData, pileActive = 0, pileTarget = 0, epiContact = null;
let hero = null, heroVel = 0, heroLanded = false, heroPool = null;
let epiT = 0, epiStage = -1, endTimer = -1;
const epiCamTarget = new THREE.Vector3(0, 2.0, 4.6);

const STAGES = [
  { t: 0.0,  pile: 0,     cam: [0, 1.9, 4.8],  cap: 'ONE PROCEDURE.' },
  { t: 4.5,  pile: 870,   cam: [0, 6, 13],    cap: '900,000 EVERY YEAR IN AMERICA.' },
  { t: 11.5, pile: 20000, cam: [0, 10, 26],   cap: 'FIVE DECADES AFTER ROE v. WADE —' },
  { t: 18.5, pile: PILE_MAX, cam: [0, 14, 42], cap: '47,700,000 AND COUNTING.' },
];
const END_T = 27.5;

function buildEpilogue() {
  const S = epiScene;
  S.add(new THREE.HemisphereLight(0x46536b, 0x120d10, 0.8));
  const key = new THREE.SpotLight(0xf0e2d0, 1.1, 90, 0.9, 0.6, 1);
  key.position.set(6, 30, 10);
  S.add(key);
  const rim = new THREE.DirectionalLight(0x91aace, 0.5);
  rim.position.set(4, 6, -10);
  S.add(rim);
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(150, 48),
    new THREE.MeshLambertMaterial({ color: 0x232230 }));
  floor.rotation.x = -Math.PI / 2;                   // faces +y ✓
  S.add(floor);
  const gc = document.createElement('canvas'); gc.width = gc.height = 256;
  const gg = gc.getContext('2d');
  const grad = gg.createRadialGradient(128, 128, 10, 128, 128, 126);
  grad.addColorStop(0, 'rgba(0,0,0,0.55)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  gg.fillStyle = grad; gg.fillRect(0, 0, 256, 256);
  epiContact = new THREE.Mesh(
    new THREE.CircleGeometry(24, 32),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(gc), transparent: true, opacity: 0.8, depthWrite: false }));
  epiContact.rotation.x = -Math.PI / 2;
  epiContact.position.y = 0.015;
  epiContact.scale.set(0.001, 0.001, 1);
  S.add(epiContact);

  const bundle = new THREE.SphereGeometry(0.13, 7, 5);
  bundle.scale(0.85, 0.6, 1.5);                       // elongated swaddle silhouette
  pile = new THREE.InstancedMesh(bundle, new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), PILE_MAX);
  pile.frustumCulled = false;
  pile.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  pileData = {
    tx: new Float32Array(PILE_MAX), ty: new Float32Array(PILE_MAX), tz: new Float32Array(PILE_MAX),
    sx: new Float32Array(PILE_MAX), sz: new Float32Array(PILE_MAX), y0: new Float32Array(PILE_MAX),
    y: new Float32Array(PILE_MAX), vy: new Float32Array(PILE_MAX),
    rot: new Float32Array(PILE_MAX), landed: new Uint8Array(PILE_MAX),
  };
  const c = new THREE.Color();
  for (let i = 0; i < PILE_MAX; i++) {
    stainDummy.position.set(0, -50, 0); stainDummy.rotation.set(0, 0, 0); stainDummy.scale.setScalar(1);
    stainDummy.updateMatrix();
    pile.setMatrixAt(i, stainDummy.matrix);
    pile.setColorAt(i, c.setHSL(0.045 + Math.random() * 0.03, 0.45, 0.55 + Math.random() * 0.2));
  }
  pile.instanceColor.needsUpdate = true;
  S.add(pile);

  // the hero body (the one from the table)
  hero = new THREE.Group();
  const skin = new THREE.MeshLambertMaterial({ color: 0xefaf97 });
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 0.3, 3, 12), skin);
  torso.position.y = 0.3;
  hero.add(torso);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.26, 14, 10), skin);
  head.position.set(0, 0.66, 0.12);
  hero.add(head);
  hero.position.set(0, 7.5, 0);
  hero.visible = false;
  S.add(hero);

  const pg = new THREE.CircleGeometry(1, 26);
  pg.rotateX(-Math.PI / 2);
  heroPool = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ color: 0x6e0c0c, transparent: true, opacity: 0.9, depthWrite: false }));
  heroPool.position.set(0, 0.012, 0.1);
  heroPool.scale.set(0.001, 1, 0.001);
  S.add(heroPool);
}

function activatePileInstance(i) {
  const d = pileData;
  const R = 0.1 * Math.sqrt(Math.max(500, pileActive));
  const a = Math.random() * Math.PI * 2, rr = Math.sqrt(Math.random()) * R;
  d.tx[i] = Math.cos(a) * rr;
  d.tz[i] = Math.sin(a) * rr;
  const H = 0.6 + 5.2 * (pileActive / PILE_MAX);
  d.ty[i] = 0.05 + H * Math.max(0, 1 - Math.pow(rr / R, 1.5)) * (0.55 + 0.45 * Math.random());
  d.y0[i] = d.y[i] = 6 + Math.random() * 4;
  d.sx[i] = d.tx[i] * 0.55; d.sz[i] = d.tz[i] * 0.55;   // compressed spawn column, lerps out on descent
  d.vy[i] = -6 - Math.random() * 5;
  d.rot[i] = Math.random() * Math.PI * 2;
}

function updateEpilogue(dt, t) {
  epiT += dt;

  while (epiStage + 1 < STAGES.length && epiT >= STAGES[epiStage + 1].t) {
    epiStage++;
    const st = STAGES[epiStage];
    pileTarget = st.pile;
    epiCamTarget.set(st.cam[0], st.cam[1], st.cam[2]);
    epiCapEl.textContent = st.cap;
    epiCapEl.classList.add('show');
    Sfx.rumble();
    if (epiStage === 0) { hero.visible = true; heroVel = 0; heroLanded = false; hero.position.set(0, 7.5, 0); }
  }

  // hero drop
  if (hero.visible && !heroLanded) {
    heroVel -= 9.8 * dt;
    hero.position.y += heroVel * dt;
    if (hero.position.y <= 0.22) {
      hero.position.y = 0.22;
      heroLanded = true;
      Sfx.pop(); Sfx.squelch(); Sfx.thump();
      hero.scale.set(1.25, 0.4, 1.25);
      hero.rotation.y = 0.7;
    }
  }
  if (heroLanded) {
    const s = heroPool.scale.x + (2.1 - heroPool.scale.x) * Math.min(1, dt * 1.5);
    heroPool.scale.set(s, 1, s);
  }

  // pile growth — bundles rain down and settle
  if (pileActive < pileTarget) {
    const rate = Math.max(240, (pileTarget - pileActive) * 1.4);
    pileActive = Math.min(pileTarget, pileActive + rate * dt);
  }
  const n = Math.floor(pileActive);
  for (let i = 0; i < n; i++) {
    if (pileData.landed[i]) continue;
    if (pileData.vy[i] === 0 && pileData.tz[i] === 0) activatePileInstance(i);
    pileData.vy[i] -= 9.8 * dt;
    pileData.y[i] += pileData.vy[i] * dt;
    if (pileData.y[i] <= pileData.ty[i]) {
      pileData.y[i] = pileData.ty[i];
      pileData.landed[i] = 1;
      pileData.vy[i] = 0;
    }
    const fp2 = Math.min(1, Math.max(0, 1 - (pileData.y[i] - pileData.ty[i]) / Math.max(0.001, pileData.y0[i] - pileData.ty[i])));
    stainDummy.position.set(pileData.sx[i] + (pileData.tx[i] - pileData.sx[i]) * fp2, pileData.y[i],
      pileData.sz[i] + (pileData.tz[i] - pileData.sz[i]) * fp2);
    stainDummy.rotation.set(pileData.vy[i] * 0.06, pileData.rot[i], 0);   // tumble mid-fall, settle flat
    stainDummy.scale.setScalar(1);
    stainDummy.updateMatrix();
    pile.setMatrixAt(i, stainDummy.matrix);
  }
  pile.instanceMatrix.needsUpdate = true;
  if (epiContact) {
    const cs = Math.max(0.001, 0.1 * Math.sqrt(Math.max(500, pileActive)) / 24);
    epiContact.scale.set(cs, cs, 1);
  }

  // camera drift + end
  if (state === 'end') {
    const a = t * 0.05;
    epiCam.position.set(Math.sin(a) * 46, 20 + Math.sin(t * 0.1) * 2, Math.cos(a) * 46);
    epiCam.lookAt(0, 3, 0);
  } else {
    epiCam.position.lerp(epiCamTarget, 1 - Math.pow(0.25, dt));
    epiCam.lookAt(0, 1.2 + epiStage * 0.9, 0);
  }
  if (epiT >= END_T && endTimer < 0 && state !== 'end') {
    endTimer = 0.001;
    showEnd();
  }
}

function showEnd() {
  state = 'end';
  epiCapEl.classList.remove('show');
  $('end-stats').innerHTML =
    'Since <i>Roe v. Wade</i>, 1973 —<br>' +
    '<b>' + fmt(ABORTS_SINCE_ROE) + '</b> aborted in the United States.<br>' +
    '<b>' + fmt(ABORTS_PER_YEAR) + '</b> every year. One every ' +
    Math.round(365 * 24 * 60 * 60 / ABORTS_PER_YEAR * 10) / 10 + ' minutes.<br><br>' +
    'Your shift paid <b>$' + fmt(tally) + '</b>.';
  show(endEl);
}

function startEpilogue() {
  state = 'epilogue';
  hide(payoutEl);
  hide(endEl);
  clearTimeout(capTimer);
  epiT = 0; epiStage = -1; endTimer = -1;
  pileActive = 0; pileTarget = 0;
  for (let i = 0; i < PILE_MAX; i++) {
    pileData.landed[i] = 0;
    pileData.vy[i] = 0;
    pileData.tz[i] = 0;                             // sentinel: not yet activated
    stainDummy.position.set(0, -50, 0);
    stainDummy.rotation.set(0, 0, 0);
    stainDummy.scale.setScalar(1);
    stainDummy.updateMatrix();
    pile.setMatrixAt(i, stainDummy.matrix);
  }
  pile.instanceMatrix.needsUpdate = true;
  hero.visible = false;
  heroPool.scale.set(0.001, 1, 0.001);
  epiCam.position.set(0, 1.9, 4.8);
  epiCamTarget.set(0, 1.9, 4.8);
  epiCapEl.textContent = '';
  vignetteEl.style.opacity = 0.3;
  hide(hudEl);
  Sfx.droneOn();
}

/* =====================================================================
   BOOT + MAIN LOOP + WIRING
   ===================================================================== */
buildIntro();
buildWomb();
fetus = new THREE.Group();
fetus.position.set(0, FETUS_Y, 0);
surgeryScene.add(fetus);
floorStains = makeStainLayer(300, 0x7a0e0e, 0.014, 0.006);
{
  const pg = new THREE.CircleGeometry(1, 26);
  pg.rotateX(-Math.PI / 2);
  pool = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ color: 0x7c0d0d, transparent: true, opacity: 0.85, depthWrite: false }));
  pool.position.set(0, 0.006, 0.2);
  pool.renderOrder = 1;
  pool.scale.set(0.001, 1, 0.001);
  surgeryScene.add(pool);
}
surgeryScene.add(bloodPoints);
buildFetus();
buildTools();
buildEpilogue();

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;
  if (state === 'intro') {
    updateIntro(dt, t);
    renderer.render(introScene, introCam);
  } else if (state === 'surgery' || state === 'payout') {
    updateSurgery(dt, t);
    renderer.render(surgeryScene, surgeryCam);
  } else {
    updateEpilogue(dt, t);
    renderer.render(epiScene, epiCam);
  }
}

function beginShift() {
  Sfx.init(); Sfx.resume();
  fadeTo(() => {
    hide(uiIntro);
    show(hudEl);
    resetSurgery();
    state = 'surgery';
    Sfx.droneOn();
    epiFlash('INSIDE THE WOMB — THE PROCEDURE BEGINS.', 3600);
  });
}

$('btn-begin').addEventListener('click', beginShift);
$('btn-mute').addEventListener('click', () => {
  $('btn-mute').textContent = Sfx.toggleMute() ? '🔇' : '🔊';
});
$('btn-next').addEventListener('click', () => {
  fadeTo(() => {
    hide(payoutEl);
    show(hudEl);
    patientNum++;
    $('pat-num').textContent = patientNum;
    resetSurgery();
    state = 'surgery';
  });
});
$('btn-out').addEventListener('click', () => {
  fadeTo(() => {
    hide(payoutEl);
    startEpilogue();
  });
});
$('btn-again').addEventListener('click', () => {
  fadeTo(() => {
    hide(endEl);
    tally = 0; patientNum = 1;
    $('tally').textContent = '$0';
    $('pat-num').textContent = '1';
    show(hudEl);
    resetSurgery();
    state = 'surgery';
    Sfx.droneOn();
  });
});

window.addEventListener('resize', () => {
  const a = window.innerWidth / window.innerHeight;
  introCam.aspect = a; introCam.updateProjectionMatrix();
  surgeryCam.aspect = a; surgeryCam.updateProjectionMatrix();
  epiCam.aspect = a; epiCam.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

/* debug hooks (used by the smoke test; harmless in play) */
window.absim = {
  get state() { return state; },
  get tally() { return tally; },
  cutAll() { for (const p of parts) if (!p.cut) sever(p); },
  begin() { if (state === 'intro') beginShift(); },
  epilogue() { if (state !== 'epilogue' && state !== 'end') startEpilogue(); },
  skipEpi() { if (state === 'epilogue') epiT = END_T + 0.1; },
  setEpi(t) { if (state === 'epilogue') epiT = t; },
  partScreen(name) {
    const p = parts.find(q => q.name === name);
    if (!p || p.cut) return null;
    const v = new THREE.Vector3();
    p.mesh.getWorldPosition(v);
    v.project(surgeryCam);
    return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight };
  },
  cuts() { return parts.filter(p => p.cut).map(p => p.name); },
  npcs() {
    const v = new THREE.Vector3();
    return npcs.map(n => {
      n.sp.getWorldPosition(v);
      const w = [+v.x.toFixed(2), +v.z.toFixed(2)];
      v.project(introCam);
      return { visible: n.sp.visible, world: w, ndc: +v.x.toFixed(2) };
    });
  },
  epiProbe() {
    const v = new THREE.Vector3();
    return {
      cam: [+epiCam.position.x.toFixed(1), +epiCam.position.y.toFixed(1), +epiCam.position.z.toFixed(1)],
      stage: epiStage, active: Math.floor(pileActive),
      pts: [[0, 0.5, 21], [0, 2, 0], [0, 0.5, -21], [0, 4, 0]].map(p => {
        v.set(p[0], p[1], p[2]).project(epiCam);
        return [+v.x.toFixed(2), +v.y.toFixed(2)];
      }),
    };
  },
};

animate();
})();