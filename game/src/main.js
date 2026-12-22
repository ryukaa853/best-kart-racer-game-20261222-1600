// Turbo Tiki Grand Prix — an original kart racer on Sunset Atoll.
// 8 racers (you + 7 AI), 3 laps, item boxes, drift mini-turbos, boost pads,
// mango coins, shields and coconut cannons. Pure three.js + WebAudio, no
// network, no assets: every mesh, texture and sound is generated in code.
'use strict';
const T = THREE;
const qs = new URLSearchParams(location.search);
const SHOT = qs.get('shot');            // grid | race | items | finish (screenshot poses)
let seed = parseInt(qs.get('seed') || '7', 10);
function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;

/* ============================== renderer ============================== */
const renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFSoftShadowMap;
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.domElement.className = 'webgl';
document.getElementById('gl').appendChild(renderer.domElement);
const scene = new T.Scene();
scene.fog = new T.Fog(0xffb37a, 190, 620);
const camera = new T.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 1400);
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

/* ============================== lights & sky ============================== */
const sunDir = new T.Vector3(-0.55, 0.42, -0.72).normalize();
const sun = new T.DirectionalLight(0xffe3b3, 2.9);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -70; sun.shadow.camera.right = 70;
sun.shadow.camera.top = 70; sun.shadow.camera.bottom = -70;
sun.shadow.camera.near = 1; sun.shadow.camera.far = 320;
sun.shadow.bias = -0.0006;
scene.add(sun, sun.target);
scene.add(new T.HemisphereLight(0xbfe3ff, 0xff9e6b, 0.95));
scene.add(new T.AmbientLight(0xffe8d0, 0.35));

function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = T.RepeatWrapping; }
  return t;
}
// Sunset gradient dome with a painted sun glow.
const skyTex = canvasTex(64, 512, (g, w, h) => {
  const gr = g.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, '#24307e'); gr.addColorStop(0.2, '#5a4fbf');
  gr.addColorStop(0.36, '#c65b9e'); gr.addColorStop(0.45, '#ff8a5e');
  gr.addColorStop(0.5, '#ffc46b'); gr.addColorStop(0.54, '#ffe9b0');
  gr.addColorStop(1, '#fff3c4');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
});
const sky = new T.Mesh(new T.SphereGeometry(900, 32, 18),
  new T.MeshBasicMaterial({ map: skyTex, side: T.BackSide, fog: false }));
scene.add(sky);
const sunSprite = new T.Sprite(new T.SpriteMaterial({
  map: canvasTex(256, 256, (g) => {
    const r = g.createRadialGradient(128, 128, 8, 128, 128, 128);
    r.addColorStop(0, 'rgba(255,255,240,1)'); r.addColorStop(0.22, 'rgba(255,224,150,.95)');
    r.addColorStop(0.5, 'rgba(255,170,90,.45)'); r.addColorStop(1, 'rgba(255,140,80,0)');
    g.fillStyle = r; g.fillRect(0, 0, 256, 256);
  }), transparent: true, fog: false, depthWrite: false }));
sunSprite.position.copy(sunDir).multiplyScalar(780); sunSprite.scale.setScalar(330);
scene.add(sunSprite);

/* ============================== track spline ============================== */
// Sunset Atoll circuit: control points (x, height, z), closed loop.
const CTRL = [
  [0, 0, 105], [46, 0, 100], [90, 1, 76], [104, 2.5, 28], [120, 4, -21],
  [92, 6, -64], [48, 8.5, -83], [12, 11, -87], [-25, 12.5, -92],
  [-50, 10, -65], [-90, 7, -52], [-118, 4.5, 10], [-94, 2.5, 54], [-52, 1, 83],
].map(p => new T.Vector3(p[0], p[1], p[2]));
const curve = new T.CatmullRomCurve3(CTRL, true, 'centripetal', 0.6);
const TRACK_LEN = curve.getLength();
const HALF_W = 7.6;                       // drivable half width
const N_SAMP = 1600;
const samples = [];                       // {pos, tan, side, curv, s}
for (let i = 0; i < N_SAMP; i++) {
  const u = i / N_SAMP;
  const pos = curve.getPointAt(u);
  const tan = curve.getTangentAt(u); tan.y *= 0.55; tan.normalize();
  const side = new T.Vector3(-tan.z, 0, tan.x).normalize();
  samples.push({ pos, tan, side, u, curv: 0 });
}
for (let i = 0; i < N_SAMP; i++) {
  const a = samples[(i - 6 + N_SAMP) % N_SAMP].tan, b = samples[(i + 6) % N_SAMP].tan;
  samples[i].curv = (a.z * b.x - a.x * b.z);   // signed turn rate
}
function sampleAt(s) {                    // s in metres along track (wraps)
  const u = ((s / TRACK_LEN) % 1 + 1) % 1;
  const f = u * N_SAMP, i = Math.floor(f) % N_SAMP, j = (i + 1) % N_SAMP, t = f - Math.floor(f);
  const A = samples[i], B = samples[j];
  return {
    pos: A.pos.clone().lerp(B.pos, t),
    tan: A.tan.clone().lerp(B.tan, t).normalize(),
    side: A.side.clone().lerp(B.side, t).normalize(),
    curv: lerp(A.curv, B.curv, t),
  };
}
function trackPoint(s, d, lift) {         // world position at arc s, lateral d
  const sm = sampleAt(s);
  return { p: sm.pos.clone().addScaledVector(sm.side, d).add(new T.Vector3(0, lift || 0, 0)), sm };
}

/* ============================== ground & ocean ============================== */
const sandTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#f2d492'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = ['#e8c67e', '#f8e2ac', '#e2b96e'][i % 3];
    g.fillRect(rnd() * w, rnd() * h, 2.4, 2.4);
  }
}, true); sandTex.repeat.set(40, 40);
const island = new T.Mesh(new T.CircleGeometry(215, 72),
  new T.MeshStandardMaterial({ map: sandTex, roughness: 1 }));
island.rotation.x = -Math.PI / 2; island.position.y = -0.55; island.receiveShadow = true;
scene.add(island);
const grassTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#3fae5a'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 3200; i++) {
    g.fillStyle = ['#35954d', '#4cbf68', '#2f8a45', '#57cc74'][i % 4];
    g.fillRect(rnd() * w, rnd() * h, 2, 4.5);
  }
}, true); grassTex.repeat.set(30, 30);
const meadow = new T.Mesh(new T.CircleGeometry(168, 64),
  new T.MeshStandardMaterial({ map: grassTex, roughness: 1 }));
meadow.rotation.x = -Math.PI / 2; meadow.position.y = -0.28; meadow.receiveShadow = true;
scene.add(meadow);
const oceanTex = canvasTex(256, 256, (g, w, h) => {
  const gr = g.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, '#17b6c9'); gr.addColorStop(1, '#0b7fa8');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255,255,255,.5)'; g.lineWidth = 2.4;
  for (let i = 0; i < 26; i++) {
    g.beginPath();
    const y = rnd() * h, x = rnd() * w;
    g.moveTo(x, y); g.quadraticCurveTo(x + 16, y - 6, x + 34, y); g.stroke();
  }
}, true); oceanTex.repeat.set(26, 26);
const ocean = new T.Mesh(new T.CircleGeometry(880, 64),
  new T.MeshStandardMaterial({ map: oceanTex, roughness: 0.32, metalness: 0.08 }));
ocean.rotation.x = -Math.PI / 2; ocean.position.y = -1.7;
scene.add(ocean);
// Distant sister islands + volcano silhouette.
const rockMat = new T.MeshStandardMaterial({ color: 0x6b5b8f, roughness: 1, flatShading: true });
[[-520, -380, 170, 52], [560, -320, 140, 40], [470, 410, 190, 46], [-580, 300, 150, 38]].forEach(([x, z, r, h]) => {
  const m = new T.Mesh(new T.ConeGeometry(r, h, 7), rockMat);
  m.position.set(x, h / 2 - 6, z); m.rotation.y = rnd() * 3; scene.add(m);
  const cap = new T.Mesh(new T.ConeGeometry(r * 0.34, h * 0.4, 7),
    new T.MeshStandardMaterial({ color: 0x2f8a5f, roughness: 1, flatShading: true }));
  cap.position.set(x, h * 0.82 - 6, z); scene.add(cap);
});
const volcano = new T.Mesh(new T.ConeGeometry(105, 118, 9),
  new T.MeshStandardMaterial({ color: 0x86649c, roughness: 1, flatShading: true }));
volcano.position.set(-70, 48, -600); scene.add(volcano);
const lava = new T.Mesh(new T.CircleGeometry(17, 20),
  new T.MeshBasicMaterial({ color: 0xff7a2f, fog: false }));
lava.rotation.x = -Math.PI / 2; lava.position.set(-70, 106.5, -600); scene.add(lava);

/* ============================== road ribbons ============================== */
function ribbon(d0, d1, lift, mat, uvScale) {
  const pos = [], uv = [], idx = [];
  const step = 2;
  for (let i = 0; i <= N_SAMP; i += step) {
    const sm = samples[i % N_SAMP];
    const a = sm.pos.clone().addScaledVector(sm.side, d0); a.y += lift;
    const b = sm.pos.clone().addScaledVector(sm.side, d1); b.y += lift;
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
    const v = (i / N_SAMP) * TRACK_LEN / (uvScale || 10);
    uv.push(0, v, 1, v);
  }
  const rows = pos.length / 6;
  for (let i = 0; i < rows - 1; i++) {
    const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx); geo.computeVertexNormals();
  const mesh = new T.Mesh(geo, mat);
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}
const asphaltTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#4a4f63'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 2400; i++) {
    g.fillStyle = ['#43485c', '#52576e', '#3d4256'][i % 3];
    g.fillRect(rnd() * w, rnd() * h, 2.2, 2.2);
  }
  g.fillStyle = 'rgba(255,255,255,.92)';
  g.fillRect(6, 0, 7, h); g.fillRect(w - 13, 0, 7, h);          // edge lines
  g.fillStyle = 'rgba(255,210,63,.95)';
  g.fillRect(w / 2 - 4, 18, 8, 92);                              // centre dash
}, true);
ribbon(-HALF_W, HALF_W, 0.02,
  new T.MeshStandardMaterial({ map: asphaltTex, roughness: 0.94 }), 11);
const kerbTex = canvasTex(64, 64, (g, w, h) => {
  g.fillStyle = '#e63946'; g.fillRect(0, 0, w, h / 2);
  g.fillStyle = '#ffffff'; g.fillRect(0, h / 2, w, h / 2);
}, true);
const kerbMat = new T.MeshStandardMaterial({ map: kerbTex, roughness: 0.9 });
ribbon(HALF_W, HALF_W + 1.35, 0.045, kerbMat, 2.7);
ribbon(-HALF_W - 1.35, -HALF_W, 0.045, kerbMat, 2.7);
const apronMat = new T.MeshStandardMaterial({ color: 0xe9cf94, roughness: 1 });
ribbon(HALF_W + 1.35, HALF_W + 5.2, -0.06, apronMat, 12);
ribbon(-HALF_W - 5.2, -HALF_W - 1.35, -0.06, apronMat, 12);
// Start/finish checker strip.
const checkerTex = canvasTex(256, 64, (g, w, h) => {
  for (let y = 0; y < 4; y++) for (let x = 0; x < 16; x++) {
    g.fillStyle = (x + y) % 2 ? '#14141c' : '#ffffff';
    g.fillRect(x * 16, y * 16, 16, 16);
  }
});
(function startLine() {
  const { p, sm } = trackPoint(0, 0, 0.07);
  const m = new T.Mesh(new T.PlaneGeometry(HALF_W * 2, 3.4),
    new T.MeshStandardMaterial({ map: checkerTex, roughness: 0.85 }));
  m.position.copy(p);
  m.rotation.order = 'YXZ';
  m.rotation.y = Math.atan2(sm.tan.x, sm.tan.z);
  m.rotation.x = -Math.PI / 2;
  m.receiveShadow = true; scene.add(m);
})();
// Support pillars under the elevated hill section.
const pillarMat = new T.MeshStandardMaterial({ color: 0x9a7b5f, roughness: 1, flatShading: true });
for (let s = 0; s < TRACK_LEN; s += 26) {
  const { p } = trackPoint(s, 0, 0);
  if (p.y > 3.2) {
    const pil = new T.Mesh(new T.CylinderGeometry(1.5, 2.1, p.y + 1, 7), pillarMat);
    pil.position.set(p.x, (p.y - 1) / 2, p.z); pil.castShadow = true; scene.add(pil);
  }
}

/* ============================== scenery ============================== */
const trunkMat = new T.MeshStandardMaterial({ color: 0x8a5a33, roughness: 1, flatShading: true });
const leafMat = new T.MeshStandardMaterial({ color: 0x1f9d55, roughness: 0.9, flatShading: true, side: T.DoubleSide });
const leafMat2 = new T.MeshStandardMaterial({ color: 0x2fbf71, roughness: 0.9, flatShading: true, side: T.DoubleSide });
function palm(scale) {
  const g = new T.Group();
  const lean = (rnd() - 0.5) * 0.35;
  let x = 0, y = 0;
  for (let i = 0; i < 5; i++) {
    const seg = new T.Mesh(new T.CylinderGeometry(0.34 - i * 0.035, 0.42 - i * 0.035, 1.7, 7), trunkMat);
    x += lean * i * 0.55; y += 1.55;
    seg.position.set(x, y, 0); seg.rotation.z = -lean; seg.castShadow = true; g.add(seg);
  }
  const top = new T.Group(); top.position.set(x + lean * 2.2, y + 0.9, 0);
  for (let i = 0; i < 8; i++) {
    const frond = new T.Mesh(new T.ConeGeometry(0.55, 4.6, 4), i % 2 ? leafMat : leafMat2);
    const a = (i / 8) * TAU + rnd() * 0.4;
    frond.position.set(Math.cos(a) * 1.9, 0.55, Math.sin(a) * 1.9);
    frond.rotation.set(Math.sin(a) * 1.15, 0, -Math.cos(a) * 1.15);
    frond.scale.set(1, 1, 0.28); frond.castShadow = true; top.add(frond);
  }
  for (let i = 0; i < 3; i++) {
    const nut = new T.Mesh(new T.SphereGeometry(0.34, 8, 7),
      new T.MeshStandardMaterial({ color: 0x6b4423, roughness: 1 }));
    nut.position.set((rnd() - 0.5) * 0.9, -0.35, (rnd() - 0.5) * 0.9); top.add(nut);
  }
  g.add(top); g.scale.setScalar(scale || 1);
  return g;
}
function nearTrack(x, z, pad) {
  for (let i = 0; i < N_SAMP; i += 8) {
    const p = samples[i].pos, dx = p.x - x, dz = p.z - z;
    if (dx * dx + dz * dz < pad * pad) return true;
  }
  return false;
}
for (let i = 0; i < 130; i++) {
  const a = rnd() * TAU, r = 24 + rnd() * 168;
  const x = Math.cos(a) * r, z = Math.sin(a) * r * 0.92;
  if (nearTrack(x, z, 17)) continue;
  const p = palm(0.85 + rnd() * 0.75);
  p.position.set(x, -0.3, z); p.rotation.y = rnd() * TAU;
  scene.add(p);
}
// Flowers & bushes sprinkled on the meadow.
const bushMats = [0xff5d8f, 0xffd23f, 0xff7a3d, 0x9b5de5, 0x00c2a8].map(c =>
  new T.MeshStandardMaterial({ color: c, roughness: 0.9, flatShading: true }));
for (let i = 0; i < 90; i++) {
  const a = rnd() * TAU, r = 18 + rnd() * 150;
  const x = Math.cos(a) * r, z = Math.sin(a) * r * 0.92;
  if (nearTrack(x, z, 13.5)) continue;
  const b = new T.Mesh(new T.IcosahedronGeometry(0.55 + rnd() * 0.8, 0), bushMats[i % 5]);
  b.position.set(x, 0.25, z); b.castShadow = true; scene.add(b);
}
// Tiki statues flanking the circuit.
function tiki(faceColor) {
  const g = new T.Group();
  const wood = new T.MeshStandardMaterial({ color: 0x7a4a26, roughness: 1, flatShading: true });
  const body = new T.Mesh(new T.CylinderGeometry(1.05, 1.3, 4.6, 8), wood);
  body.position.y = 2.3; body.castShadow = true; g.add(body);
  const brow = new T.Mesh(new T.BoxGeometry(2.1, 0.5, 0.7), wood);
  brow.position.set(0, 3.95, 0.85); g.add(brow);
  const eyeMat = new T.MeshBasicMaterial({ color: 0xffd23f });
  [-0.5, 0.5].forEach(x => {
    const eye = new T.Mesh(new T.SphereGeometry(0.21, 10, 8), eyeMat);
    eye.position.set(x, 3.45, 1.02); g.add(eye);
  });
  const mouth = new T.Mesh(new T.BoxGeometry(1.25, 0.42, 0.3),
    new T.MeshStandardMaterial({ color: faceColor, roughness: 0.8 }));
  mouth.position.set(0, 2.35, 1.12); g.add(mouth);
  const crown = new T.Mesh(new T.ConeGeometry(1.25, 1.5, 8),
    new T.MeshStandardMaterial({ color: faceColor, roughness: 0.85, flatShading: true }));
  crown.position.y = 5.35; crown.castShadow = true; g.add(crown);
  return g;
}
[0.03, 0.22, 0.47, 0.66, 0.86].forEach((u, i) => {
  [-1, 1].forEach(sideSign => {
    const { p, sm } = trackPoint(u * TRACK_LEN, sideSign * (HALF_W + 6.5), 0);
    const tk = tiki([0xe63946, 0x00a8a8, 0xff8a3d, 0x9b5de5, 0x2fbf71][i]);
    tk.position.set(p.x, Math.max(-0.2, p.y - 0.4), p.z);
    tk.rotation.y = Math.atan2(-sm.side.x * sideSign, -sm.side.z * sideSign);
    scene.add(tk);
  });
});
// Start gantry with painted banner + traffic lights.
const gantryLights = [];
(function gantry() {
  const { p, sm } = trackPoint(0, 0, 0);
  const g = new T.Group();
  g.position.copy(p); g.rotation.y = Math.atan2(sm.tan.x, sm.tan.z);
  const postMat = new T.MeshStandardMaterial({ color: 0x0e6e7e, roughness: 0.55, metalness: 0.35 });
  [-1, 1].forEach(sgn => {
    const post = new T.Mesh(new T.CylinderGeometry(0.55, 0.7, 10.5, 10), postMat);
    post.position.set(sgn * (HALF_W + 2.2), 5.25, 0); post.castShadow = true; g.add(post);
    const ball = new T.Mesh(new T.SphereGeometry(0.95, 14, 12),
      new T.MeshStandardMaterial({ color: 0xffd23f, roughness: 0.35, emissive: 0x664d00 }));
    ball.position.set(sgn * (HALF_W + 2.2), 10.9, 0); g.add(ball);
  });
  const beam = new T.Mesh(new T.BoxGeometry(HALF_W * 2 + 5.4, 1.1, 1.1), postMat);
  beam.position.y = 10.2; beam.castShadow = true; g.add(beam);
  const bannerTex = canvasTex(1024, 160, (c, w, h) => {
    const gr = c.createLinearGradient(0, 0, w, 0);
    gr.addColorStop(0, '#ff5d47'); gr.addColorStop(0.5, '#ff9e3d'); gr.addColorStop(1, '#ff5d47');
    c.fillStyle = gr; c.fillRect(0, 0, w, h);
    c.fillStyle = '#fff';
    for (let x = 0; x < w; x += 40) { c.fillRect(x, 0, 20, 16); c.fillRect(x + 20, h - 16, 20, 16); }
    c.fillStyle = '#14141c';
    for (let x = 20; x < w; x += 40) { c.fillRect(x, 0, 20, 16); c.fillRect(x - 20, h - 16, 20, 16); }
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = '900 76px "Arial Rounded MT Bold", Arial, sans-serif';
    c.lineWidth = 12; c.strokeStyle = 'rgba(90,30,10,.85)';
    c.strokeText('TURBO TIKI GRAND PRIX', w / 2, h / 2 + 4);
    c.fillStyle = '#fff7d6'; c.fillText('TURBO TIKI GRAND PRIX', w / 2, h / 2 + 4);
  });
  const bannerMat = new T.MeshStandardMaterial({ map: bannerTex, roughness: 0.8 });
  [0, Math.PI].forEach(ry => {
    const banner = new T.Mesh(new T.PlaneGeometry(HALF_W * 2 + 4.6, 3.1), bannerMat);
    banner.position.set(0, 8.1, ry ? -0.06 : 0.06); banner.rotation.y = ry; g.add(banner);
  });
  const housing = new T.Mesh(new T.BoxGeometry(3.4, 1.15, 0.5),
    new T.MeshStandardMaterial({ color: 0x22222e, roughness: 0.6 }));
  housing.position.set(0, 6.1, 0.4); g.add(housing);
  for (let i = 0; i < 3; i++) {
    const lamp = new T.Mesh(new T.SphereGeometry(0.4, 14, 12),
      new T.MeshStandardMaterial({ color: 0x551111, emissive: 0x000000 }));
    lamp.position.set(-1.1 + i * 1.1, 6.1, 0.72); g.add(lamp);
    gantryLights.push(lamp);
  }
  scene.add(g);
})();
// Grandstand with a bouncing crowd near the start straight.
const crowdDots = [];
(function grandstand() {
  const { p, sm } = trackPoint(TRACK_LEN - 34, -(HALF_W + 13), 0);
  const g = new T.Group();
  g.position.set(p.x, 0, p.z);
  g.rotation.y = Math.atan2(sm.side.x, sm.side.z);
  const standMat = new T.MeshStandardMaterial({ color: 0x2a9d8f, roughness: 0.8, flatShading: true });
  for (let row = 0; row < 4; row++) {
    const bench = new T.Mesh(new T.BoxGeometry(30, 1.1, 2.4), standMat);
    bench.position.set(0, 1 + row * 1.5, -row * 2.3); bench.castShadow = true; g.add(bench);
  }
  const roof = new T.Mesh(new T.ConeGeometry(19, 4.5, 4),
    new T.MeshStandardMaterial({ color: 0xe63946, roughness: 0.85, flatShading: true }));
  roof.position.set(0, 11.5, -3.4); roof.rotation.y = Math.PI / 4; roof.scale.set(1, 1, 0.42);
  roof.castShadow = true; g.add(roof);
  const cols = [0xffd23f, 0xff5d8f, 0x37c8ff, 0x7df0d4, 0xff8a3d, 0xffffff, 0x9b5de5];
  for (let i = 0; i < 110; i++) {
    const row = Math.floor(rnd() * 4);
    const dot = new T.Mesh(new T.SphereGeometry(0.42, 8, 7),
      new T.MeshStandardMaterial({ color: cols[i % 7], roughness: 0.9 }));
    dot.position.set(-14 + rnd() * 28, 2.1 + row * 1.5, -row * 2.3);
    dot.userData.phase = rnd() * TAU;
    crowdDots.push(dot); g.add(dot);
  }
  scene.add(g);
})();
// Hot-air balloons drifting over the atoll.
const balloons = [];
[[0xff5d47, -120, 74, -140], [0x37c8ff, 150, 88, -60], [0xffd23f, 60, 96, 190], [0x9b5de5, -190, 82, 90]]
  .forEach(([col, x, y, z]) => {
    const g = new T.Group();
    const env = new T.Mesh(new T.SphereGeometry(7, 18, 14),
      new T.MeshStandardMaterial({ color: col, roughness: 0.7, flatShading: true }));
    env.scale.y = 1.18; g.add(env);
    const stripe = new T.Mesh(new T.SphereGeometry(7.06, 18, 6, 0, TAU, 1.15, 0.5),
      new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 }));
    stripe.scale.y = 1.18; g.add(stripe);
    const basket = new T.Mesh(new T.BoxGeometry(2.6, 2, 2.6),
      new T.MeshStandardMaterial({ color: 0x8a5a33, roughness: 1 }));
    basket.position.y = -10.4; g.add(basket);
    g.position.set(x, y, z); g.userData.phase = rnd() * TAU;
    balloons.push(g); scene.add(g);
  });
// Puffy low-poly clouds.
const clouds = [];
for (let i = 0; i < 16; i++) {
  const g = new T.Group();
  const m = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true,
    transparent: true, opacity: 0.92, emissive: 0xffd9c0, emissiveIntensity: 0.1 });
  const n = 3 + Math.floor(rnd() * 3);
  for (let j = 0; j < n; j++) {
    const s = new T.Mesh(new T.IcosahedronGeometry(4 + rnd() * 5, 0), m);
    s.position.set(j * 6 - n * 3, rnd() * 2, (rnd() - 0.5) * 5);
    s.scale.y = 0.55; g.add(s);
  }
  const a = rnd() * TAU, r = 200 + rnd() * 320;
  g.position.set(Math.cos(a) * r, 95 + rnd() * 70, Math.sin(a) * r);
  clouds.push(g); scene.add(g);
}
// Beach umbrellas + huts on the sand ring.
for (let i = 0; i < 10; i++) {
  const a = rnd() * TAU, r = 182 + rnd() * 22;
  const x = Math.cos(a) * r, z = Math.sin(a) * r * 0.92;
  if (nearTrack(x, z, 20)) continue;
  const um = new T.Mesh(new T.ConeGeometry(3.4, 1.6, 8),
    new T.MeshStandardMaterial({ color: bushMats[i % 5].color, roughness: 0.9, flatShading: true }));
  um.position.set(x, 3.1, z); um.castShadow = true; scene.add(um);
  const pole = new T.Mesh(new T.CylinderGeometry(0.12, 0.12, 3.2, 6), trunkMat);
  pole.position.set(x, 1.5, z); scene.add(pole);
}

/* ============================== track pickups ============================== */
const itemBoxTex = canvasTex(128, 128, (g, w, h) => {
  const gr = g.createLinearGradient(0, 0, w, h);
  gr.addColorStop(0, '#37c8ff'); gr.addColorStop(0.55, '#7df0d4'); gr.addColorStop(1, '#2ec4b6');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#ffffff'; g.lineWidth = 9; g.strokeRect(7, 7, w - 14, h - 14);
  g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '900 84px "Arial Rounded MT Bold", Arial, sans-serif';
  g.shadowColor = 'rgba(0,60,80,.55)'; g.shadowBlur = 6; g.shadowOffsetY = 4;
  g.fillText('?', w / 2, h / 2 + 4);
});
const itemBoxes = [];   // {mesh, s, d, taken, respawn}
[0.09, 0.31, 0.52, 0.74, 0.93].forEach(u => {
  [-4.4, 0, 4.4].forEach(d => {
    const s = u * TRACK_LEN;
    const { p } = trackPoint(s, d, 1.35);
    const mesh = new T.Mesh(new T.BoxGeometry(1.7, 1.7, 1.7),
      new T.MeshStandardMaterial({ map: itemBoxTex, transparent: true, opacity: 0.94,
        emissive: 0x1a7a8c, emissiveIntensity: 0.55, roughness: 0.3 }));
    mesh.position.copy(p); mesh.castShadow = true;
    scene.add(mesh);
    itemBoxes.push({ mesh, s, d, baseY: p.y, taken: false, respawn: 0, phase: rnd() * TAU });
  });
});
const padTex = canvasTex(128, 128, (g, w, h) => {
  g.fillStyle = '#123a5e'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#ffd23f';
  [18, 58].forEach(y => {
    g.beginPath();
    g.moveTo(14, y + 34); g.lineTo(w / 2, y); g.lineTo(w - 14, y + 34);
    g.lineTo(w - 14, y + 52); g.lineTo(w / 2, y + 18); g.lineTo(14, y + 52);
    g.closePath(); g.fill();
  });
});
const boostPads = [];   // {s, d}
[0.16, 0.42, 0.63, 0.84].forEach((u, i) => {
  const s = u * TRACK_LEN, d = (i % 2 ? -2.6 : 2.6);
  const { p, sm } = trackPoint(s, d, 0.09);
  const mesh = new T.Mesh(new T.PlaneGeometry(4.6, 6.4),
    new T.MeshStandardMaterial({ map: padTex, emissive: 0x8a6d00, emissiveIntensity: 0.7, roughness: 0.6 }));
  mesh.position.copy(p); mesh.rotation.order = 'YXZ';
  mesh.rotation.y = Math.atan2(sm.tan.x, sm.tan.z) + Math.PI;
  mesh.rotation.x = -Math.PI / 2;
  scene.add(mesh);
  boostPads.push({ s, d, mesh });
});
const mangoes = [];     // {mesh, s, d, taken}
[0.05, 0.24, 0.38, 0.58, 0.70, 0.89].forEach(u => {
  for (let k = 0; k < 5; k++) {
    const s = u * TRACK_LEN + k * 4.2, d = Math.sin(k * 1.1) * 3.4;
    const { p } = trackPoint(s, d, 1.0);
    const mesh = new T.Mesh(new T.SphereGeometry(0.52, 12, 10),
      new T.MeshStandardMaterial({ color: 0xffb703, emissive: 0x7a4d00, emissiveIntensity: 0.6, roughness: 0.35 }));
    mesh.scale.set(1, 1.18, 1); mesh.position.copy(p); mesh.castShadow = true;
    const leaf = new T.Mesh(new T.ConeGeometry(0.24, 0.6, 5), leafMat);
    leaf.position.y = 0.68; leaf.rotation.z = 0.5; mesh.add(leaf);
    scene.add(mesh);
    mangoes.push({ mesh, s, d, baseY: p.y, taken: false, phase: rnd() * TAU });
  }
});

/* ============================== karts ============================== */
const RACERS = [
  { name: 'Mae Mango',    color: 0xff7a1a, accent: 0xffd23f, skin: 0x8d5524, hat: 'flower', speed: 1.00, grip: 1.00, blurb: 'All-rounder' },
  { name: 'Kiko Kelp',    color: 0x00a8a8, accent: 0x7df0d4, skin: 0xf1c27d, hat: 'cap',    speed: 0.98, grip: 1.08, blurb: 'Grip master' },
  { name: 'Dr. Papaya',   color: 0xffc300, accent: 0xe63946, skin: 0xe0ac69, hat: 'glasses',speed: 1.03, grip: 0.94, blurb: 'Top speed' },
  { name: 'Bruno Bongo',  color: 0xe63946, accent: 0xffffff, skin: 0x6b3a1e, hat: 'mohawk', speed: 1.05, grip: 0.90, blurb: 'Heavy & fast' },
  { name: 'Lulu Lava',    color: 0x9b5de5, accent: 0xff5d8f, skin: 0xffdbac, hat: 'bun',    speed: 0.99, grip: 1.04, blurb: 'Drift queen' },
  { name: 'Finn Flamingo',color: 0xff5d8f, accent: 0xffffff, skin: 0xf1c27d, hat: 'cap',    speed: 1.01, grip: 0.99, blurb: 'Balanced' },
  { name: 'Otto Octopus', color: 0x4361ee, accent: 0x37c8ff, skin: 0xe0ac69, hat: 'sailor', speed: 0.97, grip: 1.10, blurb: 'Sticky tyres' },
  { name: 'Gia Gecko',    color: 0x2fbf71, accent: 0xffd23f, skin: 0x8d5524, hat: 'flower', speed: 1.04, grip: 0.95, blurb: 'Quick starter' },
];
function buildKart(r) {
  const g = new T.Group();
  const paint = new T.MeshStandardMaterial({ color: r.color, roughness: 0.32, metalness: 0.18 });
  const accent = new T.MeshStandardMaterial({ color: r.accent, roughness: 0.45 });
  const dark = new T.MeshStandardMaterial({ color: 0x23232e, roughness: 0.85 });
  const body = new T.Mesh(new T.RoundedBoxGeometry(1.7, 0.55, 2.9, 3, 0.16), paint);
  body.position.y = 0.52; body.castShadow = true; g.add(body);
  const nose = new T.Mesh(new T.RoundedBoxGeometry(1.25, 0.4, 0.95, 3, 0.14), accent);
  nose.position.set(0, 0.46, 1.62); nose.castShadow = true; g.add(nose);
  const stripe = new T.Mesh(new T.BoxGeometry(0.5, 0.06, 2.7), accent);
  stripe.position.set(0, 0.82, 0.1); g.add(stripe);
  const seat = new T.Mesh(new T.RoundedBoxGeometry(1.05, 0.95, 0.4, 3, 0.12), dark);
  seat.position.set(0, 0.95, -0.92); seat.rotation.x = -0.16; seat.castShadow = true; g.add(seat);
  // Spoiler on two struts.
  [-0.55, 0.55].forEach(x => {
    const strut = new T.Mesh(new T.BoxGeometry(0.13, 0.62, 0.13), dark);
    strut.position.set(x, 0.95, -1.42); g.add(strut);
  });
  const wing = new T.Mesh(new T.RoundedBoxGeometry(1.95, 0.13, 0.62, 2, 0.05), paint);
  wing.position.set(0, 1.3, -1.48); wing.rotation.x = 0.22; wing.castShadow = true; g.add(wing);
  const wingStripe = new T.Mesh(new T.BoxGeometry(1.95, 0.14, 0.18), accent);
  wingStripe.position.set(0, 1.31, -1.36); wingStripe.rotation.x = 0.22; g.add(wingStripe);
  // Exhausts (boost flames attach here).
  const flames = [];
  [-0.42, 0.42].forEach(x => {
    const pipe = new T.Mesh(new T.CylinderGeometry(0.14, 0.17, 0.5, 10),
      new T.MeshStandardMaterial({ color: 0xb8c0cc, roughness: 0.3, metalness: 0.8 }));
    pipe.rotation.x = Math.PI / 2; pipe.position.set(x, 0.5, -1.62); g.add(pipe);
    const flame = new T.Mesh(new T.ConeGeometry(0.3, 1.7, 10),
      new T.MeshBasicMaterial({ color: 0x37c8ff, transparent: true, opacity: 0.9 }));
    flame.rotation.x = -Math.PI / 2; flame.position.set(x, 0.5, -2.6);
    flame.visible = false; g.add(flame); flames.push(flame);
    const core = new T.Mesh(new T.ConeGeometry(0.16, 1.1, 8),
      new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95 }));
    core.rotation.x = -Math.PI / 2; core.position.set(x, 0.5, -2.35);
    core.visible = false; g.add(core); flames.push(core);
  });
  // Wheels with hubcaps; front pair steers.
  const wheels = [], frontPivots = [];
  const tyreGeo = new T.CylinderGeometry(0.42, 0.42, 0.36, 16);
  const hubGeo = new T.CylinderGeometry(0.2, 0.2, 0.4, 10);
  [[-0.92, 1.02, true], [0.92, 1.02, true], [-0.98, -1.02, false], [0.98, -1.02, false]]
    .forEach(([x, z, front]) => {
      const pivot = new T.Group(); pivot.position.set(x, 0.42, z);
      const spin = new T.Group();
      const tyre = new T.Mesh(tyreGeo, dark);
      tyre.rotation.z = Math.PI / 2; tyre.castShadow = true; spin.add(tyre);
      const hub = new T.Mesh(hubGeo, accent); hub.rotation.z = Math.PI / 2; spin.add(hub);
      pivot.add(spin); g.add(pivot);
      wheels.push(spin); if (front) frontPivots.push(pivot);
    });
  // Driver: torso, arms to the wheel, head + hat.
  const suit = new T.MeshStandardMaterial({ color: r.accent, roughness: 0.8 });
  const torso = new T.Mesh(new T.RoundedBoxGeometry(0.78, 0.85, 0.55, 3, 0.18), suit);
  torso.position.set(0, 1.12, -0.55); torso.rotation.x = 0.14; torso.castShadow = true; g.add(torso);
  const wheelCol = new T.Mesh(new T.CylinderGeometry(0.07, 0.07, 0.7, 8), dark);
  wheelCol.position.set(0, 0.95, 0.28); wheelCol.rotation.x = 0.7; g.add(wheelCol);
  const swheel = new T.Mesh(new T.TorusGeometry(0.34, 0.07, 8, 20), dark);
  swheel.position.set(0, 1.18, 0.12); swheel.rotation.x = -0.5; g.add(swheel);
  [-1, 1].forEach(sgn => {
    const arm = new T.Mesh(new T.CylinderGeometry(0.13, 0.15, 0.85, 8), suit);
    arm.position.set(sgn * 0.42, 1.22, -0.18);
    arm.rotation.set(1.05, 0, sgn * 0.5); g.add(arm);
    const hand = new T.Mesh(new T.SphereGeometry(0.15, 8, 7),
      new T.MeshStandardMaterial({ color: r.skin, roughness: 0.8 }));
    hand.position.set(sgn * 0.3, 1.2, 0.14); g.add(hand);
  });
  const head = new T.Group(); head.position.set(0, 1.86, -0.52);
  const skull = new T.Mesh(new T.SphereGeometry(0.44, 18, 14),
    new T.MeshStandardMaterial({ color: r.skin, roughness: 0.75 }));
  skull.castShadow = true; head.add(skull);
  const eyeMat = new T.MeshBasicMaterial({ color: 0x1a1a22 });
  [-0.16, 0.16].forEach(x => {
    const eye = new T.Mesh(new T.SphereGeometry(0.055, 8, 7), eyeMat);
    eye.position.set(x, 0.05, 0.41); head.add(eye);
  });
  const smile = new T.Mesh(new T.TorusGeometry(0.15, 0.035, 6, 12, Math.PI), eyeMat);
  smile.position.set(0, -0.1, 0.4); smile.rotation.z = Math.PI; head.add(smile);
  const hatMat = new T.MeshStandardMaterial({ color: r.color, roughness: 0.7, flatShading: true });
  if (r.hat === 'cap' || r.hat === 'sailor') {
    const cap = new T.Mesh(new T.SphereGeometry(0.47, 16, 10, 0, TAU, 0, 1.25),
      r.hat === 'sailor' ? new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }) : hatMat);
    cap.position.y = 0.1; head.add(cap);
    const brim = new T.Mesh(new T.CylinderGeometry(0.34, 0.38, 0.07, 14), hatMat);
    brim.position.set(0, 0.24, 0.44); brim.scale.z = 1.25; head.add(brim);
  } else if (r.hat === 'flower') {
    for (let i = 0; i < 6; i++) {
      const petal = new T.Mesh(new T.SphereGeometry(0.17, 8, 7),
        new T.MeshStandardMaterial({ color: 0xff5d8f, roughness: 0.7 }));
      const a = i / 6 * TAU;
      petal.position.set(0.34 + Math.cos(a) * 0.2, 0.36 + Math.sin(a) * 0.2, 0.22);
      petal.scale.z = 0.45; head.add(petal);
    }
    const centre = new T.Mesh(new T.SphereGeometry(0.13, 8, 7),
      new T.MeshStandardMaterial({ color: 0xffd23f, roughness: 0.7 }));
    centre.position.set(0.34, 0.36, 0.3); head.add(centre);
    const hair = new T.Mesh(new T.SphereGeometry(0.47, 16, 10, 0, TAU, 0, 1.5),
      new T.MeshStandardMaterial({ color: 0x2b1a12, roughness: 0.95 }));
    hair.position.set(0, 0.06, -0.06); head.add(hair);
  } else if (r.hat === 'mohawk') {
    for (let i = 0; i < 5; i++) {
      const spike = new T.Mesh(new T.ConeGeometry(0.16, 0.55, 6),
        new T.MeshStandardMaterial({ color: 0xffd23f, roughness: 0.8, flatShading: true }));
      spike.position.set(0, 0.52, 0.3 - i * 0.17); spike.rotation.x = -0.25 + i * 0.1;
      head.add(spike);
    }
  } else if (r.hat === 'bun') {
    const hair = new T.Mesh(new T.SphereGeometry(0.47, 16, 10, 0, TAU, 0, 1.55),
      new T.MeshStandardMaterial({ color: 0x4a2410, roughness: 0.95 }));
    hair.position.set(0, 0.05, -0.05); head.add(hair);
    const bun = new T.Mesh(new T.SphereGeometry(0.26, 12, 10),
      new T.MeshStandardMaterial({ color: 0x4a2410, roughness: 0.95 }));
    bun.position.set(0, 0.52, -0.18); head.add(bun);
  } else if (r.hat === 'glasses') {
    [-0.18, 0.18].forEach(x => {
      const lens = new T.Mesh(new T.TorusGeometry(0.15, 0.035, 6, 16), eyeMat);
      lens.position.set(x, 0.05, 0.42); head.add(lens);
    });
    const hair = new T.Mesh(new T.SphereGeometry(0.46, 16, 10, 0, TAU, 0, 1.1),
      new T.MeshStandardMaterial({ color: 0xe8e8e8, roughness: 0.95 }));
    hair.position.y = 0.14; head.add(hair);
  }
  g.add(head);
  // Bubble shield (hidden until used).
  const shield = new T.Mesh(new T.SphereGeometry(1.85, 20, 14),
    new T.MeshStandardMaterial({ color: 0x7df0d4, transparent: true, opacity: 0.3,
      roughness: 0.1, metalness: 0.1, emissive: 0x1a8c7a, emissiveIntensity: 0.7, depthWrite: false }));
  shield.position.y = 0.95; shield.visible = false; g.add(shield);
  // Star-power sparkle ring.
  const starRing = new T.Mesh(new T.TorusGeometry(1.7, 0.09, 8, 36),
    new T.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.9 }));
  starRing.rotation.x = Math.PI / 2; starRing.position.y = 0.35; starRing.visible = false; g.add(starRing);
  scene.add(g);
  return { group: g, wheels, frontPivots, flames, head, shield, starRing, swheel };
}

/* ============================== audio (all synthesized) ============================== */
const AudioSys = {
  ctx: null, muted: false, engine: null, engineGain: null, musicTimer: 0, noteIdx: 0,
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.master = this.ctx.createGain(); this.master.gain.value = 0.55;
      this.master.connect(this.ctx.destination);
      const osc = this.ctx.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = 60;
      const filt = this.ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 700;
      this.engineGain = this.ctx.createGain(); this.engineGain.gain.value = 0;
      osc.connect(filt).connect(this.engineGain).connect(this.master);
      osc.start(); this.engine = osc;
    } catch (e) { /* audio optional */ }
  },
  tone(freq, dur, type, vol, slideTo, delay) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + (delay || 0);
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(vol || 0.2, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    o.connect(g).connect(this.master); o.start(t0); o.stop(t0 + dur + 0.02);
  },
  noise(dur, vol, freq) {
    if (!this.ctx || this.muted) return;
    const n = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq || 900;
    const g = this.ctx.createGain(); g.gain.value = vol || 0.25;
    src.connect(f).connect(g).connect(this.master); src.start();
  },
  pickup() { [880, 1174, 1568].forEach((f, i) => this.tone(f, 0.16, 'triangle', 0.22, null, i * 0.06)); },
  mango() { this.tone(1318, 0.12, 'sine', 0.18, 1760); },
  boost() { this.noise(0.7, 0.3, 1400); this.tone(300, 0.6, 'sawtooth', 0.1, 900); },
  hit() { this.noise(0.35, 0.4, 300); this.tone(160, 0.35, 'square', 0.2, 60); },
  slip() { this.tone(900, 0.5, 'sine', 0.22, 220); },
  shieldUp() { [523, 784, 1046].forEach((f, i) => this.tone(f, 0.3, 'sine', 0.16, null, i * 0.08)); },
  beep(final) { this.tone(final ? 1046 : 523, final ? 0.7 : 0.28, 'square', 0.2); },
  fanfare() { [523, 659, 784, 1046, 784, 1046].forEach((f, i) => this.tone(f, 0.42, 'triangle', 0.26, null, i * 0.16)); },
  // Cheerful marimba-ish loop in C major pentatonic.
  music(dt) {
    if (!this.ctx || this.muted) return;
    this.musicTimer -= dt;
    if (this.musicTimer > 0) return;
    this.musicTimer = 0.21;
    const scale = [523, 587, 659, 784, 880, 1046, 880, 784];
    const melody = [0, 2, 4, 2, 5, 4, 2, 1, 0, 2, 4, 7, 5, 4, 2, 1,
                    0, 2, 4, 2, 5, 4, 6, 5, 4, 2, 1, 2, 0, -1, 0, -1];
    const n = melody[this.noteIdx % melody.length];
    if (n >= 0) this.tone(scale[n], 0.24, 'triangle', 0.085);
    if (this.noteIdx % 8 === 0) this.tone(131, 0.5, 'sine', 0.14);
    if (this.noteIdx % 8 === 4) this.tone(196, 0.5, 'sine', 0.12);
    if (this.noteIdx % 2 === 0) this.noise(0.05, 0.035, 6000);
    this.noteIdx++;
  },
  setEngine(speedFrac, racing) {
    if (!this.ctx) return;
    const target = (racing && !this.muted) ? 0.045 + speedFrac * 0.05 : 0;
    this.engineGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.08);
    this.engine.frequency.setTargetAtTime(55 + speedFrac * 165, this.ctx.currentTime, 0.06);
  },
};

/* ============================== particles ============================== */
const P_MAX = 1400;
const pGeo = new T.BufferGeometry();
const pPos = new Float32Array(P_MAX * 3), pCol = new Float32Array(P_MAX * 3);
pGeo.setAttribute('position', new T.BufferAttribute(pPos, 3));
pGeo.setAttribute('color', new T.BufferAttribute(pCol, 3));
const points = new T.Points(pGeo, new T.PointsMaterial({
  size: 0.55, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false }));
points.frustumCulled = false; scene.add(points);
const particles = [];
function spawnParticles(origin, count, colorHex, speed, life, gravity, spreadY) {
  const col = new T.Color(colorHex);
  for (let i = 0; i < count; i++) {
    if (particles.length >= P_MAX) particles.shift();
    const a = rnd() * TAU, r = (0.3 + rnd() * 0.7) * speed;
    particles.push({
      x: origin.x, y: origin.y, z: origin.z,
      vx: Math.cos(a) * r, vy: (spreadY || 0.6) * speed * rnd(), vz: Math.sin(a) * r,
      life: life * (0.6 + rnd() * 0.7), maxLife: life, grav: gravity,
      r: col.r, g: col.g, b: col.b,
    });
  }
}
function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0) { particles.splice(i, 1); continue; }
    p.vy -= p.grav * dt;
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
  }
  for (let i = 0; i < P_MAX; i++) {
    const p = particles[i];
    if (p) {
      pPos.set([p.x, p.y, p.z], i * 3);
      const f = clamp(p.life / p.maxLife, 0, 1);
      pCol.set([p.r * (0.35 + 0.85 * f), p.g * (0.35 + 0.85 * f), p.b * (0.35 + 0.85 * f)], i * 3);
    } else pPos.set([0, -100, 0], i * 3);
  }
  pGeo.attributes.position.needsUpdate = true;
  pGeo.attributes.color.needsUpdate = true;
}

/* ============================== game state ============================== */
const ITEMS = {
  pepper:  { icon: '🌶️', name: 'TURBO PEPPER',   desc: 'Blazing speed boost!' },
  coconut: { icon: '🥥', name: 'COCONUT CANNON', desc: 'Fires ahead — spins a rival!' },
  peel:    { icon: '🍍', name: 'PINEAPPLE PEEL', desc: 'Dropped behind — slippery!' },
  shield:  { icon: '🫧', name: 'BUBBLE SHIELD',  desc: 'Blocks one hit.' },
  star:    { icon: '⭐', name: 'STARFRUIT STAR', desc: 'Invincible + fast!' },
};
const TOTAL_LAPS = 3;
let state = 'title';            // title | countdown | race | finished | shot
let paused = false;
let playerIdx = 0;              // which racer the human drives
let ccScale = 1;
let raceTime = 0, countdownT = 0, lastCount = 9, finishDelay = 0;
let camShake = 0, titleAngle = 0, shotConfettiT = 0;
const karts = RACERS.map((r, i) => ({
  idx: i, racer: r, parts: buildKart(r), isPlayer: i === 0,
  s: 0, d: 0, speed: 0, latVel: 0, steerVis: 0, yawVis: 0,
  item: null, aiItemT: 0, boostT: 0, spinT: 0, shieldT: 0, starT: 0,
  driftDir: 0, driftCharge: 0, mangoes: 0, lap: 1, lapStart: 0, bestLap: 0,
  finished: false, finishTime: 0, place: i + 1, aiPhase: rnd() * TAU,
  aiSkill: 0.93 + rnd() * 0.09, wheelSpin: 0, bobPhase: rnd() * TAU,
}));
const player = () => karts[playerIdx];
const projectiles = [];         // {mesh, s, d, speed, owner, life}
const traps = [];               // {mesh, s, d, owner, life}
const coconutGeo = new T.SphereGeometry(0.55, 12, 10);
const coconutMat = new T.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.9 });
function makePeelMesh() {
  const g = new T.Group();
  const body = new T.Mesh(new T.SphereGeometry(0.62, 10, 8),
    new T.MeshStandardMaterial({ color: 0xffc300, roughness: 0.8, flatShading: true }));
  body.scale.set(1, 0.55, 1); body.castShadow = true; g.add(body);
  for (let i = 0; i < 5; i++) {
    const leaf = new T.Mesh(new T.ConeGeometry(0.16, 0.8, 5), leafMat);
    const a = i / 5 * TAU;
    leaf.position.set(Math.cos(a) * 0.25, 0.45, Math.sin(a) * 0.25);
    leaf.rotation.set(Math.sin(a) * 0.7, 0, -Math.cos(a) * 0.7);
    g.add(leaf);
  }
  scene.add(g); return g;
}
function gridSlot(slot) {       // 0 = pole … 7 = last
  return { s: -9 - Math.floor(slot / 2) * 6.2, d: (slot % 2 === 0 ? -2.7 : 2.7) };
}
function resetRace() {
  // Player starts 7th; AI shuffled into the other slots (seeded).
  const order = karts.map(k => k.idx).filter(i => i !== playerIdx);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]];
  }
  const slots = new Array(8);
  slots[6] = playerIdx;
  let oi = 0;
  for (let sIdx = 0; sIdx < 8; sIdx++) if (sIdx !== 6) slots[sIdx] = order[oi++];
  slots.forEach((kartIdx, slot) => {
    const k = karts[kartIdx], gs = gridSlot(slot);
    Object.assign(k, {
      s: gs.s, d: gs.d, speed: 0, latVel: 0, steerVis: 0, yawVis: 0, item: null,
      boostT: 0, spinT: 0, shieldT: 0, starT: 0, driftDir: 0, driftCharge: 0,
      mangoes: 0, lap: 1, lapStart: 0, bestLap: 0, finished: false, finishTime: 0,
      isPlayer: kartIdx === playerIdx, place: slot + 1,
    });
    placeKart(k, 0);
  });
  projectiles.forEach(p => scene.remove(p.mesh)); projectiles.length = 0;
  traps.forEach(t => scene.remove(t.mesh)); traps.length = 0;
  itemBoxes.forEach(b => { b.taken = false; b.mesh.visible = true; });
  mangoes.forEach(m => { m.taken = false; m.mesh.visible = true; });
  raceTime = 0; finishDelay = 0;
}
function placeKart(k, dt, time) {
  const { p, sm } = trackPoint(k.s, k.d, 0.06);
  const bob = Math.abs(k.speed) > 2 ? Math.sin((time || 0) * 22 + k.bobPhase) * 0.03 : 0;
  k.parts.group.position.set(p.x, p.y + bob, p.z);
  let yaw = Math.atan2(sm.tan.x, sm.tan.z) + k.yawVis;
  if (k.spinT > 0) yaw += (1.6 - k.spinT) * 9;
  k.parts.group.rotation.set(0, yaw, clamp(-k.latVel * 0.016, -0.14, 0.14));
  k.wheelSpin += k.speed * dt / 0.42;
  k.parts.wheels.forEach(w => { w.rotation.x = k.wheelSpin; });
  k.parts.frontPivots.forEach(pv => { pv.rotation.y = -k.steerVis * 0.42; });
  k.parts.swheel.rotation.z = -k.steerVis * 1.1;
  k.parts.head.rotation.y = -k.steerVis * 0.35;
  const boosting = k.boostT > 0 || k.starT > 0;
  k.parts.flames.forEach((f, i) => {
    f.visible = boosting;
    if (boosting) {
      const flick = 0.85 + Math.sin((time || 0) * 40 + i * 2.1) * 0.3;
      f.scale.set(1, flick, 1);
      f.material.color.set(k.starT > 0 ? 0xffd23f : (i % 2 ? 0xffffff : 0x37c8ff));
    }
  });
  k.parts.shield.visible = k.shieldT > 0;
  if (k.shieldT > 0) k.parts.shield.scale.setScalar(1 + Math.sin((time || 0) * 6) * 0.05);
  k.parts.starRing.visible = k.starT > 0;
  if (k.starT > 0) k.parts.starRing.rotation.z = (time || 0) * 5;
  k.worldPos = p; k.tan = sm.tan; k.side = sm.side; k.curv = sm.curv;
}
function progressOf(k) { return k.s; }   // s is continuous across laps
function updatePlaces() {
  const sorted = [...karts].sort((a, b) => progressOf(b) - progressOf(a));
  sorted.forEach((k, i) => { k.place = i + 1; });
  return sorted;
}
function rollItem(place) {
  const table = place <= 2
    ? [['peel', 34], ['shield', 30], ['coconut', 26], ['pepper', 10]]
    : place <= 5
      ? [['coconut', 30], ['pepper', 28], ['shield', 20], ['peel', 14], ['star', 8]]
      : [['pepper', 34], ['star', 24], ['coconut', 24], ['shield', 18]];
  let total = 0; table.forEach(([, w]) => total += w);
  let roll = rnd() * total;
  for (const [name, w] of table) { roll -= w; if (roll <= 0) return name; }
  return 'pepper';
}
function toast(msg, ms) {
  const el = document.getElementById('toast');
  el.textContent = msg; el.style.display = 'block';
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.style.display = 'none'; }, ms || 2200);
}
function banner(main, sub, ms) {
  const b = document.getElementById('banner'), sb = document.getElementById('subBanner');
  b.textContent = main; b.style.display = 'block';
  sb.textContent = sub || ''; sb.style.display = sub ? 'block' : 'none';
  clearTimeout(banner._t);
  if (ms) banner._t = setTimeout(() => { b.style.display = 'none'; sb.style.display = 'none'; }, ms);
}
function hideBanner() {
  document.getElementById('banner').style.display = 'none';
  document.getElementById('subBanner').style.display = 'none';
}
function hitKart(k, cause) {
  if (k.finished || k.spinT > 0) return;
  if (k.starT > 0) return;
  if (k.shieldT > 0) {
    k.shieldT = 0;
    spawnParticles(k.worldPos.clone().add(new T.Vector3(0, 1.2, 0)), 26, 0x7df0d4, 5, 0.7, 4);
    if (k.isPlayer) { toast('🫧 Bubble Shield blocked it!'); AudioSys.shieldUp(); }
    return;
  }
  k.spinT = 1.6; k.speed *= 0.22; k.item = null; k.driftDir = 0; k.driftCharge = 0;
  spawnParticles(k.worldPos.clone().add(new T.Vector3(0, 1.4, 0)), 30, 0xffd23f, 6, 0.9, 7);
  if (k.isPlayer) {
    camShake = 0.55;
    toast(cause === 'peel' ? '🍍 You slipped on a pineapple peel!' : '🥥 Coconut hit! You spin out!');
    AudioSys.hit();
  }
}
function useItem(k) {
  if (!k.item || k.spinT > 0 || state !== 'race') return;
  const item = k.item; k.item = null;
  if (item === 'pepper') {
    k.boostT = Math.max(k.boostT, 2.4);
    if (k.isPlayer) { AudioSys.boost(); toast('🌶️ TURBO PEPPER!'); }
  } else if (item === 'star') {
    k.starT = 4.6; k.boostT = Math.max(k.boostT, 4.6);
    if (k.isPlayer) { AudioSys.fanfare(); toast('⭐ STARFRUIT POWER!'); }
  } else if (item === 'shield') {
    k.shieldT = 10;
    if (k.isPlayer) { AudioSys.shieldUp(); toast('🫧 Bubble Shield up!'); }
  } else if (item === 'coconut') {
    const mesh = new T.Mesh(coconutGeo, coconutMat);
    mesh.castShadow = true; scene.add(mesh);
    projectiles.push({ mesh, s: k.s + 3.2, d: k.d, speed: Math.max(k.speed, 20) + 27, owner: k, life: 7 });
    if (k.isPlayer) { AudioSys.noise(0.25, 0.3, 500); toast('🥥 Coconut away!'); }
  } else if (item === 'peel') {
    const mesh = makePeelMesh();
    traps.push({ mesh, s: k.s - 3.4, d: k.d, owner: k, life: 30, grace: 1.2 });
    if (k.isPlayer) toast('🍍 Pineapple peel dropped!');
  }
}

/* ============================== input ============================== */
const keys = {};
addEventListener('keydown', e => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  keys[e.code] = true;
  AudioSys.init();
  if (e.code === 'KeyM') { AudioSys.muted = !AudioSys.muted; toast(AudioSys.muted ? '🔇 Sound off' : '🔊 Sound on', 1200); }
  if ((e.code === 'KeyP' || e.code === 'Escape') && (state === 'race' || state === 'countdown')) togglePause();
  if (e.code === 'KeyR' && (state === 'race' || state === 'finished')) startRace();
  if (e.code === 'Enter' && state === 'title') startRace();
  if ((e.code === 'KeyE' || e.code === 'ControlLeft' || e.code === 'KeyX') && state === 'race' && !paused) useItem(player());
});
addEventListener('keyup', e => { keys[e.code] = false; });
renderer.domElement.addEventListener('pointerdown', () => {
  AudioSys.init();
  if (state === 'race' && !paused) useItem(player());
});
const input = {
  get throttle() { return (keys.KeyW || keys.ArrowUp) ? 1 : 0; },
  get brake() { return (keys.KeyS || keys.ArrowDown) ? 1 : 0; },
  get steer() {
    return ((keys.KeyD || keys.ArrowRight) ? 1 : 0) - ((keys.KeyA || keys.ArrowLeft) ? 1 : 0);
  },
  get drift() { return !!(keys.ShiftLeft || keys.ShiftRight || keys.Space); },
};

/* ============================== race logic ============================== */
function maxSpeedOf(k) {
  let v = 36.5 * ccScale * k.racer.speed * (1 + Math.min(k.mangoes, 10) * 0.008);
  if (k.boostT > 0) v = Math.max(v, 51 * ccScale);
  if (Math.abs(k.d) > HALF_W + 0.6) v *= 0.46;      // sand trap
  return v;
}
function stepKart(k, dt, time) {
  k.boostT = Math.max(0, k.boostT - dt);
  k.shieldT = Math.max(0, k.shieldT - dt);
  k.starT = Math.max(0, k.starT - dt);
  if (k.spinT > 0) {
    k.spinT -= dt;
    k.speed = Math.max(0, k.speed - 26 * dt);
    k.s += k.speed * dt;
    placeKart(k, dt, time);
    return;
  }
  let throttle = 0, brake = 0, steer = 0, wantDrift = false;
  if (k.isPlayer) {
    throttle = input.throttle; brake = input.brake;
    steer = input.steer; wantDrift = input.drift;
  } else {
    // AI: aim for the racing line, ease off for corners, dodge rivals.
    const ahead = sampleAt(k.s + 16 + k.speed * 0.55);
    let targetD = clamp(ahead.curv * 300, -4.4, 4.4) + Math.sin(time * 0.4 + k.aiPhase) * 1.5;
    for (const o of karts) {
      if (o === k) continue;
      const ds = o.s - k.s;
      if (ds > 0 && ds < 9 && Math.abs(o.d - k.d) < 2.1) {
        targetD = clamp(k.d + (k.d >= o.d ? 3.4 : -3.4), -5.4, 5.4);
      }
    }
    steer = clamp((targetD - k.d) * 0.55, -1, 1);
    const cornerCap = 1 - clamp(Math.abs(ahead.curv) * 6.4, 0, 0.36);
    const rubber = clamp(1 + (player().s - k.s) * 0.00042, 0.93, 1.085);
    const target = maxSpeedOf(k) * k.aiSkill * cornerCap * rubber * (k.boostT > 0 ? 1.25 : 1);
    throttle = k.speed < target ? 1 : 0;
    brake = k.speed > target + 6 ? 0.7 : 0;
    wantDrift = Math.abs(ahead.curv) > 0.028 && k.speed > 24;
    if (k.item) {
      k.aiItemT -= dt;
      if (k.aiItemT <= 0) useItem(k);
    }
  }
  const maxV = maxSpeedOf(k);
  const slope = (k.tan ? k.tan.y : 0);
  if (throttle) k.speed += (k.boostT > 0 ? 30 : 17.5) * dt * (1 - clamp(k.speed / (maxV * 1.25), 0, 0.85));
  if (brake) k.speed -= (k.speed > 1 ? 30 : 12) * brake * dt;
  k.speed -= k.speed * 0.16 * dt;                       // drag
  k.speed -= slope * 30 * dt;                           // hills
  if (!throttle && !brake) k.speed -= 4.5 * dt * Math.sign(k.speed);
  k.speed = clamp(k.speed, -9, Math.max(maxV, k.speed - 14 * dt));
  if (k.speed > maxV && k.boostT <= 0) k.speed = Math.max(maxV, k.speed - 20 * dt);
  // Drift: hold + steer at speed to charge a mini-turbo.
  const speedFrac = clamp(Math.abs(k.speed) / 30, 0, 1);
  if (wantDrift && steer !== 0 && k.speed > 15 && k.driftDir === 0) {
    k.driftDir = Math.sign(steer); k.driftCharge = 0;
  }
  if (k.driftDir !== 0) {
    if (!wantDrift || k.speed < 11) {
      if (k.driftCharge >= 1.35) { k.boostT = Math.max(k.boostT, 1.5); if (k.isPlayer) { AudioSys.boost(); toast('🔥 SUPER MINI-TURBO!'); } }
      else if (k.driftCharge >= 0.65) { k.boostT = Math.max(k.boostT, 0.85); if (k.isPlayer) { AudioSys.boost(); toast('💨 Mini-turbo!'); } }
      k.driftDir = 0; k.driftCharge = 0;
    } else {
      k.driftCharge += dt * (steer === k.driftDir ? 1.25 : 0.55);
      if (k.isPlayer && Math.random() < 0.75) {
        const col = k.driftCharge >= 1.35 ? 0xff8a3d : k.driftCharge >= 0.65 ? 0x37c8ff : 0xffffff;
        spawnParticles(k.worldPos.clone().add(new T.Vector3(0, 0.35, 0)), 2, col, 3.2, 0.45, 2.5);
      }
    }
  }
  const grip = k.racer.grip;
  const latTarget = k.driftDir !== 0
    ? k.driftDir * 10.6 * grip * speedFrac
    : steer * 8.4 * grip * (0.35 + 0.65 * speedFrac);
  k.latVel = lerp(k.latVel, latTarget, 1 - Math.exp(-dt * (k.driftDir ? 5.5 : 8)));
  k.d += k.latVel * dt;
  // Centrifugal push in corners.
  k.d -= (k.curv || 0) * k.speed * Math.abs(k.speed) * 0.0035 * dt * 10;
  const wall = HALF_W + 3.6;
  if (Math.abs(k.d) > wall) {
    k.d = Math.sign(k.d) * wall;
    k.latVel *= -0.35; k.speed *= 0.82;
    if (k.isPlayer) { camShake = Math.max(camShake, 0.3); AudioSys.noise(0.18, 0.25, 240); }
  }
  if (Math.abs(k.d) > HALF_W + 0.6 && Math.abs(k.speed) > 8 && Math.random() < 0.6) {
    spawnParticles(k.worldPos.clone().add(new T.Vector3(0, 0.3, 0)), 2, 0xe9cf94, 3.6, 0.6, 5);
    if (k.isPlayer) camShake = Math.max(camShake, 0.12);
  }
  k.steerVis = lerp(k.steerVis, steer, 1 - Math.exp(-dt * 10));
  const yawTarget = k.driftDir !== 0 ? -k.driftDir * 0.6 : -k.steerVis * 0.34;
  k.yawVis = lerp(k.yawVis, yawTarget, 1 - Math.exp(-dt * 9));
  k.s += k.speed * dt * (k.driftDir !== 0 ? 0.985 : 1);
  // Lap / finish bookkeeping.
  const newLap = k.s < 0 ? 1 : Math.floor(k.s / TRACK_LEN) + 1;
  if (newLap !== k.lap && !k.finished) {
    k.lap = newLap;
    if (k.isPlayer) {
      const lapTime = raceTime - k.lapStart;
      if (k.lapStart > 0 && (!k.bestLap || lapTime < k.bestLap)) k.bestLap = lapTime;
      k.lapStart = raceTime;
      if (k.lap === TOTAL_LAPS) { banner('FINAL LAP!', 'One more lap — bring it home!', 2400); AudioSys.fanfare(); }
      else if (k.lap <= TOTAL_LAPS) toast('🏁 Lap ' + k.lap + ' of ' + TOTAL_LAPS + ' — ' + fmtTime(lapTime), 2400);
    }
  }
  if (!k.finished && k.s >= TOTAL_LAPS * TRACK_LEN) {
    k.finished = true; k.finishTime = raceTime;
    if (k.isPlayer) onPlayerFinish();
  }
  placeKart(k, dt, time);
}
function kartCollisions() {
  for (let i = 0; i < karts.length; i++) for (let j = i + 1; j < karts.length; j++) {
    const a = karts[i], b = karts[j];
    const ds = a.s - b.s, dd = a.d - b.d;
    if (Math.abs(ds) < 3.1 && Math.abs(dd) < 1.85) {
      const push = (1.85 - Math.abs(dd)) * 0.5 * Math.sign(dd || 1);
      a.d += push; b.d -= push;
      const faster = a.speed > b.speed ? a : b, slower = faster === a ? b : a;
      if (Math.abs(ds) < 2.2) { faster.speed = Math.min(faster.speed, slower.speed + 3); }
      if (a.starT > 0 && b.starT <= 0) hitKart(b, 'star');
      if (b.starT > 0 && a.starT <= 0) hitKart(a, 'star');
    }
  }
}
function updatePickups(dt, time) {
  for (const box of itemBoxes) {
    box.mesh.rotation.y += dt * 2.4;
    box.mesh.rotation.x = Math.sin(time * 2 + box.phase) * 0.35;
    box.mesh.position.y = box.baseY + Math.sin(time * 2.6 + box.phase) * 0.22;
    if (box.taken) {
      box.respawn -= dt;
      if (box.respawn <= 0) { box.taken = false; box.mesh.visible = true; }
      continue;
    }
    for (const k of karts) {
      if (k.item || k.finished) continue;
      const sMod = ((k.s % TRACK_LEN) + TRACK_LEN) % TRACK_LEN;
      let ds = Math.abs(sMod - box.s); ds = Math.min(ds, TRACK_LEN - ds);
      if (ds < 2.4 && Math.abs(k.d - box.d) < 2.1) {
        box.taken = true; box.mesh.visible = false; box.respawn = 6;
        k.item = rollItem(k.place);
        k.aiItemT = 1 + rnd() * 3.2;
        spawnParticles(box.mesh.position.clone(), 18, 0x7df0d4, 4.5, 0.7, 3);
        if (k.isPlayer) { AudioSys.pickup(); toast(ITEMS[k.item].icon + ' ' + ITEMS[k.item].name + ' — ' + ITEMS[k.item].desc); }
        break;
      }
    }
  }
  for (const m of mangoes) {
    if (m.taken) continue;
    m.mesh.rotation.y += dt * 3;
    m.mesh.position.y = m.baseY + Math.sin(time * 3 + m.phase) * 0.16;
    for (const k of karts) {
      const sMod = ((k.s % TRACK_LEN) + TRACK_LEN) % TRACK_LEN;
      let ds = Math.abs(sMod - m.s); ds = Math.min(ds, TRACK_LEN - ds);
      if (ds < 2.1 && Math.abs(k.d - m.d) < 1.8) {
        m.taken = true; m.mesh.visible = false;
        k.mangoes = Math.min(10, k.mangoes + 1);
        spawnParticles(m.mesh.position.clone(), 10, 0xffb703, 3.4, 0.6, 3);
        if (k.isPlayer) AudioSys.mango();
        break;
      }
    }
  }
  for (const pad of boostPads) {
    pad.mesh.material.emissiveIntensity = 0.55 + Math.sin(time * 6) * 0.3;
    for (const k of karts) {
      const sMod = ((k.s % TRACK_LEN) + TRACK_LEN) % TRACK_LEN;
      let ds = Math.abs(sMod - pad.s); ds = Math.min(ds, TRACK_LEN - ds);
      if (ds < 3.4 && Math.abs(k.d - pad.d) < 2.5 && k.boostT < 0.9) {
        k.boostT = 1.15;
        if (k.isPlayer) { AudioSys.boost(); toast('⚡ Boost pad!'); }
      }
    }
  }
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const pr = projectiles[i];
    pr.s += pr.speed * dt; pr.life -= dt;
    const { p } = trackPoint(pr.s, pr.d, 0.85);
    pr.mesh.position.copy(p);
    pr.mesh.rotation.x += dt * 14;
    let dead = pr.life <= 0;
    for (const k of karts) {
      if (k === pr.owner || k.finished) continue;
      if (Math.abs(k.s - pr.s) < 2.3 && Math.abs(k.d - pr.d) < 1.75) {
        hitKart(k, 'coconut'); dead = true;
        if (pr.owner.isPlayer && k.spinT > 0) toast('🎯 Direct hit on ' + k.racer.name + '!');
        break;
      }
    }
    if (dead) { scene.remove(pr.mesh); projectiles.splice(i, 1); }
  }
  for (let i = traps.length - 1; i >= 0; i--) {
    const tr = traps[i];
    tr.life -= dt; tr.grace -= dt;
    const { p } = trackPoint(tr.s, tr.d, 0.32);
    tr.mesh.position.copy(p);
    tr.mesh.rotation.y += dt * 1.6;
    let dead = tr.life <= 0;
    if (!dead && tr.grace <= 0) {
      for (const k of karts) {
        if (k.finished || k.spinT > 0) continue;
        if (Math.abs(k.s - tr.s) < 2.1 && Math.abs(k.d - tr.d) < 1.7) {
          hitKart(k, 'peel'); dead = true; break;
        }
      }
    }
    if (dead) { scene.remove(tr.mesh); traps.splice(i, 1); }
  }
}

/* ============================== HUD ============================== */
const $ = id => document.getElementById(id);
const ordinal = n => n + (['th', 'st', 'nd', 'rd'][((n % 100) > 10 && (n % 100) < 14) ? 0 : Math.min(n % 10, 4)] || 'th');
function fmtTime(t) {
  if (!isFinite(t) || t < 0) t = 0;
  const m = Math.floor(t / 60), s = t - m * 60;
  return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
}
const mapCtx = $('minimap').getContext('2d');
const mapPts = [];
{
  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
  samples.forEach(sm => {
    minX = Math.min(minX, sm.pos.x); maxX = Math.max(maxX, sm.pos.x);
    minZ = Math.min(minZ, sm.pos.z); maxZ = Math.max(maxZ, sm.pos.z);
  });
  const scale = 160 / Math.max(maxX - minX, maxZ - minZ);
  for (let i = 0; i < N_SAMP; i += 10) {
    const p = samples[i].pos;
    mapPts.push([13 + (p.x - minX) * scale, 13 + (p.z - minZ) * scale]);
  }
  mapPts.scale = scale; mapPts.minX = minX; mapPts.minZ = minZ;
}
function drawMinimap() {
  const g = mapCtx;
  g.clearRect(0, 0, 186, 186);
  g.beginPath();
  mapPts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
  g.closePath();
  g.lineJoin = 'round';
  g.strokeStyle = 'rgba(255,255,255,.95)'; g.lineWidth = 9; g.stroke();
  g.strokeStyle = '#3d5a73'; g.lineWidth = 5.5; g.stroke();
  // Start tick.
  g.fillStyle = '#ffd23f';
  g.fillRect(mapPts[0][0] - 4, mapPts[0][1] - 4, 8, 8);
  for (const k of karts) {
    const x = 13 + (k.worldPos.x - mapPts.minX) * mapPts.scale;
    const y = 13 + (k.worldPos.z - mapPts.minZ) * mapPts.scale;
    g.beginPath(); g.arc(x, y, k.isPlayer ? 6.5 : 5, 0, TAU);
    g.fillStyle = '#' + k.racer.color.toString(16).padStart(6, '0'); g.fill();
    g.lineWidth = k.isPlayer ? 3 : 2; g.strokeStyle = '#fff'; g.stroke();
  }
}
let lastPlaceShown = 0;
function updateHUD() {
  const p = player();
  const sorted = updatePlaces();
  $('posNum').innerHTML = p.place + '<small>' + ordinal(p.place).slice(String(p.place).length) + '</small>';
  $('lapLine').innerHTML = 'LAP <b>' + clamp(p.lap, 1, TOTAL_LAPS) + '</b> / ' + TOTAL_LAPS;
  $('raceTime').textContent = fmtTime(raceTime);
  $('speedNum').textContent = Math.round(Math.abs(p.speed) * 3.6);
  $('mangoLine').textContent = '🥭 × ' + p.mangoes + (p.mangoes >= 10 ? ' MAX SPEED' : '');
  const itemEl = $('itemIcon'), nameEl = $('itemName');
  if (p.item) { itemEl.textContent = ITEMS[p.item].icon; nameEl.textContent = ITEMS[p.item].name; }
  else { itemEl.textContent = '?'; nameEl.textContent = 'NO ITEM'; }
  $('standRows').innerHTML = sorted.map(k => {
    const gap = (k.s - p.s) / 34;
    const gapTxt = k.isPlayer ? 'YOU' : (Math.abs(gap) < 0.05 ? '—' : (gap > 0 ? '+' : '') + gap.toFixed(1) + 's');
    return '<div class="srow' + (k.isPlayer ? ' me' : '') + '">' +
      '<span>' + k.place + '</span>' +
      '<span class="chip" style="background:#' + k.racer.color.toString(16).padStart(6, '0') + '"></span>' +
      '<span>' + (k.isPlayer ? 'You · ' : '') + k.racer.name + '</span>' +
      '<span class="gap">' + gapTxt + '</span></div>';
  }).join('');
  const driftBar = $('driftBar');
  if (p.driftDir !== 0) {
    driftBar.style.display = 'block';
    $('driftFill').style.width = clamp(p.driftCharge / 1.35 * 100, 0, 100) + '%';
  } else driftBar.style.display = 'none';
  if (state === 'race' && p.place !== lastPlaceShown && raceTime > 2) {
    if (lastPlaceShown && p.place < lastPlaceShown) toast('⬆️ ' + ordinal(p.place) + ' place!');
    lastPlaceShown = p.place;
  }
  drawMinimap();
}

/* ============================== flow ============================== */
function show(id, on) { $(id).style.display = on ? (id === 'hud' ? 'block' : 'flex') : 'none'; }
function startRace() {
  AudioSys.init();
  resetRace();
  state = 'countdown'; paused = false;
  countdownT = 3.6; lastCount = 9; lastPlaceShown = 0;
  show('titleScreen', false); show('resultsScreen', false); show('pauseScreen', false);
  show('hud', true); hideBanner();
  gantryLights.forEach(l => { l.material.color.set(0x551111); l.material.emissive.set(0x000000); });
  updateHUD();
  snapCamera();
}
function toTitle() {
  state = 'title'; paused = false;
  resetRace();
  show('hud', false); show('resultsScreen', false); show('pauseScreen', false);
  show('titleScreen', true); hideBanner();
}
function togglePause() {
  if (state !== 'race' && state !== 'countdown') return;
  paused = !paused;
  show('pauseScreen', paused);
  if (paused) AudioSys.setEngine(0, false);
}
function onPlayerFinish() {
  state = 'finished'; finishDelay = 2.6;
  const p = player();
  updatePlaces();
  const titles = { 1: '🏆 YOU WIN!', 2: '🥈 2nd PLACE!', 3: '🥉 3rd PLACE!' };
  banner(titles[p.place] || ordinal(p.place) + ' PLACE',
    p.place === 1 ? 'Champion of the Sunset Atoll GP!' : 'Great race — ' + fmtTime(p.finishTime), 3400);
  AudioSys.fanfare();
  const cols = [0xff5d47, 0xffd23f, 0x37c8ff, 0x7df0d4, 0xff5d8f, 0x9b5de5];
  cols.forEach((c, i) => setTimeout(() => {
    if (player().worldPos) spawnParticles(
      player().worldPos.clone().add(new T.Vector3((rnd() - 0.5) * 10, 7 + rnd() * 3, (rnd() - 0.5) * 10)),
      90, c, 7, 2.6, 5.5, 0.15);
  }, i * 260));
}
function showResults() {
  const sorted = updatePlaces();
  const p = player();
  $('resultsTitle').textContent =
    p.place === 1 ? '🏆 YOU WIN THE CUP!' :
    p.place <= 3 ? '🎉 PODIUM FINISH!' : '🏁 RACE COMPLETE';
  $('resultsTable').innerHTML = sorted.map(k => {
    const t = k.finished ? k.finishTime
      : raceTime + Math.max(0, (TOTAL_LAPS * TRACK_LEN - k.s)) / Math.max(k.speed, 24);
    return '<div class="rrow' + (k.isPlayer ? ' me' : '') + '">' +
      '<span>' + ['🥇', '🥈', '🥉'][k.place - 1] || (k.place + '.') + '</span>' +
      '<span class="chip" style="background:#' + k.racer.color.toString(16).padStart(6, '0') + '"></span>' +
      '<span>' + (k.isPlayer ? 'You · ' : '') + k.racer.name + '</span>' +
      '<span class="tm">' + fmtTime(t) + (k.isPlayer && k.bestLap ? ' · best lap ' + fmtTime(k.bestLap) : '') + '</span></div>';
  }).join('');
  show('resultsScreen', true);
}
// Title-screen racer picker.
{
  const row = $('racerRow');
  RACERS.forEach((r, i) => {
    const btn = document.createElement('button');
    btn.className = 'racerBtn' + (i === 0 ? ' sel' : '');
    btn.innerHTML = '<div class="dot" style="background:#' + r.color.toString(16).padStart(6, '0') + '"></div>' +
      '<div class="nm">' + r.name + '</div><div class="st">' + r.blurb + '</div>';
    btn.onclick = () => {
      playerIdx = i;
      row.querySelectorAll('.racerBtn').forEach((b, j) => b.classList.toggle('sel', j === i));
      AudioSys.init(); AudioSys.pickup();
      resetRace();
    };
    row.appendChild(btn);
  });
  document.querySelectorAll('#classRow .optBtn').forEach(btn => {
    btn.onclick = () => {
      ccScale = parseFloat(btn.dataset.cc);
      document.querySelectorAll('#classRow .optBtn').forEach(b => b.classList.toggle('sel', b === btn));
      AudioSys.init(); AudioSys.mango();
    };
  });
}
$('startBtn').onclick = startRace;
$('resumeBtn').onclick = togglePause;
$('restartBtn').onclick = startRace;
$('quitBtn').onclick = toTitle;
$('againBtn').onclick = startRace;
$('titleBtn').onclick = toTitle;

/* ============================== camera ============================== */
const camPos = new T.Vector3(30, 14, 140);
function chaseTarget() {
  const p = player();
  const fwd = p.tan.clone(); fwd.y = 0; fwd.normalize();
  const back = p.worldPos.clone().addScaledVector(fwd, -12.5).add(new T.Vector3(0, 5.6, 0));
  const look = p.worldPos.clone().addScaledVector(fwd, 10).add(new T.Vector3(0, 1.7, 0));
  return { back, look };
}
function snapCamera() {
  karts.forEach(k => placeKart(k, 0, 0));
  const { back, look } = chaseTarget();
  camPos.copy(back); camera.position.copy(back); camera.lookAt(look);
}
function updateCamera(dt, time) {
  if (state === 'title') {
    const c = trackPoint(-15, 0, 0).p;
    const sway = Math.sin(time * 0.11) * 9;
    const camP = trackPoint(23 + sway * 0.3, 13.5 + sway * 0.55, 10.5).p;
    camera.position.lerp(camP, 1 - Math.exp(-dt * 2.2));
    camera.lookAt(c.x, 2.0, c.z);
    camera.fov = lerp(camera.fov, 58, dt * 3); camera.updateProjectionMatrix();
    return;
  }
  if (state === 'shot') return;      // posed by setupShot
  const { back, look } = chaseTarget();
  camPos.lerp(back, 1 - Math.exp(-dt * 4.6));
  camera.position.copy(camPos);
  if (camShake > 0.01) {
    camera.position.x += (rnd() - 0.5) * camShake;
    camera.position.y += (rnd() - 0.5) * camShake * 0.7;
    camShake *= Math.exp(-dt * 5);
  }
  camera.lookAt(look);
  const targetFov = player().boostT > 0 ? 73 : 62;
  camera.fov = lerp(camera.fov, targetFov, 1 - Math.exp(-dt * 4));
  camera.updateProjectionMatrix();
}

/* ============================== screenshot poses ============================== */
function poseKart(k, s, d, speed, opts) {
  Object.assign(k, { s, d, speed, lap: (opts && opts.lap) || 2, finished: false });
  if (opts) Object.assign(k, opts.extra || {});
  placeKart(k, 0, 1.3);
}
function setupShot(name) {
  state = 'shot';
  resetRace();
  show('titleScreen', false); show('hud', true);
  const p = player();
  if (name === 'grid') {
    karts.forEach(k => { k.speed = 9; k.lap = 1; placeKart(k, 0, 1.3); });
    p.boostT = 1; placeKart(p, 0, 1.3);
    gantryLights.forEach(l => { l.material.color.set(0x2fbf71); l.material.emissive.set(0x1a8c4a); });
    banner('GO!', 'Sunset Atoll GP — 3 laps, 8 racers!', 0);
    raceTime = 0.4;
    const camP = trackPoint(13.5, 11.5, 6.4).p, look = trackPoint(-12, -1, 1.5).p;
    camera.position.copy(camP); camera.lookAt(look);
  } else if (name === 'items') {
    const base = 0.31 * TRACK_LEN - 15;
    poseKart(p, base, -1.2, 33, { extra: { item: 'pepper', mangoes: 4 } });
    poseKart(karts[3], base + 7, 3.4, 32, { extra: { shieldT: 8 } });
    poseKart(karts[5], base + 13, -3.8, 31);
    poseKart(karts[1], base - 6, 3.2, 32);
    poseKart(karts[2], base - 11, -4.2, 30);
    poseKart(karts[4], base + 22, 0.6, 33);
    poseKart(karts[6], base - 17, 0.4, 29);
    poseKart(karts[7], base + 30, -2.2, 34);
    const peel = makePeelMesh();
    traps.push({ mesh: peel, s: base + 26, d: 2.6, owner: karts[4], life: 30, grace: 9 });
    peel.position.copy(trackPoint(base + 26, 2.6, 0.32).p);
    const coco = new T.Mesh(coconutGeo, coconutMat); coco.castShadow = true; scene.add(coco);
    coco.position.copy(trackPoint(base + 17, -0.6, 0.95).p);
    toast('🌶️ TURBO PEPPER — blazing speed boost!', 600000);
    raceTime = 74.6;
    const camP = trackPoint(base - 13.5, -6.4, 6.2).p, look = trackPoint(base + 13, 0.4, 1.4).p;
    camera.position.copy(camP); camera.lookAt(look);
  } else if (name === 'finish') {
    const line = TOTAL_LAPS * TRACK_LEN;
    poseKart(p, line + 9, -0.6, 30, { lap: 3, extra: { mangoes: 9, boostT: 1 } });
    poseKart(karts[3], line - 7, 2.8, 31, { lap: 3 });
    poseKart(karts[5], line - 14, -3.4, 30, { lap: 3 });
    poseKart(karts[1], line - 21, 1.2, 29, { lap: 3 });
    poseKart(karts[2], line - 29, -1.6, 28, { lap: 3 });
    poseKart(karts[4], line - 38, 3.6, 27, { lap: 3 });
    poseKart(karts[6], line - 47, -3.8, 26, { lap: 3 });
    poseKart(karts[7], line - 56, 0.8, 25, { lap: 3 });
    gantryLights.forEach(l => { l.material.color.set(0x2fbf71); l.material.emissive.set(0x1a8c4a); });
    banner('🏆 1st PLACE!', 'You win the Sunset Atoll GP!', 0);
    raceTime = 118.4;
    const cols = [0xff5d47, 0xffd23f, 0x37c8ff, 0x7df0d4, 0xff5d8f];
    cols.forEach((c, i) => spawnParticles(
      p.worldPos.clone().add(new T.Vector3((i - 2) * 4.5, 8.5, (i % 2) * 4 - 2)), 110, c, 6.5, 3.2, 4.6, 0.1));
    const camP = trackPoint(line + 24, 12.5, 7.6).p, look = trackPoint(line - 4, -0.6, 1.8).p;
    camera.position.copy(camP); camera.lookAt(look);
  } else {  // 'race' — the cover: mid-pack boost battle on lap 2
    const base = 0.135 * TRACK_LEN;
    poseKart(p, base, -1.6, 44, { extra: { item: 'coconut', mangoes: 6, boostT: 2, driftDir: 1, driftCharge: 1.1 } });
    p.yawVis = -0.42; placeKart(p, 0, 1.3);
    poseKart(karts[3], base + 9, 3.1, 34);
    poseKart(karts[5], base + 16, -3.6, 33, { extra: { shieldT: 8 } });
    poseKart(karts[1], base - 2.5, 5.3, 33);
    poseKart(karts[2], base - 10, -4.4, 32);
    poseKart(karts[4], base + 26, 0.8, 35);
    poseKart(karts[6], base - 16, 0.2, 30);
    poseKart(karts[7], base + 38, -2.4, 36);
    raceTime = 63.8;
    const camP = trackPoint(base - 14.5, -7.2, 6.6).p, look = trackPoint(base + 14, 0.6, 1.5).p;
    camera.position.copy(camP); camera.lookAt(look);
  }
  updatePlaces(); updateHUD();
  // Keep toast/banner pinned for the still frame.
  if (name === 'items') $('toast').style.display = 'block';
}

/* ============================== main loop ============================== */
const clock = new T.Clock();
let elapsed = 0;
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  elapsed += dt;
  const time = elapsed;
  // Ambient life always runs.
  oceanTex.offset.set(time * 0.004, time * 0.0026);
  crowdDots.forEach(d => { d.position.y += Math.sin(time * 7 + d.userData.phase) * 0.012; });
  balloons.forEach(b => {
    b.position.y += Math.sin(time * 0.35 + b.userData.phase) * 0.016;
    b.rotation.y += dt * 0.05;
  });
  clouds.forEach((c, i) => { c.position.x += dt * (1.1 + i * 0.05); if (c.position.x > 620) c.position.x = -620; });
  sun.position.copy(player().worldPos || new T.Vector3()).addScaledVector(sunDir, 150);
  sun.target.position.copy(player().worldPos || new T.Vector3());

  if (!paused) {
    if (state === 'countdown') {
      countdownT -= dt;
      const n = Math.ceil(countdownT - 0.6);
      if (n !== lastCount && n >= 0) {
        lastCount = n;
        if (n >= 1) {
          banner(String(n), n === 3 ? 'On your marks…' : n === 2 ? 'Get set…' : 'Ready…', 900);
          AudioSys.beep(false);
          gantryLights.forEach((l, i) => {
            const on = i < 4 - n;
            l.material.color.set(on ? 0xe63946 : 0x551111);
            l.material.emissive.set(on ? 0xa01616 : 0x000000);
          });
        } else {
          banner('GO!', '', 1100);
          AudioSys.beep(true);
          gantryLights.forEach(l => { l.material.color.set(0x2fbf71); l.material.emissive.set(0x1a8c4a); });
          state = 'race'; raceTime = 0;
          player().lapStart = 0;
        }
      }
      karts.forEach(k => placeKart(k, dt, time));
      AudioSys.setEngine(input.throttle ? 0.55 : 0.12, true);
    } else if (state === 'race' || state === 'finished') {
      raceTime += dt;
      karts.forEach(k => { if (!k.finished || k.speed > 4) stepKart(k, dt, time); else placeKart(k, dt, time); });
      kartCollisions();
      updatePickups(dt, time);
      updateHUD();
      AudioSys.music(dt);
      AudioSys.setEngine(clamp(Math.abs(player().speed) / 50, 0, 1), state === 'race');
      if (state === 'finished') {
        finishDelay -= dt;
        if (finishDelay <= 0 && $('resultsScreen').style.display !== 'flex') showResults();
      }
    } else if (state === 'title') {
      karts.forEach(k => placeKart(k, dt, time));
      updatePickups(0, time);
    } else if (state === 'shot') {
      karts.forEach(k => placeKart(k, dt * 0.35, time));
      if (SHOT === 'finish') {
        shotConfettiT -= dt;
        if (shotConfettiT <= 0) {
          shotConfettiT = 0.9;
          const cols = [0xff5d47, 0xffd23f, 0x37c8ff, 0x7df0d4, 0xff5d8f];
          cols.forEach((c, i) => spawnParticles(
            player().worldPos.clone().add(new T.Vector3((i - 2) * 4.5, 6.2, (i % 2) * 4 - 2)),
            80, c, 5.0, 3.6, 2.6, 0.1));
        }
      }
      itemBoxes.forEach(box => {
        box.mesh.rotation.y += dt * 2.4;
        box.mesh.position.y = box.baseY + Math.sin(time * 2.6 + box.phase) * 0.22;
      });
      mangoes.forEach(m => { if (!m.taken) m.mesh.rotation.y += dt * 3; });
    }
    updateParticles(dt);
  }
  updateCamera(dt, time);
  renderer.render(scene, camera);
}
resetRace();
if (SHOT) setupShot(SHOT); else toTitle();
if (qs.get('test')) {
  // Headless self-test: drive every kart with the AI for a full race and
  // report the outcome on <body data-test-result> (used by CI screenshots).
  startRace(); state = 'race'; raceTime = 0;
  karts.forEach(k => { k.isPlayer = false; });
  playerIdx = 0; karts[0].isPlayer = false;
  let t = 0, itemsUsed = 0;
  const origUse = useItem;
  while (t < 420 && !karts.every(k => k.finished)) {
    raceTime += 1 / 30; t += 1 / 30;
    karts.forEach(k => stepKart(k, 1 / 30, t));
    kartCollisions(); updatePickups(1 / 30, t);
  }
  const sorted = updatePlaces();
  const result = {
    simSeconds: Math.round(t), allFinished: karts.every(k => k.finished),
    winner: sorted[0].racer.name, winnerTime: Math.round(sorted[0].finishTime),
    lastTime: Math.round(sorted[7].finishTime), trackLen: Math.round(TRACK_LEN),
    places: sorted.map(k => k.racer.name),
  };
  document.body.dataset.testResult = JSON.stringify(result);
  console.log('TTGP-TEST', JSON.stringify(result));
}
window.TTGP = { karts, player, startRace, get state() { return state; }, TRACK_LEN };
animate();
