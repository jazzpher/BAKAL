import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeRigidMeshes } from './bake.js';
import { WEAPON_BY_ID } from './weapons-data.js';

/* ---------------------------------------------------------------------------
   KALASAG-47 — an original, fully procedural AKM-inspired 7.62 rifle.
   Barrel points down -Z. Units are metres. Every part is built from primitives
   so the whole weapon ships inside the single HTML file.
   --------------------------------------------------------------------------- */

const MAT_CACHE = new WeakMap();
const MAT_BASELINES = new WeakMap();
const FINISH_MAT_KEYS = ['steel', 'steelDark', 'steelWorn', 'wood', 'woodEdge', 'polymer', 'tanRail', 'sightTip'];

const FINISH_PRESETS = {
  factory: null,
  cobalt: {
    steel: { color: 0x4e6e94, metalness: 0.90, roughness: 0.26, envMapIntensity: 1.68 },
    steelDark: { color: 0x25374d, metalness: 0.88, roughness: 0.30, envMapIntensity: 1.42 },
    steelWorn: { color: 0x9ab8d8, metalness: 0.95, roughness: 0.18, envMapIntensity: 1.85 },
    tanRail: { color: 0x39516d, metalness: 0.84, roughness: 0.32, envMapIntensity: 1.40 },
    polymer: { color: 0x263240, metalness: 0.18, roughness: 0.58, envMapIntensity: 0.72 },
    wood: { color: 0x7b7874, metalness: 0.06, roughness: 0.46, envMapIntensity: 0.65 },
    woodEdge: { color: 0x3b3d42, metalness: 0.04, roughness: 0.54, envMapIntensity: 0.48 },
    sightTip: { color: 0xb8e6ff, emissive: 0x1a5f99, emissiveIntensity: 0.55 },
  },
  crimson: {
    steel: { color: 0x8e3328, metalness: 0.88, roughness: 0.28, envMapIntensity: 1.65 },
    steelDark: { color: 0x3a1c19, metalness: 0.84, roughness: 0.36, envMapIntensity: 1.32 },
    steelWorn: { color: 0xd98a52, metalness: 0.94, roughness: 0.20, envMapIntensity: 1.85 },
    tanRail: { color: 0x6b2c22, metalness: 0.82, roughness: 0.34, envMapIntensity: 1.40 },
    wood: { color: 0x45271d, metalness: 0.05, roughness: 0.48, envMapIntensity: 0.55 },
    woodEdge: { color: 0x26130e, metalness: 0.04, roughness: 0.56, envMapIntensity: 0.42 },
    polymer: { color: 0x2b1918, metalness: 0.16, roughness: 0.62, envMapIntensity: 0.60 },
    sightTip: { color: 0xffc88a, emissive: 0x8a3210, emissiveIntensity: 0.55 },
  },
  gold: {
    steel: { color: 0xdba93a, metalness: 0.94, roughness: 0.22, envMapIntensity: 1.85 },
    steelWorn: { color: 0xffdf7a, metalness: 0.97, roughness: 0.16, envMapIntensity: 2.0 },
    steelDark: { color: 0x3b311e, metalness: 0.88, roughness: 0.28, envMapIntensity: 1.55 },
    tanRail: { color: 0x9b7a2c, metalness: 0.92, roughness: 0.24, envMapIntensity: 1.75 },
    wood: { color: 0x5c361d, metalness: 0.06, roughness: 0.36, envMapIntensity: 0.78 },
    woodEdge: { color: 0x331b0d, metalness: 0.04, roughness: 0.46, envMapIntensity: 0.55 },
    polymer: { color: 0x231f18, metalness: 0.20, roughness: 0.55, envMapIntensity: 0.72 },
    sightTip: { color: 0xfff0b3, emissive: 0x8a6412, emissiveIntensity: 0.55 },
  },
  obsidian: {
    steel: { color: 0x1e232c, metalness: 0.95, roughness: 0.16, envMapIntensity: 2.0 },
    steelDark: { color: 0x0d1016, metalness: 0.93, roughness: 0.20, envMapIntensity: 1.85 },
    steelWorn: { color: 0x62738a, metalness: 0.97, roughness: 0.13, envMapIntensity: 2.15 },
    tanRail: { color: 0x171b23, metalness: 0.92, roughness: 0.20, envMapIntensity: 1.80 },
    wood: { color: 0x22242a, metalness: 0.12, roughness: 0.38, envMapIntensity: 0.85 },
    woodEdge: { color: 0x14161b, metalness: 0.10, roughness: 0.44, envMapIntensity: 0.65 },
    polymer: { color: 0x12151a, metalness: 0.24, roughness: 0.42, envMapIntensity: 0.92 },
    sightTip: { color: 0xffb266, emissive: 0xff6b1a, emissiveIntensity: 0.9, roughness: 0.28, metalness: 0.1 },
  },
};

function matSet(textures) {
  const cached = MAT_CACHE.get(textures);
  if (cached) return cached;
  const steel = textures.steel;
  const M = {
    steel: new THREE.MeshStandardMaterial({ map: steel, bumpMap: steel, bumpScale: 0.0045, color: 0x6b7480, metalness: 0.86, roughness: 0.32, envMapIntensity: 1.48 }),
    steelDark: new THREE.MeshStandardMaterial({ map: steel, bumpMap: steel, bumpScale: 0.003, color: 0x2e343d, metalness: 0.82, roughness: 0.4, envMapIntensity: 1.18 }),
    steelBlack: new THREE.MeshStandardMaterial({ color: 0x0f1216, metalness: 0.72, roughness: 0.52, envMapIntensity: 0.85 }),
    steelWorn: new THREE.MeshStandardMaterial({ map: steel, color: 0xc5ccd4, metalness: 0.95, roughness: 0.2, envMapIntensity: 1.75 }),
    bore: new THREE.MeshStandardMaterial({ color: 0x050607, metalness: 0.38, roughness: 0.88 }),
    wood: new THREE.MeshStandardMaterial({ map: textures.rifleWood, bumpMap: textures.rifleWood, bumpScale: 0.006, color: 0xd4b292, metalness: 0.04, roughness: 0.44, envMapIntensity: 0.62 }),
    woodEdge: new THREE.MeshStandardMaterial({ map: textures.rifleWood, color: 0x62311b, roughness: 0.56, metalness: 0.02, envMapIntensity: 0.45 }),
    grip: new THREE.MeshStandardMaterial({ map: textures.rifleGrip || textures.rifleWood, bumpMap: textures.rifleGrip || textures.rifleWood, bumpScale: 0.008, color: 0xa6614d, roughness: 0.56, metalness: 0.04, envMapIntensity: 0.52 }),
    glove: new THREE.MeshStandardMaterial({ color: 0x222622, roughness: 0.82, metalness: 0.03 }),
    glovePad: new THREE.MeshStandardMaterial({ color: 0x323832, roughness: 0.66, metalness: 0.08 }),
    sleeve: new THREE.MeshStandardMaterial({ color: 0x383e32, roughness: 0.93, metalness: 0.0 }),
    sleeveDark: new THREE.MeshStandardMaterial({ color: 0x1a1d19, roughness: 0.88, metalness: 0.02 }),
    brass: new THREE.MeshStandardMaterial({ color: 0xcda048, metalness: 0.92, roughness: 0.26, envMapIntensity: 1.55 }),
    copper: new THREE.MeshStandardMaterial({ color: 0xb8683a, metalness: 0.88, roughness: 0.3, envMapIntensity: 1.4 }),
    paint: new THREE.MeshStandardMaterial({ color: 0xeae0c8, roughness: 0.72, metalness: 0.08 }),
    sightTip: new THREE.MeshStandardMaterial({ color: 0xf4e3b8, emissive: 0x3b2a12, emissiveIntensity: 0.35, roughness: 0.4, metalness: 0.1 }),
    polymer: new THREE.MeshStandardMaterial({ color: 0x20242a, roughness: 0.68, metalness: 0.14, envMapIntensity: 0.55 }),
    polymerGrip: new THREE.MeshStandardMaterial({ map: textures.rifleGrip || textures.rifleWood, bumpMap: textures.rifleGrip || textures.rifleWood, bumpScale: 0.007, color: 0x2c3138, roughness: 0.72, metalness: 0.08, envMapIntensity: 0.45 }),
    tanRail: new THREE.MeshStandardMaterial({ map: steel, color: 0x454c54, roughness: 0.45, metalness: 0.76, envMapIntensity: 1.1 }),
    shellRed: new THREE.MeshStandardMaterial({ color: 0xa8231d, roughness: 0.42, metalness: 0.12, envMapIntensity: 0.55 }),
    holoDot: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.32, 0.18), toneMapped: false }),
    fiberSight: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.55, 2.2, 0.42), toneMapped: false }),
    scopeLens: new THREE.MeshStandardMaterial({ color: 0x101c28, roughness: 0.08, metalness: 0.92, envMapIntensity: 1.8 }),
  };
  const baseline = {};
  for (const key of FINISH_MAT_KEYS) {
    const mat = M[key];
    baseline[key] = {
      color: mat.color.clone(),
      metalness: mat.metalness,
      roughness: mat.roughness,
      emissive: mat.emissive.clone(),
      emissiveIntensity: mat.emissiveIntensity,
      envMapIntensity: mat.envMapIntensity,
    };
  }
  MAT_BASELINES.set(M, baseline);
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
  return mesh(geo, mat, parent, xOffset, 0, 0);
}

function tube(points, radius, mat, parent, seg = 8) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  return mesh(new THREE.TubeGeometry(curve, Math.max(12, points.length * 4), radius, seg, false), mat, parent);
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

  // Stamped front & rear spine ribs + locking lugs (AKM rock-and-lock tabs)
  tube(
    [
      [0, -0.046, -0.035],
      [0, -0.09, -0.05],
      [0, -0.152, -0.092],
      [0, -0.202, -0.151],
      [0, -0.238, -0.192],
    ],
    0.0055,
    M.steelDark,
    mag,
    6
  );
  tube(
    [
      [0, -0.046, 0.047],
      [0, -0.085, 0.037],
      [0, -0.135, 0.012],
      [0, -0.188, -0.026],
      [0, -0.232, -0.075],
      [0, -0.256, -0.132],
    ],
    0.0052,
    M.steelDark,
    mag,
    6
  );
  // Front locking lug & rear catch lug
  rb(0.018, 0.009, 0.012, 0.002, M.steelWorn, mag, 0, -0.045, -0.039);
  rb(0.016, 0.01, 0.014, 0.002, M.steelWorn, mag, 0, -0.048, 0.05);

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

  // Witness hole on the rear spine
  cylZ(0.0038, 0.004, M.bore, mag, 0, -0.228, -0.088, 8).rotation.x = 0.72;

  // Curved steel floorplate
  const plate = rb(0.038, 0.014, 0.088, 0.005, M.steelDark, mag, 0, -0.262, -0.158);
  plate.rotation.x = -0.26;
  rb(0.018, 0.004, 0.012, 0.001, M.steelWorn, mag, 0, -0.269, -0.152).rotation.x = -0.26;

  // Two staggered 7.62x39 cartridges peeking out of the feed lips
  for (const [ox, oy, oz] of [[-0.0045, -0.025, 0.005], [0.0045, -0.032, 0.002]]) {
    const caseM = cylZ(0.0055, 0.034, M.brass, mag, ox, oy, oz, 10);
    caseM.rotation.y = 0.05;
    const tip = cylZ(0.0042, 0.016, M.copper, mag, ox - 0.001, oy, oz - 0.024, 8, 0.0012);
    tip.rotation.y = 0.05;
  }

  mag.userData.shell = shell;
  return mag;
}

function buildHands(rifle, M, anchors = {}) {
  const capsule = (r, len, mat, parent, pos, rot) => {
    const m = mesh(new THREE.CapsuleGeometry(r, len, 4, 8), mat, parent);
    m.position.set(...pos);
    m.rotation.set(...rot);
    return m;
  };

  const UP = new THREE.Vector3(0, 1, 0);
  const limb = (r, a, b, mat, parent, scaleXZ = [1, 1]) => {
    const va = new THREE.Vector3(...a);
    const vb = new THREE.Vector3(...b);
    const dir = vb.clone().sub(va);
    const segLen = Math.max(0.01, dir.length() - r * 0.6);
    const m = mesh(new THREE.CapsuleGeometry(r, segLen, 4, 10), mat, parent);
    m.position.copy(va).add(vb).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(UP, dir.normalize());
    if (scaleXZ[0] !== 1 || scaleXZ[1] !== 1) m.scale.set(scaleXZ[0], 1, scaleXZ[1]);
    return m;
  };

  const rPos = anchors.rightPos || [0.004, -0.112, 0.108];
  const rRot = anchors.rightRot || [-0.23, 0, 0];
  const rElbow = anchors.rightElbow || [0.115, -0.175, 0.145];
  const lPos = anchors.leftPos || [-0.006, -0.064, -0.222];
  const lRot = anchors.leftRot || [0.08, 0.06, -0.16];
  const lElbow = anchors.leftElbow || [-0.175, -0.185, 0.345];

  /* Right hand wrapped around the pistol grip */
  const rightHand = new THREE.Group();
  rightHand.position.set(...rPos);
  rightHand.rotation.set(...rRot);
  rifle.add(rightHand);
  rb(0.062, 0.095, 0.058, 0.02, M.glove, rightHand, 0.012, -0.018, 0.018, 3);
  rb(0.056, 0.04, 0.02, 0.009, M.glovePad, rightHand, 0.02, -0.01, 0.05, 2);
  for (let i = 0; i < 4; i++) {
    const y = -0.05 + i * 0.025;
    const f = capsule(0.0115, 0.044, M.glove, rightHand, [-0.018, y, -0.004 + i * 0.002], [0, 0.06, 0.3]);
    f.scale.set(0.9, 1, 1.05);
    const tip = capsule(0.011, 0.02, M.glovePad, rightHand, [-0.042, y + 0.004, 0.002], [0, 0, -0.25]);
    tip.scale.set(0.95, 1, 1);
  }
  capsule(0.013, 0.048, M.glove, rightHand, [-0.014, 0.044, 0.034], [0.55, 0.15, 0.72]);
  const cuffR = limb(0.035, [0.014, -0.025, 0.028], [0.046, -0.072, 0.095], M.sleeveDark, rightHand);
  limb(0.038, [0.038, -0.06, 0.078], [0.052, -0.081, 0.108], M.sleeveDark, rightHand, [1.02, 0.94]);
  limb(0.042, [0.046, -0.072, 0.095], rElbow, M.sleeve, rightHand, [0.95, 0.9]);
  cuffR.renderOrder = 1;

  /* Left hand cupping the lower handguard / foregrip (articulated separately for reload/pump) */
  const leftHand = new THREE.Group();
  leftHand.position.set(...lPos);
  leftHand.rotation.set(...lRot);
  rifle.add(leftHand);
  rb(0.076, 0.052, 0.092, 0.02, M.glove, leftHand, 0, -0.012, 0, 3);
  rb(0.052, 0.018, 0.07, 0.008, M.glovePad, leftHand, 0, -0.036, 0.002, 2);
  for (let i = 0; i < 4; i++) {
    const z = -0.036 + i * 0.024;
    const f = capsule(0.0118, 0.052, M.glove, leftHand, [0.034, 0.016 - i * 0.003, z], [0.15, 0, -0.72]);
    f.scale.set(0.92, 1, 1.03);
    const tip = capsule(0.0108, 0.018, M.glovePad, leftHand, [0.061, 0.032 - i * 0.004, z], [0.1, 0, -0.18]);
    tip.scale.set(0.95, 1, 1);
  }
  capsule(0.013, 0.056, M.glove, leftHand, [-0.03, 0.022, 0.018], [0.25, -0.15, -1.0]);
  limb(0.033, [-0.008, -0.018, 0.022], [-0.046, -0.048, 0.098], M.sleeveDark, leftHand);
  limb(0.036, [-0.038, -0.042, 0.082], [-0.052, -0.054, 0.11], M.sleeveDark, leftHand, [1.02, 0.94]);
  limb(0.043, [-0.046, -0.048, 0.098], lElbow, M.sleeve, leftHand, [0.95, 0.9]);

  for (const h of [rightHand, leftHand]) {
    h.traverse((o) => {
      if (o.isMesh) {
        o.frustumCulled = false;
        o.castShadow = false;
        o.receiveShadow = false;
      }
    });
  }
  return {
    rightHand,
    leftHand,
    leftBasePos: leftHand.position.clone(),
    leftBaseRot: leftHand.rotation.clone(),
  };
}

export function buildRifle(textures, { hands = false } = {}) {
  const M = matSet(textures);
  const rifle = new THREE.Group();
  rifle.name = 'KALASAG-47';

  /* Receiver group */
  rb(0.05, 0.072, 0.29, 0.006, M.steelDark, rifle, 0, -0.002, 0.025);
  rb(0.054, 0.016, 0.3, 0.005, M.steel, rifle, 0, 0.024, 0.025); // upper rail lip
  rb(0.054, 0.022, 0.066, 0.005, M.steel, rifle, 0, 0.004, -0.135); // front trunnion
  rb(0.052, 0.062, 0.044, 0.006, M.steel, rifle, 0, 0.0, 0.165); // rear trunnion
  rb(0.056, 0.012, 0.045, 0.004, M.steelWorn, rifle, 0, 0.03, 0.158); // rear locking lug
  // Stamped magazine well lips & paddle release
  rb(0.054, 0.018, 0.1, 0.004, M.steel, rifle, 0, -0.039, 0.0);
  rb(0.058, 0.007, 0.07, 0.002, M.steelWorn, rifle, 0, -0.05, -0.004);
  rb(0.016, 0.022, 0.012, 0.003, M.steelWorn, rifle, 0, -0.053, 0.048).rotation.x = 0.28;

  /* Ribbed dust cover + rear recoil-spring guide detent button */
  const cover = rb(0.054, 0.054, 0.276, 0.024, M.steel, rifle, 0, 0.05, 0.033, 4);
  cover.scale.set(1, 0.88, 1);
  for (let i = 0; i < 8; i++) {
    rb(0.056, 0.0075, 0.012, 0.0032, M.steelDark, rifle, 0, 0.0745, -0.072 + i * 0.03);
  }
  rb(0.032, 0.009, 0.018, 0.004, M.steelWorn, rifle, 0, 0.078, 0.155); // cover collar
  // Iconic rear dust-cover guide detent button facing the shooter
  rb(0.019, 0.018, 0.022, 0.003, M.steelWorn, rifle, 0, 0.049, 0.174);
  rb(0.024, 0.024, 0.008, 0.002, M.steelBlack, rifle, 0, 0.049, 0.167);

  /* Recessed ejection port cutout on the right flank */
  rb(0.006, 0.026, 0.105, 0.002, M.bore, rifle, 0.0255, 0.038, -0.025);

  /* Rivets, oval magwell dimples, and Warsaw Pact dovetail optic rail */
  const rivetDefs = [
    [-0.146, -0.01], [-0.122, 0.014], [-0.122, -0.022], [-0.03, -0.022], [0.016, -0.022],
    [0.088, -0.022], [0.142, -0.022], [0.142, 0.016], [-0.012, 0.02], [0.105, 0.012],
  ];
  for (const side of [-1, 1]) {
    for (const [z, y] of rivetDefs) pinX(0.0042, 0.004, M.steelWorn, rifle, side * 0.0262, y, z, 8);
    // Long stamped reinforcement rib
    rb(0.003, 0.011, 0.16, 0.0012, M.steel, rifle, side * 0.0262, -0.008, -0.02);
    // Iconic oval AKM magwell dimple
    const dimple = cylZ(0.009, 0.004, M.steelBlack, rifle, side * 0.0252, -0.014, -0.002, 12);
    dimple.rotation.y = Math.PI / 2;
    dimple.scale.set(1.9, 0.72, 1);
  }
  // Left-side Warsaw Pact dovetail optic rail plate
  rb(0.0055, 0.024, 0.112, 0.0015, M.steelDark, rifle, -0.0285, 0.004, 0.045);
  rb(0.007, 0.005, 0.108, 0.0012, M.steelWorn, rifle, -0.0295, 0.014, 0.045);
  rb(0.007, 0.005, 0.108, 0.0012, M.steelWorn, rifle, -0.0295, -0.006, 0.045);
  for (const rz of [0.006, 0.045, 0.084]) {
    pinX(0.0038, 0.005, M.steelWorn, rifle, -0.032, 0.004, rz, 8);
  }

  // Selector stop notches & fire-mode ticks on right flank
  rb(0.0025, 0.0035, 0.014, 0.001, M.paint, rifle, 0.0262, 0.014, -0.032);
  rb(0.0025, 0.0035, 0.01, 0.001, M.paint, rifle, 0.0262, -0.002, -0.032);
  rb(0.0035, 0.005, 0.008, 0.001, M.steelWorn, rifle, 0.0265, 0.018, -0.016);
  rb(0.0035, 0.005, 0.008, 0.001, M.steelWorn, rifle, 0.0265, -0.01, -0.016);

  // Selector lever on the right side (animated crisply on mode toggle)
  const selector = new THREE.Group();
  selector.position.set(0.0285, -0.005, 0.045);
  rifle.add(selector);
  rb(0.004, 0.018, 0.13, 0.002, M.steelWorn, selector, 0, 0, 0.022);
  const selTab = rb(0.004, 0.015, 0.032, 0.002, M.steelWorn, selector, 0.003, -0.011, 0.083);
  selTab.rotation.x = 0.65;
  pinX(0.009, 0.007, M.steelDark, rifle, 0.0295, -0.005, 0.045, 14);
  selector.rotation.x = 0.04; // full-auto middle notch default

  /* Detailed reciprocating bolt carrier + hooked AKM charging handle */
  const bolt = new THREE.Group();
  bolt.position.set(0, 0.038, -0.055);
  rifle.add(bolt);
  rb(0.011, 0.017, 0.102, 0.003, M.steelWorn, bolt, 0.028, 0, 0.028);
  rb(0.008, 0.01, 0.048, 0.002, M.steel, bolt, 0.026, -0.006, 0.022);
  pinX(0.009, 0.03, M.steelWorn, bolt, 0.044, 0.002, -0.018, 12);
  const handle = rb(0.014, 0.019, 0.016, 0.005, M.steelWorn, bolt, 0.06, 0.008, -0.018);
  handle.rotation.z = -0.32;
  handle.rotation.x = 0.18;

  /* Trigger group (trigger is pivoted so firing squeezes it) */
  const guardPts = [
    [0, -0.04, 0.072],
    [0, -0.078, 0.068],
    [0, -0.088, 0.056],
    [0, -0.088, 0.046],
    [0, -0.068, 0.044],
    [0, -0.04, 0.046],
  ];
  tube(guardPts, 0.0042, M.steelDark, rifle, 7);
  const trigger = new THREE.Group();
  trigger.position.set(0, -0.038, 0.054);
  rifle.add(trigger);
  const trigBlade = rb(0.007, 0.034, 0.01, 0.003, M.steelWorn, trigger, 0, -0.019, 0.001);
  trigBlade.rotation.x = -0.24;
  rb(0.012, 0.018, 0.032, 0.004, M.steelDark, rifle, 0, -0.039, 0.094);

  /* Stock */
  profile(
    [
      [0.155, 0.036], [0.19, 0.028], [0.475, -0.052], [0.49, -0.076],
      [0.492, -0.148], [0.47, -0.166], [0.315, -0.092], [0.205, -0.064], [0.155, -0.052],
    ],
    0.041,
    M.wood,
    rifle,
    0.007
  );
  rb(0.044, 0.103, 0.022, 0.006, M.steelDark, rifle, 0, -0.112, 0.492).rotation.x = -0.15;
  rb(0.048, 0.03, 0.026, 0.006, M.steelWorn, rifle, 0, -0.072, 0.486).rotation.x = -0.15;
  pinX(0.006, 0.046, M.steel, rifle, 0, -0.02, 0.18, 10);
  const swivel = mesh(new THREE.TorusGeometry(0.013, 0.0032, 6, 14), M.steelDark, rifle, 0, -0.112, 0.365);
  swivel.rotation.y = Math.PI / 2;
  rb(0.036, 0.036, 0.004, 0.01, M.steelDark, rifle, 0, -0.116, 0.505).rotation.x = -0.15;

  /* Pistol grip (checkered Bakelite) */
  profile(
    [[0.058, -0.03], [0.118, -0.03], [0.168, -0.154], [0.116, -0.19], [0.076, -0.166]],
    0.042,
    M.grip,
    rifle,
    0.007
  );
  pinX(0.006, 0.047, M.steelDark, rifle, 0, -0.15, 0.125, 10);
  rb(0.044, 0.012, 0.058, 0.004, M.steelDark, rifle, 0, -0.186, 0.128).rotation.x = 0.38;

  /* Sculpted laminated handguards, vents, gas tube & barrel */
  profile(
    [
      [-0.108, 0.006], [-0.128, 0.017], [-0.3, 0.015], [-0.324, 0.0],
      [-0.318, -0.042], [-0.294, -0.056], [-0.132, -0.054], [-0.108, -0.042],
    ],
    0.044,
    M.wood,
    rifle,
    0.0035
  );
  // Contoured AKM palm swells on both sides of the lower handguard
  for (const side of [-1, 1]) {
    rb(0.0065, 0.024, 0.155, 0.003, M.wood, rifle, side * 0.0225, -0.022, -0.215);
    // Dark cooling vents exposing the gas tube between upper & lower handguards
    for (const vz of [-0.165, -0.205, -0.245]) {
      rb(0.005, 0.011, 0.024, 0.0015, M.bore, rifle, side * 0.0205, 0.036, vz);
    }
  }
  profile(
    [
      [-0.122, 0.052], [-0.142, 0.088], [-0.178, 0.095], [-0.262, 0.091], [-0.298, 0.073], [-0.3, 0.052],
    ],
    0.036,
    M.wood,
    rifle,
    0.0035
  );
  // Steel ferrules and front handguard retainer lever
  rb(0.054, 0.018, 0.02, 0.004, M.steelDark, rifle, 0, -0.016, -0.114);
  rb(0.052, 0.04, 0.022, 0.004, M.steelDark, rifle, 0, -0.016, -0.324);
  rb(0.006, 0.022, 0.01, 0.002, M.steelWorn, rifle, 0.029, 0.002, -0.322).rotation.x = 0.25;
  rb(0.042, 0.015, 0.022, 0.004, M.steelDark, rifle, 0, 0.07, -0.298);
  for (let i = 0; i < 3; i++) rb(0.051, 0.0045, 0.012, 0.002, M.woodEdge, rifle, 0, -0.047, -0.16 - i * 0.048);

  // Gas tube above the barrel & angled AKM gas block
  cylZ(0.0145, 0.25, M.steel, rifle, 0, 0.056, -0.275, 16);
  profile(
    [[-0.388, 0.024], [-0.398, 0.072], [-0.422, 0.072], [-0.432, 0.024]],
    0.032,
    M.steelDark,
    rifle,
    0.005
  );
  cylZ(0.011, 0.056, M.steel, rifle, 0, 0.05, -0.405, 14);

  // Barrel
  cylZ(0.0125, 0.465, M.steelDark, rifle, 0, 0.03, -0.348, 18, 0.014);
  cylZ(0.0102, 0.075, M.steel, rifle, 0, 0.03, -0.586, 16);

  /* Iconic AKM Slant Muzzle Compensator */
  const brake = new THREE.Group();
  brake.position.set(0, 0.03, -0.635);
  rifle.add(brake);
  // Threaded detent collar
  cylZ(0.0165, 0.018, M.steelWorn, brake, 0, 0, 0.024, 16);
  // Main sleeve extending from collar
  cylZ(0.0155, 0.026, M.steelDark, brake, 0, 0, 0.006, 18);
  // Angled slant compensator scoop (diagonal cut on top-right to counter muzzle climb)
  const slant = profile(
    [[-0.034, -0.016], [0.002, -0.016], [0.002, 0.0155], [-0.012, 0.0155], [-0.034, -0.002]],
    0.029,
    M.steelDark,
    brake,
    0.0025
  );
  slant.rotation.z = 0.24;
  // Bright bevelled rim highlight & dark recessed bore face
  const rim = mesh(new THREE.RingGeometry(0.0085, 0.0138, 16), M.steelWorn, brake, 0, -0.001, -0.0085);
  rim.rotation.y = Math.PI;
  mesh(new THREE.CircleGeometry(0.009, 16), M.bore, brake, 0, 0, -0.008).rotation.y = Math.PI;

  // Cleaning rod under the barrel
  cylZ(0.0034, 0.49, M.steelWorn, rifle, 0, 0.009, -0.33, 8);
  cylZ(0.0055, 0.022, M.steelDark, rifle, 0, 0.009, -0.588, 10);
  // Sling loop at the gas block
  const frontSwivel = mesh(new THREE.TorusGeometry(0.016, 0.0035, 6, 14), M.steelDark, rifle, -0.027, 0.038, -0.4);
  frontSwivel.rotation.y = Math.PI / 2;

  /* Zeroed AKM Rear Tangent Sight — U-notch at the REAR (z=-0.098) so leaf/slider sit cleanly in front */
  rb(0.048, 0.022, 0.088, 0.005, M.steelDark, rifle, 0, 0.088, -0.118);
  const leaf = rb(0.034, 0.006, 0.086, 0.002, M.steel, rifle, 0, 0.0985, -0.132);
  leaf.rotation.x = 0.0;
  // Flat notch saddle floor at y = 0.106 (rear end of tangent leaf)
  rb(0.034, 0.006, 0.016, 0.0015, M.steelBlack, rifle, 0, 0.103, -0.098);
  // Protective notch ears framing an 11 mm open U-notch aligned with front sight post at y=0.116
  for (const side of [-1, 1]) {
    rb(0.012, 0.012, 0.018, 0.002, M.steelDark, rifle, side * 0.0115, 0.1105, -0.098);
    // Slight bright top-edge chamfer for crisp night sight picture
    rb(0.008, 0.002, 0.006, 0.0006, M.steelWorn, rifle, side * 0.0115, 0.1162, -0.098);
  }
  // Elevation slider & engraved white range ladder ticks sitting IN FRONT of the notch (top y <= 0.1035)
  rb(0.038, 0.006, 0.014, 0.002, M.steelWorn, rifle, 0, 0.1005, -0.142);
  for (let i = 0; i < 6; i++) {
    rb(0.024, 0.0015, 0.0022, 0.0005, M.paint, rifle, 0, 0.102, -0.165 + i * 0.0086);
  }

  /* Front sight tower — semi-hooded ears & post tip EXACTLY at x=0, y=0.116, z=-0.555 */
  rb(0.036, 0.056, 0.034, 0.006, M.steelDark, rifle, 0, 0.055, -0.535);
  cylZ(0.018, 0.03, M.steelDark, rifle, 0, 0.03, -0.535, 14);
  pinX(0.014, 0.046, M.steelWorn, rifle, 0, 0.073, -0.555, 14);
  for (const side of [-1, 1]) {
    const ear = rb(0.0065, 0.048, 0.028, 0.0025, M.steelDark, rifle, side * 0.0165, 0.098, -0.555);
    ear.rotation.z = side * -0.11;
    // Curved top horns curving slightly inward (classic AKM semi-hood)
    const horn = rb(0.006, 0.014, 0.024, 0.002, M.steelDark, rifle, side * 0.0125, 0.123, -0.555);
    horn.rotation.z = side * 0.55;
  }
  // Slender front post rising to y = 0.116
  rb(0.0032, 0.028, 0.007, 0.001, M.steelBlack, rifle, 0, 0.102, -0.555);
  // Subtle illuminated tip highlight right at y = 0.1155 so ADS reads clearly at dusk
  rb(0.0034, 0.0042, 0.0076, 0.0008, M.sightTip, rifle, 0, 0.1139, -0.555);
  cylZ(0.0085, 0.052, M.steel, rifle, 0, 0.03, -0.51, 14);

  /* Bayonet lug and receiver inspection plate */
  rb(0.02, 0.022, 0.038, 0.004, M.steelDark, rifle, 0, 0.012, -0.505);
  rb(0.003, 0.018, 0.055, 0.0015, M.steelWorn, rifle, -0.0265, 0.006, 0.02);

  /* Magazine (animated as one assembly) */
  const magazine = buildMagazine(M);
  magazine.position.set(0, -0.035, 0);
  rifle.add(magazine);

  /* Optional first-person arms (separate leftHand for reload choreography) */
  let leftHand = null;
  let rightHand = null;
  let leftBasePos = null;
  let leftBaseRot = null;
  if (hands) {
    const h = buildHands(rifle, M);
    leftHand = h.leftHand;
    rightHand = h.rightHand;
    leftBasePos = h.leftBasePos;
    leftBaseRot = h.leftBaseRot;
  }

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.03, -0.665);
  rifle.add(muzzle);
  const eject = new THREE.Object3D();
  eject.position.set(0.04, 0.046, -0.025);
  rifle.add(eject);

  // Batch static pieces per material while keeping animated assemblies independent.
  mergeRigidMeshes(selector);
  mergeRigidMeshes(bolt);
  mergeRigidMeshes(trigger);
  mergeRigidMeshes(magazine);
  if (leftHand) mergeRigidMeshes(leftHand);
  const moving = new Set([selector, bolt, trigger, magazine]);
  if (leftHand) moving.add(leftHand);
  mergeRigidMeshes(rifle, moving);

  rifle.traverse((o) => {
    if (o.isMesh) {
      o.frustumCulled = false;
      o.castShadow = false;
      o.receiveShadow = false;
    }
  });

  rifle.userData = {
    id: 'akm',
    M, magazine, bolt, selector, trigger, pump: null,
    leftHand, rightHand, leftBasePos, leftBaseRot,
    boltBasePos: bolt.position.clone(),
    magBaseY: -0.035,
    muzzle, eject, cover,
    hipPos: [0.25, -0.205, -0.54],
    adsPos: [0.0, -0.116, -0.39],
    sightY: 0.116,
    hasScope: false,
    selAuto: 0.04,
    selSingle: 0.16,
  };
  return rifle;
}

function finalizeWeapon(rifle, moving, meta) {
  for (const g of moving) {
    if (g) mergeRigidMeshes(g);
  }
  mergeRigidMeshes(rifle, new Set(moving.filter(Boolean)));
  rifle.traverse((o) => {
    if (o.isMesh) {
      o.frustumCulled = false;
      o.castShadow = false;
      o.receiveShadow = false;
    }
  });
  rifle.userData = meta;
  return rifle;
}

/* ---------------------------------------------------------------------------
   TALIM-416 — tactical 5.56 carbine with armored reflex red-dot optic.
   --------------------------------------------------------------------------- */
function buildM416(textures, { hands = false } = {}) {
  const M = matSet(textures);
  const rifle = new THREE.Group();
  rifle.name = 'TALIM-416';

  // Upper & lower forged receiver
  rb(0.046, 0.058, 0.245, 0.006, M.steelDark, rifle, 0, 0.002, 0.015);
  rb(0.050, 0.042, 0.235, 0.007, M.steel, rifle, 0, 0.046, 0.005); // upper receiver
  // Flared magwell
  rb(0.052, 0.048, 0.088, 0.005, M.steelDark, rifle, 0, -0.028, -0.048);
  rb(0.056, 0.009, 0.094, 0.003, M.steelWorn, rifle, 0, -0.049, -0.048);
  // Brass deflector + forward assist on right side
  rb(0.014, 0.024, 0.022, 0.004, M.steel, rifle, 0.029, 0.046, 0.042);
  cylZ(0.0075, 0.036, M.steelWorn, rifle, 0.029, 0.044, 0.085, 10).rotation.y = 0.22;
  // Recessed ejection port cutout
  rb(0.006, 0.024, 0.092, 0.002, M.bore, rifle, 0.024, 0.046, -0.012);
  // T-handle charging handle at rear of upper
  rb(0.048, 0.010, 0.022, 0.003, M.steelWorn, rifle, 0, 0.072, 0.125);
  // Receiver pins & dust-cover latch
  for (const pz of [-0.088, 0.088]) pinX(0.0055, 0.052, M.steelWorn, rifle, 0, -0.002, pz, 10);

  // Full-length Picatinny top rail
  rb(0.026, 0.012, 0.425, 0.002, M.tanRail, rifle, 0, 0.074, -0.095);
  for (let i = 0; i < 19; i++) {
    rb(0.028, 0.0045, 0.010, 0.001, M.steelDark, rifle, 0, 0.081, 0.095 - i * 0.021);
  }

  // Selector lever (left & right indicator, animated)
  const selector = new THREE.Group();
  selector.position.set(0.026, 0.008, 0.068);
  rifle.add(selector);
  pinX(0.008, 0.008, M.steelDark, selector, 0, 0, 0, 12);
  rb(0.004, 0.007, 0.024, 0.0015, M.steelWorn, selector, 0.003, 0, -0.01);
  selector.rotation.x = 0.04;

  // Reciprocating silver bolt carrier visible inside ejection port
  const bolt = new THREE.Group();
  bolt.position.set(0.022, 0.046, -0.015);
  rifle.add(bolt);
  rb(0.006, 0.018, 0.076, 0.002, M.steelWorn, bolt, 0, 0, 0);
  rb(0.005, 0.010, 0.032, 0.0015, M.steel, bolt, 0.002, -0.002, 0.012);

  // 3D YZ-plane trigger guard + pivoted trigger
  tube([
    [0, -0.038, 0.062],
    [0, -0.074, 0.056],
    [0, -0.082, 0.036],
    [0, -0.082, 0.016],
    [0, -0.044, -0.002],
  ], 0.004, M.polymer, rifle, 7);
  const trigger = new THREE.Group();
  trigger.position.set(0, -0.036, 0.036);
  rifle.add(trigger);
  rb(0.0065, 0.034, 0.009, 0.0025, M.steelWorn, trigger, 0, -0.018, 0).rotation.x = -0.22;

  // Ergonomic checkered polymer pistol grip
  profile(
    [[0.058, -0.024], [0.116, -0.024], [0.162, -0.148], [0.112, -0.184], [0.072, -0.16]],
    0.038,
    M.polymerGrip,
    rifle,
    0.007
  );
  rb(0.040, 0.010, 0.052, 0.003, M.polymer, rifle, 0, -0.180, 0.126).rotation.x = 0.36;

  // Buffer tube & collapsible crane stock
  cylZ(0.018, 0.21, M.steelDark, rifle, 0, 0.032, 0.22, 16);
  rb(0.028, 0.016, 0.024, 0.004, M.steelWorn, rifle, 0, 0.032, 0.132); // castle nut
  profile(
    [
      [0.24, 0.048], [0.43, 0.048], [0.445, -0.01], [0.445, -0.105],
      [0.415, -0.115], [0.275, -0.035], [0.235, 0.01],
    ],
    0.044,
    M.polymer,
    rifle,
    0.008
  );
  for (const side of [-1, 1]) {
    cylZ(0.015, 0.16, M.polymer, rifle, side * 0.022, 0.012, 0.335, 12);
  }
  rb(0.046, 0.125, 0.018, 0.006, M.glove, rifle, 0, -0.034, 0.448); // buttpad

  // Vented quad-rail handguard + angled foregrip
  rb(0.050, 0.068, 0.265, 0.007, M.tanRail, rifle, 0, 0.034, -0.245);
  for (const side of [-1, 1]) {
    rb(0.008, 0.016, 0.24, 0.002, M.steelDark, rifle, side * 0.028, 0.034, -0.245);
    for (let i = 0; i < 6; i++) {
      rb(0.006, 0.016, 0.022, 0.0015, M.bore, rifle, side * 0.024, 0.050, -0.155 - i * 0.034);
      rb(0.006, 0.014, 0.022, 0.0015, M.bore, rifle, side * 0.024, 0.016, -0.155 - i * 0.034);
    }
  }
  // Bottom rail + tactical angled foregrip
  rb(0.024, 0.010, 0.25, 0.002, M.steelDark, rifle, 0, -0.004, -0.245);
  profile(
    [[-0.185, -0.006], [-0.295, -0.006], [-0.305, -0.032], [-0.248, -0.060], [-0.190, -0.040]],
    0.032,
    M.polymerGrip,
    rifle,
    0.006
  );

  // Free-float barrel, low-profile gas block & slotted birdcage flash hider
  cylZ(0.0115, 0.34, M.steel, rifle, 0, 0.032, -0.455, 16);
  rb(0.028, 0.042, 0.036, 0.004, M.steelDark, rifle, 0, 0.040, -0.355);
  cylZ(0.0135, 0.056, M.steelDark, rifle, 0, 0.032, -0.605, 16);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    rb(0.004, 0.005, 0.028, 0.001, M.bore, rifle, Math.cos(a) * 0.012, 0.032 + Math.sin(a) * 0.012, -0.608);
  }
  mesh(new THREE.CircleGeometry(0.0082, 14), M.bore, rifle, 0, 0.032, -0.634).rotation.y = Math.PI;
  // Folded backup front iron sight down on rail
  rb(0.026, 0.012, 0.034, 0.002, M.steelDark, rifle, 0, 0.088, -0.345);

  // Armored Holographic / Red-Dot Reflex Sight (centered EXACTLY at x=0, y=0.122, z=-0.055)
  rb(0.040, 0.018, 0.072, 0.004, M.steelDark, rifle, 0, 0.089, -0.045);
  rb(0.044, 0.006, 0.068, 0.002, M.polymer, rifle, 0, 0.100, -0.045);
  for (const side of [-1, 1]) {
    rb(0.0055, 0.046, 0.052, 0.002, M.steelDark, rifle, side * 0.020, 0.122, -0.045);
    rb(0.004, 0.042, 0.050, 0.0015, M.polymer, rifle, side * 0.024, 0.122, -0.045);
  }
  rb(0.048, 0.006, 0.054, 0.0025, M.steelDark, rifle, 0, 0.145, -0.045);
  // Adjustment dials on right side
  pinX(0.006, 0.010, M.steelWorn, rifle, 0.029, 0.118, -0.035, 10);
  pinX(0.005, 0.008, M.steelWorn, rifle, 0.028, 0.132, -0.055, 10);
  // Crisp floating red-dot reticle centered precisely at (0, 0.122, -0.055)
  mesh(new THREE.SphereGeometry(0.0016, 10, 8), M.holoDot, rifle, 0, 0.122, -0.055);
  // Faint outer ring dots (subtle left/right/bottom ticks for crisp EOTech feel)
  for (const [ox, oy] of [[-0.0045, 0], [0.0045, 0], [0, -0.0045]]) {
    mesh(new THREE.SphereGeometry(0.00075, 6, 6), M.holoDot, rifle, ox, 0.122 + oy, -0.055);
  }

  // Curved 30-rd STANAG ribbed magazine
  const magazine = new THREE.Group();
  magazine.position.set(0, -0.036, -0.048);
  rifle.add(magazine);
  profile(
    [
      [-0.032, 0.0], [0.032, 0.0], [0.032, -0.068], [0.018, -0.148],
      [-0.005, -0.198], [-0.068, -0.188], [-0.046, -0.128], [-0.032, -0.056],
    ],
    0.028,
    M.steel,
    magazine,
    0.003
  );
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      rb(0.003, 0.095, 0.006, 0.001, M.steelDark, magazine, side * 0.0155, -0.105, -0.012 + i * 0.016).rotation.x = -0.14;
    }
  }
  rb(0.033, 0.012, 0.070, 0.003, M.polymer, magazine, 0, -0.198, -0.036).rotation.x = -0.16;
  // Staggered 5.56 brass rounds
  for (const ox of [-0.004, 0.004]) {
    cylZ(0.0046, 0.030, M.brass, magazine, ox, -0.005, 0.002, 8);
    cylZ(0.0034, 0.014, M.copper, magazine, ox, -0.005, -0.018, 8, 0.001);
  }

  let leftHand = null, rightHand = null, leftBasePos = null, leftBaseRot = null;
  if (hands) {
    const h = buildHands(rifle, M, {
      rightPos: [0.004, -0.108, 0.102],
      rightRot: [-0.23, 0, 0],
      rightElbow: [0.115, -0.175, 0.115],
      leftPos: [-0.006, -0.064, -0.235],
      leftRot: [0.08, 0.06, -0.16],
      leftElbow: [-0.175, -0.185, 0.31],
    });
    leftHand = h.leftHand;
    rightHand = h.rightHand;
    leftBasePos = h.leftBasePos;
    leftBaseRot = h.leftBaseRot;
  }

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.032, -0.64);
  rifle.add(muzzle);
  const eject = new THREE.Object3D();
  eject.position.set(0.038, 0.046, -0.01);
  rifle.add(eject);

  return finalizeWeapon(rifle, [selector, bolt, trigger, magazine, leftHand], {
    id: 'm416',
    M, magazine, bolt, selector, trigger, pump: null,
    leftHand, rightHand, leftBasePos, leftBaseRot,
    boltBasePos: bolt.position.clone(),
    magBaseY: -0.036,
    muzzle, eject, cover: null,
    hipPos: [0.24, -0.20, -0.52],
    adsPos: [0.0, -0.122, -0.34],
    sightY: 0.122,
    hasScope: false,
    selAuto: 0.04,
    selSingle: -0.55,
  });
}

/* ---------------------------------------------------------------------------
   KIDLAT-9 — compact 9mm roller-delayed SMG with hooded diopter sights.
   --------------------------------------------------------------------------- */
function buildMP5(textures, { hands = false } = {}) {
  const M = matSet(textures);
  const rifle = new THREE.Group();
  rifle.name = 'KIDLAT-9';

  // Iconic tubular stamped-steel upper receiver
  cylZ(0.024, 0.255, M.steel, rifle, 0, 0.036, -0.015, 18);
  rb(0.048, 0.042, 0.245, 0.008, M.steelDark, rifle, 0, 0.016, -0.015);
  // Forward cocking tube running over the barrel
  cylZ(0.0155, 0.235, M.steelDark, rifle, 0, 0.068, -0.255, 16);
  cylZ(0.0175, 0.016, M.steelWorn, rifle, 0, 0.068, -0.372, 14); // tube cap
  // Recessed ejection port
  rb(0.006, 0.020, 0.072, 0.002, M.bore, rifle, 0.024, 0.036, -0.015);

  // Left-side HK folding charging handle (animated bolt)
  const bolt = new THREE.Group();
  bolt.position.set(-0.022, 0.068, -0.285);
  rifle.add(bolt);
  pinX(0.0065, 0.028, M.steelWorn, bolt, -0.01, 0.002, 0, 10);
  rb(0.012, 0.018, 0.018, 0.005, M.polymer, bolt, -0.026, 0.004, 0);

  // Contoured Navy polymer lower + pistol grip
  rb(0.042, 0.044, 0.165, 0.007, M.polymer, rifle, 0, -0.016, 0.025);
  profile(
    [[0.042, -0.024], [0.098, -0.024], [0.142, -0.142], [0.095, -0.172], [0.058, -0.15]],
    0.036,
    M.polymerGrip,
    rifle,
    0.007
  );
  // Paddle mag release between magwell and trigger guard
  rb(0.014, 0.022, 0.010, 0.002, M.steelWorn, rifle, 0, -0.046, -0.025).rotation.x = 0.25;

  // Selector lever
  const selector = new THREE.Group();
  selector.position.set(0.023, -0.008, 0.056);
  rifle.add(selector);
  pinX(0.008, 0.007, M.steelDark, selector, 0, 0, 0, 10);
  rb(0.004, 0.008, 0.022, 0.0015, M.steelWorn, selector, 0.002, 0, -0.01);
  selector.rotation.x = 0.04;

  // 3D trigger guard + pivoted trigger
  tube([
    [0, -0.036, 0.048],
    [0, -0.070, 0.042],
    [0, -0.078, 0.024],
    [0, -0.078, 0.004],
    [0, -0.040, -0.014],
  ], 0.0038, M.polymer, rifle, 7);
  const trigger = new THREE.Group();
  trigger.position.set(0, -0.036, 0.022);
  rifle.add(trigger);
  rb(0.006, 0.030, 0.009, 0.002, M.steelWorn, trigger, 0, -0.016, 0).rotation.x = -0.22;

  // Retractable A3 dual-rail steel stock + rubber buttpad
  rb(0.052, 0.068, 0.030, 0.007, M.steelDark, rifle, 0, 0.018, 0.12);
  for (const side of [-1, 1]) {
    rb(0.006, 0.014, 0.285, 0.002, M.steel, rifle, side * 0.026, 0.022, 0.265);
  }
  rb(0.046, 0.112, 0.026, 0.008, M.glove, rifle, 0, -0.014, 0.405);

  // Sculpted wide ribbed tropical handguard + compact vertical stubby grip
  profile(
    [[-0.12, 0.044], [-0.34, 0.042], [-0.355, 0.008], [-0.33, -0.026], [-0.12, -0.026]],
    0.056,
    M.polymer,
    rifle,
    0.012
  );
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      rb(0.004, 0.010, 0.036, 0.001, M.bore, rifle, side * 0.028, 0.018, -0.175 - i * 0.045);
    }
  }
  cylZ(0.0155, 0.072, M.polymerGrip, rifle, 0, -0.056, -0.225, 14).rotation.x = Math.PI / 2;

  // 3-lug barrel + vented compensator
  cylZ(0.0105, 0.14, M.steelDark, rifle, 0, 0.028, -0.415, 16);
  cylZ(0.0135, 0.046, M.steel, rifle, 0, 0.028, -0.476, 16);
  mesh(new THREE.CircleGeometry(0.0075, 12), M.bore, rifle, 0, 0.028, -0.500).rotation.y = Math.PI;

  // Drum diopter rear sight (open top U-notch at z=-0.065, saddle y=0.104, ears y=0.114)
  rb(0.036, 0.026, 0.048, 0.005, M.steelDark, rifle, 0, 0.088, -0.078);
  rb(0.032, 0.008, 0.016, 0.002, M.steelBlack, rifle, 0, 0.100, -0.065);
  for (const side of [-1, 1]) {
    rb(0.010, 0.014, 0.016, 0.002, M.steelDark, rifle, side * 0.0115, 0.110, -0.065);
  }
  // Forward tilted drum turret kept <= 0.102 so sight picture stays unobstructed
  const drum = cylZ(0.016, 0.012, M.steelWorn, rifle, 0, 0.094, -0.092, 12);
  drum.rotation.x = Math.PI / 2 + 0.35;

  // Iconic hooded circular front sight ring centered EXACTLY at (0, 0.114, -0.42)
  rb(0.026, 0.042, 0.034, 0.005, M.steelDark, rifle, 0, 0.080, -0.42);
  mesh(new THREE.TorusGeometry(0.016, 0.0028, 8, 18), M.steelDark, rifle, 0, 0.114, -0.42);
  rb(0.0032, 0.018, 0.006, 0.001, M.steelBlack, rifle, 0, 0.105, -0.42);
  rb(0.0034, 0.0036, 0.0068, 0.0008, M.sightTip, rifle, 0, 0.1122, -0.42);

  // Slender curved 35-rd steel 9mm magazine
  const magazine = new THREE.Group();
  magazine.position.set(0, -0.036, -0.068);
  rifle.add(magazine);
  profile(
    [
      [-0.022, 0.0], [0.022, 0.0], [0.018, -0.09], [-0.005, -0.175],
      [-0.036, -0.228], [-0.072, -0.218], [-0.042, -0.16], [-0.022, -0.08],
    ],
    0.022,
    M.steel,
    magazine,
    0.0025
  );
  rb(0.026, 0.010, 0.042, 0.002, M.polymer, magazine, 0, -0.226, -0.052).rotation.x = -0.32;
  cylZ(0.0044, 0.024, M.brass, magazine, 0, -0.004, 0, 8);

  let leftHand = null, rightHand = null, leftBasePos = null, leftBaseRot = null;
  if (hands) {
    const h = buildHands(rifle, M, {
      rightPos: [0.004, -0.108, 0.100],
      rightRot: [-0.22, 0, 0],
      rightElbow: [0.11, -0.175, 0.105],
      leftPos: [-0.005, -0.066, -0.215],
      leftRot: [0.08, 0.06, -0.16],
      leftElbow: [-0.165, -0.18, 0.29],
    });
    leftHand = h.leftHand;
    rightHand = h.rightHand;
    leftBasePos = h.leftBasePos;
    leftBaseRot = h.leftBaseRot;
  }

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.028, -0.50);
  rifle.add(muzzle);
  const eject = new THREE.Object3D();
  eject.position.set(0.036, 0.042, -0.01);
  rifle.add(eject);

  return finalizeWeapon(rifle, [selector, bolt, trigger, magazine, leftHand], {
    id: 'mp5',
    M, magazine, bolt, selector, trigger, pump: null,
    leftHand, rightHand, leftBasePos, leftBaseRot,
    boltBasePos: bolt.position.clone(),
    magBaseY: -0.036,
    muzzle, eject, cover: null,
    hipPos: [0.22, -0.195, -0.49],
    adsPos: [0.0, -0.114, -0.35],
    sightY: 0.114,
    hasScope: false,
    selAuto: 0.04,
    selSingle: -0.52,
  });
}

/* ---------------------------------------------------------------------------
   BAGYO-12 — tactical 12-gauge pump shotgun with side saddle & action forend.
   --------------------------------------------------------------------------- */
function buildShotgun(textures, { hands = false } = {}) {
  const M = matSet(textures);
  const rifle = new THREE.Group();
  rifle.name = 'BAGYO-12';

  // Slab-sided machined steel receiver
  rb(0.046, 0.072, 0.215, 0.008, M.steelDark, rifle, 0, 0.016, 0.01);
  rb(0.042, 0.014, 0.205, 0.005, M.steel, rifle, 0, 0.056, 0.01);
  // Recessed ejection port + polished steel bolt
  rb(0.006, 0.026, 0.088, 0.002, M.bore, rifle, 0.024, 0.038, -0.015);
  const bolt = new THREE.Group();
  bolt.position.set(0.022, 0.038, -0.015);
  rifle.add(bolt);
  rb(0.006, 0.020, 0.072, 0.002, M.steelWorn, bolt, 0, 0, 0);

  // Left-side 4-shell tactical side saddle (4 red 12G shells with brass heads)
  rb(0.008, 0.042, 0.125, 0.003, M.polymer, rifle, -0.027, 0.018, 0.015);
  for (let i = 0; i < 4; i++) {
    const sz = -0.028 + i * 0.028;
    cylZ(0.009, 0.048, M.shellRed, rifle, -0.035, 0.022, sz, 10).rotation.x = Math.PI / 2;
    cylZ(0.0095, 0.014, M.brass, rifle, -0.035, -0.004, sz, 10).rotation.x = Math.PI / 2;
  }

  // Selector (cross-bolt safety)
  const selector = new THREE.Group();
  selector.position.set(0.022, -0.016, 0.09);
  rifle.add(selector);
  pinX(0.0055, 0.016, M.shellRed, selector, 0, 0, 0, 10);

  // 3D trigger guard + pivoted trigger
  tube([
    [0, -0.022, 0.092],
    [0, -0.056, 0.084],
    [0, -0.064, 0.058],
    [0, -0.064, 0.034],
    [0, -0.024, 0.018],
  ], 0.0042, M.steelDark, rifle, 7);
  const trigger = new THREE.Group();
  trigger.position.set(0, -0.022, 0.064);
  rifle.add(trigger);
  rb(0.007, 0.032, 0.010, 0.0025, M.steelWorn, trigger, 0, -0.016, 0).rotation.x = -0.22;

  // Sculpted tactical laminated shotgun stock + pistol grip curve + recoil pad
  profile(
    [
      [0.105, 0.024], [0.165, -0.022], [0.225, -0.032], [0.465, -0.068],
      [0.472, -0.158], [0.44, -0.172], [0.265, -0.098], [0.155, -0.132], [0.115, -0.112], [0.105, -0.02],
    ],
    0.042,
    M.wood,
    rifle,
    0.008
  );
  rb(0.045, 0.105, 0.024, 0.006, M.glove, rifle, 0, -0.116, 0.472).rotation.x = -0.1;

  // Heavy barrel, ventilated perforated heatshield & under-barrel tube magazine
  cylZ(0.0155, 0.56, M.steelDark, rifle, 0, 0.036, -0.375, 18);
  mesh(new THREE.CircleGeometry(0.0115, 16), M.bore, rifle, 0, 0.036, -0.656).rotation.y = Math.PI;
  cylZ(0.0175, 0.34, M.steel, rifle, 0, 0.044, -0.265, 14); // heatshield shroud
  for (let i = 0; i < 6; i++) {
    rb(0.026, 0.005, 0.018, 0.001, M.bore, rifle, 0, 0.060, -0.145 - i * 0.042);
  }
  cylZ(0.014, 0.52, M.steelDark, rifle, 0, 0.002, -0.355, 16); // tubular magazine
  cylZ(0.015, 0.020, M.steelWorn, rifle, 0, 0.002, -0.618, 14); // mag cap
  rb(0.034, 0.062, 0.022, 0.004, M.steelWorn, rifle, 0, 0.018, -0.53); // barrel-mag clamp

  // Twin steel action bars + animated ribbed pump forend
  const pump = new THREE.Group();
  pump.position.set(0, 0.002, -0.31);
  rifle.add(pump);
  for (const side of [-1, 1]) {
    rb(0.0045, 0.008, 0.25, 0.001, M.steelWorn, pump, side * 0.017, 0.008, 0.14);
  }
  cylZ(0.027, 0.175, M.wood, pump, 0, -0.004, 0, 18);
  for (let i = 0; i < 8; i++) {
    cylZ(0.029, 0.008, M.woodEdge, pump, 0, -0.004, -0.068 + i * 0.019, 16);
  }
  cylZ(0.028, 0.016, M.steelDark, pump, 0, -0.004, -0.088, 16);
  cylZ(0.028, 0.016, M.steelDark, pump, 0, -0.004, 0.088, 16);

  // Rear ghost-ring sight (open ring centered at x=0, y=0.106, z=-0.055) + green fiber front bead
  rb(0.040, 0.014, 0.052, 0.003, M.tanRail, rifle, 0, 0.068, -0.055);
  rb(0.032, 0.014, 0.016, 0.002, M.steelBlack, rifle, 0, 0.080, -0.055);
  for (const side of [-1, 1]) {
    rb(0.008, 0.022, 0.014, 0.002, M.steelDark, rifle, side * 0.013, 0.102, -0.055);
  }
  rb(0.026, 0.046, 0.024, 0.004, M.steelDark, rifle, 0, 0.078, -0.58);
  // Glowing green fiber-optic front sight bead EXACTLY at (0, 0.106, -0.58)
  cylZ(0.0038, 0.018, M.fiberSight, rifle, 0, 0.106, -0.58, 10);

  // Hidden dummy magazine group for uniform WeaponRig interface
  const magazine = new THREE.Group();
  rifle.add(magazine);

  let leftHand = null, rightHand = null, leftBasePos = null, leftBaseRot = null;
  if (hands) {
    const h = buildHands(rifle, M, {
      rightPos: [0.004, -0.112, 0.118],
      rightRot: [-0.28, 0, 0],
      rightElbow: [0.115, -0.175, 0.12],
      leftPos: [-0.006, -0.062, -0.31],
      leftRot: [0.08, 0.06, -0.16],
      leftElbow: [-0.175, -0.18, 0.36],
    });
    leftHand = h.leftHand;
    rightHand = h.rightHand;
    leftBasePos = h.leftBasePos;
    leftBaseRot = h.leftBaseRot;
  }

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.036, -0.69);
  rifle.add(muzzle);
  const eject = new THREE.Object3D();
  eject.position.set(0.038, 0.042, -0.015);
  rifle.add(eject);

  return finalizeWeapon(rifle, [selector, bolt, trigger, magazine, pump, leftHand], {
    id: 'shotgun',
    M, magazine, bolt, selector, trigger, pump,
    leftHand, rightHand, leftBasePos, leftBaseRot,
    boltBasePos: bolt.position.clone(),
    magBaseY: 0,
    muzzle, eject, cover: null,
    hipPos: [0.24, -0.205, -0.53],
    adsPos: [0.0, -0.106, -0.38],
    sightY: 0.106,
    hasScope: false,
    selAuto: 0,
    selSingle: 0,
  });
}

/* ---------------------------------------------------------------------------
   SIBAT-308 — bolt-action precision marksman rifle with 2.4× optical scope.
   --------------------------------------------------------------------------- */
function buildSniper(textures, { hands = false } = {}) {
  const M = matSet(textures);
  const rifle = new THREE.Group();
  rifle.name = 'SIBAT-308';

  // Precision laminated/polymer chassis stock with raised cheek rest & recoil pad
  profile(
    [
      [-0.36, 0.022], [-0.35, -0.022], [-0.04, -0.038], [0.09, -0.034],
      [0.14, -0.145], [0.18, -0.148], [0.22, -0.068], [0.47, -0.068],
      [0.48, -0.145], [0.495, -0.145], [0.495, -0.010], [0.455, 0.008],
      [0.245, 0.012], [0.145, 0.008], [0.04, 0.020],
    ],
    0.044,
    M.polymer,
    rifle,
    0.008
  );
  // Checkered grip side panel
  rb(0.046, 0.088, 0.042, 0.006, M.polymerGrip, rifle, 0, -0.092, 0.155).rotation.x = -0.34;
  // Adjustable raised cheek riser
  rb(0.046, 0.032, 0.17, 0.008, M.glove, rifle, 0, 0.028, 0.34);
  rb(0.048, 0.132, 0.022, 0.006, M.glove, rifle, 0, -0.074, 0.502); // buttpad
  // Folded twin bipod legs tucked under the forend
  for (const side of [-1, 1]) {
    cylZ(0.008, 0.19, M.steelDark, rifle, side * 0.026, -0.032, -0.275, 10);
    cylZ(0.011, 0.022, M.glove, rifle, side * 0.026, -0.032, -0.178, 10);
  }
  rb(0.038, 0.018, 0.044, 0.004, M.steelWorn, rifle, 0, -0.026, -0.345);

  // Cylindrical precision action receiver
  cylZ(0.021, 0.22, M.steelDark, rifle, 0, 0.034, -0.02, 20);
  rb(0.006, 0.022, 0.092, 0.002, M.bore, rifle, 0.021, 0.038, -0.012);
  rb(0.028, 0.012, 0.205, 0.002, M.tanRail, rifle, 0, 0.062, -0.025);

  // Animated bolt handle + oversized tactical knob
  const bolt = new THREE.Group();
  bolt.position.set(0, 0.038, 0.035);
  rifle.add(bolt);
  cylZ(0.013, 0.095, M.steelWorn, bolt, 0, 0, -0.02, 14);
  const handle = rb(0.048, 0.009, 0.012, 0.003, M.steelWorn, bolt, 0.030, -0.008, 0.012);
  handle.rotation.z = -0.32;
  mesh(new THREE.SphereGeometry(0.0115, 12, 10), M.polymer, bolt, 0.056, -0.018, 0.014);

  const selector = new THREE.Group();
  selector.position.set(0.022, 0.028, 0.088);
  rifle.add(selector);
  rb(0.006, 0.012, 0.018, 0.002, M.steelWorn, selector, 0, 0, 0);

  // 3D trigger guard + pivoted trigger
  tube([
    [0, -0.024, 0.095],
    [0, -0.062, 0.088],
    [0, -0.070, 0.062],
    [0, -0.070, 0.038],
    [0, -0.028, 0.022],
  ], 0.004, M.steelDark, rifle, 7);
  const trigger = new THREE.Group();
  trigger.position.set(0, -0.024, 0.068);
  rifle.add(trigger);
  rb(0.0065, 0.034, 0.009, 0.0025, M.steelWorn, trigger, 0, -0.018, 0).rotation.x = -0.22;

  // Heavy fluted free-float barrel + aggressive 2-chamber muzzle brake
  cylZ(0.0145, 0.62, M.steelDark, rifle, 0, 0.034, -0.43, 20, 0.018);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    rb(0.0045, 0.0045, 0.42, 0.001, M.steelWorn, rifle, Math.cos(a) * 0.0145, 0.034 + Math.sin(a) * 0.0145, -0.45);
  }
  rb(0.032, 0.026, 0.076, 0.004, M.steelDark, rifle, 0, 0.034, -0.755);
  for (const side of [-1, 1]) {
    rb(0.006, 0.018, 0.018, 0.001, M.bore, rifle, side * 0.014, 0.034, -0.738);
    rb(0.006, 0.018, 0.018, 0.001, M.bore, rifle, side * 0.014, 0.034, -0.768);
  }
  mesh(new THREE.CircleGeometry(0.0086, 14), M.bore, rifle, 0, 0.034, -0.794).rotation.y = Math.PI;

  // Detachable 5-rd .308 box magazine
  const magazine = new THREE.Group();
  magazine.position.set(0, -0.038, -0.038);
  rifle.add(magazine);
  rb(0.030, 0.088, 0.072, 0.004, M.steelDark, magazine, 0, -0.038, 0);
  rb(0.034, 0.010, 0.078, 0.003, M.polymer, magazine, 0, -0.084, 0);
  cylZ(0.0058, 0.038, M.brass, magazine, 0, -0.002, 0, 8);

  // Dual-ring machined 2.4× optical scope centered at (0, 0.128)
  for (const rz of [-0.105, 0.025]) {
    rb(0.034, 0.042, 0.020, 0.004, M.steelDark, rifle, 0, 0.092, rz);
    mesh(new THREE.TorusGeometry(0.022, 0.0055, 10, 20), M.steelDark, rifle, 0, 0.128, rz);
  }
  cylZ(0.018, 0.255, M.steelBlack, rifle, 0, 0.128, -0.035, 22); // main tube
  cylZ(0.024, 0.092, M.steelBlack, rifle, 0, 0.128, 0.108, 22, 0.021); // eyepiece
  cylZ(0.030, 0.105, M.steelBlack, rifle, 0, 0.128, -0.205, 24, 0.018); // objective bell
  // Lens discs front & rear
  mesh(new THREE.CircleGeometry(0.020, 20), M.scopeLens, rifle, 0, 0.128, 0.155);
  mesh(new THREE.CircleGeometry(0.027, 22), M.scopeLens, rifle, 0, 0.128, -0.258).rotation.y = Math.PI;
  // Elevation, windage & parallax turrets
  cylZ(0.012, 0.022, M.steelWorn, rifle, 0, 0.152, -0.045, 14).rotation.x = Math.PI / 2;
  pinX(0.012, 0.024, M.steelWorn, rifle, 0.024, 0.128, -0.045, 14);
  pinX(0.010, 0.018, M.steelDark, rifle, -0.022, 0.128, -0.045, 12);

  let leftHand = null, rightHand = null, leftBasePos = null, leftBaseRot = null;
  if (hands) {
    const h = buildHands(rifle, M, {
      rightPos: [0.004, -0.106, 0.112],
      rightRot: [-0.26, 0, 0],
      rightElbow: [0.115, -0.175, 0.11],
      leftPos: [-0.006, -0.068, -0.255],
      leftRot: [0.08, 0.06, -0.16],
      leftElbow: [-0.175, -0.185, 0.34],
    });
    leftHand = h.leftHand;
    rightHand = h.rightHand;
    leftBasePos = h.leftBasePos;
    leftBaseRot = h.leftBaseRot;
  }

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.034, -0.78);
  rifle.add(muzzle);
  const eject = new THREE.Object3D();
  eject.position.set(0.04, 0.046, 0.0);
  rifle.add(eject);

  return finalizeWeapon(rifle, [selector, bolt, trigger, magazine, leftHand], {
    id: 'sniper',
    M, magazine, bolt, selector, trigger, pump: null,
    leftHand, rightHand, leftBasePos, leftBaseRot,
    boltBasePos: bolt.position.clone(),
    magBaseY: -0.038,
    muzzle, eject, cover: null,
    hipPos: [0.25, -0.21, -0.54],
    adsPos: [0.0, -0.128, -0.32],
    sightY: 0.128,
    hasScope: true,
    selAuto: 0,
    selSingle: 0,
  });
}

const BUILDERS = {
  akm: buildRifle,
  m416: buildM416,
  mp5: buildMP5,
  shotgun: buildShotgun,
  sniper: buildSniper,
};

export function buildWeapon(id, textures, opts = {}) {
  const fn = BUILDERS[id] || buildRifle;
  return fn(textures, opts);
}

/* ---------------------------------------------------------------------------
   First-person rig + menu showcase. Holds all 5 weapons ready for instant swap.
   --------------------------------------------------------------------------- */

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);

function stepSpring(val, vel, target, stiffness, damping, dt) {
  const force = (target - val) * stiffness - vel * damping;
  const nextVel = vel + force * dt;
  return [val + nextVel * dt, nextVel];
}

// Per-weapon inspect choreography: heavier guns turn slower and show more of the action.
const INSPECT_PROFILES = {
  akm: { dur: 1.0, roll: 0.55, yaw: 0.62, pitch: 0.1 },
  m416: { dur: 0.95, roll: 0.52, yaw: 0.6, pitch: 0.09 },
  mp5: { dur: 0.8, roll: 0.68, yaw: 0.7, pitch: 0.06 },
  shotgun: { dur: 1.05, roll: 0.72, yaw: 0.5, pitch: 0.14 },
  sniper: { dur: 1.2, roll: 0.38, yaw: 0.42, pitch: 0.06 },
  default: { dur: 1.0, roll: 0.55, yaw: 0.62, pitch: 0.1 },
};

export class WeaponRig {
  constructor(camera, textures) {
    this.camera = camera;
    this.root = new THREE.Group();
    camera.add(this.root);

    this.weaponId = 'akm';
    this.materials = matSet(textures);
    this.finishId = 'factory';
    this.viewModels = {};
    this.showModels = {};
    for (const id of Object.keys(BUILDERS)) {
      const vm = buildWeapon(id, textures, { hands: true });
      const sm = buildWeapon(id, textures, { hands: false });
      vm.visible = false;
      sm.visible = false;
      this.viewModels[id] = vm;
      this.showModels[id] = sm;
      this.root.add(vm, sm);
    }

    this.ads = 0;
    this.sprint = 0;
    this.lowered = 0;
    this.fireMode = 'auto';
    this.selectorAngle = 0.04;
    this.scopeBlendValue = 0;

    // 2nd-order spring channels for visceral recoil & movement feel
    this.kickZ = 0;
    this.kickZVel = 0;
    this.kickPitch = 0;
    this.kickPitchVel = 0;
    this.kickRoll = 0;
    this.kickRollVel = 0;
    this.kickYaw = 0;
    this.kickYawVel = 0;
    this.landOffset = 0;
    this.landVel = 0;
    this.boltCycle = 0;
    this.pumpCycle = 0;
    this.boltActionT = 0;
    this.shellLoadPulse = 0;
    this.triggerPull = 0;
    this.strafeTilt = 0;
    this.swapT = 0;
    this.swapDur = 0.42; // matches WEAPON_SWAP_TIME in main.js
    this.swapDurIn = 0.3; // last 0.30s = raise of the incoming weapon (first 0.12s = lower the outgoing)
    this.pendingSwap = null;
    this.pendingSwapCb = null;

    this.reloadActive = false;
    this.reloadIsEmpty = true;
    this.reloadT = 0;
    this.reloadDur = 2.45;
    this.boltBack = 0;

    this.inspectActive = false;
    this.inspectT = 0;
    this.inspectDur = 2.4;

    this.swayX = 0;
    this.swayY = 0;
    this.swayTX = 0;
    this.swayTY = 0;
    this.swayVX = 0;
    this.swayVY = 0;
    this.bobPhase = 0;
    this.bobAmp = 0;
    this.heft = 1;
    this.tacSprint = 0;
    this.sprintExitT = 0;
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

  get viewRifle() {
    return this.viewModels[this.weaponId] || this.viewModels.akm;
  }

  get showRifle() {
    return this.showModels[this.weaponId] || this.showModels.akm;
  }

  get scopeBlend() {
    return this.scopeBlendValue;
  }

  _syncVisibility() {
    for (const id of Object.keys(this.viewModels)) {
      const active = id === this.weaponId;
      this.showModels[id].visible = this.showcaseMode && active;
      this.viewModels[id].visible = !this.showcaseMode && active && this.scopeBlendValue < 0.65;
    }
  }

  /** Make `id` the active weapon right now (no swap animation state). */
  _activateWeapon(id) {
    const nextId = BUILDERS[id] ? id : 'akm';
    this.cancelReload();
    this.inspectActive = false;
    this.pumpCycle = 0;
    this.boltActionT = 0;
    this.shellLoadPulse = 0;
    this.scopeBlendValue = 0;
    this.ads = 0;
    this.weaponId = nextId;
    this.heft = (WEAPON_BY_ID[nextId] && WEAPON_BY_ID[nextId].heft) || 1;
    this.swayX = 0;
    this.swayY = 0;
    this.swayTX = 0;
    this.swayTY = 0;
    this.swayVX = 0;
    this.swayVY = 0;
    this.tacSprint = 0;
    this.sprintExitT = 0;
    const d = this.viewRifle.userData;
    this.selectorAngle = this.fireMode === 'single' ? d.selSingle : d.selAuto;
    this._syncVisibility();
  }

  /**
   * Two-phase switch: drop the outgoing weapon (0.12s), then raise the incoming one (0.30s).
   * `onSwapIn` fires at the hand-off so the caller applies ammo/HUD/model state exactly
   * when the new weapon starts coming up.
   */
  startSwap(outId, inId, onSwapIn) {
    const out = BUILDERS[outId] ? outId : 'akm';
    const nextId = BUILDERS[inId] ? inId : 'akm';
    this.inspectActive = false;
    if (this.weaponId !== out) {
      // Outgoing model is not the active one (resolved mid-flight): switch immediately.
      this.pendingSwap = null;
      this.pendingSwapCb = null;
      this._activateWeapon(nextId);
      this.swapT = this.swapDurIn;
      if (onSwapIn) onSwapIn();
      return;
    }
    this.pendingSwap = nextId;
    this.pendingSwapCb = onSwapIn || null;
    this.swapT = this.swapDur;
  }

  /** Resolve any in-flight swap immediately (applies the pending weapon and its callback). */
  cancelSwap() {
    this.swapT = 0;
    if (!this.pendingSwap) return;
    const nextId = this.pendingSwap;
    const cb = this.pendingSwapCb;
    this.pendingSwap = null;
    this.pendingSwapCb = null;
    this._activateWeapon(nextId);
    if (cb) cb();
  }

  setWeapon(id, { instant = false } = {}) {
    this.pendingSwap = null;
    this.pendingSwapCb = null;
    this._activateWeapon(id);
    // Non-instant single-phase raise (used by respawn); switch input uses startSwap().
    this.swapT = instant ? 0 : this.swapDurIn;
    if (instant) {
      const d = this.viewRifle.userData;
      this.viewRifle.position.set(...d.hipPos);
      this.viewRifle.rotation.set(0.022, 0.036, -0.025);
    }
  }

  setShowcase(on) {
    this.showcaseMode = on;
    if (on) this.scopeBlendValue = 0;
    this._syncVisibility();
    this.muzzleFlash.visible = true;
  }

  setVisible(v) {
    this.root.visible = v;
  }

  setFireMode(mode) {
    this.fireMode = mode === 'single' ? 'single' : 'auto';
  }

  getFinish() {
    return this.finishId;
  }

  setFinish(finishId = 'factory') {
    const id = Object.prototype.hasOwnProperty.call(FINISH_PRESETS, finishId) ? finishId : 'factory';
    const M = this.materials;
    const baseline = M ? MAT_BASELINES.get(M) : null;
    if (M && baseline) {
      for (const key of FINISH_MAT_KEYS) {
        const mat = M[key];
        const b = baseline[key];
        if (!mat || !b) continue;
        mat.color.copy(b.color);
        mat.metalness = b.metalness;
        mat.roughness = b.roughness;
        mat.emissive.copy(b.emissive);
        mat.emissiveIntensity = b.emissiveIntensity;
        mat.envMapIntensity = b.envMapIntensity;
      }
      const preset = FINISH_PRESETS[id];
      if (preset) {
        for (const key of FINISH_MAT_KEYS) {
          const ov = preset[key];
          const mat = M[key];
          if (!ov || !mat) continue;
          if (ov.color !== undefined) mat.color.setHex(ov.color);
          if (ov.metalness !== undefined) mat.metalness = ov.metalness;
          if (ov.roughness !== undefined) mat.roughness = ov.roughness;
          if (ov.emissive !== undefined) mat.emissive.setHex(ov.emissive);
          if (ov.emissiveIntensity !== undefined) mat.emissiveIntensity = ov.emissiveIntensity;
          if (ov.envMapIntensity !== undefined) mat.envMapIntensity = ov.envMapIntensity;
        }
      }
    }
    this.finishId = id;
    return this.finishId;
  }

  pulseShellLoad() {
    this.shellLoadPulse = 1;
  }

  reset() {
    this.ads = 0;
    this.sprint = 0;
    this.lowered = 0;
    this.scopeBlendValue = 0;
    this.kickZ = 0;
    this.kickZVel = 0;
    this.kickPitch = 0;
    this.kickPitchVel = 0;
    this.kickRoll = 0;
    this.kickRollVel = 0;
    this.kickYaw = 0;
    this.kickYawVel = 0;
    this.landOffset = 0;
    this.landVel = 0;
    this.boltCycle = 0;
    this.pumpCycle = 0;
    this.boltActionT = 0;
    this.shellLoadPulse = 0;
    this.triggerPull = 0;
    this.strafeTilt = 0;
    this.swapT = 0;
    this.pendingSwap = null;
    this.pendingSwapCb = null;
    this.reloadActive = false;
    this.reloadT = 0;
    this.boltBack = 0;
    this.inspectActive = false;
    this.inspectT = 0;
    this.swayX = 0;
    this.swayY = 0;
    this.swayTX = 0;
    this.swayTY = 0;
    this.swayVX = 0;
    this.swayVY = 0;
    this.tacSprint = 0;
    this.sprintExitT = 0;
    this._wasSprint = false;
    this.flash = 0;
    this.muzzleFlash.intensity = 0;
    for (const id of Object.keys(this.viewModels)) {
      const vr = this.viewModels[id];
      const d = vr.userData;
      vr.position.set(...d.hipPos);
      vr.rotation.set(0.022, 0.036, -0.025);
      d.magazine.position.set(d.magazine.position.x, d.magBaseY, d.magazine.position.z);
      d.magazine.rotation.set(0, 0, 0);
      d.magazine.visible = true;
      d.bolt.position.copy(d.boltBasePos);
      d.bolt.rotation.set(0, 0, 0);
      d.trigger.rotation.x = 0;
      d.selector.rotation.x = this.fireMode === 'single' ? d.selSingle : d.selAuto;
      if (d.pump) d.pump.position.z = -0.31;
      if (d.leftHand && d.leftBasePos) {
        d.leftHand.position.copy(d.leftBasePos);
        d.leftHand.rotation.copy(d.leftBaseRot);
      }
    }
    this.selectorAngle = this.fireMode === 'single' ? this.viewRifle.userData.selSingle : this.viewRifle.userData.selAuto;
    this._syncVisibility();
  }

  onFire(spec = null) {
    this.inspectActive = false;
    const zScale = spec ? spec.kickZ / 0.045 : 1.0;
    const pScale = spec ? spec.kickPitch / 0.052 : 1.0;
    this.kickZVel = Math.min(3.4, this.kickZVel + 1.08 * zScale);
    this.kickPitchVel = Math.min(3.6, this.kickPitchVel + 1.15 * pScale);
    const rollDir = (this.shots % 2 === 0 ? 1 : -1) * (0.45 + Math.random() * 0.55);
    this.kickRollVel = clamp(this.kickRollVel + rollDir * 0.58 * pScale, -2.4, 2.4);
    this.kickYawVel = clamp(this.kickYawVel + (Math.random() - 0.5) * 0.42 * pScale, -1.6, 1.6);
    this.boltCycle = 1;
    if (this.weaponId === 'shotgun') this.pumpCycle = 1;
    if (this.weaponId === 'sniper') this.boltActionT = 1;
    this.triggerPull = 1;
    this.shots++;
    this.flash = 1;
    const fScale = spec && spec.flashScale ? spec.flashScale : 1;
    this.muzzleFlash.intensity = 26 * clamp(pScale, 0.7, 1.45) * (0.75 + 0.35 * fScale);
  }

  onLand(impactSpeed = 5) {
    const strength = clamp(impactSpeed / 10, 0.2, 1.25);
    this.landVel -= strength * 0.36 * (0.75 + 0.35 * this.heft);
  }

  startReload(duration = 2.45, isEmpty = true) {
    this.inspectActive = false;
    this.reloadActive = true;
    this.reloadIsEmpty = !!isEmpty;
    this.reloadT = 0;
    this.reloadDur = duration;
  }

  cancelReload() {
    this.reloadActive = false;
    this.shellLoadPulse = 0;
    const d = this.viewRifle.userData;
    d.magazine.visible = true;
    d.magazine.position.set(d.magazine.position.x, d.magBaseY, d.magazine.position.z);
    d.magazine.rotation.set(0, 0, 0);
    d.bolt.position.copy(d.boltBasePos);
    d.bolt.rotation.set(0, 0, 0);
    if (d.pump) d.pump.position.z = -0.31;
    if (d.leftHand && d.leftBasePos) {
      d.leftHand.position.copy(d.leftBasePos);
      d.leftHand.rotation.copy(d.leftBaseRot);
    }
    this.boltBack = 0;
  }

  startInspect() {
    if (this.reloadActive || this.showcaseMode || this.swapT > 0 || this.pendingSwap) return;
    this.inspectActive = true;
    this.inspectT = 0;
  }

  cancelInspect() {
    this.inspectActive = false;
  }

  addLook(dx, dy) {
    // Heavier weapons swing further and trail the camera more before settling.
    const k = 0.0003 * (0.82 + 0.42 * this.heft);
    const limX = 0.072 * this.heft;
    const limY = 0.056 * this.heft;
    this.swayTX = clamp(this.swayTX + dx * k, -limX, limX);
    this.swayTY = clamp(this.swayTY + dy * k, -limY, limY);
  }

  addMoveBob(amount) {
    this.bobAmp = clamp(amount, 0, 1);
  }

  /** World position of the active weapon's muzzle (after camera matrices are current). */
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

  update(dt, { adsTarget = 0, sprinting = false, tacSprinting = false, moving = false, speed = 0, grounded = true, crouching = false, alive = true, strafe = 0 } = {}) {
    this.time += dt;
    const d = this.viewRifle.userData;

    if (this.showcaseMode) {
      const t = this.time;
      const sr = this.showRifle;
      sr.position.set(0.56 + Math.sin(t * 0.45) * 0.012, 0.035 + Math.sin(t * 0.7) * 0.014, -1.62);
      sr.rotation.set(0.15 + Math.sin(t * 0.52) * 0.012, 0.56 + Math.sin(t * 0.33) * 0.03, -0.075);
      sr.scale.setScalar(this.weaponId === 'mp5' ? 1.12 : this.weaponId === 'sniper' ? 0.96 : 1.04);
      sr.updateMatrixWorld();
      return;
    }

    if (sprinting || tacSprinting || adsTarget > 0.2 || !alive || this.reloadActive) this.inspectActive = false;

    const adsGoal = alive && this.swapT <= 0 ? adsTarget : 0;
    this.ads += (adsGoal - this.ads) * (1 - Math.exp(-dt * (adsGoal > this.ads ? 11.5 / this.heft : 12)));
    // Sprint blend: fast lower into a sprint, slower raise with a short settle dip coming out.
    if (!this._wasSprint && sprinting && alive) this.sprintExitT = 0;
    if (this._wasSprint && !sprinting && alive && this.sprint > 0.35) this.sprintExitT = 0.17;
    this._wasSprint = sprinting;
    if (this.sprintExitT > 0) this.sprintExitT = Math.max(0, this.sprintExitT - dt);
    this.sprint += ((sprinting ? 1 : 0) - this.sprint) * (1 - Math.exp(-dt * (sprinting ? 11 : 8.5)));
    this.tacSprint += ((tacSprinting ? 1 : 0) - this.tacSprint) * (1 - Math.exp(-dt * (tacSprinting ? 9.5 : 7.5)));
    this.lowered += ((alive ? 0 : 1) - this.lowered) * (1 - Math.exp(-dt * 8));
    if (this.swapT > 0) this.swapT = Math.max(0, this.swapT - dt);
    // Hand-off: once the outgoing weapon is below the view, activate the incoming one.
    if (this.pendingSwap && this.swapT <= this.swapDurIn) {
      const nextId = this.pendingSwap;
      const cb = this.pendingSwapCb;
      this.pendingSwap = null;
      this.pendingSwapCb = null;
      this._activateWeapon(nextId);
      if (cb) cb();
    }

    // Smooth optical scope blend for sniper ADS
    const scopeGoal = d.hasScope && alive && this.ads > 0.72 && !this.reloadActive ? 1 : 0;
    this.scopeBlendValue += (scopeGoal - this.scopeBlendValue) * (1 - Math.exp(-dt * 18));
    if (this.scopeBlendValue < 0.01) this.scopeBlendValue = 0;
    this.viewRifle.visible = this.scopeBlendValue < 0.65;

    // Substep springs lightly if dt is large so recoil never explodes at low FPS
    const sub = dt > 0.025 ? 2 : 1;
    const sdt = dt / sub;
    for (let s = 0; s < sub; s++) {
      [this.kickZ, this.kickZVel] = stepSpring(this.kickZ, this.kickZVel, 0, 290, 22, sdt);
      [this.kickPitch, this.kickPitchVel] = stepSpring(this.kickPitch, this.kickPitchVel, 0, 250, 20, sdt);
      [this.kickRoll, this.kickRollVel] = stepSpring(this.kickRoll, this.kickRollVel, 0, 220, 18, sdt);
      [this.kickYaw, this.kickYawVel] = stepSpring(this.kickYaw, this.kickYawVel, 0, 210, 18, sdt);
      [this.landOffset, this.landVel] = stepSpring(this.landOffset, this.landVel, 0, 130, 15, sdt);
    }

    this.boltCycle = Math.max(0, this.boltCycle - dt * 13.5);
    if (this.pumpCycle > 0) this.pumpCycle = Math.max(0, this.pumpCycle - dt / 0.58);
    if (this.boltActionT > 0) this.boltActionT = Math.max(0, this.boltActionT - dt / 0.95);
    this.shellLoadPulse = Math.max(0, this.shellLoadPulse - dt * 4.5);
    this.triggerPull = Math.max(0, this.triggerPull - dt * 14);
    this.strafeTilt += (strafe - this.strafeTilt) * (1 - Math.exp(-dt * 8));
    // Inertia sway: the weapon chases the look offset through an under-damped spring,
    // so flicking the camera makes the barrel lag and settle like a held rifle.
    const heft = this.heft;
    const swayStiff = 150 / (0.72 + 0.45 * heft);
    const swayDamp = 14 + 3.5 * heft;
    this.swayVX += ((this.swayTX - this.swayX) * swayStiff - this.swayVX * swayDamp) * dt;
    this.swayVY += ((this.swayTY - this.swayY) * swayStiff - this.swayVY * swayDamp) * dt;
    this.swayX += this.swayVX * dt;
    this.swayY += this.swayVY * dt;
    this.swayTX *= Math.exp(-dt * 7.5);
    this.swayTY *= Math.exp(-dt * 7.5);
    this.flash = Math.max(0, this.flash - dt * 18);
    this.muzzleFlash.intensity = this.flash * 26;

    const ads = smooth(clamp(this.ads, 0, 1));
    const sprint = smooth(clamp(this.sprint, 0, 1));

    // Idle breathing + walk bob, scaled by the weight of the weapon in hand.
    const heftBob = 0.8 + 0.32 * heft;
    const targetBob = moving && grounded ? clamp(speed / 5.5, 0.25, 1) * (1 - ads * 0.8) : 0;
    this.bobAmp += (targetBob - this.bobAmp) * (1 - Math.exp(-dt * 9));
    this.bobPhase += dt * (5.6 + speed * 1.05) * (sprinting || tacSprinting ? 1.14 : 1);
    const bobX = Math.cos(this.bobPhase) * 0.0085 * this.bobAmp * heftBob;
    const bobY = Math.abs(Math.sin(this.bobPhase)) * 0.0075 * this.bobAmp * heftBob;
    const bobRoll = Math.cos(this.bobPhase) * 0.0055 * this.bobAmp * heft;
    const breath = Math.sin(this.time * 1.75) * 0.0024 * (0.75 + 0.4 * heft) * (1 - ads * 0.82);
    const breathRoll = Math.sin(this.time * 1.12) * 0.0017 * (0.6 + 0.45 * heft) * (1 - ads * 0.86);

    // Inspect choreography (KeyF) — per-weapon profile, heavier guns turn slower.
    let insp = 0;
    let inspRoll = 0;
    let inspYaw = 0;
    let inspPitch = 0;
    if (this.inspectActive) {
      const iprof = INSPECT_PROFILES[this.weaponId] || INSPECT_PROFILES.default;
      this.inspectT += dt;
      const ip = clamp(this.inspectT / (this.inspectDur * iprof.dur), 0, 1);
      insp = smooth(clamp(ip / 0.16, 0, 1)) * (1 - smooth(clamp((ip - 0.82) / 0.18, 0, 1)));
      inspRoll = Math.sin(clamp((ip - 0.08) / 0.84, 0, 1) * Math.PI * 2) * iprof.roll;
      inspYaw = Math.sin(clamp((ip - 0.05) / 0.9, 0, 1) * Math.PI) * iprof.yaw;
      inspPitch = Math.sin(clamp((ip - 0.1) / 0.8, 0, 1) * Math.PI) * iprof.pitch;
      if (ip >= 1) this.inspectActive = false;
    }

    // Reload choreography (mag rock-and-lock OR shotgun shell-by-shell)
    let reloadPose = 0;
    let reloadTilt = 0;
    let magOffsetY = 0;
    let magOffsetZ = 0;
    let magTilt = 0;
    let magVisible = true;
    let boltPull = 0;
    let sniperLift = 0;
    let lhOffX = 0;
    let lhOffY = 0;
    let lhOffZ = 0;
    let lhRotX = 0;
    let lhRotZ = 0;

    if (this.reloadActive) {
      this.reloadT += dt;
      if (this.weaponId === 'shotgun') {
        reloadPose = 0.72;
        reloadTilt = 0.65;
        const p = Math.sin(this.shellLoadPulse * Math.PI);
        lhOffX = 0.025 + p * 0.01;
        lhOffY = -0.10 + p * 0.085;
        lhOffZ = 0.28 - p * 0.02;
        lhRotX = 0.35;
      } else if (this.weaponId === 'sniper') {
        // SIBAT-308 bolt-action reload: swap the 5-rd box magazine, then — when the
        // rifle ran dry — lift, pull, push and lock the bolt with the left hand
        // riding the bolt knob to chamber the first round.
        const p = clamp(this.reloadT / this.reloadDur, 0, 1);
        const isEmpty = this.reloadIsEmpty;
        const magEnd = isEmpty ? 0.62 : 0.86;
        const mp = clamp(p / magEnd, 0, 1);
        reloadPose = smooth(clamp(p / 0.10, 0, 1)) * (1 - smooth(clamp((p - 0.90) / 0.10, 0, 1)));
        reloadTilt = Math.sin(clamp(p / 0.92, 0, 1) * Math.PI);

        // Magazine swap: the glove cups the mag floorplate and rides it down and back up.
        const grabY = -0.062;
        const grabZ = 0.216;
        const drop = 0.19;
        if (mp < 0.10) {
          const q = smooth(mp / 0.10);
          lhOffY = grabY * q;
          lhOffZ = grabZ * q;
          lhRotX = 0.34 * q;
        } else if (mp < 0.29) {
          const q = smooth((mp - 0.10) / 0.19);
          magOffsetY = -q * drop;
          magTilt = -q * 0.24;
          lhOffY = grabY - q * drop;
          lhOffZ = grabZ;
          lhRotX = 0.34;
          if (q > 0.8) magVisible = false;
        } else if (mp < 0.41) {
          magVisible = false;
          lhOffY = grabY - drop;
          lhOffZ = grabZ;
          lhRotX = 0.34;
        } else if (mp < 0.64) {
          const q = smooth((mp - 0.41) / 0.23);
          const inv = 1 - q;
          magOffsetY = -inv * drop;
          magTilt = -inv * 0.24;
          lhOffY = grabY - inv * drop;
          lhOffZ = grabZ;
          lhRotX = 0.34;
        } else if (mp < 0.76) {
          const seat = clamp((mp - 0.64) / 0.11, 0, 1);
          magOffsetY = Math.sin(seat * Math.PI) * 0.012;
          lhOffY = grabY;
          lhOffZ = grabZ;
          lhRotX = 0.34;
        } else {
          const ret = smooth((mp - 0.76) / 0.22);
          lhOffY = grabY * (1 - ret);
          lhOffZ = grabZ * (1 - ret);
          lhRotX = 0.34 * (1 - ret);
        }

        if (isEmpty && p >= 0.62) {
          const bp = clamp((p - 0.62) / 0.38, 0, 1);
          let lift = 0;
          let pull = 0;
          if (bp >= 0.14 && bp < 0.26) lift = smooth((bp - 0.14) / 0.12);
          else if (bp >= 0.26 && bp < 0.60) lift = 1;
          else if (bp >= 0.60 && bp < 0.72) lift = 1 - smooth((bp - 0.60) / 0.12);
          if (bp >= 0.26 && bp < 0.40) pull = smooth((bp - 0.26) / 0.14);
          else if (bp >= 0.40 && bp < 0.44) pull = 1;
          else if (bp >= 0.44 && bp < 0.58) pull = 1 - smooth((bp - 0.44) / 0.14);
          const theta = lift * 0.78;
          // Track the bolt knob through lift + pull so the glove stays wrapped on it.
          const knobX = 0.056 * Math.cos(theta) + 0.018 * Math.sin(theta);
          const knobY = d.boltBasePos.y + 0.056 * Math.sin(theta) - 0.018 * Math.cos(theta);
          const knobZ = 0.049 + pull * 0.09;
          const go = bp < 0.14 ? smooth(bp / 0.14) : bp < 0.72 ? 1 : 1 - smooth(clamp((bp - 0.72) / 0.24, 0, 1));
          lhOffX = (knobX - 0.020 - d.leftBasePos.x) * go;
          lhOffY = (knobY + 0.006 - d.leftBasePos.y) * go;
          lhOffZ = (knobZ - d.leftBasePos.z) * go;
          lhRotX = -0.08 * go;
          lhRotZ = 0.44 * go;
          boltPull = pull;
          sniperLift = theta;
        }

        if (p >= 1) {
          this.reloadActive = false;
          this.boltBack = 0;
        }
      } else {
        const p = clamp(this.reloadT / this.reloadDur, 0, 1);
        const isEmpty = this.reloadIsEmpty;
        reloadPose = smooth(clamp(p / 0.14, 0, 1)) * (1 - smooth(clamp((p - (isEmpty ? 0.86 : 0.82)) / (isEmpty ? 0.14 : 0.18), 0, 1)));
        reloadTilt = Math.sin(clamp((p - 0.04) / (isEmpty ? 0.84 : 0.78), 0, 1) * Math.PI);

        const tOutEnd = isEmpty ? 0.25 : 0.30;
        const tHiddenEnd = isEmpty ? 0.39 : 0.46;
        const tInEnd = isEmpty ? 0.57 : 0.68;

        if (p < 0.09) {
          const reach = smooth(p / 0.09);
          lhOffY = -reach * 0.11;
          lhOffZ = reach * 0.19;
          lhRotX = reach * 0.3;
        } else if (p < tOutEnd) {
          const q = smooth((p - 0.09) / (tOutEnd - 0.09));
          magTilt = -Math.sin(q * Math.PI * 0.5) * 0.52;
          magOffsetY = -q * q * 0.35;
          magOffsetZ = q * 0.055;
          lhOffY = -0.11 - q * 0.18;
          lhOffZ = 0.19 + q * 0.05;
          lhRotX = 0.3 - q * 0.45;
          if (q > 0.72) magVisible = false;
        } else if (p < tHiddenEnd) {
          magVisible = false;
          lhOffY = -0.28;
          lhOffZ = 0.22;
        } else if (p < tInEnd) {
          const q = smooth((p - tHiddenEnd) / (tInEnd - tHiddenEnd));
          const inv = 1 - q;
          magOffsetY = -inv * 0.36;
          magOffsetZ = -inv * 0.035;
          magTilt = -inv * 0.48;
          lhOffY = -0.11 - inv * 0.18;
          lhOffZ = 0.18 - inv * 0.02;
          lhRotX = 0.22 - inv * 0.32;
        } else if (p < tInEnd + 0.09) {
          const seat = clamp((p - tInEnd) / 0.08, 0, 1);
          magOffsetY = Math.sin(seat * Math.PI) * 0.011;
          if (!isEmpty) {
            const ret = smooth(seat);
            lhOffY = -0.11 * (1 - ret);
            lhOffZ = 0.18 * (1 - ret);
            lhRotX = 0.22 * (1 - ret);
          } else {
            lhOffX = seat * 0.09;
            lhOffY = -0.11 + seat * 0.22;
            lhOffZ = 0.18 + seat * 0.03;
            lhRotZ = -seat * 0.4;
          }
        }

        if (isEmpty) {
          if (p > 0.66 && p < 0.83) {
            const q = smooth(clamp((p - 0.66) / 0.08, 0, 1));
            const r = smooth(clamp((p - 0.75) / 0.08, 0, 1));
            boltPull = q * (1 - r);
            lhOffX = 0.09;
            lhOffY = 0.11;
            lhOffZ = 0.21 + boltPull * 0.085;
            lhRotZ = -0.4;
          } else if (p >= 0.83) {
            const ret = smooth(clamp((p - 0.83) / 0.15, 0, 1));
            lhOffX = 0.09 * (1 - ret);
            lhOffY = 0.11 * (1 - ret);
            lhOffZ = 0.21 * (1 - ret);
            lhRotZ = -0.4 * (1 - ret);
          }
        } else if (p >= tInEnd + 0.09) {
          lhOffX = 0;
          lhOffY = 0;
          lhOffZ = 0;
        }

        if (p >= 1) {
          this.reloadActive = false;
          this.boltBack = 0;
        }
      }
    }

    // Shotgun pump rack motion
    let pumpOff = 0;
    if (d.pump && this.pumpCycle > 0) {
      const pt = 1 - this.pumpCycle;
      if (pt > 0.18 && pt < 0.86) {
        const u = (pt - 0.18) / 0.68;
        pumpOff = Math.sin(u * Math.PI) * 0.085;
        lhOffZ += pumpOff;
      }
      d.pump.position.z = -0.31 + pumpOff;
    } else if (d.pump) {
      d.pump.position.z = -0.31;
    }

    // Magazine transform
    d.magazine.visible = magVisible;
    d.magazine.position.y = d.magBaseY + magOffsetY;
    d.magazine.rotation.set(magTilt, 0, 0);
    if (this.weaponId === 'akm') d.magazine.position.z = magOffsetZ;

    // Reciprocate bolt (or lift/cycle sniper bolt handle)
    if (this.weaponId === 'sniper' && this.boltActionT > 0) {
      const bt = 1 - this.boltActionT;
      let lift = 0;
      let pull = 0;
      if (bt < 0.22) lift = smooth(bt / 0.22);
      else if (bt < 0.52) { lift = 1; pull = smooth((bt - 0.22) / 0.3); }
      else if (bt < 0.80) { lift = 1; pull = 1 - smooth((bt - 0.52) / 0.28); }
      else lift = 1 - smooth((bt - 0.80) / 0.20);
      d.bolt.position.set(d.boltBasePos.x, d.boltBasePos.y, d.boltBasePos.z + pull * 0.072);
      d.bolt.rotation.z = lift * 0.78;
    } else {
      const cycleZ = Math.sin(this.boltCycle * Math.PI) * (this.weaponId === 'shotgun' ? 0.045 : 0.072);
      d.bolt.position.set(d.boltBasePos.x + boltPull * 0.003, d.boltBasePos.y, d.boltBasePos.z + Math.max(boltPull * 0.09, cycleZ));
      d.bolt.rotation.z = sniperLift;
    }

    // Trigger squeeze
    d.trigger.rotation.x = this.triggerPull * 0.28;

    // Selector snap
    const targetSel = this.fireMode === 'single' ? d.selSingle : d.selAuto;
    this.selectorAngle += (targetSel - this.selectorAngle) * (1 - Math.exp(-dt * 22));
    d.selector.rotation.x = this.selectorAngle;

    if (d.leftHand && d.leftBasePos) {
      d.leftHand.position.set(d.leftBasePos.x + lhOffX, d.leftBasePos.y + lhOffY, d.leftBasePos.z + lhOffZ);
      d.leftHand.rotation.set(d.leftBaseRot.x + lhRotX, d.leftBaseRot.y, d.leftBaseRot.z + lhRotZ);
    }

    // Pose blending — ADS aligns camera ray (0,0,-1) directly through active weapon sights
    const hp = d.hipPos;
    const ap = d.adsPos;
    let px = lerp(hp[0] + bobX, ap[0] + bobX * 0.18, ads);
    let py = lerp(hp[1] + bobY + breath, ap[1] + bobY * 0.18 + breath * 0.16, ads);
    let pz = lerp(hp[2], ap[2], ads);

    let rx = lerp(0.022, 0.0, ads);
    let ry = lerp(0.036, 0.0, ads);
    let rz = lerp(-0.025, 0.0, ads);

    // Weapon switch: phase 1 drops the outgoing gun away, phase 2 raises the new one
    // from low-ready with a roll and a small settle.
    if (this.swapT > 0) {
      if (this.swapT > this.swapDurIn) {
        const u = clamp((this.swapDur - this.swapT) / (this.swapDur - this.swapDurIn), 0, 1);
        const drop = u * u * (3 - 2 * u);
        px += drop * 0.07;
        py -= drop * 0.6;
        pz += drop * 0.05;
        rx -= drop * 0.8;
        ry += drop * 0.3;
        rz -= drop * 0.72;
      } else {
        const v = clamp(1 - this.swapT / this.swapDurIn, 0, 1);
        const raise = Math.pow(1 - v, 2.6);
        const early = (1 - v) * (1 - v);
        px += raise * 0.08;
        py -= raise * 0.62;
        pz += raise * 0.05;
        rx -= early * 0.85;
        ry += raise * 0.32;
        rz -= raise * 0.78;
        const settle = Math.sin(clamp((v - 0.62) / 0.38, 0, 1) * Math.PI) * 0.03;
        py -= settle;
        rx -= settle * 1.3;
      }
    }

    // Sprint sweep: normal sprint lifts the muzzle across the chest, tactical sprint
    // drops the weapon into a deep low-ready carry.
    px = lerp(px, 0.15, sprint * 0.86);
    py = lerp(py, -0.255, sprint * 0.86);
    pz = lerp(pz, -0.42, sprint * 0.7);
    rx = lerp(rx, -0.26, sprint * 0.82);
    ry = lerp(ry, 0.58, sprint * 0.82);
    rz = lerp(rz, 0.23, sprint * 0.82);

    const tac = smooth(clamp(this.tacSprint, 0, 1));
    if (tac > 0.001) {
      px = lerp(px, 0.23, tac);
      py = lerp(py, -0.35, tac);
      pz = lerp(pz, -0.4, tac);
      rx = lerp(rx, -0.5, tac);
      ry = lerp(ry, 0.92, tac);
      rz = lerp(rz, 0.46, tac);
    }

    // Short dip as the weapon comes back up out of a sprint
    if (this.sprintExitT > 0) {
      const dip = Math.sin((this.sprintExitT / 0.17) * Math.PI);
      py -= dip * 0.035;
      rx -= dip * 0.09;
    }

    // Crouch settles weapon gently
    if (crouching) py -= 0.006 * (1 - ads);

    // Landing dip impulse, deeper for heavier guns
    const heftKick = 0.72 + 0.4 * heft;
    py += this.landOffset * 0.28 * heftKick;
    rx -= this.landOffset * 0.45 * heftKick;

    // Reload pose
    if (reloadPose > 0) {
      px += reloadPose * 0.03;
      py += reloadPose * 0.04;
      pz += reloadPose * 0.032;
      rx += reloadPose * 0.14;
      rz += reloadTilt * 0.42;
      ry += reloadTilt * 0.16;
    }

    // Weapon inspection pose
    if (insp > 0) {
      px += insp * -0.1;
      py += insp * 0.065;
      pz += insp * 0.05;
      ry += inspYaw;
      rz += inspRoll;
      rx += insp * 0.12 + inspPitch;
    }

    // Strafe inertia tilt + look sway (reduced when aiming) + bob/breath roll
    const swayMul = 1 - ads * 0.72;
    const heftSway = swayMul * (0.72 + 0.34 * heft);
    rz += -this.strafeTilt * 0.032 * swayMul * (0.8 + 0.3 * heft) + bobRoll + breathRoll;
    px += -this.strafeTilt * 0.01 * swayMul;
    ry += this.swayX * 1.3 * heftSway;
    rx += this.swayY * 1.15 * heftSway;
    rz += -this.strafeTilt * 0.002 - this.swayX * 0.85 * heftSway;
    px += -this.swayX * 0.09 * heftSway;

    // Spring-driven firing kick: rearward push + muzzle rise + roll/yaw torque
    pz += this.kickZ * 0.58 * (1 - ads * 0.34);
    py += this.kickZ * 0.14 * (1 - ads * 0.4);
    rx += this.kickPitch * 0.78 * (1 - ads * 0.42);
    rz += this.kickRoll * 0.28 * (1 - ads * 0.35);
    ry += this.kickYaw * 0.18 * (1 - ads * 0.35);

    // Death lowers weapon out of view
    py -= this.lowered * 0.36;
    rx -= this.lowered * 0.55;

    this.viewRifle.position.set(px, py, pz);
    this.viewRifle.rotation.set(rx, ry, rz);
    this.muzzleFlash.position.set(px, py + 0.04, pz - 0.5);
  }
}
