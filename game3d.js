// شرارة — 3D layer for matches: first-person blaster, drones anchored in the room, tracers and effects.
// Runs on top of the camera video. Orientation comes from the phone's motion sensors, or from dragging.
import * as THREE from 'three';
import { RoomEnvironment } from './vendor/RoomEnvironment.js';
import { RoundedBoxGeometry } from './vendor/RoundedBoxGeometry.js';

const V3 = THREE.Vector3, D2R = Math.PI / 180;
const CORAL = 0xf0694f, CORAL_HOT = 0xff8a6a, ICE = 0x9fd8ff;
const hasDOM = typeof document !== 'undefined';

/* ---------- small helpers ---------- */
function canvasTex(size, draw) {
  if (!hasDOM) return null;
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const glowTex = () => canvasTex(128, (x, s) => {
  const g = x.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.25, 'rgba(255,214,170,.9)'); g.addColorStop(.6, 'rgba(255,120,70,.35)'); g.addColorStop(1, 'rgba(255,90,40,0)');
  x.fillStyle = g; x.fillRect(0, 0, s, s);
});
const flashTex = () => canvasTex(128, (x, s) => {
  x.translate(s / 2, s / 2);
  for (let i = 0; i < 7; i++) {
    x.rotate(Math.PI * 2 / 7 + Math.random() * .3);
    const g = x.createLinearGradient(0, 0, s * .48, 0); g.addColorStop(0, 'rgba(255,250,230,1)'); g.addColorStop(1, 'rgba(255,140,60,0)');
    x.fillStyle = g; x.beginPath(); x.moveTo(0, -s * .05); x.lineTo(s * .48, 0); x.lineTo(0, s * .05); x.fill();
  }
  const c = x.createRadialGradient(0, 0, 0, 0, 0, s * .22); c.addColorStop(0, 'rgba(255,255,255,1)'); c.addColorStop(1, 'rgba(255,170,90,0)');
  x.fillStyle = c; x.beginPath(); x.arc(0, 0, s * .22, 0, 7); x.fill();
});
const smokeTex = () => canvasTex(128, (x, s) => {
  for (let i = 0; i < 9; i++) {
    const px = s / 2 + (Math.random() - .5) * s * .35, py = s / 2 + (Math.random() - .5) * s * .35, r = s * (.18 + Math.random() * .16);
    const g = x.createRadialGradient(px, py, 0, px, py, r); g.addColorStop(0, 'rgba(90,90,96,.55)'); g.addColorStop(1, 'rgba(90,90,96,0)');
    x.fillStyle = g; x.fillRect(0, 0, s, s);
  }
});
const chevronTex = () => canvasTex(128, (x, s) => {
  x.fillStyle = '#f0694f'; x.strokeStyle = 'rgba(255,255,255,.95)'; x.lineWidth = 6; x.lineJoin = 'round';
  x.beginPath(); x.moveTo(s * .18, s * .3); x.lineTo(s * .82, s * .3); x.lineTo(s * .5, s * .74); x.closePath(); x.fill(); x.stroke();
});

function mat(color, rough = .45, metal = .5, extra = {}) { return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra }); }
// shared geometry: every shape is built once and reused by every drone, blaster and effect
const GEO = new Map();
const geo = (key, make) => { let g = GEO.get(key); if (!g) { g = make(); GEO.set(key, g); } return g; };
function rbox(w, h, d, r, m, seg = 3) { return new THREE.Mesh(geo(`rb${w},${h},${d},${r},${seg}`, () => new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2, h / 2, d / 2))), m); }
function cyl(rt, rb, h, m, seg = 20) { return new THREE.Mesh(geo(`cy${rt},${rb},${h},${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg)), m); }
const sph = (r, a, b) => geo(`sp${r},${a},${b}`, () => new THREE.SphereGeometry(r, a, b));
const tor = (r, t, a, b) => geo(`to${r},${t},${a},${b}`, () => new THREE.TorusGeometry(r, t, a, b));
const capG = (r, l, a, b) => geo(`ca${r},${l},${a},${b}`, () => new THREE.CapsuleGeometry(r, l, a, b));
// merge the still parts of a model into one mesh per material, so a drone costs a handful of draw calls instead of twenty
const _inv = new THREE.Matrix4(), _rel = new THREE.Matrix4();
function mergeGeos(list) {
  let nv = 0, ni = 0;
  for (const g of list) { nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let vo = 0, io = 0;
  for (const g of list) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array.subarray(0, n * 3), vo * 3); nor.set(g.attributes.normal.array.subarray(0, n * 3), vo * 3);
    if (g.index) { const a = g.index.array; for (let i = 0; i < a.length; i++) idx[io + i] = a[i] + vo; io += a.length; }
    else { for (let i = 0; i < n; i++) idx[io + i] = vo + i; io += n; }
    vo += n; g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1)); out.computeBoundingSphere(); return out;
}
function bake(root) {
  root.updateMatrixWorld(true); _inv.copy(root.matrixWorld).invert();
  const found = [];
  root.traverse(o => { if (!o.isMesh) return; for (let p = o; p && p !== root; p = p.parent) if (p.userData.keep) return; found.push(o); });
  const byMat = new Map();
  for (const o of found) {
    _rel.multiplyMatrices(_inv, o.matrixWorld);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', o.geometry.attributes.position.clone()); g.setAttribute('normal', o.geometry.attributes.normal.clone());
    if (o.geometry.index) g.setIndex(o.geometry.index.clone());
    g.applyMatrix4(_rel);
    if (!byMat.has(o.material)) byMat.set(o.material, []); byMat.get(o.material).push(g);
    o.parent.remove(o);
  }
  for (const [m, list] of byMat) root.add(new THREE.Mesh(mergeGeos(list), m));
  return root;
}
function put(o, x, y, z, rx = 0, ry = 0, rz = 0) { o.position.set(x, y, z); o.rotation.set(rx, ry, rz); return o; }

/* ---------- blasters (original designs) ---------- */
function buildBlaster(kind) {
  const g = new THREE.Group();
  const metal = mat(0x2b2f36, .32, .75), poly = mat(0x17191d, .72, .15), trim = mat(0x4a505a, .3, .8);
  const accent = mat(CORAL, .4, .2, { emissive: CORAL, emissiveIntensity: .35 });
  const cell = new THREE.MeshStandardMaterial({ color: 0xffb39c, emissive: CORAL_HOT, emissiveIntensity: 1.6, roughness: .2 });
  const slide = new THREE.Group(); g.add(slide);
  const muzzle = new THREE.Object3D(); g.add(muzzle);
  const len = kind === 'lance' ? .36 : kind === 'wide' ? .22 : .2;
  // frame + grip
  g.add(put(rbox(.046, .05, len * .9, .012, poly), 0, -.01, -len * .4));
  g.add(put(rbox(.04, .12, .055, .014, poly), 0, -.085, .0, -.32));
  g.add(put(rbox(.042, .02, .05, .006, trim), 0, -.042, -.055));          // trigger guard
  // upper slide / receiver
  slide.add(put(rbox(.05, .044, len, .01, metal), 0, .032, -len * .45));
  for (let i = 0; i < 4; i++) slide.add(put(rbox(.052, .006, .012, .002, trim), 0, .04, -.02 - i * .018));
  slide.add(put(rbox(.012, .012, .02, .003, trim), 0, .06, -len * .88));    // front sight
  slide.add(put(rbox(.03, .012, .016, .003, trim), 0, .06, -.01));          // rear sight
  // energy cell on the side
  g.add(put(rbox(.008, .018, len * .38, .004, cell), .027, .02, -len * .45));
  g.add(put(rbox(.006, .004, len * .7, .002, accent), -.026, .005, -len * .42));
  if (kind === 'quick') {
    g.add(put(cyl(.014, .016, .05, metal), 0, .03, -len - .012, Math.PI / 2));
    g.add(put(cyl(.0165, .0165, .012, accent), 0, .03, -len - .03, Math.PI / 2));
    muzzle.position.set(0, .03, -len - .045);
  } else if (kind === 'wide') {
    g.add(put(rbox(.07, .06, .06, .012, metal), 0, .02, -len - .02));
    for (const [x, y] of [[-.017, .03], [.017, .03], [0, .006]]) g.add(put(cyl(.009, .009, .012, poly, 14), x, y, -len - .052, Math.PI / 2));
    g.add(put(rbox(.072, .008, .05, .003, accent), 0, .054, -len - .02));
    g.add(put(rbox(.04, .03, .07, .01, poly), 0, -.03, -len * .75));      // pump grip
    muzzle.position.set(0, .02, -len - .06);
  } else {
    g.add(put(cyl(.011, .013, .2, metal), 0, .03, -len - .09, Math.PI / 2));
    for (let i = 0; i < 3; i++) g.add(put(cyl(.0145, .0145, .008, accent), 0, .03, -len - .03 - i * .05, Math.PI / 2));
    g.add(put(cyl(.019, .019, .13, metal), 0, .085, -len * .5, Math.PI / 2));   // scope
    g.add(put(cyl(.0155, .0155, .004, new THREE.MeshStandardMaterial({ color: 0x1a2a40, emissive: 0x2a4f80, emissiveIntensity: .8, roughness: .05, metalness: .2 })), 0, .085, -len * .5 - .066, Math.PI / 2));
    g.add(put(rbox(.012, .03, .02, .004, trim), 0, .062, -len * .5));
    g.add(put(rbox(.04, .06, .09, .012, poly), 0, -.02, .07, -.15));          // stock stub
    muzzle.position.set(0, .03, -len - .195);
  }
  bake(slide); slide.userData.keep = true; bake(g);
  g.userData = { slide, muzzle, cellMat: cell };
  return g;
}
function buildHand() {
  const h = new THREE.Group();
  const glove = mat(0x23262b, .88, .05), pad = mat(0x3a3f47, .55, .3), cuff = mat(0x16181b, .8, .1);
  h.add(put(rbox(.058, .1, .075, .022, glove), .004, -.085, .02, -.32));          // palm around grip
  for (let i = 0; i < 4; i++) {                                                   // fingers wrapped on the front of the grip
    const f = new THREE.Mesh(capG(.0105, .042, 4, 10), glove);
    put(f, -.008, -.052 - i * .022, -.04 + i * .006, 0, 0, Math.PI / 2 - .12); h.add(f);
    h.add(put(rbox(.016, .012, .014, .004, pad), -.034, -.052 - i * .022, -.04 + i * .006));
  }
  const thumb = new THREE.Mesh(capG(.011, .05, 4, 10), glove);
  h.add(put(thumb, .028, -.03, -.02, -1.1, 0, -.35));
  h.add(put(rbox(.03, .014, .03, .006, pad), .03, -.04, .03));
  h.add(put(cyl(.04, .044, .09, cuff, 18), .004, -.16, .085, -.7));               // wrist cuff
  h.add(put(cyl(.0405, .0405, .012, mat(CORAL, .5, .2)), .004, -.135, .068, -.7));
  return bake(h);
}

/* ---------- drones (original designs) ---------- */
let DM = null;
function buildDrone(kind, pw) {
  const g = new THREE.Group();
  const shell = mat(pw ? 0xc89a3a : kind === 'boss' ? 0x3a1f24 : 0x30343b, .38, .7);
  if (!DM) DM = { dark: mat(0x15171a, .6, .4), light: mat(0xdfe3e8, .35, .6) };
  const { dark, light } = DM;
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0xff6a50, emissive: CORAL, emissiveIntensity: 2.2, roughness: .2 });
  const rotors = [];
  const S = kind === 'boss' ? 1.9 : kind === 'heavy' ? 1.3 : kind === 'scout' ? .8 : 1;
  const core = new THREE.Group(); g.add(core);
  if (kind === 'scout') {
    core.add(new THREE.Mesh(sph(.12, 24, 16), shell));
    const ring = new THREE.Mesh(tor(.2, .018, 10, 36), light); ring.rotation.x = Math.PI / 2; ring.userData.keep = true; core.add(ring); rotors.push({ m: ring, axis: 'z', s: 2.4 });
    for (const s of [-1, 1]) core.add(put(rbox(.06, .05, .12, .02, dark, 2), s * .15, 0, 0));
  } else {
    const n = kind === 'boss' ? 6 : 4;
    core.add(put(cyl(.16, .19, .09, shell, 6), 0, 0, 0));
    core.add(put(cyl(.1, .14, .06, dark, 6), 0, .07, 0));
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2 + Math.PI / n, arm = new THREE.Group(); arm.rotation.y = a; core.add(arm);
      arm.add(put(rbox(.3, .025, .04, .01, dark, 2), .22, .01, 0));
      const duct = new THREE.Mesh(tor(.085, .014, 8, 28), shell); duct.rotation.x = Math.PI / 2; duct.position.set(.38, .02, 0); arm.add(duct);
      const blade = put(rbox(.15, .006, .022, .003, light, 1), .38, .025, 0); blade.userData.keep = true; arm.add(blade); rotors.push({ m: blade, axis: 'y', s: 40 + Math.random() * 10 });
      arm.add(put(new THREE.Mesh(sph(.012, 8, 6), eyeMat), .38, .045, 0));
    }
    const turret = put(new THREE.Mesh(sph(.07, 18, 12), dark), 0, -.08, 0); core.add(turret);
    core.add(put(cyl(.014, .014, .1, light, 10), 0, -.1, .07, Math.PI / 2));
  }
  const eye = put(new THREE.Mesh(sph(kind === 'scout' ? .055 : .045, 18, 12), eyeMat), 0, kind === 'scout' ? 0 : -.08, kind === 'scout' ? .1 : .055);
  core.add(eye);
  bake(g);
  g.scale.setScalar(S);
  g.userData = { rotors, eyeMat, shellMat: shell, radius: (kind === 'scout' ? .26 : .5) * S, base: S };
  return g;
}

/* ---------- the game layer ---------- */
export function createGame(opts = {}) {
  const emit = opts.onEvent || (() => {});
  const headless = !!opts.headless;
  let renderer = null, W = opts.width || 390, H = opts.height || 844;
  const scene = new THREE.Scene(), wScene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, W / H, .05, 60), wCam = new THREE.PerspectiveCamera(52, W / H, .01, 5);
  scene.add(camera);
  scene.add(new THREE.HemisphereLight(0xeef3ff, 0x3a3530, 1.1));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(2, 4, 1); scene.add(sun);
  wScene.add(new THREE.HemisphereLight(0xeef3ff, 0x2a2826, 1.0));
  const key = new THREE.DirectionalLight(0xffffff, 1.8); key.position.set(-1, 2, 1.5); wScene.add(key);
  const rim = new THREE.DirectionalLight(0xffd9c8, 1.2); rim.position.set(1.5, .5, -2); wScene.add(rim);
  const flashLight = new THREE.PointLight(0xffb070, 0, 1.2, 2); flashLight.position.set(0, .03, -.3); wScene.add(flashLight);
  const worldFlash = new THREE.PointLight(0xffb070, 0, 6, 2); scene.add(worldFlash);

  const tex = { glow: glowTex(), flash: flashTex(), smoke: smokeTex(), chev: chevronTex() };
  const add = (m) => new THREE.SpriteMaterial({ map: tex.glow, color: m, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
  // pools: effects and drones are reused instead of being created and thrown away every shot
  const pools = {};
  function take(key, make) { const a = pools[key] || (pools[key] = []); const o = a.length ? a.pop() : make(); o.visible = true; scene.add(o); return o; }
  function give(key, o) { scene.remove(o); (pools[key] || (pools[key] = [])).push(o); }
  const glow = (color, size) => { const s = take('glow', () => new THREE.Sprite(add(0xffffff))); s.material.color.setHex(color); s.material.opacity = 1; s.scale.setScalar(size); return s; };
  const trGeo = geo('tracer', () => new THREE.CylinderGeometry(1, 1, 1, 6, 1, true));
  const debGeo = [geo('deb0', () => new THREE.BoxGeometry(.04, .03, .05)), geo('deb1', () => new THREE.BoxGeometry(.08, .06, .1))];
  const debMats = new Map(); const debMat = (c) => { let m = debMats.get(c); if (!m) { m = mat(c, .5, .6); debMats.set(c, m); } return m; };
  function droneKey(k, pw) { return 'd:' + k + (pw ? ':p' : ''); }
  function getDrone(k, pw) {
    const a = pools[droneKey(k, pw)]; let g = a && a.length ? a.pop() : null;
    if (!g) g = buildDrone(k, pw);
    g.position.set(0, 0, 0); g.rotation.set(0, 0, 0); g.scale.setScalar(g.userData.base); g.visible = true;
    g.userData.shellMat.emissive.setHex(0); g.userData.shellMat.emissiveIntensity = 0; g.userData.eyeMat.emissiveIntensity = 2;
    return g;
  }

  /* weapon rig */
  const rig = new THREE.Group(); wScene.add(rig);
  let blaster = null, kind = 'quick'; const blasters = {};
  const hand = buildHand(); rig.add(hand);
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex.flash, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
  flash.scale.setScalar(.12); rig.add(flash);
  function setWeapon(k) {
    kind = k === 'scatter' ? 'wide' : k === 'lance' ? 'lance' : 'quick';
    if (blaster) rig.remove(blaster);
    blaster = blasters[kind] || (blasters[kind] = buildBlaster(kind)); rig.add(blaster);
  }
  setWeapon('spark');

  /* shield dome around the player */
  const dome = new THREE.Group(); camera.add(dome);
  const domeGeo = new THREE.IcosahedronGeometry(1.1, 2);
  const domeLines = new THREE.LineSegments(new THREE.EdgesGeometry(domeGeo), new THREE.LineBasicMaterial({ color: ICE, transparent: true, opacity: .55, blending: THREE.AdditiveBlending, depthWrite: false }));
  const domeSkin = new THREE.Mesh(domeGeo, new THREE.MeshBasicMaterial({ color: ICE, transparent: true, opacity: .07, side: THREE.BackSide, depthWrite: false }));
  dome.add(domeLines, domeSkin); dome.visible = false;

  /* state */
  const S = { mode: null, paused: false, aim: 0, aimOn: false, recoil: 0, reloadT: 0, reloadDur: 0, shake: 0, wave: 1, kills: 0, lastSpawn: -1e9, t: 0, shieldUntil: 0, swayX: 0, swayY: 0 };
  const drones = [], bolts = [], fx = [];
  const tmpV = new V3(), tmpV2 = new V3(), ray = new THREE.Ray(), UP = new V3(0, 1, 0), qScreen = new THREE.Quaternion();

  /* orientation: motion sensors or drag */
  const zee = new V3(0, 0, 1), q1 = new THREE.Quaternion(-Math.sqrt(.5), 0, 0, Math.sqrt(.5)), eul = new THREE.Euler();
  const devQ = new THREE.Quaternion(), alignQ = new THREE.Quaternion(), targetQ = new THREE.Quaternion(), lastQ = new THREE.Quaternion();
  let motion = false, needAlign = true, look = { yaw: 0, pitch: 0 }, lookS = { yaw: 0, pitch: 0 };
  function onOri(e) {
    if (e.alpha == null && e.beta == null) return;
    const so = (typeof screen !== 'undefined' && screen.orientation && screen.orientation.angle) || (typeof window !== 'undefined' && window.orientation) || 0;
    eul.set((e.beta || 0) * D2R, (e.alpha || 0) * D2R, -(e.gamma || 0) * D2R, 'YXZ');
    devQ.setFromEuler(eul); devQ.multiply(q1); devQ.multiply(qScreen.setFromAxisAngle(zee, -so * D2R));
    if (needAlign) {
      const f = new V3(0, 0, -1).applyQuaternion(devQ); const yaw = Math.atan2(-f.x, -f.z);
      alignQ.setFromAxisAngle(new V3(0, 1, 0), -yaw); needAlign = false;
    }
    targetQ.copy(alignQ).multiply(devQ); motion = true;
  }
  if (hasDOM && !headless) window.addEventListener('deviceorientation', onOri);
  async function enableMotion() {
    try {
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        const r = await DeviceOrientationEvent.requestPermission(); return r === 'granted';
      }
      return true;
    } catch (e) { return false; }
  }
  function lookBy(dx, dy) {
    if (motion) return;
    look.yaw -= dx * .0055; look.pitch = Math.max(-1.2, Math.min(1.2, look.pitch - dy * .0055));
  }

  /* fov / zoom */
  const baseFov = () => {
    const a = W / H, long = 62 * D2R; // the camera's long side covers roughly 62°
    return (a >= 1 ? 2 * Math.atan(Math.tan(long / 2) / a) : long) / D2R;
  };
  const aimZoom = () => kind === 'lance' ? 2.4 : 1.45;
  const zoom = () => 1 + (aimZoom() - 1) * S.aim;
  let fovKey = '';
  function applyFov() {
    const key = W + 'x' + H + ':' + zoom().toFixed(4); if (key === fovKey) return; fovKey = key;
    const f0 = baseFov() * D2R, z = zoom();
    camera.fov = 2 * Math.atan(Math.tan(f0 / 2) / z) / D2R; camera.aspect = W / H; camera.updateProjectionMatrix();
    wCam.aspect = W / H; wCam.fov = W >= H ? 50 : 62; wCam.updateProjectionMatrix();
  }

  /* drones */
  function spawn(type) {
    const r = Math.random();
    const kindD = type || (r < .45 ? 'scout' : r < .82 + Math.min(.1, S.wave * .01) ? 'gunner' : 'heavy');
    const pw = kindD === 'scout' && Math.random() < .12 ? ['rapid', 'double', 'slow', 'heal'][Math.random() * 4 | 0] : null;
    const g = getDrone(kindD, pw);
    const yaw = (Math.random() * 200 - 100) * D2R + headingYaw(), dist = kindD === 'boss' ? 7 : 4 + Math.random() * 4;
    const home = new V3(-Math.sin(yaw) * dist, -.2 + Math.random() * 1.6, -Math.cos(yaw) * dist);
    g.position.copy(home).multiplyScalar(2.2).setY(home.y + 2.5);
    const hp = kindD === 'boss' ? 12 + S.wave * 2 : kindD === 'heavy' ? 3 : kindD === 'gunner' ? 2 : 1;
    let marker = null;
    if (tex.chev) { marker = take('chev', () => { const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex.chev, depthTest: false, transparent: true })); m.renderOrder = 5; return m; }); marker.scale.setScalar(.16); }
    const d = { g, kind: kindD, pw, hp, max: hp, home, vel: new V3(), wp: home.clone(), nextWp: 0, nextShot: S.t + 2 + Math.random() * 2.5, ph: Math.random() * 6, hitT: 0, marker, boss: kindD === 'boss', born: S.t };
    g.scale.setScalar(.001);
    scene.add(g); drones.push(d);
    if (d.boss) emit('boss', { hp, wave: S.wave });
    return d;
  }
  function headingYaw() { const f = new V3(0, 0, -1).applyQuaternion(camera.quaternion); return Math.atan2(-f.x, -f.z); }
  function removeDrone(d) { give(droneKey(d.kind, d.pw), d.g); if (d.marker) give('chev', d.marker); const i = drones.indexOf(d); if (i >= 0) drones.splice(i, 1); }
  function droneShoot(d) {
    const from = d.g.position.clone().add(new V3(0, -.08 * d.g.scale.x, 0));
    const aimAt = camera.position.clone().add(new V3((Math.random() - .5) * .9, (Math.random() - .5) * .6, (Math.random() - .5) * .9));
    const dir = aimAt.sub(from).normalize();
    const m = glow(0xff5a3a, d.boss ? .22 : .15); m.position.copy(from);
    bolts.push({ m, vel: dir.multiplyScalar(d.boss ? 8 : 6.5), life: 4, dmg: d.boss ? 2 : 1 });
    emit('sound', { k: 'enemy', at: from.clone() });
  }
  function explode(pos, big, colorHex) {
    const n = big ? 26 : 12;
    for (let i = 0; i < n; i++) {
      const key = big ? 'deb1' : 'deb0', m = take(key, () => new THREE.Mesh(debGeo[big ? 1 : 0], debMat(0x2b2f36)));
      m.material = debMat(i % 3 ? 0x2b2f36 : colorHex || CORAL); m.position.copy(pos);
      fx.push({ m, key, type: 'deb', vel: new V3((Math.random() - .5) * 4, Math.random() * 3.5, (Math.random() - .5) * 4), spin: new V3(Math.random() * 9, Math.random() * 9, Math.random() * 9), life: 1.4 + Math.random() * .6 });
    }
    const f = glow(0xffc080, .2); f.position.copy(pos); fx.push({ m: f, key: 'glow', type: 'boom', life: .45, max: .45, size: big ? 3.4 : 1.6 });
    for (let i = 0; i < (big ? 6 : 3); i++) {
      if (!tex.smoke) break;
      const s = take('smoke', () => new THREE.Sprite(new THREE.SpriteMaterial({ map: tex.smoke, transparent: true, depthWrite: false, opacity: .8 })));
      s.position.copy(pos).add(tmpV.set((Math.random() - .5) * .3, (Math.random() - .5) * .3, (Math.random() - .5) * .3)); s.scale.setScalar(.4); s.material.opacity = .8;
      fx.push({ m: s, key: 'smoke', type: 'smoke', life: 1.6, max: 1.6, size: big ? 2.6 : 1.3, rise: .25 + Math.random() * .3 });
    }
    worldFlash.position.copy(pos); worldFlash.intensity = big ? 40 : 18;
  }
  function sparks(pos, color = 0xffd2a0, n = 10) {
    for (let i = 0; i < n; i++) {
      const s = glow(color, .05); s.position.copy(pos);
      fx.push({ m: s, key: 'glow', type: 'spark', vel: new V3((Math.random() - .5) * 3, (Math.random() - .2) * 3, (Math.random() - .5) * 3), life: .35 + Math.random() * .2 });
    }
  }
  function tracer(from, to, color = CORAL_HOT) {
    const len = from.distanceTo(to), mk = () => new THREE.Mesh(trGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    const m = take('tr', mk); m.material.color.setHex(color); m.material.opacity = .95; m.scale.set(.006, len, .006);
    m.position.copy(from).lerp(to, .5); m.quaternion.setFromUnitVectors(UP, tmpV.copy(to).sub(from).normalize());
    const core = take('tr', mk); core.material.color.setHex(0xffffff); core.material.opacity = 1; core.scale.set(.0025, len, .0025);
    core.position.copy(m.position); core.quaternion.copy(m.quaternion);
    fx.push({ m, key: 'tr', type: 'tracer', life: .09, max: .09 }, { m: core, key: 'tr', type: 'tracer', life: .07, max: .07 });
  }
  function muzzleWorld() {
    // the muzzle lives in the weapon camera's space, which matches the main camera's space
    blaster.userData.muzzle.updateWorldMatrix(true, false);
    const p = new V3().setFromMatrixPosition(blaster.userData.muzzle.matrixWorld);
    return p.applyMatrix4(camera.matrixWorld);
  }

  /* firing */
  function fire(o = {}) {
    S.recoil = Math.min(1.4, S.recoil + (kind === 'wide' ? 1.3 : kind === 'lance' ? 1.2 : .8));
    S.shake = Math.min(1, S.shake + (kind === 'wide' ? .6 : .35));
    flash.material.opacity = 1; flash.material.rotation = Math.random() * 6; flash.scale.setScalar(kind === 'wide' ? .18 : kind === 'lance' ? .14 : .11);
    flashLight.intensity = 6;
    camera.updateMatrixWorld();
    const origin = camera.position.clone(), fwd = new V3(0, 0, -1).applyQuaternion(camera.quaternion);
    const pellets = kind === 'wide' ? 6 : 1, spread = kind === 'wide' ? .055 : kind === 'quick' ? .006 : .002;
    let best = null, bestDist = 1e9, firstDir = null;
    for (let p = 0; p < pellets; p++) {
      const dir = fwd.clone().add(new V3((Math.random() - .5) * spread * 2, (Math.random() - .5) * spread * 2, (Math.random() - .5) * spread * 2)).normalize();
      if (!firstDir) firstDir = dir;
      ray.set(origin, dir);
      if (S.mode === 'drones') for (const d of drones) {
        const r = d.g.userData.radius * (kind === 'quick' ? 1.15 : 1);
        const dist = ray.distanceSqToPoint(d.g.position);
        if (dist < r * r) { const along = tmpV.copy(d.g.position).sub(origin).dot(dir); if (along > 0 && along < bestDist) { bestDist = along; best = d } }
      }
    }
    const end = best ? best.g.position.clone() : origin.clone().add(firstDir.clone().multiplyScalar(o.range || 18));
    const from = muzzleWorld();
    tracer(from, end);
    if (kind === 'wide') for (let i = 0; i < 3; i++) tracer(from, end.clone().add(new V3((Math.random() - .5) * .5, (Math.random() - .5) * .5, (Math.random() - .5) * .5)), 0xffc0a0);
    const res = { hit: false, killed: null };
    if (best) {
      res.hit = true; best.hp -= o.dmg || 1; best.hitT = .12; sparks(best.g.position, 0xffe0b0, 8);
      if (best.hp <= 0) {
        explode(best.g.position, best.boss || best.kind === 'heavy', best.pw ? 0xc89a3a : CORAL);
        const sp = toScreen(best.g.position);
        const pts = (best.boss ? 100 : best.kind === 'heavy' ? 30 : best.kind === 'gunner' ? 20 : 10) + Math.round(Math.max(0, best.g.position.length() - 3) * 2);
        res.killed = { boss: best.boss, pw: best.pw, pts, x: sp.x, y: sp.y };
        removeDrone(best); S.kills++;
        if (S.kills % 8 === 0) { S.wave++; emit('wave', { wave: S.wave }); if (S.wave % 5 === 0) spawn('boss') }
      }
    }
    return res;
  }
  function impact(colorHex) { // a confirmed tag on a real person in front of the camera
    camera.updateMatrixWorld();
    const p = camera.position.clone().add(new V3(0, 0, -3).applyQuaternion(camera.quaternion));
    sparks(p, colorHex || 0xffffff, 14);
  }
  function reload(ms) { S.reloadT = ms / 1000; S.reloadDur = ms / 1000; }
  function hurt() { S.shake = 1; }
  function toScreen(p) { const v = p.clone().project(camera); return { x: (v.x + 1) / 2 * W, y: (1 - v.y) / 2 * H, z: v.z }; }

  /* per-frame update */
  function update(dt) {
    if (S.paused) return;
    S.t += dt;
    // camera orientation
    // sensors arrive at ~60 Hz; easing toward them by time keeps the view smooth at 90/120 fps too
    if (motion) { camera.quaternion.slerp(targetQ, 1 - Math.exp(-dt * 38)); }
    else { const k = 1 - Math.exp(-dt * 45); lookS.yaw += (look.yaw - lookS.yaw) * k; lookS.pitch += (look.pitch - lookS.pitch) * k; eul.set(lookS.pitch, lookS.yaw, 0, 'YXZ'); camera.quaternion.setFromEuler(eul); }
    const angVel = lastQ.angleTo(camera.quaternion) / Math.max(dt, .001); lastQ.copy(camera.quaternion);
    if (S.shake > 0) { S.shake = Math.max(0, S.shake - dt * 4); const k = S.shake * .012; camera.rotateX((Math.random() - .5) * k); camera.rotateY((Math.random() - .5) * k); }
    camera.updateMatrixWorld();
    // aim / zoom
    const target = S.aimOn ? 1 : 0; S.aim += (target - S.aim) * Math.min(1, dt * 12); applyFov();
    // drones
    if (S.mode === 'drones') {
      const bossOn = drones.some(d => d.boss), gap = Math.max(.65, 2.5 - S.wave * .19) * (bossOn ? 2.2 : 1);
      if (S.t - S.lastSpawn > gap && drones.length < 3 + S.wave) { spawn(); S.lastSpawn = S.t; }
      const slow = opts.slowFactor ? opts.slowFactor() : 1;
      for (const d of drones) {
        const g = d.g, ud = g.userData;
        const age = S.t - d.born; if (age < .45) { const k = age / .45, e = 1 + 2.2 * Math.pow(k - 1, 3) + 1.2 * Math.pow(k - 1, 2); g.scale.setScalar(ud.base * Math.max(.001, e)); } else if (g.scale.x !== ud.base) g.scale.setScalar(ud.base);
        if (S.t > d.nextWp) { const a = Math.random() * Math.PI * 2, r = Math.random() * 1.2; d.wp.copy(d.home).add(tmpV2.set(Math.cos(a) * r, (Math.random() - .5) * .8, Math.sin(a) * r)); d.nextWp = S.t + 1.5 + Math.random() * 2; }
        // slowly close in on the player
        d.home.multiplyScalar(1 - dt * .012 * slow * (d.boss ? .5 : 1)); if (d.home.length() < 2.2) d.home.setLength(2.2);
        tmpV.copy(d.wp).sub(g.position); const spd = (d.kind === 'scout' ? 1.6 : d.boss ? .7 : 1.1) * slow;
        d.vel.lerp(tmpV.clampLength(0, spd), Math.min(1, dt * 1.8)); g.position.addScaledVector(d.vel, dt);
        g.position.y += Math.cos(S.t * 2 + d.ph) * .12 * dt;
        g.lookAt(camera.position.x, g.position.y, camera.position.z);
        g.rotateX(-d.vel.length() * .12); g.rotateZ(Math.sin(S.t * 1.3 + d.ph) * .05);
        for (const r of ud.rotors) r.m.rotation[r.axis] += r.s * dt;
        ud.eyeMat.emissiveIntensity = d.hitT > 0 ? 5 : 1.8 + Math.sin(S.t * 6 + d.ph) * .4;
        ud.shellMat.emissive.setHex(d.hitT > 0 ? 0xffffff : 0x000000); ud.shellMat.emissiveIntensity = d.hitT > 0 ? .8 : 0; d.hitT = Math.max(0, d.hitT - dt);
        if (d.marker) { d.marker.position.copy(g.position); d.marker.position.y += ud.radius + .18 + Math.sin(S.t * 4 + d.ph) * .02; d.marker.scale.setScalar(.12 + g.position.distanceTo(camera.position) * .018); }
        if (S.t > d.nextShot && d.kind !== 'scout' || (d.kind === 'scout' && S.t > d.nextShot + 2)) {
          droneShoot(d); if (d.boss) { setTimeout(() => drones.includes(d) && droneShoot(d), 180); setTimeout(() => drones.includes(d) && droneShoot(d), 360); }
          d.nextShot = S.t + (d.boss ? 2.2 : d.kind === 'heavy' ? 3 : 3.6) / Math.min(1.8, .9 + S.wave * .06) + Math.random() * 1.5;
        }
      }
    }
    // enemy bolts
    const bslow = opts.slowFactor ? opts.slowFactor() : 1;
    for (let i = bolts.length - 1; i >= 0; i--) {
      const b = bolts[i];
      b.m.position.addScaledVector(b.vel, dt * bslow); b.life -= dt;
      const hit = b.m.position.distanceTo(camera.position) < .5;
      if (hit || b.life <= 0) {
        bolts[i] = bolts[bolts.length - 1]; bolts.pop(); give('glow', b.m);
        if (hit) { if (Date.now() < S.shieldUntil) { sparks(b.m.position, ICE, 10); emit('blocked', {}); } else { hurt(); emit('playerHit', { dmg: b.dmg }); } }
      }
    }
    // effects
    for (let i = fx.length - 1; i >= 0; i--) {
      const f = fx[i];
      f.life -= dt;
      if (f.type === 'deb') { f.vel.y -= 9.8 * dt; f.m.position.addScaledVector(f.vel, dt); f.m.rotation.x += f.spin.x * dt; f.m.rotation.y += f.spin.y * dt; }
      else if (f.type === 'spark') { f.vel.y -= 6 * dt; f.m.position.addScaledVector(f.vel, dt); f.m.material.opacity = Math.max(0, f.life * 3); }
      else if (f.type === 'boom') { const k = 1 - f.life / f.max; f.m.scale.setScalar(.2 + f.size * k); f.m.material.opacity = 1 - k; }
      else if (f.type === 'smoke') { const k = 1 - f.life / f.max; f.m.scale.setScalar(.4 + f.size * k); f.m.position.y += f.rise * dt; f.m.material.opacity = .8 * (1 - k); }
      else if (f.type === 'tracer') { f.m.material.opacity = Math.max(0, f.life / f.max); }
      if (f.life <= 0) { give(f.key, f.m); fx[i] = fx[fx.length - 1]; fx.pop(); }
    }
    worldFlash.intensity *= Math.pow(.02, dt);
    // weapon rig: hip <-> aim, recoil, reload, sway
    const land = W >= H, hip = land ? [.15, -.16, -.4] : [.1, -.17, -.5], ads = [0, -.082, -.3];
    const a = S.aim;
    S.swayX += ((Math.sin(S.t * 1.4) * .004) - S.swayX) * Math.min(1, dt * 3);
    S.swayY += ((Math.sin(S.t * 2.8) * .003) - S.swayY) * Math.min(1, dt * 3);
    const lag = Math.min(.04, angVel * .004);
    S.recoil = Math.max(0, S.recoil - dt * (kind === 'quick' ? 7 : 4.5));
    let rl = 0; if (S.reloadT > 0) { S.reloadT = Math.max(0, S.reloadT - dt); rl = Math.sin((1 - S.reloadT / S.reloadDur) * Math.PI); }
    rig.position.set(hip[0] + (ads[0] - hip[0]) * a + S.swayX * (1 - a * .8), hip[1] + (ads[1] - hip[1]) * a + S.swayY - rl * .07 - lag, hip[2] + (ads[2] - hip[2]) * a + S.recoil * .045);
    rig.rotation.set(S.recoil * .16 + rl * .7, (land ? -.06 : -.03) * (1 - a), rl * .5);
    if (blaster) { blaster.userData.slide.position.z = Math.min(.03, S.recoil * .025); blaster.userData.cellMat.emissiveIntensity = 1.2 + Math.sin(S.t * 5) * .3 + S.recoil; }
    if (blaster) flash.position.copy(blaster.userData.muzzle.position); flash.position.z -= .02;
    flash.material.opacity = Math.max(0, flash.material.opacity - dt * 22); flashLight.intensity = Math.max(0, flashLight.intensity - dt * 120);
    flashLight.position.copy(flash.position);
    // shield
    dome.visible = Date.now() < S.shieldUntil; if (dome.visible) { dome.rotation.y += dt * .3; domeLines.material.opacity = .4 + Math.sin(S.t * 8) * .15; }
  }
  // adaptive sharpness: watch real frame times and lower the resolution a notch when frames run late
  const perf = { last: 0, sum: 0, n: 0, min: 1, good: 0, pr: 1, cap: 1, since: 0 };
  function tune() {
    const t = performance.now(), dt = (t - perf.last) / 1000; perf.last = t;
    if (!(dt > 0 && dt < .1)) return;
    perf.sum += dt; perf.n++; perf.min = Math.min(perf.min, dt);
    if (perf.sum < 1) return;
    const avg = perf.sum / perf.n, frame = Math.max(1 / 144, perf.min); // the screen's own refresh interval
    perf.fps = Math.round(1 / avg); perf.hz = Math.round(1 / frame);
    let pr = perf.pr;
    if (avg > frame * 1.3 && pr > 1) { pr = Math.max(1, pr - .25); perf.good = 0; }
    else if (avg < frame * 1.08) { if (++perf.good >= 3 && pr < perf.cap) { pr = Math.min(perf.cap, pr + .25); perf.good = 0; } }
    else perf.good = 0;
    if (pr !== perf.pr) { perf.pr = pr; renderer.setPixelRatio(pr); renderer.setSize(W, H, false); }
    perf.sum = 0; perf.n = 0; perf.min = 1;
  }
  function render() {
    if (!renderer) return;
    tune();
    renderer.clear(); renderer.render(scene, camera); renderer.clearDepth(); renderer.render(wScene, wCam);
  }
  function attach(canvas) {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false, stencil: false });
    renderer.setClearColor(0x000000, 0); renderer.autoClear = false; renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
    const pm = new THREE.PMREMGenerator(renderer); const env = pm.fromScene(new RoomEnvironment(), .04).texture;
    scene.environment = env; wScene.environment = env;
    perf.cap = Math.min(2, (hasDOM && devicePixelRatio) || 1); perf.pr = Math.min(perf.cap, 1.5);
    resize(W, H);
    prewarm();
  }
  function resize(w, h) { W = w; H = h; if (renderer) { renderer.setPixelRatio(perf.pr); renderer.setSize(w, h, false); } applyFov(); }
  // build one of each drone and effect ahead of time and compile their shaders, so the first spawn or shot never stutters
  function prewarm() {
    const tmp = [];
    for (const [k, pw] of [['scout', null], ['scout', 'heal'], ['gunner', null], ['heavy', null], ['boss', null]]) { const g = getDrone(k, pw); g.position.set(0, 0, -3); scene.add(g); tmp.push([droneKey(k, pw), g]); }
    const sp = glow(0xffffff, .1); sp.position.set(0, 0, -3); tmp.push(['glow', sp]);
    if (tex.smoke) { const s = take('smoke', () => new THREE.Sprite(new THREE.SpriteMaterial({ map: tex.smoke, transparent: true, depthWrite: false, opacity: .8 }))); s.position.set(0, 0, -3); tmp.push(['smoke', s]); }
    const d = take('deb0', () => new THREE.Mesh(debGeo[0], debMat(0x2b2f36))); d.position.set(0, 0, -3); tmp.push(['deb0', d]);
    for (const k of ['quick', 'wide', 'lance']) if (!blasters[k]) blasters[k] = buildBlaster(k);
    try { renderer.compile(scene, camera); const keep = blaster; for (const k of ['quick', 'wide', 'lance']) { rig.remove(blaster); blaster = blasters[k]; rig.add(blaster); renderer.compile(wScene, wCam); } rig.remove(blaster); blaster = keep; rig.add(blaster); } catch (e) {}
    for (const [k, o] of tmp) give(k, o);
  }
  function start(mode, weapon) {
    stop(); S.mode = mode; S.paused = false; S.wave = 1; S.kills = 0; S.lastSpawn = -1e9; S.t = 0; S.aimOn = false; S.aim = 0; S.recoil = 0; S.reloadT = 0;
    setWeapon(weapon || 'spark'); needAlign = true; look = { yaw: 0, pitch: 0 }; lookS = { yaw: 0, pitch: 0 }; camera.quaternion.identity(); targetQ.identity();
    rig.visible = mode !== 'cal';
  }
  function stop() {
    for (const d of [...drones]) removeDrone(d);
    for (const b of bolts) give('glow', b.m); bolts.length = 0;
    for (const f of fx) give(f.key, f.m); fx.length = 0; S.mode = null;
  }
  function offscreen() {
    const out = [];
    for (const d of drones) {
      const v = d.g.position.clone().project(camera), behind = v.z > 1;
      if (!behind && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1) continue;
      let x = v.x, y = v.y; if (behind) { x = -x; y = -y; }
      const ang = Math.atan2(-y, x), near = d.g.position.distanceTo(camera.position) < 3;
      out.push({ ang, near, boss: d.boss });
    }
    return out;
  }
  return {
    attach, resize, start, stop, update, render, fire, impact, reload, hurt, setWeapon, lookBy, enableMotion, offscreen, toScreen,
    setAim: (on) => { S.aimOn = !!on; }, aiming: () => S.aimOn, zoom, setPaused: (p) => { S.paused = !!p; },
    setShield: (until) => { S.shieldUntil = until; }, motion: () => motion, recenter: () => { needAlign = true; },
    boss: () => { const b = drones.find(d => d.boss); return b ? { hp: b.hp, max: b.max } : null; },
    wave: () => S.wave, droneCount: () => drones.length, perf: () => ({ fps: perf.fps || 0, hz: perf.hz || 0, pr: perf.pr }), _drones: drones, _bolts: bolts, _S: S, _camera: camera, scene
  };
}
