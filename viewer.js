// 3D 預覽：直接讀遊戲的 Minecraft Java 模型(.json)和貼圖，用 three.js 畫，有光影、可以拖曳旋轉。
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const texCache = new Map();
function loadTex(url) {
  if (!texCache.has(url)) {
    texCache.set(url, new Promise((ok, fail) => new THREE.TextureLoader().load(url, (t) => {
      t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter;
      t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = false;
      ok(t);
    }, undefined, fail)));
  }
  return texCache.get(url);
}

// three.js 方塊的面順序：+x 東、-x 西、+y 上、-y 下、+z 南、-z 北(UV 方向跟 Minecraft 一樣)
const FACE_ORDER = ["east", "west", "up", "down", "south", "north"];

function faceUV(face, tw, th) {
  const [u1, v1, u2, v2] = face.uv;
  // 四個角：左上、右上、左下、右下(BoxGeometry 每個面的頂點順序)
  let c = [[u1, v1], [u2, v1], [u1, v2], [u2, v2]];
  const r = ((face.rotation || 0) / 90) % 4;
  for (let i = 0; i < r; i++) c = [c[2], c[0], c[3], c[1]];
  return c.map(([u, v]) => [u / 16, 1 - v / 16]);
}

async function buildModel(url) {
  const m = await (await fetch(url)).json();
  const texName = Object.values(m.textures)[0].split("/").pop();
  const base = url.slice(0, url.lastIndexOf("/") + 1);
  const tex = await loadTex(base + texName + ".png").catch(() => loadTex(base + "../textures/" + texName + ".png"));
  const mat = new THREE.MeshLambertMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide });
  const hidden = new THREE.MeshBasicMaterial({ visible: false });
  const group = new THREE.Group();
  for (const e of m.elements) {
    const [a, b] = [e.from, e.to];
    const size = [Math.max(b[0] - a[0], 0.001), Math.max(b[1] - a[1], 0.001), Math.max(b[2] - a[2], 0.001)];
    const geo = new THREE.BoxGeometry(...size);
    const uv = geo.attributes.uv;
    const mats = [];
    FACE_ORDER.forEach((name, fi) => {
      const f = e.faces && e.faces[name];
      mats.push(f ? mat : hidden);
      if (f) faceUV(f, 16, 16).forEach(([u, v], k) => uv.setXY(fi * 4 + k, u, v));
    });
    uv.needsUpdate = true;
    const mesh = new THREE.Mesh(geo, mats);
    mesh.castShadow = true; mesh.receiveShadow = true;
    const center = new THREE.Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    const r = e.rotation;
    if (r && r.angle) {
      const pivot = new THREE.Group();
      const o = new THREE.Vector3(...(r.origin || [8, 8, 8]));
      pivot.position.copy(o);
      mesh.position.copy(center).sub(o);
      pivot.rotation[r.axis] = THREE.MathUtils.degToRad(r.angle);
      pivot.add(mesh);
      group.add(pivot);
    } else {
      mesh.position.copy(center);
      group.add(mesh);
    }
  }
  return group;
}

// 以轉軸為中心的群組：模型放進去後，轉這個群組就是繞轉軸轉
function pivotGroup(pivot, ...models) {
  const g = new THREE.Group();
  g.position.set(...pivot);
  models.forEach((m) => { m.position.sub(new THREE.Vector3(...pivot)); g.add(m); });
  return g;
}
const getJson = (url) => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);

async function rigFish(f, root) {
  if (!f.body) {
    const whole = await buildModel(f.whole);
    root.add(whole);
    return { lift: 0.35, anim: (t) => { whole.rotation.y = Math.sin(t * 2) * 0.08; whole.position.y = Math.sin(t * 1.3) * 0.4; } };
  }
  const [body, tail, mid, parts] = await Promise.all([buildModel(f.body), buildModel(f.tail), f.mid ? buildModel(f.mid) : null, getJson(f.parts)]);
  // 接點：一個 [x,y,z]，或鰻魚這種三段的兩個 [[x,y,z],[x,y,z]]
  let pivots = (parts && parts.pivot) || [5, 8, 8];
  if (!Array.isArray(pivots[0])) pivots = [pivots];
  const amp = THREE.MathUtils.degToRad((parts && parts.tail_swing) || 25);
  const speed = ((parts && parts.tail_speed) || 0.9) * 6;
  const counter = (parts && parts.body_counter) || 0.25;
  const fish = new THREE.Group();
  const bodyG = pivotGroup(pivots[0], body);          // 魚身繞第一個接點反向小擺
  fish.add(bodyG);
  let midG = null, tailG;
  if (mid && pivots.length >= 2) {
    // 三段：中段繞第一個接點，尾巴掛在中段上、再繞第二個接點(跟遊戲 FishRig 一樣的波)
    tailG = pivotGroup(pivots[1], tail);
    tailG.position.sub(new THREE.Vector3(...pivots[0]));
    midG = pivotGroup(pivots[0], mid);
    midG.add(tailG);
    fish.add(midG);
  } else {
    tailG = pivotGroup(pivots[0], tail);
    fish.add(tailG);
  }
  root.add(fish);
  const anim = (t) => {
    const ph = t * speed;
    if (midG) {
      bodyG.rotation.y = -amp * counter * 0.5 * Math.sin(ph);
      midG.rotation.y = amp * 0.55 * Math.sin(ph - 0.7);
      tailG.rotation.y = amp * 0.6 * Math.sin(ph - 1.4);
    } else {
      const s = Math.sin(ph);
      tailG.rotation.y = s * amp;
      bodyG.rotation.y = -s * amp * counter;
    }
    fish.position.y = Math.sin(t * 1.3) * 0.5;            // 慢慢上下
    fish.rotation.z = Math.sin(t * 1.3 + 0.8) * 0.04;     // 抬頭低頭
  };
  return { lift: 0.35, anim };
}

async function rigPet(pet, root) {
  const { dir, id } = pet;
  const piv = (await getJson(`${dir}${id}_pivots.json`)) || {};
  const load = (name) => buildModel(`${dir}${id}_${name}.json`);
  const has = (n) => pet.parts.includes(`${id}_${n}.json`);
  const HEAD_ACC = ["hat", "headlamp", "orange", "sunglasses"];
  const [body, head, tail] = await Promise.all([load("body"), load("head"), has("tail") ? load("tail") : null]);
  const legs = await Promise.all(pet.parts.filter((f) => f.includes("_leg_")).map((f) => buildModel(dir + f)));
  const wingNames = pet.parts.filter((f) => f.includes("_wing_")).map((f) => f.slice(id.length + 1, -5));
  const wings = await Promise.all(wingNames.map(load));
  const accs = await Promise.all((pet.acc || []).map((a) => load("acc_" + a)));
  const headAcc = accs.filter((_, i) => HEAD_ACC.includes(pet.acc[i]));
  const bodyAcc = accs.filter((_, i) => !HEAD_ACC.includes(pet.acc[i]));

  const P = (k, d) => piv[k] || d;
  const bodyG = pivotGroup(P("body", [8, 3, 8]), body, ...bodyAcc);
  const headG = pivotGroup(P("head", [8, 8, 4.5]), head, ...headAcc);
  const tailG = tail ? pivotGroup(P("tail", [8, 6, 12]), tail) : null;
  const wingG = wings.map((w, i) => pivotGroup(P(wingNames[i], [8, 6, 8]), w));
  // 頭、尾巴、翅膀跟著身體一起呼吸：放進同一個「上半身」群組
  const upper = new THREE.Group();
  upper.add(bodyG, headG, ...(tailG ? [tailG] : []), ...wingG);
  root.add(upper, ...legs);
  const bird = wings.length > 0;
  return { lift: 0, anim: (t) => {
    upper.position.y = Math.sin(t * 2.4) * 0.18;                       // 呼吸
    bodyG.scale.y = 1 + Math.sin(t * 2.4) * 0.012;
    // 東張西望：慢慢轉頭，偶爾歪頭
    headG.rotation.y = Math.sin(t * 0.7) * 0.32 + Math.sin(t * 1.9) * 0.06;
    headG.rotation.x = Math.sin(t * 1.1) * 0.06;
    headG.rotation.z = Math.max(0, Math.sin(t * 0.45) - 0.6) * 0.45;
    if (tailG) tailG.rotation.y = Math.sin(t * (bird ? 2 : 5)) * (bird ? 0.08 : 0.35);
    wingG.forEach((w, i) => (w.rotation.z = (i ? -1 : 1) * (0.04 + Math.sin(t * 2.4) * 0.05)));
  } };
}

export function createViewer(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 500);
  scene.add(new THREE.HemisphereLight(0xdff6ff, 0x1b5c70, 1.4));
  const sun = new THREE.DirectionalLight(0xfff3dd, 2.4);
  sun.position.set(18, 30, 14);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -20; sun.shadow.camera.right = 20; sun.shadow.camera.top = 20; sun.shadow.camera.bottom = -20;
  sun.shadow.radius = 4;
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0x9fe3ff, 0.9);
  rim.position.set(-20, 10, -18);
  scene.add(rim);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(16, 48), new THREE.ShadowMaterial({ opacity: 0.28 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.autoRotate = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  controls.autoRotateSpeed = 1.6;
  controls.addEventListener("start", () => (controls.autoRotate = false));

  let holder = null, running = false, token = 0, anim = null;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const clock = new THREE.Clock();
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h; camera.updateProjectionMatrix();
    }
  }
  function loop() {
    if (!running) return;
    resize();
    if (anim && !still) anim(clock.getElapsedTime());
    controls.update(); renderer.render(scene, camera);
    requestAnimationFrame(loop);
  }

  return {
    // 魚：{ fish: { body, tail, parts } } 或 { fish: { whole } }，游泳
    // 寵物：{ pet: { dir, id, parts:[檔名], acc:[配件], pivots } }，待機
    // 其他：urls 陣列，不會動
    async show(spec, opts) {
      const my = ++token;
      try { await this._show(spec, opts || {}, my); }
      catch (e) { console.error("[3D] show failed", my, e); }
    },
    async _show(spec, { yaw = 35 } = {}, my) {
      const root = new THREE.Group();
      let rig = { lift: 0, anim: null };
      if (spec.fish) rig = await rigFish(spec.fish, root);
      else if (spec.pet) rig = await rigPet(spec.pet, root);
      else (await Promise.all(spec.map(buildModel))).forEach((p) => root.add(p));
      if (my !== token) return;   // 已經換成別的模型了
      const lift = rig.lift;
      anim = rig.anim;
      if (holder) scene.remove(holder);
      holder = new THREE.Group();
      holder.add(root);
      // 放到地面中央(魚浮在半空中游)
      const box = new THREE.Box3().setFromObject(holder);
      const c = box.getCenter(new THREE.Vector3());
      holder.position.set(-c.x, -box.min.y + lift * (box.max.y - box.min.y), -c.z);
      scene.add(holder);
      box.max.y += lift * (box.max.y - box.min.y);
      clock.start();
      const size = box.getSize(new THREE.Vector3());
      const r = Math.max(size.x, size.y, size.z);
      ground.scale.setScalar(Math.max(1, r / 16));
      controls.target.set(0, size.y * 0.45, 0);
      const R = size.length() / 2, d = R / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.05, ang = THREE.MathUtils.degToRad(yaw);
      camera.position.set(Math.sin(ang) * d, size.y * 0.45 + d * 0.28, -Math.cos(ang) * d);
      controls.minDistance = R * 1.2; controls.maxDistance = d * 3;
      controls.autoRotate = !matchMedia("(prefers-reduced-motion: reduce)").matches;
      controls.update();
    },
    debug() {
      const b = holder ? new THREE.Box3().setFromObject(holder) : null;
      return { cam: camera.position.toArray(), target: controls.target.toArray(), aspect: camera.aspect, box: b && [b.min.toArray(), b.max.toArray()], token, running, canvas: [canvas.width, canvas.height] };
    },
    start() { if (!running) { running = true; loop(); } },
    stop() { running = false; },
  };
}
