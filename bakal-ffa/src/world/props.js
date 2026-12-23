import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { addCollider } from './common.js';

const CONTAINER_L = 6.06;
const CONTAINER_W = 2.44;
const CONTAINER_H = 2.59;

/** Returns a transformed BoxGeometry so several pieces can be merged into one draw call. */
function boxPart(w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(1, 1, 1)
  );
  geo.applyMatrix4(matrix);
  return geo;
}

function merge(parts) {
  const geo = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return geo;
}

/* ----------------------------- Shipping containers ----------------------------- */

export function createContainerUnit(mats, colorKey) {
  const L = CONTAINER_L;
  const W = CONTAINER_W;
  const H = CONTAINER_H;
  const unit = new THREE.Group();

  const bodyMat = mats.containerBody[colorKey];
  const frameMat = mats.containerFrame[colorKey];
  const ribMat = mats.containerRib[colorKey];

  // Main shell
  const body = new THREE.Mesh(new THREE.BoxGeometry(L, H, W), bodyMat);
  body.position.y = H / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  unit.add(body);

  // Rails, corner posts, roof beams and door hardware in one merged steel mesh
  const frameParts = [];
  for (const y of [0.065, H - 0.065]) {
    for (const z of [-W / 2 - 0.015, W / 2 + 0.015]) {
      frameParts.push(boxPart(L + 0.06, 0.13, 0.1, 0, y, z));
    }
    for (const x of [-L / 2 - 0.015, L / 2 + 0.015]) {
      frameParts.push(boxPart(0.1, 0.13, W + 0.05, x, y, 0));
    }
  }
  for (const x of [-L / 2 + 0.025, L / 2 - 0.025]) {
    for (const z of [-W / 2 + 0.025, W / 2 - 0.025]) {
      frameParts.push(boxPart(0.17, H, 0.17, x, H / 2, z));
    }
  }
  for (const z of [-0.82, 0.82]) {
    frameParts.push(boxPart(L - 0.22, 0.035, 0.075, 0, H + 0.017, z));
  }
  // Door leaves on the +X end
  for (const z of [-W / 4 + 0.01, W / 4 - 0.01]) {
    frameParts.push(boxPart(0.04, H - 0.3, W / 2 - 0.16, L / 2 + 0.022, H / 2, z));
  }
  // Door lock handles
  for (const z of [-0.94, -0.38, 0.38, 0.94]) {
    frameParts.push(boxPart(0.05, 0.055, 0.27, L / 2 + 0.074, 0.88, z + 0.11));
    frameParts.push(boxPart(0.06, 0.13, 0.075, L / 2 + 0.076, 0.88, z));
  }
  const frame = new THREE.Mesh(merge(frameParts), frameMat);
  frame.castShadow = true;
  frame.receiveShadow = true;
  unit.add(frame);

  // Lock rods (bright metal catches the light)
  const rodParts = [];
  for (const z of [-0.94, -0.38, 0.38, 0.94]) {
    rodParts.push(boxPart(0.038, H - 0.2, 0.038, L / 2 + 0.062, H / 2, z));
  }
  const rods = new THREE.Mesh(merge(rodParts), mats.steelBright);
  rods.castShadow = false;
  unit.add(rods);

  // Corrugation ribs along both long sides
  const ribGeo = new THREE.BoxGeometry(0.108, H - 0.35, 0.07);
  const ribCount = 18;
  const ribs = new THREE.InstancedMesh(ribGeo, ribMat, ribCount * 2);
  const dummy = new THREE.Object3D();
  let idx = 0;
  for (const side of [-1, 1]) {
    for (let i = 0; i < ribCount; i++) {
      dummy.position.set(-L / 2 + 0.42 + (i * (L - 0.84)) / (ribCount - 1), H / 2, side * (W / 2 + 0.018));
      dummy.updateMatrix();
      ribs.setMatrixAt(idx++, dummy.matrix);
    }
  }
  ribs.instanceMatrix.needsUpdate = true;
  ribs.castShadow = true;
  ribs.receiveShadow = true;
  unit.add(ribs);

  return unit;
}

export function addContainer(ctx, x, z, rot, colorKey, stack = 1, topColor = null) {
  const group = new THREE.Group();
  group.position.set(x, 0.035, z);
  group.rotation.y = rot;
  for (let s = 0; s < stack; s++) {
    const unit = createContainerUnit(ctx.mats, s === 0 ? colorKey : topColor || colorKey);
    unit.position.y = s * (CONTAINER_H + 0.055);
    group.add(unit);
  }
  ctx.scene.add(group);

  const swapped = Math.abs(Math.sin(rot)) > 0.5;
  const hx = (swapped ? CONTAINER_W / 2 : CONTAINER_L / 2) + 0.08;
  const hz = (swapped ? CONTAINER_L / 2 : CONTAINER_W / 2) + 0.08;
  const maxY = stack * (CONTAINER_H + 0.055) - 0.015;
  addCollider(ctx.colliders, x - hx, x + hx, 0, maxY, z - hz, z + hz, 'metal', 'container');
  return group;
}

/* ----------------------------- Wooden crates ----------------------------- */

export function addCrate(ctx, x, z, size, rotY = 0, baseY = 0) {
  const group = new THREE.Group();
  group.position.set(x, baseY, z);
  group.rotation.y = rotY;

  const inner = size * 0.92;
  const main = new THREE.Mesh(new THREE.BoxGeometry(inner, inner, inner), ctx.mats.wood);
  main.position.y = size / 2;
  main.castShadow = true;
  main.receiveShadow = true;
  group.add(main);

  const t = size * 0.1;
  const p = size / 2 - t / 2;
  const parts = [];
  // Corner posts
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push(boxPart(t, size, t, sx * p, size / 2, sz * p));
    }
  }
  // Horizontal rails on all four sides
  const railW = size - t * 1.85;
  const railT = size * 0.085;
  const outer = size / 2 - size * 0.026;
  for (const y of [size * 0.11, size * 0.89]) {
    for (const sz of [-1, 1]) {
      parts.push(boxPart(size - t * 0.55, railT, size * 0.07, 0, y, sz * outer));
    }
    for (const sx of [-1, 1]) {
      parts.push(boxPart(size * 0.07, railT, size - t * 0.55, sx * outer, y, 0));
    }
  }
  // Diagonal braces on front and back
  for (const sz of [-1, 1]) {
    const len = Math.hypot(railW, railW) * 0.92;
    parts.push(boxPart(len, size * 0.075, size * 0.065, 0, size / 2, sz * (outer + 0.004), 0, 0, sz * 0.72));
  }
  const slats = new THREE.Mesh(merge(parts), ctx.mats.woodSlat);
  slats.castShadow = true;
  slats.receiveShadow = true;
  group.add(slats);

  // Dark steel strapping
  const straps = new THREE.Mesh(
    merge([
      boxPart(size * 0.985, size * 0.034, size * 0.985, 0, size * 0.3, 0),
      boxPart(size * 0.985, size * 0.034, size * 0.985, 0, size * 0.72, 0),
    ]),
    ctx.mats.steelDark
  );
  straps.castShadow = false;
  group.add(straps);

  ctx.scene.add(group);

  const c = Math.abs(Math.cos(rotY));
  const s = Math.abs(Math.sin(rotY));
  const hx = (size / 2) * (c + s) + 0.035;
  addCollider(ctx.colliders, x - hx, x + hx, baseY, baseY + size, z - hx, z + hx, 'wood', 'crate');
  return group;
}

export function addCrateStack(ctx, x, z, sizes, rotY = 0, baseY = 0) {
  let y = baseY;
  for (let i = 0; i < sizes.length; i++) {
    const size = sizes[i];
    addCrate(ctx, x, z, size, rotY + (i % 2 ? 0.06 : -0.035), y);
    y += size;
  }
}

/* ----------------------------- Concrete jersey barriers ----------------------------- */

export function addBarrier(ctx, x, z, longX = true) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = longX ? Math.PI / 2 : 0;

  const shape = new THREE.Shape();
  shape.moveTo(-0.36, 0);
  shape.lineTo(0.36, 0);
  shape.lineTo(0.36, 0.12);
  shape.lineTo(0.19, 0.36);
  shape.lineTo(0.115, 0.98);
  shape.lineTo(-0.115, 0.98);
  shape.lineTo(-0.19, 0.36);
  shape.lineTo(-0.36, 0.12);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 2.3,
    bevelEnabled: true,
    bevelSegments: 1,
    steps: 1,
    bevelSize: 0.018,
    bevelThickness: 0.018,
    curveSegments: 2,
  });
  geo.translate(0, 0, -1.15);
  const concrete = new THREE.Mesh(geo, ctx.mats.concrete);
  concrete.castShadow = true;
  concrete.receiveShadow = true;
  group.add(concrete);

  // Painted steel-yellow cap with a worn hazard strip
  const cap = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.06, 2.34), ctx.mats.barrierCap);
  cap.position.y = 1.0;
  cap.castShadow = true;
  cap.receiveShadow = true;
  group.add(cap);

  const strip = new THREE.Mesh(new THREE.PlaneGeometry(2.22, 0.205), ctx.mats.hazardStripe);
  strip.position.y = 1.034;
  strip.rotation.x = -Math.PI / 2;
  strip.rotation.z = Math.PI / 2;
  group.add(strip);

  // Lifting loops
  for (const lz of [-0.92, 0.92]) {
    const loop = new THREE.Mesh(new THREE.TorusGeometry(0.058, 0.017, 6, 12), ctx.mats.steelDark);
    loop.position.set(0, 1.055, lz);
    loop.rotation.y = Math.PI / 2;
    group.add(loop);
  }

  ctx.scene.add(group);

  const halfLong = 1.19;
  const halfShort = 0.385;
  const hx = longX ? halfLong : halfShort;
  const hz = longX ? halfShort : halfLong;
  addCollider(ctx.colliders, x - hx, x + hx, 0, 1.055, z - hz, z + hz, 'concrete', 'barrier');
  return group;
}
