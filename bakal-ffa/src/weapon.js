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

function buildHands(rifle, M) {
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

  /* Right hand wrapped around the pistol grip */
  const rightHand = new THREE.Group();
  rightHand.position.set(0.004, -0.112, 0.108);
  rightHand.rotation.x = -0.23;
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
  limb(0.042, [0.046, -0.072, 0.095], [0.115, -0.175, 0.145], M.sleeve, rightHand, [0.95, 0.9]);
  cuffR.renderOrder = 1;

  /* Left hand cupping the lower handguard (articulated separately for reload) */
  const leftHand = new THREE.Group();
  leftHand.position.set(-0.006, -0.064, -0.222);
  leftHand.rotation.set(0.08, 0.06, -0.16);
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
  limb(0.043, [-0.046, -0.048, 0.098], [-0.175, -0.185, 0.345], M.sleeve, leftHand, [0.95, 0.9]);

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
  if (rightHand) mergeRigidMeshes(rightHand);
  const moving = new Set([selector, bolt, trigger, magazine]);
  if (leftHand) moving.add(leftHand);
  if (rightHand) moving.add(rightHand);
  mergeRigidMeshes(rifle, moving);

  rifle.traverse((o) => {
    if (o.isMesh) {
      o.frustumCulled = false;
      o.castShadow = false;
      o.receiveShadow = false;
    }
  });

  rifle.userData = { M, magazine, bolt, selector, trigger, leftHand, rightHand, leftBasePos, leftBaseRot, muzzle, eject, cover };
  return rifle;
}

/* ---------------------------------------------------------------------------
   First-person rig + menu showcase. Attaches both rifles to the camera.
   --------------------------------------------------------------------------- */

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);

function stepSpring(val, vel, target, stiffness, damping, dt) {
  const force = (target - val) * stiffness - vel * damping;
  const nextVel = vel + force * dt;
  return [val + nextVel * dt, nextVel];
}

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
    this.lowered = 0;
    this.fireMode = 'auto';
    this.selectorAngle = 0.04;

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
    this.triggerPull = 0;
    this.strafeTilt = 0;

    this.reloadActive = false;
    this.reloadIsEmpty = true;
    this.reloadT = 0;
    this.reloadDur = 2.45;
    this.boltBack = 0;

    this.inspectActive = false;
    this.inspectT = 0;
    this.inspectDur = 2.8;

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
    this.muzzleFlash.visible = true;
  }

  setVisible(v) {
    this.root.visible = v;
  }

  setFireMode(mode) {
    this.fireMode = mode === 'single' ? 'single' : 'auto';
  }

  reset() {
    this.ads = 0;
    this.sprint = 0;
    this.lowered = 0;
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
    this.triggerPull = 0;
    this.strafeTilt = 0;
    this.reloadActive = false;
    this.reloadT = 0;
    this.boltBack = 0;
    this.inspectActive = false;
    this.inspectT = 0;
    this.swayX = 0;
    this.swayY = 0;
    this.flash = 0;
    this.muzzleFlash.intensity = 0;
    this.selectorAngle = this.fireMode === 'single' ? 0.16 : 0.04;
    this.viewRifle.position.set(0.25, -0.205, -0.54);
    this.viewRifle.rotation.set(0.022, 0.036, -0.025);
    const d = this.viewRifle.userData;
    d.magazine.position.set(0, -0.035, 0);
    d.magazine.rotation.set(0, 0, 0);
    d.magazine.visible = true;
    d.bolt.position.set(0, 0.038, -0.055);
    d.trigger.rotation.x = 0;
    d.selector.rotation.x = this.selectorAngle;
    if (d.leftHand && d.leftBasePos) {
      d.leftHand.position.copy(d.leftBasePos);
      d.leftHand.rotation.copy(d.leftBaseRot);
    }
  }

  onFire() {
    this.inspectActive = false;
    this.kickZVel = Math.min(2.2, this.kickZVel + 1.08);
    this.kickPitchVel = Math.min(2.4, this.kickPitchVel + 1.15);
    const rollDir = (this.shots % 2 === 0 ? 1 : -1) * (0.45 + Math.random() * 0.55);
    this.kickRollVel = clamp(this.kickRollVel + rollDir * 0.58, -1.8, 1.8);
    this.kickYawVel = clamp(this.kickYawVel + (Math.random() - 0.5) * 0.42, -1.2, 1.2);
    this.boltCycle = 1;
    this.triggerPull = 1;
    this.shots++;
    this.flash = 1;
    this.muzzleFlash.intensity = 26;
  }

  onLand(impactSpeed = 5) {
    const strength = clamp(impactSpeed / 10, 0.2, 1.25);
    this.landVel -= strength * 0.36;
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
    const d = this.viewRifle.userData;
    d.magazine.visible = true;
    d.magazine.position.set(0, -0.035, 0);
    d.magazine.rotation.set(0, 0, 0);
    d.bolt.position.set(0, 0.038, -0.055);
    if (d.leftHand && d.leftBasePos) {
      d.leftHand.position.copy(d.leftBasePos);
      d.leftHand.rotation.copy(d.leftBaseRot);
    }
    this.boltBack = 0;
  }

  startInspect() {
    if (this.reloadActive || this.showcaseMode) return;
    this.inspectActive = true;
    this.inspectT = 0;
  }

  cancelInspect() {
    this.inspectActive = false;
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

  update(dt, { adsTarget = 0, sprinting = false, moving = false, speed = 0, grounded = true, crouching = false, alive = true, strafe = 0 } = {}) {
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

    if (sprinting || adsTarget > 0.2 || !alive || this.reloadActive) this.inspectActive = false;

    const adsGoal = alive ? adsTarget : 0;
    this.ads += (adsGoal - this.ads) * (1 - Math.exp(-dt * (adsGoal > this.ads ? 14 : 10)));
    this.sprint += ((sprinting ? 1 : 0) - this.sprint) * (1 - Math.exp(-dt * 9));
    this.lowered += ((alive ? 0 : 1) - this.lowered) * (1 - Math.exp(-dt * 8));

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
    this.triggerPull = Math.max(0, this.triggerPull - dt * 14);
    this.strafeTilt += (strafe - this.strafeTilt) * (1 - Math.exp(-dt * 8));
    this.swayX += (0 - this.swayX) * (1 - Math.exp(-dt * 7.5));
    this.swayY += (0 - this.swayY) * (1 - Math.exp(-dt * 7.5));
    this.flash = Math.max(0, this.flash - dt * 18);
    this.muzzleFlash.intensity = this.flash * 26;

    const ads = smooth(clamp(this.ads, 0, 1));
    const sprint = smooth(clamp(this.sprint, 0, 1));

    // Idle breathing + walk bob
    const targetBob = moving && grounded ? clamp(speed / 5.5, 0.25, 1) * (1 - ads * 0.78) : 0;
    this.bobAmp += (targetBob - this.bobAmp) * (1 - Math.exp(-dt * 9));
    this.bobPhase += dt * (5.6 + speed * 1.15) * (sprinting ? 1.12 : 1);
    const bobX = Math.cos(this.bobPhase) * 0.0085 * this.bobAmp;
    const bobY = Math.abs(Math.sin(this.bobPhase)) * 0.0075 * this.bobAmp;
    const breath = Math.sin(this.time * 1.75) * 0.0024 * (1 - ads * 0.8);

    // Inspect choreography (KeyF)
    let insp = 0;
    let inspRoll = 0;
    let inspYaw = 0;
    if (this.inspectActive) {
      this.inspectT += dt;
      const ip = clamp(this.inspectT / this.inspectDur, 0, 1);
      insp = smooth(clamp(ip / 0.18, 0, 1)) * (1 - smooth(clamp((ip - 0.82) / 0.18, 0, 1)));
      inspRoll = Math.sin(clamp((ip - 0.08) / 0.84, 0, 1) * Math.PI * 2) * 0.55;
      inspYaw = Math.sin(clamp((ip - 0.05) / 0.9, 0, 1) * Math.PI) * 0.62;
      if (ip >= 1) this.inspectActive = false;
    }

    // Authentic AKM rock-and-lock reload choreography + left-hand animation
    let reloadPose = 0;
    let reloadTilt = 0;
    let magOffsetY = 0;
    let magOffsetZ = 0;
    let magTilt = 0;
    let magVisible = true;
    let boltPull = 0;
    let lhOffX = 0;
    let lhOffY = 0;
    let lhOffZ = 0;
    let lhRotX = 0;
    let lhRotZ = 0;

    if (this.reloadActive) {
      this.reloadT += dt;
      const p = clamp(this.reloadT / this.reloadDur, 0, 1);
      const isEmpty = this.reloadIsEmpty;
      reloadPose = smooth(clamp(p / 0.14, 0, 1)) * (1 - smooth(clamp((p - (isEmpty ? 0.86 : 0.82)) / (isEmpty ? 0.14 : 0.18), 0, 1)));
      reloadTilt = Math.sin(clamp((p - 0.04) / (isEmpty ? 0.84 : 0.78), 0, 1) * Math.PI);

      // Phase windows compress smoothly for tactical reload (no bolt rack)
      const tOutEnd = isEmpty ? 0.25 : 0.30;
      const tHiddenEnd = isEmpty ? 0.39 : 0.46;
      const tInEnd = isEmpty ? 0.57 : 0.68;

      if (p < 0.09) {
        // Left hand leaves handguard to reach magazine latch
        const reach = smooth(p / 0.09);
        lhOffY = -reach * 0.11;
        lhOffZ = reach * 0.19;
        lhRotX = reach * 0.3;
      } else if (p < tOutEnd) {
        // Rock magazine forward off the front lug and pull down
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
        // Bring fresh mag up, hook front lug, rock back & lock!
        const q = smooth((p - tHiddenEnd) / (tInEnd - tHiddenEnd));
        const inv = 1 - q;
        magOffsetY = -inv * 0.36;
        magOffsetZ = -inv * 0.035;
        magTilt = -inv * 0.48; // rocked forward, pivoting flush to lock
        lhOffY = -0.11 - inv * 0.18;
        lhOffZ = 0.18 - inv * 0.02;
        lhRotX = 0.22 - inv * 0.32;
      } else if (p < tInEnd + 0.09) {
        // Seat bump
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

      // Only rack the charging handle on an EMPTY reload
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

    d.magazine.visible = magVisible;
    d.magazine.position.set(0, -0.035 + magOffsetY, magOffsetZ);
    d.magazine.rotation.set(magTilt, 0, 0);

    // Reciprocate bolt on every shot AND during empty reload
    const cycleZ = Math.sin(this.boltCycle * Math.PI) * 0.072;
    d.bolt.position.z = -0.055 + Math.max(boltPull * 0.09, cycleZ);
    d.bolt.position.x = boltPull * 0.003;

    // Trigger squeeze
    d.trigger.rotation.x = this.triggerPull * 0.28;

    // Crisp selector snap between full-auto (0.04) and semi-auto (0.16)
    const targetSel = this.fireMode === 'single' ? 0.16 : 0.04;
    this.selectorAngle += (targetSel - this.selectorAngle) * (1 - Math.exp(-dt * 22));
    d.selector.rotation.x = this.selectorAngle;

    if (d.leftHand && d.leftBasePos) {
      d.leftHand.position.set(d.leftBasePos.x + lhOffX, d.leftBasePos.y + lhOffY, d.leftBasePos.z + lhOffZ);
      d.leftHand.rotation.set(d.leftBaseRot.x + lhRotX, d.leftBaseRot.y, d.leftBaseRot.z + lhRotZ);
    }

    // Pose blending — ADS aligns camera ray (0,0,-1) directly through rear notch & front post tip (y=0.116)
    const hipPos = [0.25 + bobX, -0.205 + bobY + breath, -0.54];
    const adsPos = [0.0 + bobX * 0.18, -0.116 + bobY * 0.18 + breath * 0.16, -0.39];
    let px = lerp(hipPos[0], adsPos[0], ads);
    let py = lerp(hipPos[1], adsPos[1], ads);
    let pz = lerp(hipPos[2], adsPos[2], ads);

    let rx = lerp(0.022, 0.0, ads);
    let ry = lerp(0.036, 0.0, ads);
    let rz = lerp(-0.025, 0.0, ads);

    // Sprint sweep
    px = lerp(px, 0.15, sprint * 0.86);
    py = lerp(py, -0.255, sprint * 0.86);
    pz = lerp(pz, -0.42, sprint * 0.7);
    rx = lerp(rx, -0.26, sprint * 0.82);
    ry = lerp(ry, 0.58, sprint * 0.82);
    rz = lerp(rz, 0.23, sprint * 0.82);

    // Crouch settles the rifle gently
    if (crouching) py -= 0.006 * (1 - ads);

    // Landing dip impulse
    py += this.landOffset * 0.28;
    rx -= this.landOffset * 0.45;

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
      px += insp * -0.09;
      py += insp * 0.06;
      pz += insp * 0.04;
      ry += inspYaw;
      rz += inspRoll;
      rx += insp * 0.12;
    }

    // Strafe inertia tilt + look sway (reduced when aiming)
    const swayMul = 1 - ads * 0.68;
    rz += -this.strafeTilt * 0.032 * swayMul;
    px += -this.strafeTilt * 0.01 * swayMul;
    ry += this.swayX * 1.1 * swayMul;
    rx += this.swayY * 1.0 * swayMul;
    rz += -this.swayX * 0.7 * swayMul;
    px += -this.swayX * 0.08 * swayMul;

    // Spring-driven firing kick: rearward push + muzzle rise + roll/yaw torque
    pz += this.kickZ * 0.58 * (1 - ads * 0.34);
    py += this.kickZ * 0.14 * (1 - ads * 0.4);
    rx += this.kickPitch * 0.78 * (1 - ads * 0.42);
    rz += this.kickRoll * 0.28 * (1 - ads * 0.35);
    ry += this.kickYaw * 0.18 * (1 - ads * 0.35);

    // Death lowers the rifle out of view
    py -= this.lowered * 0.36;
    rx -= this.lowered * 0.55;

    this.viewRifle.position.set(px, py, pz);
    this.viewRifle.rotation.set(rx, ry, rz);
    this.muzzleFlash.position.set(px, py + 0.04, pz - 0.5);
  }
}
