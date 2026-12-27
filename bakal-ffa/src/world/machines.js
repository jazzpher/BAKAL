import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cylinderBetween, addCollider, makeGlowSprite } from './common.js';
import { mulberry32 } from '../textures.js';

function torusAt(radius, tube, y, radial = 8, tubular = 22, rx = Math.PI / 2) {
  const geo = new THREE.TorusGeometry(radius, tube, radial, tubular);
  geo.rotateX(rx);
  geo.translate(0, y, 0);
  return geo;
}

/* ----------------------------- Oil drums and fire barrels ----------------------------- */

export function addDrum(ctx, x, z, colorKey, fire = false) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);

  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 1.02, 18, 1, false), ctx.mats.drum[colorKey]);
  body.position.y = 0.51;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const ringGeo = mergeGeometries([torusAt(0.365, 0.022, 0.22, 6, 18), torusAt(0.365, 0.022, 0.78, 6, 18), torusAt(0.365, 0.026, 1.025, 6, 18)], false);
  const rings = new THREE.Mesh(ringGeo, ctx.mats.drumRing);
  rings.castShadow = true;
  rings.receiveShadow = true;
  group.add(rings);

  const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.335, 0.335, 0.022, 18), fire ? ctx.mats.fireCore : ctx.mats.drumLid);
  lid.position.y = 1.03;
  group.add(lid);

  if (fire) {
    const flameColors = [0xff4c14, 0xff7c22, 0xffa23a, 0xffd37a, 0xff6a1e];
    const defs = [
      { scale: 1.0, x: 0.03, y: 1.26, z: 0.02, opacity: 0.72, phase: 0.2, speed: 7.4 },
      { scale: 0.72, x: -0.08, y: 1.45, z: 0.0, opacity: 0.78, phase: 1.8, speed: 8.8 },
      { scale: 0.48, x: 0.07, y: 1.35, z: 0.03, opacity: 0.84, phase: 3.1, speed: 10.3 },
      { scale: 0.34, x: -0.03, y: 1.58, z: -0.02, opacity: 0.68, phase: 4.2, speed: 12.1 },
      { scale: 1.75, x: 0, y: 1.55, z: 0, opacity: 0.26, phase: 0.7, speed: 5.2 },
    ];
    const sprites = defs.map((def, i) => {
      const sprite = makeGlowSprite(ctx.textures.glow, flameColors[i], def.scale, def.opacity);
      sprite.position.set(def.x, def.y, def.z);
      group.add(sprite);
      return { sprite, def };
    });

    // No real point light here: two extra dynamic lights for two small fire
    // barrels cost several milliseconds on integrated GPUs. A warm additive
    // pool on the floor plus the flame sprites sells the same glow.
    ctx.fires.push({ light: null, baseIntensity: 0, sprites, phase: Math.random() * 8 });
  }

  ctx.scene.add(group);
  addCollider(ctx.colliders, x - 0.375, x + 0.375, 0, fire ? 1.1 : 1.06, z - 0.375, z + 0.375, 'metal', 'drum');
  return group;
}

/* ----------------------------- Sodium lamp posts ----------------------------- */

export function addLampPost(ctx, x, z, withLight = true) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.125, 6.0, 10), ctx.mats.lampPole);
  pole.position.y = 3.0;
  pole.castShadow = true;
  pole.receiveShadow = true;
  group.add(pole);

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.28, 0.46, 10), ctx.mats.lampPole);
  base.position.y = 0.23;
  base.castShadow = true;
  base.receiveShadow = true;
  group.add(base);

  const len = Math.hypot(x, z) || 1;
  const dx = -x / len;
  const dz = -z / len;
  const armEnd = new THREE.Vector3(dx * 1.85, 6.08, dz * 1.85);

  const arm = cylinderBetween(new THREE.Vector3(0, 5.94, 0), armEnd, 0.055, ctx.mats.lampPole, 8);
  group.add(arm);
  const brace = cylinderBetween(new THREE.Vector3(0, 5.36, 0), new THREE.Vector3(dx * 0.72, 5.97, dz * 0.72), 0.036, ctx.mats.lampPole, 8);
  group.add(brace);

  const headRot = Math.atan2(dx, dz);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.17, 0.64), ctx.mats.lampPole);
  head.position.copy(armEnd);
  head.position.y -= 0.025;
  head.rotation.y = headRot;
  head.castShadow = true;
  group.add(head);

  const lens = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.035, 0.49), ctx.mats.lampBulb);
  lens.position.copy(armEnd);
  lens.position.y -= 0.118;
  lens.rotation.y = headRot;
  group.add(lens);

  const glow = makeGlowSprite(ctx.textures.glow, 0xffb361, 2.8, 0.7);
  glow.position.copy(armEnd);
  glow.position.y -= 0.2;
  group.add(glow);

  let light = null;
  if (withLight) {
    light = new THREE.PointLight(0xffb15a, 108, 29, 2);
    light.position.copy(armEnd);
    light.position.y -= 0.42;
    group.add(light);
  }

  ctx.scene.add(group);
  addCollider(ctx.colliders, x - 0.22, x + 0.22, 0, 6.15, z - 0.22, z + 0.22, 'metal', 'lamp');
  return { group, light, glow };
}

/* Warm additive pool on the ground. Fakes the bounce of a lamp or fire barrel
   without adding a real dynamic light to every lit pixel in the scene. */
export function addGroundGlow(ctx, x, z, size, color = 0xff9a4a, opacity = 0.28) {
  if (ctx.groundGlows) {
    ctx.groundGlows.push({ x, z, size, color, opacity });
    return null;
  }
  const mat = new THREE.MeshBasicMaterial({
    map: ctx.textures.glow,
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x, 0.025, z);
  mesh.scale.set(size, size, 1);
  mesh.renderOrder = 1;
  mesh.userData.noBake = true;
  ctx.scene.add(mesh);
  return mesh;
}

/* ----------------------------- Central foundry cauldron ----------------------------- */

function makeMoltenTexture() {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d');
  const rng = mulberry32(9931);
  const g = ctx.createRadialGradient(s * 0.5, s * 0.5, 4, s * 0.5, s * 0.5, s * 0.52);
  g.addColorStop(0, '#fff3b8');
  g.addColorStop(0.18, '#ffd154');
  g.addColorStop(0.42, '#ff8d22');
  g.addColorStop(0.68, '#d74912');
  g.addColorStop(0.88, '#6f1e0b');
  g.addColorStop(1, '#230b06');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);

  // Cooled crust islands drifting on the melt
  for (let i = 0; i < 36; i++) {
    const a = rng() * Math.PI * 2;
    const d = 18 + rng() * 102;
    const x = s / 2 + Math.cos(a) * d;
    const y = s / 2 + Math.sin(a) * d;
    const rx = 4 + rng() * 17;
    const ry = 3 + rng() * 10;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rng() * Math.PI);
    const cg = ctx.createRadialGradient(-rx * 0.25, -ry * 0.25, 1, 0, 0, Math.max(rx, ry));
    cg.addColorStop(0, 'rgba(105,32,10,0.78)');
    cg.addColorStop(0.6, 'rgba(45,15,8,0.82)');
    cg.addColorStop(1, 'rgba(20,8,6,0.15)');
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,172,54,0.28)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(-1, 1, rx * 0.78, ry * 0.7, 0, 0.2, 2.4);
    ctx.stroke();
    ctx.restore();
  }

  // Bright molten veins
  for (let i = 0; i < 22; i++) {
    const a = rng() * Math.PI * 2;
    const d = 30 + rng() * 75;
    const x = s / 2 + Math.cos(a) * d;
    const y = s / 2 + Math.sin(a) * d;
    const g2 = ctx.createRadialGradient(x, y, 0, x, y, 6 + rng() * 14);
    g2.addColorStop(0, 'rgba(255,232,140,0.55)');
    g2.addColorStop(0.5, 'rgba(255,158,48,0.3)');
    g2.addColorStop(1, 'rgba(255,100,20,0)');
    ctx.fillStyle = g2;
    ctx.fillRect(x - 24, y - 24, 48, 48);
  }

  // Vignette toward the iron rim
  const v = ctx.createRadialGradient(s / 2, s / 2, s * 0.3, s / 2, s / 2, s * 0.53);
  v.addColorStop(0, 'rgba(12,6,5,0)');
  v.addColorStop(0.82, 'rgba(12,6,5,0.5)');
  v.addColorStop(1, 'rgba(8,5,5,0.95)');
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, s, s);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function addFurnace(ctx) {
  const group = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(2.24, 2.4, 2.86, 18, 2, false), ctx.mats.furnaceBody);
  body.position.y = 1.43;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.44, 0.28, 18), ctx.mats.furnaceRib);
  plinth.position.y = 0.14;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  group.add(plinth);

  // Banded steel rings
  const ringGeo = mergeGeometries(
    [
      torusAt(2.395, 0.078, 0.37, 8, 28),
      torusAt(2.345, 0.055, 1.42, 8, 28),
      torusAt(2.275, 0.082, 2.5, 8, 28),
      torusAt(2.055, 0.185, 2.85, 10, 30),
    ],
    false
  );
  const rings = new THREE.Mesh(ringGeo, ctx.mats.furnaceRib);
  rings.castShadow = true;
  rings.receiveShadow = true;
  group.add(rings);

  // Vertical ribs around the shell (merged static geometry so they batch with plinth/rings/ladder)
  const ribCount = 12;
  const ribGeos = [];
  const ribMat4 = new THREE.Matrix4();
  const ribPos = new THREE.Vector3();
  const ribQuat = new THREE.Quaternion();
  const ribScale = new THREE.Vector3(1, 1, 1);
  const ribEuler = new THREE.Euler();
  for (let i = 0; i < ribCount; i++) {
    const a = (i / ribCount) * Math.PI * 2 + Math.PI / 12;
    const g = new THREE.BoxGeometry(0.16, 2.78, 0.18);
    ribPos.set(Math.cos(a) * 2.315, 1.44, Math.sin(a) * 2.315);
    ribEuler.set(0, Math.PI / 2 - a, 0);
    ribQuat.setFromEuler(ribEuler);
    ribMat4.compose(ribPos, ribQuat, ribScale);
    g.applyMatrix4(ribMat4);
    ribGeos.push(g);
  }
  const ribs = new THREE.Mesh(mergeGeometries(ribGeos, false), ctx.mats.furnaceRib);
  ribs.castShadow = true;
  ribs.receiveShadow = true;
  group.add(ribs);

  // Glowing vent slits between ribs
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const vent = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.62), ctx.mats.furnaceVent);
    vent.position.set(Math.cos(a) * 2.34, 1.22, Math.sin(a) * 2.34);
    vent.rotation.y = Math.PI / 2 - a;
    group.add(vent);
  }

  // Molten metal surface (rotating — stays excluded from static batching)
  const molten = new THREE.Mesh(new THREE.CircleGeometry(1.98, 36), ctx.mats.molten);
  molten.rotation.x = -Math.PI / 2;
  molten.rotation.z = 0.7;
  molten.position.y = 2.83;
  molten.userData.noBake = true;
  group.add(molten);

  // Exhaust stacks
  const stack1 = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.175, 3.5, 10), ctx.mats.furnacePipe);
  stack1.position.set(1.52, 4.65, 0.74);
  stack1.castShadow = true;
  group.add(stack1);
  const stack2 = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.145, 2.8, 10), ctx.mats.furnacePipe);
  stack2.position.set(-1.4, 4.3, -0.88);
  stack2.castShadow = true;
  group.add(stack2);
  for (const [sx, sy, sz, r] of [
    [1.52, 6.28, 0.74, 0.22],
    [1.52, 3.25, 0.74, 0.22],
    [-1.4, 5.62, -0.88, 0.185],
    [-1.4, 3.05, -0.88, 0.185],
  ]) {
    const flange = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.09, 12), ctx.mats.furnaceRib);
    flange.position.set(sx, sy, sz);
    flange.castShadow = true;
    group.add(flange);
  }

  // Access ladder on the west side
  const ladderParts = [];
  for (const z of [-0.22, 0.22]) {
    const rail = new THREE.BoxGeometry(0.055, 2.92, 0.06);
    rail.translate(-2.405, 1.48, z);
    ladderParts.push(rail);
  }
  for (let i = 0; i < 9; i++) {
    const rung = new THREE.CylinderGeometry(0.024, 0.024, 0.47, 7);
    rung.rotateX(Math.PI / 2);
    rung.translate(-2.405, 0.28 + i * 0.32, 0);
    ladderParts.push(rung);
  }
  const ladder = new THREE.Mesh(mergeGeometries(ladderParts, false), ctx.mats.furnaceRib);
  ladder.castShadow = true;
  group.add(ladder);

  // Volumetric-ish bloom halos
  const glowWide = makeGlowSprite(ctx.textures.glow, 0xff7224, 5.6, 0.4);
  glowWide.position.set(0, 3.08, 0);
  group.add(glowWide);
  const glowCore = makeGlowSprite(ctx.textures.glow, 0xffc364, 2.5, 0.56);
  glowCore.position.set(0, 3.02, 0);
  group.add(glowCore);

  const light = new THREE.PointLight(0xff772c, 150, 29, 2);
  light.position.set(0, 3.65, 0);
  group.add(light);

  // Rising sparks
  const count = 72;
  const rng = mulberry32(5177);
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sparks = [];
  for (let i = 0; i < count; i++) {
    sparks.push({
      angle: rng() * Math.PI * 2,
      radius: 0.18 + rng() * 1.15,
      y: 2.86 + rng() * 4.2,
      speed: 0.55 + rng() * 1.55,
      swirl: (rng() - 0.5) * 1.15,
      size: rng(),
    });
  }
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  sparkGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const sparkMat = new THREE.PointsMaterial({
    map: ctx.textures.spark,
    size: 0.145,
    vertexColors: true,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
    toneMapped: false,
    fog: false,
  });
  const sparkPoints = new THREE.Points(sparkGeo, sparkMat);
  sparkPoints.frustumCulled = false;
  group.add(sparkPoints);

  ctx.scene.add(group);
  addCollider(ctx.colliders, -2.45, 2.45, 0, 3.08, -2.45, 2.45, 'metal', 'furnace');

  function update(time, dt) {
    const flicker = 0.9 + 0.07 * Math.sin(time * 8.6) + 0.035 * Math.sin(time * 21.3 + 1.2);
    light.intensity = 150 * flicker;
    glowWide.material.opacity = 0.36 + 0.06 * Math.sin(time * 6.7 + 0.4);
    glowCore.material.opacity = 0.5 + 0.08 * Math.sin(time * 9.2);
    molten.rotation.z += dt * 0.025;

    for (let i = 0; i < count; i++) {
      const p = sparks[i];
      p.y += p.speed * dt;
      p.angle += p.swirl * dt;
      if (p.y > 7.4) {
        p.y = 2.86 + rng() * 0.25;
        p.radius = 0.15 + rng() * 1.05;
        p.angle = rng() * Math.PI * 2;
        p.speed = 0.55 + rng() * 1.55;
        p.swirl = (rng() - 0.5) * 1.15;
      }
      const spread = p.radius * (1 + (p.y - 2.86) * 0.1);
      const wobble = Math.sin(p.y * 2.2 + p.angle) * 0.12;
      positions[i * 3] = Math.cos(p.angle) * spread + wobble;
      positions[i * 3 + 1] = p.y;
      positions[i * 3 + 2] = Math.sin(p.angle) * spread + wobble;
      const life = Math.max(0, 1 - (p.y - 2.86) / 4.6);
      const heat = 0.35 + 0.65 * life;
      colors[i * 3] = 1.0 * heat;
      colors[i * 3 + 1] = (0.42 + 0.32 * life) * heat;
      colors[i * 3 + 2] = 0.12 * heat;
    }
    sparkGeo.attributes.position.needsUpdate = true;
    sparkGeo.attributes.color.needsUpdate = true;
  }

  return { group, light, update };
}
