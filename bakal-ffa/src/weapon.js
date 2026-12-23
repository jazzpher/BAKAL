import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeRigidMeshes } from './bake.js';

/* ---------------------------------------------------------------------------
   KALASAG-47 — an original, fully procedural AKM-inspired 7.62 rifle.
   Barrel points down -Z. Units are metres. Every part is built from primitives
   so the whole weapon ships inside the single HTML file.
   --------------------------------------------------------------------------- */

const MAT_CACHE = new WeakMap();
function matSet(textures) {
  const cached = MAT_CACHE.get(textures);
  if (cached) return cached;
  const steel = textures.steel;
  const M = {
    steel: new THREE.MeshStandardMaterial({ map: steel, bumpMap: steel, bumpScale: 0.004, color: 0x5a6068, metalness: 0.86, roughness: 0.36, envMapIntensity: 1.35 }),
    steelDark: new THREE.MeshStandardMaterial({ map: steel, color: 0x24292f, metalness: 0.8, roughness: 0.44, envMapIntensity: 1.05 }),
    steelBlack: new THREE.MeshStandardMaterial({ color: 0x101216, metalness: 0.72, roughness: 0.52, envMapIntensity: 0.85 }),
    steelWorn: new THREE.MeshStandardMaterial({ map: steel, color: 0xc0c6ce, metalness: 0.94, roughness: 0.22, envMapIntensity: 1.7 }),
    bore: new THREE.MeshStandardMaterial({ color: 0x050607, metalness: 0.4, roughness: 0.85 }),
    wood: new THREE.MeshStandardMaterial({ map: textures.rifleWood, bumpMap: textures.rifleWood, bumpScale: 0.005, color: 0xbfa894, metalness: 0.04, roughness: 0.62, envMapIntensity: 0.5 }),
    woodEdge: new THREE.MeshStandardMaterial({ map: textures.rifleWood, color: 0x6b4433, roughness: 0.68, metalness: 0.02, envMapIntensity: 0.45 }),
    grip: new THREE.MeshStandardMaterial({ map: textures.rifleWood, color: 0x513024, roughness: 0.7, metalness: 0.03, envMapIntensity: 0.45 }),
    glove: new THREE.MeshStandardMaterial({ color: 0x242824, roughness: 0.82, metalness: 0.03 }),
    glovePad: new THREE.MeshStandardMaterial({ color: 0x343a33, roughness: 0.68, metalness: 0.08 }),
    sleeve: new THREE.MeshStandardMaterial({ color: 0x3b4034, roughness: 0.93, metalness: 0.0 }),
    sleeveDark: new THREE.MeshStandardMaterial({ color: 0x1d201c, roughness: 0.88, metalness: 0.02 }),
    brass: new THREE.MeshStandardMaterial({ color: 0xc79a46, metalness: 0.9, roughness: 0.3, envMapIntensity: 1.5 }),
    paint: new THREE.MeshStandardMaterial({ color: 0xe8d8bd, roughness: 0.72, metalness: 0.12 }),
  };
  MAT_CACHE.set(textures, M);
  return M;
}

function mesh(geo, mat, parent, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = false;
  m.receiveShadow = false;
  parent.add(m);
  return m;
}

function rb(w, h, d, r, mat, parent, x = 0, y = 0, z = 0, seg = 2) {
  const radius = Math.min(r, Math.min(w, h, d) * 0.48);
  return mesh(new RoundedBoxGeometry(w, h, d, seg, radius), mat, parent, x, y, z);
}

function cylZ(radius, length, mat, parent, x, y, z, seg = 18, radius2 = radius) {
  const g = new THREE.CylinderGeometry(radius2, radius, length, seg, 1, false);
  g.rotateX(Math.PI / 2);
  return mesh(g, mat, parent, x, y, z);
}

function pinX(radius, length, mat, parent, x, y, z, seg = 12) {
  const g = new THREE.CylinderGeometry(radius, radius, length, seg, 1, false);
  g.rotateZ(Math.PI / 2);
  return mesh(g, mat, parent, x, y, z);
}

/** Side silhouette extruded along X. Points are [z, y] pairs. */
function profile(points, thickness, mat, parent, bevel = 0.003, xOffset = 0) {
  const shape = new THREE.Shape();
  points.forEach(([z, y], i) => (i === 0 ? shape.moveTo(z, y) : shape.lineTo(z, y)));
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness - bevel * 2,
    bevelEnabled: true,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 2,
    curveSegments: 8,
  });
  geo.translate(0, 0, -(thickness - bevel * 2) / 2);
  geo.rotateY(-Math.PI / 2);
  const m = mesh(geo, mat, parent, xOffset, 0, 0);
  return m;
}

function tube(points, radius, mat, parent, seg = 8) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const m = mesh(new THREE.TubeGeometry(curve, Math.max(12, points.length * 4), radius, seg, false), mat, parent);
  return m;
}

function buildMagazine(M) {
  const mag = new THREE.Group();
  const shell = profile(
    [
      [-0.034, -0.036],
      [0.046, -0.036],
      [0.046, -0.068],
      [0.02, -0.118],
      [-0.01, -0.172],
      [-0.05, -0.215],
      [-0.1, -0.25],
      [-0.155, -0.258],
      [-0.19, -0.236],
      [-0.148, -0.2],
      [-0.09, -0.152],
      [-0.046, -0.092],
      [-0.028, -0.058],
    ],
    0.03,
    M.steel,
    mag,
    0.003
  );
  // Reinforcing ribs flowing down both flanks
  for (const side of [-1, 1]) {
    for (const off of [-0.009, 0.004, 0.016]) {
      tube(
        [
          [side * 0.0175, -0.048, -0.008 + off],
          [side * 0.0175, -0.075, 0.002 + off],
          [side * 0.0175, -0.115, -0.006 + off],
          [side * 0.0175, -0.16, -0.04 + off],
          [side * 0.0175, -0.2, -0.088 + off],
          [side * 0.0175, -0.238, -0.142 + off],
        ],
        0.0028,
        M.steelDark,
        mag,
        6
      );
    }
  }
  const plate = rb(0.038, 0.014, 0.085, 0.005, M.steelDark, mag, 0, -0.262, -0.158);
  plate.rotation.x = -0.26;
  // Top cartridge glimpse
  const round = cylZ(0.0058, 0.044, M.brass, mag, 0, -0.028, 0.004, 10);
  round.rotation.y = 0.08;
  mag.userData.shell = shell;
  return mag;
}

function buildHands(rifle, M) {
  const hands = new THREE.Group();
  rifle.add(hands);

  const capsule = (r, len, mat, parent, pos, rot) => {
    const m = mesh(new THREE.CapsuleGeometry(r, len, 4, 8), mat, parent);
    m.position.set(...pos);
    m.rotation.set(...rot);
    return m;
  };

  /* Right hand wrapped around the pistol grip */
  const right = new THREE.Group();
  right.position.set(0.004, -0.112, 0.108);
  right.rotation.x = -0.23;
  hands.add(right);
  rb(0.062, 0.095, 0.058, 0.02, M.glove, right, 0.012, -0.018, 0.018, 3);
  // Palm back and knuckle guard
  rb(0.056, 0.04, 0.02, 0.009, M.glovePad, right, 0.02, -0.01, 0.05, 2);
  // Four fingers wrapping around the front of the grip
  for (let i = 0; i < 4; i++) {
    const y = -0.05 + i * 0.025;
    const f = capsule(0.0115, 0.044, M.glove, right, [-0.018, y, -0.004 + i * 0.002], [0, 0.06, 0.3]);
    f.scale.set(0.9, 1, 1.05);
    const tip = capsule(0.011, 0.02, M.glovePad, right, [-0.042, y + 0.004, 0.002], [0, 0, -0.25]);
    tip.scale.set(0.95, 1, 1);
  }
  // Thumb over the rear of the grip
  capsule(0.013, 0.048, M.glove, right, [-0.014, 0.044, 0.034], [0.55, 0.15, 0.72]);
  // Wrist + forearm sleeve heading toward the bottom-right of the screen
  const cuffR = capsule(0.039, 0.1, M.sleeveDark, right, [0.058, -0.075, 0.13], [1.02, -0.15, -0.5]);
  const sleeveR = capsule(0.047, 0.26, M.sleeve, right, [0.1, -0.15, 0.29], [1.06, -0.2, -0.5]);
  sleeveR.scale.set(0.95, 1, 0.86);
  const strapR = capsule(0.041, 0.03, M.sleeveDark, right, [0.068, -0.09, 0.155], [1.04, -0.15, -0.5]);
  strapR.scale.set(1.02, 1, 0.9);
  cuffR.renderOrder = 1;

  /* Left hand cupping the lower handguard */
  const left = new THREE.Group();
  left.position.set(-0.006, -0.064, -0.222);
  left.rotation.set(0.08, 0.06, -0.16);
  hands.add(left);
  rb(0.076, 0.052, 0.092, 0.02, M.glove, left, 0, -0.012, 0, 3);
  rb(0.052, 0.018, 0.07, 0.008, M.glovePad, left, 0, -0.036, 0.002, 2);
  // Fingers curling up the far (left) side of the handguard
  for (let i = 0; i < 4; i++) {
    const z = -0.036 + i * 0.024;
    const f = capsule(0.0118, 0.052, M.glove, left, [0.034, 0.016 - i * 0.003, z], [0.15, 0, -0.72]);
    f.scale.set(0.92, 1, 1.03);
    const tip = capsule(0.0108, 0.018, M.glovePad, left, [0.061, 0.032 - i * 0.004, z], [0.1, 0, -0.18]);
  }
  // Thumb lying along the near side
  capsule(0.013, 0.056, M.glove, left, [-0.03, 0.022, 0.018], [0.25, -0.15, -1.0]);
  // Left sleeve sweeps down-left and back
  capsule(0.036, 0.09, M.sleeveDark, left, [-0.052, -0.05, 0.085], [1.08, 0.32, 0.7]);
  const sleeveL = capsule(0.045, 0.26, M.sleeve, left, [-0.115, -0.125, 0.235], [1.1, 0.38, 0.72]);
  sleeveL.scale.set(0.95, 1, 0.86);
  const strapL = capsule(0.039, 0.03, M.sleeveDark, left, [-0.061, -0.062, 0.108], [1.08, 0.32, 0.7]);
  strapL.scale.set(1.03, 1, 0.9);

  hands.traverse((o) => {
    if (o.isMesh) {
      o.frustumCulled = false;
      o.castShadow = false;
      o.receiveShadow = false;
    }
  });
  return hands;
}

export function buildRifle(textures, { hands = false } = {}) {
  const M = matSet(textures);
  const rifle = new THREE.Group();
  rifle.name = 'KALASAG-47';

  /* Receiver group */
  rb(0.05, 0.072, 0.29, 0.006, M.steelDark, rifle, 0, -0.002, 0.025);
  rb(0.054, 0.016, 0.3, 0.005, M.steel, rifle, 0, 0.024, 0.025); // upper rail lip
  rb(0.054, 0.02, 0.065, 0.005, M.steel, rifle, 0, 0.003, -0.135); // front trunnion
  rb(0.052, 0.062, 0.044, 0.006, M.steel, rifle, 0, 0.0, 0.165); // rear trunnion
  rb(0.056, 0.012, 0.045, 0.004, M.steelWorn, rifle, 0, 0.03, 0.158); // rear locking lug
  // Stamped magazine well lips
  rb(0.054, 0.018, 0.1, 0.004, M.steel, rifle, 0, -0.039, 0.0);
  rb(0.058, 0.007, 0.07, 0.002, M.steelWorn, rifle, 0, -0.05, -0.004);

  /* Ribbed dust cover */
  const cover = rb(0.054, 0.054, 0.276, 0.024, M.steel, rifle, 0, 0.05, 0.033, 4);
  cover.scale.set(1, 0.88, 1);
  for (let i = 0; i < 8; i++) {
    const rib = rb(0.056, 0.0075, 0.012, 0.0032, M.steelDark, rifle, 0, 0.0745, -0.072 + i * 0.03);
    rib.scale.set(1, 1, 1);
  }
  rb(0.032, 0.009, 0.018, 0.004, M.steelWorn, rifle, 0, 0.078, 0.155); // cover latch

  /* Rivets and pins on both flanks */
  const rivetDefs = [
    [-0.146, -0.01], [-0.122, 0.014], [-0.122, -0.022], [-0.03, -0.022], [0.016, -0.022],
    [0.088, -0.022], [0.142, -0.022], [0.142, 0.016], [-0.012, 0.02], [0.105, 0.012],
  ];
  for (const side of [-1, 1]) {
    for (const [z, y] of rivetDefs) pinX(0.0042, 0.004, M.steelWorn, rifle, side * 0.0262, y, z, 8);
    // Long stamped reinforcement rib
    rb(0.003, 0.011, 0.16, 0.0012, M.steel, rifle, side * 0.0262, -0.008, -0.02);
  }
  // Selector lever on the right side (long stamped arm with finger tab)
  const selector = new THREE.Group();
  selector.position.set(0.0285, -0.005, 0.045);
  rifle.add(selector);
  rb(0.004, 0.018, 0.13, 0.002, M.steelWorn, selector, 0, 0, 0.022);
  const selTab = rb(0.004, 0.015, 0.032, 0.002, M.steelWorn, selector, 0.003, -0.011, 0.083);
  selTab.rotation.x = 0.65;
  pinX(0.009, 0.007, M.steelDark, rifle, 0.0295, -0.005, 0.045, 14);

  /* Bolt carrier + charging handle (animated on reload) */
  const bolt = new THREE.Group();
  bolt.position.set(0, 0.038, -0.055);
  rifle.add(bolt);
  rb(0.008, 0.014, 0.095, 0.003, M.steelWorn, bolt, 0.029, 0, 0.03);
  pinX(0.0095, 0.036, M.steelWorn, bolt, 0.045, 0, -0.018, 12);
  const knob = mesh(new THREE.SphereGeometry(0.0125, 12, 8), M.steelWorn, bolt, 0.064, 0, -0.018);
  knob.scale.set(0.85, 1, 1.25);

  /* Trigger group */
  const guardPts = [
    [0.088, -0.038], [0.09, -0.085], [0.068, -0.105], [0.002, -0.105], [-0.012, -0.078], [-0.008, -0.036],
  ];
  tube(guardPts, 0.0042, M.steelDark, rifle, 7);
  const trigger = rb(0.007, 0.036, 0.011, 0.003, M.steelWorn, rifle, 0, -0.06, 0.045);
  trigger.rotation.x = -0.26;
  rb(0.012, 0.018, 0.032, 0.004, M.steelDark, rifle, 0, -0.039, 0.094);

  /* Stock */
  const stock = profile(
    [
      [0.155, 0.036], [0.19, 0.028], [0.475, -0.052], [0.49, -0.076],
      [0.492, -0.148], [0.47, -0.166], [0.315, -0.092], [0.205, -0.064], [0.155, -0.052],
    ],
    0.041,
    M.wood,
    rifle,
    0.007
  );
  // Steel butt plate, slightly rounded
  rb(0.044, 0.103, 0.022, 0.006, M.steelDark, rifle, 0, -0.112, 0.492).rotation.x = -0.15;
  rb(0.048, 0.03, 0.026, 0.006, M.steelWorn, rifle, 0, -0.072, 0.486).rotation.x = -0.15;
  pinX(0.006, 0.046, M.steel, rifle, 0, -0.02, 0.18, 10);
  // Sling swivel on the stock belly
  const swivel = mesh(new THREE.TorusGeometry(0.013, 0.0032, 6, 14), M.steelDark, rifle, 0, -0.112, 0.365);
  swivel.rotation.y = Math.PI / 2;
  // Butt stock cleaning-kit trap door
  rb(0.036, 0.036, 0.004, 0.01, M.steelDark, rifle, 0, -0.116, 0.505).rotation.x = -0.15;

  /* Pistol grip */
  profile(
    [[0.058, -0.03], [0.118, -0.03], [0.168, -0.154], [0.116, -0.19], [0.076, -0.166]],
    0.042,
    M.grip,
    rifle,
    0.007
  );
  pinX(0.006, 0.047, M.steelDark, rifle, 0, -0.15, 0.125, 10);
  rb(0.044, 0.012, 0.058, 0.004, M.steelDark, rifle, 0, -0.186, 0.128).rotation.x = 0.38;

  /* Handguards, gas tube and barrel */
  const lowerWood = profile(
    [
      [-0.108, 0.006], [-0.128, 0.017], [-0.3, 0.015], [-0.324, 0.0],
      [-0.318, -0.042], [-0.294, -0.06], [-0.132, -0.058], [-0.108, -0.042],
    ],
    0.052,
    M.wood,
    rifle,
    0.008
  );
  profile(
    [
      [-0.122, 0.052], [-0.142, 0.092], [-0.178, 0.101], [-0.262, 0.096], [-0.298, 0.075], [-0.3, 0.052],
    ],
    0.04,
    M.wood,
    rifle,
    0.008
  );
  // Steel ferrules around the handguards
  rb(0.06, 0.018, 0.02, 0.005, M.steelDark, rifle, 0, -0.016, -0.114);
  rb(0.056, 0.016, 0.022, 0.005, M.steelDark, rifle, 0, -0.02, -0.322);
  rb(0.045, 0.015, 0.022, 0.005, M.steelDark, rifle, 0, 0.07, -0.298);
  // Palm swell grooves (thin dark lines across the wood)
  for (let i = 0; i < 3; i++) rb(0.055, 0.005, 0.014, 0.002, M.woodEdge, rifle, 0, -0.045, -0.16 - i * 0.048);

  // Gas tube above the barrel
  cylZ(0.0145, 0.25, M.steel, rifle, 0, 0.056, -0.275, 16);
  rb(0.044, 0.044, 0.045, 0.008, M.steelDark, rifle, 0, 0.048, -0.413); // gas block
  cylZ(0.011, 0.056, M.steel, rifle, 0, 0.05, -0.405, 14);
  // Barrel
  cylZ(0.0125, 0.465, M.steelDark, rifle, 0, 0.03, -0.348, 18, 0.014);
  cylZ(0.0102, 0.075, M.steel, rifle, 0, 0.03, -0.586, 16);
  // Muzzle brake with expansion chamber and ports
  const brake = new THREE.Group();
  brake.position.set(0, 0.03, -0.632);
  rifle.add(brake);
  cylZ(0.0185, 0.062, M.steelDark, brake, 0, 0, 0, 18);
  cylZ(0.0225, 0.014, M.steelWorn, brake, 0, 0, -0.026, 18);
  cylZ(0.0205, 0.011, M.steelWorn, brake, 0, 0, 0.016, 18);
  cylZ(0.0205, 0.01, M.steelWorn, brake, 0, 0, 0.031, 18);
  mesh(new THREE.CircleGeometry(0.0105, 16), M.bore, brake, 0, 0, -0.0336).rotation.y = Math.PI;
  for (let i = 0; i < 3; i++) {
    for (const side of [-1, 1]) rb(0.005, 0.014, 0.012, 0.003, M.bore, brake, side * 0.0175, 0, -0.013 + i * 0.017);
  }
  // Cleaning rod under the barrel
  cylZ(0.0034, 0.49, M.steelWorn, rifle, 0, 0.009, -0.33, 8);
  cylZ(0.0055, 0.022, M.steelDark, rifle, 0, 0.009, -0.588, 10);
  // Sling loop at the gas block
  const frontSwivel = mesh(new THREE.TorusGeometry(0.016, 0.0035, 6, 14), M.steelDark, rifle, -0.027, 0.038, -0.4);
  frontSwivel.rotation.y = Math.PI / 2;

  /* Rear sight: base, graduated leaf, protective notch ears */
  rb(0.05, 0.022, 0.085, 0.006, M.steelDark, rifle, 0, 0.088, -0.098);
  const leaf = rb(0.033, 0.008, 0.098, 0.003, M.steel, rifle, 0, 0.101, -0.13);
  leaf.rotation.x = 0.035;
  for (const side of [-1, 1]) {
    rb(0.007, 0.018, 0.034, 0.003, M.steelDark, rifle, side * 0.0128, 0.112, -0.148);
  }
  rb(0.05, 0.018, 0.018, 0.004, M.steelWorn, rifle, 0, 0.105, -0.174);
  // Elevation slider + tick notches
  rb(0.037, 0.009, 0.015, 0.003, M.steelWorn, rifle, 0, 0.108, -0.118);
  for (let i = 0; i < 5; i++) rb(0.035, 0.0025, 0.003, 0.0008, M.steelDark, rifle, 0, 0.1135, -0.16 + i * 0.012);

  /* Front sight with hooded ears and elevation drum */
  rb(0.038, 0.055, 0.034, 0.007, M.steelDark, rifle, 0, 0.054, -0.53);
  cylZ(0.018, 0.03, M.steelDark, rifle, 0, 0.03, -0.53, 14);
  pinX(0.014, 0.046, M.steelWorn, rifle, 0, 0.07, -0.55, 14);
  for (const side of [-1, 1]) {
    const ear = rb(0.007, 0.042, 0.03, 0.003, M.steelDark, rifle, side * 0.016, 0.092, -0.548);
    ear.rotation.z = side * -0.13;
  }
  rb(0.0032, 0.03, 0.007, 0.0012, M.steelWorn, rifle, 0, 0.094, -0.55);
  cylZ(0.0085, 0.052, M.steel, rifle, 0, 0.03, -0.505, 14);

  /* Bayonet lug and small inspection plate */
  rb(0.02, 0.022, 0.038, 0.004, M.steelDark, rifle, 0, 0.012, -0.505);
  rb(0.003, 0.018, 0.055, 0.0015, M.steelWorn, rifle, -0.0265, 0.006, 0.02);

  /* Magazine (animated as one assembly) */
  const magazine = buildMagazine(M);
  magazine.position.set(0, -0.035, 0);
  rifle.add(magazine);

  /* Optional first-person arms */
  let handsGroup = null;
  if (hands) handsGroup = buildHands(rifle, M);

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.03, -0.67);
  rifle.add(muzzle);
  const eject = new THREE.Object3D();
  eject.position.set(0.04, 0.046, -0.025);
  rifle.add(eject);

  // Collapse the ~120 static rifle pieces into one batch per material. Only the
  // moving assemblies (selector, bolt carrier, magazine, hands) stay separate.
  mergeRigidMeshes(selector);
  mergeRigidMeshes(bolt);
  mergeRigidMeshes(magazine);
  if (handsGroup) mergeRigidMeshes(handsGroup);
  const moving = new Set([selector, bolt, magazine]);
  if (handsGroup) moving.add(handsGroup);
  mergeRigidMeshes(rifle, moving);

  rifle.traverse((o) => {
    if (o.isMesh) {
      o.frustumCulled = false;
      o.castShadow = false;
      o.receiveShadow = false;
    }
  });

  rifle.userData = { M, magazine, bolt, selector, muzzle, eject, cover };
  return rifle;
}

/* ---------------------------------------------------------------------------
   First-person rig + menu showcase. Attaches both rifles to the camera.
   --------------------------------------------------------------------------- */

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);

export class WeaponRig {
  constructor(camera, textures) {
    this.camera = camera;
    this.root = new THREE.Group();
    camera.add(this.root);

    this.viewRifle = buildRifle(textures, { hands: true });
    this.showRifle = buildRifle(textures, { hands: false });
    this.root.add(this.viewRifle, this.showRifle);
    this.showRifle.visible = false;
    this.viewRifle.visible = false;

    this.ads = 0;
    this.sprint = 0;
    this.kick = 0;
    this.kickRot = 0;
    this.reloadActive = false;
    this.reloadT = 0;
    this.reloadDur = 2.35;
    this.boltBack = 0;
    this.lowered = 0;
    this.swayX = 0;
    this.swayY = 0;
    this.bobPhase = 0;
    this.bobAmp = 0;
    this.flash = 0;
    this.showcaseMode = false;
    this.time = 0;
    this.shots = 0;

    this.muzzleFlash = new THREE.PointLight(0xffb25a, 0, 7, 2);
    this.muzzleFlash.position.set(0.15, -0.05, -0.9);
    this.root.add(this.muzzleFlash);

    this._tmp = new THREE.Vector3();
    this._quat = new THREE.Quaternion();
  }

  setShowcase(on) {
    this.showcaseMode = on;
    this.showRifle.visible = on;
    this.viewRifle.visible = !on;
    // The muzzle light stays in the scene at intensity 0 so the number of
    // point lights never changes mid-match (which would recompile shaders).
    this.muzzleFlash.visible = true;
  }

  setVisible(v) {
    this.root.visible = v;
  }

  reset() {
    this.ads = 0;
    this.sprint = 0;
    this.kick = 0;
    this.kickRot = 0;
    this.reloadActive = false;
    this.reloadT = 0;
    this.boltBack = 0;
    this.lowered = 0;
    this.swayX = 0;
    this.swayY = 0;
    this.viewRifle.position.set(0.25, -0.205, -0.54);
    this.viewRifle.rotation.set(0.022, 0.036, -0.025);
    const d = this.viewRifle.userData;
    d.magazine.position.set(0, -0.035, 0);
    d.magazine.rotation.set(0, 0, 0);
    d.magazine.visible = true;
    d.bolt.position.z = -0.055;
  }

  onFire() {
    this.kick = Math.min(1.6, this.kick + 1);
    this.kickRot = Math.min(1.5, this.kickRot + 1);
    this.shots++;
    this.flash = 1;
    this.muzzleFlash.intensity = 26;
  }

  startReload(duration = 2.35) {
    this.reloadActive = true;
    this.reloadT = 0;
    this.reloadDur = duration;
  }

  cancelReload() {
    this.reloadActive = false;
    const d = this.viewRifle.userData;
    d.magazine.visible = true;
    d.magazine.position.set(0, -0.035, 0);
    d.magazine.rotation.set(0, 0, 0);
    d.bolt.position.z = -0.055;
    this.boltBack = 0;
  }

  addLook(dx, dy) {
    this.swayX = clamp(this.swayX + dx * 0.00022, -0.05, 0.05);
    this.swayY = clamp(this.swayY + dy * 0.00022, -0.04, 0.04);
  }

  addMoveBob(amount) {
    this.bobAmp = clamp(amount, 0, 1);
  }

  /** World position of the muzzle (after camera matrices are current). */
  getMuzzleWorld(target = new THREE.Vector3()) {
    this.viewRifle.updateWorldMatrix(true, false);
    return this.viewRifle.userData.muzzle.getWorldPosition(target);
  }

  getEjectWorld(target = new THREE.Vector3()) {
    this.viewRifle.updateWorldMatrix(true, false);
    return this.viewRifle.userData.eject.getWorldPosition(target);
  }

  get adsAmount() {
    return this.ads;
  }

  update(dt, { adsTarget = 0, sprinting = false, moving = false, speed = 0, grounded = true, crouching = false, alive = true } = {}) {
    this.time += dt;
    const d = this.viewRifle.userData;

    if (this.showcaseMode) {
      const t = this.time;
      this.showRifle.position.set(0.56 + Math.sin(t * 0.45) * 0.012, 0.035 + Math.sin(t * 0.7) * 0.014, -1.62);
      this.showRifle.rotation.set(0.15 + Math.sin(t * 0.52) * 0.012, 0.56 + Math.sin(t * 0.33) * 0.03, -0.075);
      this.showRifle.scale.setScalar(1.04);
      this.showRifle.updateMatrixWorld();
      return;
    }

    const k = 1 - Math.exp(-dt * 13);
    const adsGoal = alive ? adsTarget : 0;
    this.ads += (adsGoal - this.ads) * (1 - Math.exp(-dt * (adsGoal > this.ads ? 14 : 10)));
    this.sprint += ((sprinting ? 1 : 0) - this.sprint) * (1 - Math.exp(-dt * 9));
    this.lowered += ((alive ? 0 : 1) - this.lowered) * (1 - Math.exp(-dt * 8));

    // Recoil springs back quickly, with a little overshoot
    this.kick += (0 - this.kick) * (1 - Math.exp(-dt * 19));
    this.kickRot += (0 - this.kickRot) * (1 - Math.exp(-dt * 17));
    this.swayX += (0 - this.swayX) * (1 - Math.exp(-dt * 7.5));
    this.swayY += (0 - this.swayY) * (1 - Math.exp(-dt * 7.5));
    this.flash = Math.max(0, this.flash - dt * 16);
    this.muzzleFlash.intensity = this.flash * 26;

    const ads = smooth(clamp(this.ads, 0, 1));
    const sprint = smooth(clamp(this.sprint, 0, 1));

    // Idle breathing + walk bob
    const targetBob = moving && grounded ? clamp(speed / 5.5, 0.25, 1) * (1 - ads * 0.72) : 0;
    this.bobAmp += (targetBob - this.bobAmp) * (1 - Math.exp(-dt * 9));
    this.bobPhase += dt * (5.6 + speed * 1.15) * (sprinting ? 1.12 : 1);
    const bobX = Math.cos(this.bobPhase) * 0.0085 * this.bobAmp;
    const bobY = Math.abs(Math.sin(this.bobPhase)) * 0.0075 * this.bobAmp;
    const breath = Math.sin(this.time * 1.75) * 0.0028 * (1 - ads * 0.75);

    // Reload choreography
    let reloadPose = 0;
    let reloadTilt = 0;
    let magOffsetY = 0;
    let magOffsetZ = 0;
    let magTilt = 0;
    let magVisible = true;
    let boltPull = 0;
    if (this.reloadActive) {
      this.reloadT += dt;
      const p = clamp(this.reloadT / this.reloadDur, 0, 1);
      // Raise the rifle and roll it so the magazine well is visible
      reloadPose = smooth(clamp(p / 0.13, 0, 1)) * (1 - smooth(clamp((p - 0.86) / 0.14, 0, 1)));
      reloadTilt = Math.sin(clamp((p - 0.04) / 0.82, 0, 1) * Math.PI);

      // Old magazine drops out, new magazine slides in
      if (p < 0.09) {
        magOffsetY = 0;
      } else if (p < 0.26) {
        const q = smooth((p - 0.09) / 0.17);
        magOffsetY = -q * 0.34;
        magOffsetZ = q * 0.03;
        magTilt = q * 0.35;
        if (q > 0.72) magVisible = false;
      } else if (p < 0.4) {
        magVisible = false;
      } else if (p < 0.58) {
        const q = 1 - smooth((p - 0.4) / 0.18);
        magOffsetY = -q * 0.36;
        magOffsetZ = q * 0.02;
        magTilt = q * 0.22;
      } else {
        // Seated, with a small impact wobble
        const seat = clamp((p - 0.58) / 0.08, 0, 1);
        magOffsetY = Math.sin(seat * Math.PI) * 0.012;
      }
      // Rack the charging handle
      if (p > 0.66 && p < 0.82) {
        const q = clamp((p - 0.66) / 0.08, 0, 1);
        const r = clamp((p - 0.74) / 0.08, 0, 1);
        boltPull = q * (1 - r);
      }
      if (p >= 1) {
        this.reloadActive = false;
        this.boltBack = 0;
      }
    }
    d.magazine.visible = magVisible;
    d.magazine.position.set(0, -0.035 + magOffsetY, magOffsetZ);
    d.magazine.rotation.set(magTilt, 0, 0);
    d.bolt.position.z = -0.055 + boltPull * 0.085;
    d.bolt.position.x = boltPull * 0.003;
    // Selector flick to full-auto
    d.selector.rotation.x = 0.02 + Math.sin(this.time * 0.4) * 0.008;

    // Pose blending
    const hipPos = [0.25 + bobX, -0.205 + bobY + breath, -0.54];
    // Rear sight notch and front post both sit on the camera's centre ray:
    // eye → rear (y+0.112, z-0.148) → front (y+0.109, z-0.55).
    const adsPos = [0.0 + bobX * 0.25, -0.116 + bobY * 0.25 + breath * 0.25, -0.4];
    let px = lerp(hipPos[0], adsPos[0], ads);
    let py = lerp(hipPos[1], adsPos[1], ads);
    let pz = lerp(hipPos[2], adsPos[2], ads);

    let rx = lerp(0.022, 0.0, ads);
    let ry = lerp(0.036, 0.0, ads);
    let rz = lerp(-0.025, 0.0, ads);

    // Sprint: rifle sweeps down and across the body
    px = lerp(px, 0.15, sprint * 0.86);
    py = lerp(py, -0.255, sprint * 0.86);
    pz = lerp(pz, -0.42, sprint * 0.7);
    rx = lerp(rx, -0.26, sprint * 0.82);
    ry = lerp(ry, 0.58, sprint * 0.82);
    rz = lerp(rz, 0.23, sprint * 0.82);

    // Crouch settles the rifle just a hair
    if (crouching) py -= 0.006;

    // Reload pose: roll the rifle, dip it into view
    if (reloadPose > 0) {
      px += reloadPose * 0.035;
      py += reloadPose * 0.045;
      pz += reloadPose * 0.035;
      rx += reloadPose * 0.15;
      rz += reloadTilt * 0.42;
      ry += reloadTilt * 0.16;
    }

    // Look sway (reduced when aiming)
    const swayMul = 1 - ads * 0.62;
    ry += this.swayX * 1.1 * swayMul;
    rx += this.swayY * 1.0 * swayMul;
    rz += -this.swayX * 0.7 * swayMul;
    px += -this.swayX * 0.08 * swayMul;

    // Firing kick: push back + muzzle rise
    pz += this.kick * 0.034 * (1 - ads * 0.28);
    py += this.kick * 0.007;
    rx += this.kickRot * 0.045 * (1 - ads * 0.3);
    rz += this.kickRot * 0.014;
    ry += this.kickRot * 0.008;

    // Death lowers the rifle out of view
    py -= this.lowered * 0.36;
    rx -= this.lowered * 0.55;

    this.viewRifle.position.set(px, py, pz);
    this.viewRifle.rotation.set(rx, ry, rz);
    this.muzzleFlash.position.set(px, py + 0.04, pz - 0.5);
  }
}
