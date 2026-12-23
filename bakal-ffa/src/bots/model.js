import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { cylinderBetween } from '../world/common.js';
import { mergeRigidMeshes, mergeTintedMeshes } from '../bake.js';

// Materials shared by every operator. Cloth/skin/pouches are collapsed into a
// single vertex-coloured Lambert mesh per rigid limb, while lenses and the
// rifle keep their physical materials (cached here so six bots do not compile
// six identical shader variants).
const SHARED = new WeakMap();
function sharedMaterials(textures) {
  let s = SHARED.get(textures);
  if (s) return s;
  s = {
    cloth: new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, name: 'bot-cloth' }),
    // One tinted physical mesh for the whole held rifle (steel, dark steel, wood).
    rifle: new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.55, metalness: 0.35, envMapIntensity: 0.85, name: 'bot-rifle' }),
    // Source tints; these are baked into `rifle` vertex colours and never drawn.
    steel: new THREE.MeshStandardMaterial({ color: 0x6d757d }),
    steelDark: new THREE.MeshStandardMaterial({ color: 0x23282d }),
    wood: new THREE.MeshStandardMaterial({ color: 0x8c5c3c }),
    lens: new THREE.MeshStandardMaterial({ color: 0x2b3a3d, emissive: 0x62817a, emissiveIntensity: 0.35, roughness: 0.18, metalness: 0.85 }),
    blob: new THREE.MeshBasicMaterial({
      map: textures.glow,
      color: 0x000000,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      fog: false,
    }),
  };
  SHARED.set(textures, s);
  return s;
}

/* Low-poly tactical humanoid built from primitives, with readable silhouettes
   and per-operator accent colours. Faces -Z. Feet sit at y = 0. */

function part(geo, mat, parent, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function rbox(w, h, d, r, mat, parent, x = 0, y = 0, z = 0) {
  return part(new RoundedBoxGeometry(w, h, d, 2, Math.min(r, Math.min(w, h, d) * 0.46)), mat, parent, x, y, z);
}

function capsule(r, len, mat, parent, x, y, z) {
  return part(new THREE.CapsuleGeometry(r, len, 4, 8), mat, parent, x, y, z);
}

const SKIN = [0xb67f5e, 0x8a5a41, 0xcc9a76, 0x6f4b38, 0xa67256, 0xbd8c6b];
const PANTS = [0x22292d, 0x2d2c28, 0x1f262c, 0x2e3029, 0x272a31, 0x302a27];
const SHIRT = [0x343c3e, 0x2b3037, 0x3e3b34, 0x30382f, 0x303137, 0x3a3531];
const VEST = [0x171c20, 0x20231f, 0x1a1e25, 0x22221d, 0x191d24, 0x201c1a];

function buildHeldRifle(M) {
  const g = new THREE.Group();
  rbox(0.046, 0.07, 0.27, 0.008, M.steel, g, 0, 0, 0);
  rbox(0.05, 0.036, 0.24, 0.012, M.steelDark, g, 0, 0.046, 0.01);
  // Wooden stock
  const stock = rbox(0.044, 0.095, 0.28, 0.014, M.wood, g, 0, -0.028, 0.255);
  stock.rotation.x = -0.1;
  rbox(0.048, 0.11, 0.018, 0.006, M.steelDark, g, 0, -0.05, 0.398);
  // Grip
  const grip = rbox(0.04, 0.115, 0.052, 0.012, M.wood, g, 0, -0.095, 0.075);
  grip.rotation.x = -0.3;
  // Curved magazine from two angled blocks
  const magA = rbox(0.034, 0.14, 0.085, 0.012, M.steel, g, 0, -0.13, -0.025);
  magA.rotation.x = -0.24;
  const magB = rbox(0.032, 0.105, 0.07, 0.012, M.steel, g, 0, -0.225, -0.085);
  magB.rotation.x = -0.48;
  // Handguards
  rbox(0.056, 0.06, 0.23, 0.014, M.wood, g, 0, -0.012, -0.245);
  rbox(0.042, 0.05, 0.2, 0.014, M.wood, g, 0, 0.04, -0.235);
  rbox(0.06, 0.018, 0.022, 0.005, M.steelDark, g, 0, -0.01, -0.36);
  // Barrel, gas block, front sight, brake
  const barrel = part(new THREE.CylinderGeometry(0.011, 0.011, 0.45, 10), M.steelDark, g, 0, 0.02, -0.48);
  barrel.rotation.x = Math.PI / 2;
  rbox(0.036, 0.05, 0.04, 0.008, M.steel, g, 0, 0.045, -0.41);
  rbox(0.035, 0.055, 0.028, 0.007, M.steelDark, g, 0, 0.06, -0.635);
  const brake = part(new THREE.CylinderGeometry(0.018, 0.016, 0.065, 12), M.steelDark, g, 0, 0.02, -0.735);
  brake.rotation.x = Math.PI / 2;
  // (The coloured handguard tape is skipped so the whole rifle can batch into
  // one vertex-coloured mesh; operator colour still reads on helmet and vest.)
  // Tiny trigger guard
  rbox(0.018, 0.008, 0.075, 0.004, M.steelDark, g, 0, -0.068, 0.025);
  return g;
}

export function createBotModel(def, index, textures) {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const shared = sharedMaterials(textures);
  const accent = new THREE.MeshStandardMaterial({
    color: def.hex,
    emissive: def.hex,
    emissiveIntensity: 0.42,
    roughness: 0.48,
    metalness: 0.22,
  });
  const M = {
    skin: new THREE.MeshStandardMaterial({ color: SKIN[index % SKIN.length], roughness: 0.82, metalness: 0.02 }),
    pants: new THREE.MeshStandardMaterial({ color: PANTS[index % PANTS.length], roughness: 0.9, metalness: 0.02 }),
    shirt: new THREE.MeshStandardMaterial({ color: SHIRT[index % SHIRT.length], roughness: 0.88, metalness: 0.02 }),
    vest: new THREE.MeshStandardMaterial({ color: VEST[index % VEST.length], roughness: 0.74, metalness: 0.14 }),
    gear: new THREE.MeshStandardMaterial({ color: 0x14181b, roughness: 0.68, metalness: 0.22 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x0d0f11, roughness: 0.86, metalness: 0.06 }),
    lens: shared.lens,
    steel: shared.steel,
    steelDark: shared.steelDark,
    wood: shared.wood,
    accent,
  };
  // Matte, non-textured parts absorbed into one vertex-coloured draw call per limb.
  const clothMats = new Set([M.skin, M.pants, M.shirt, M.vest, M.gear, M.rubber]);
  const rifleMats = new Set([M.steel, M.steelDark, M.wood]);

  /* Legs: pivot at the hips, with a second pivot at the knee for a walk cycle */
  const legs = [];
  for (const side of [-1, 1]) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.13, 0.94, 0);
    body.add(hip);
    capsule(0.105, 0.32, M.pants, hip, 0, -0.23, 0);
    // Thigh cargo pocket
    rbox(0.085, 0.13, 0.05, 0.02, M.pants, hip, side * 0.075, -0.25, -0.045);
    const knee = new THREE.Group();
    knee.position.set(0, -0.46, 0);
    hip.add(knee);
    capsule(0.086, 0.3, M.pants, knee, 0, -0.2, 0);
    // Knee pad
    rbox(0.15, 0.15, 0.075, 0.035, M.gear, knee, 0, -0.015, -0.07);
    // Boot
    rbox(0.165, 0.125, 0.29, 0.045, M.rubber, knee, 0, -0.41, -0.05);
    rbox(0.17, 0.035, 0.3, 0.014, M.gear, knee, 0, -0.466, -0.05);
    legs.push({ hip, knee, side });
  }

  /* Upper body pivots at the waist */
  const upper = new THREE.Group();
  upper.position.set(0, 1.0, 0);
  body.add(upper);

  // Belt and hips
  rbox(0.41, 0.16, 0.26, 0.055, M.pants, upper, 0, -0.015, 0);
  rbox(0.43, 0.07, 0.28, 0.025, M.gear, upper, 0, 0.06, 0);
  rbox(0.075, 0.085, 0.04, 0.015, M.gear, upper, 0.17, 0.055, -0.135);
  rbox(0.075, 0.085, 0.04, 0.015, M.gear, upper, -0.15, 0.055, -0.13);
  // Torso
  rbox(0.44, 0.55, 0.255, 0.075, M.shirt, upper, 0, 0.31, 0);
  rbox(0.385, 0.1, 0.22, 0.04, M.gear, upper, 0, 0.545, 0.02); // collar
  // Plate carrier
  rbox(0.485, 0.45, 0.315, 0.065, M.vest, upper, 0, 0.33, -0.012);
  rbox(0.3, 0.2, 0.035, 0.02, M.vest, upper, 0, 0.39, -0.175);
  // Accent patch and shoulder tab
  rbox(0.205, 0.052, 0.025, 0.012, accent, upper, 0, 0.435, -0.195);
  rbox(0.12, 0.032, 0.02, 0.008, accent, upper, -0.15, 0.25, -0.178);
  // Magazine pouches
  for (let i = -1; i <= 1; i++) {
    rbox(0.095, 0.155, 0.07, 0.02, M.gear, upper, i * 0.118, 0.205, -0.17);
    rbox(0.07, 0.03, 0.02, 0.008, M.vest, upper, i * 0.118, 0.245, -0.21);
  }
  // Shoulder straps
  for (const s of [-1, 1]) {
    const strap = rbox(0.08, 0.32, 0.04, 0.018, M.gear, upper, s * 0.155, 0.43, -0.16);
    strap.rotation.x = -0.12;
    rbox(0.145, 0.1, 0.22, 0.05, M.vest, upper, s * 0.265, 0.5, 0.0);
  }
  // Back plate, radio and antenna
  rbox(0.37, 0.42, 0.115, 0.055, M.vest, upper, 0, 0.33, 0.17);
  rbox(0.17, 0.22, 0.075, 0.022, M.gear, upper, -0.095, 0.39, 0.245);
  const antenna = part(new THREE.CylinderGeometry(0.006, 0.008, 0.42, 6), M.gear, upper, -0.135, 0.69, 0.255);
  antenna.rotation.z = -0.09;
  rbox(0.11, 0.04, 0.02, 0.008, accent, upper, 0.105, 0.47, 0.238);

  // Neck and head
  const neck = part(new THREE.CylinderGeometry(0.068, 0.08, 0.12, 10), M.skin, upper, 0, 0.585, 0);
  const head = part(new THREE.SphereGeometry(0.15, 16, 12), M.skin, upper, 0, 0.685, 0);
  head.scale.set(0.93, 1.05, 0.95);
  // Balaclava lower face
  rbox(0.215, 0.115, 0.13, 0.05, M.gear, upper, 0, 0.635, -0.085);
  // Ballistic helmet (top cap)
  const helmet = part(new THREE.SphereGeometry(0.176, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.6), M.vest, upper, 0, 0.7, 0.005);
  helmet.scale.set(1, 0.96, 1.06);
  rbox(0.25, 0.045, 0.07, 0.018, M.gear, upper, 0, 0.722, -0.155);
  // Goggles
  rbox(0.225, 0.07, 0.055, 0.022, M.gear, upper, 0, 0.7, -0.142);
  rbox(0.085, 0.048, 0.02, 0.014, M.lens, upper, -0.056, 0.7, -0.17);
  rbox(0.085, 0.048, 0.02, 0.014, M.lens, upper, 0.056, 0.7, -0.17);
  // Helmet accent stripe + side rails + ear protection
  rbox(0.052, 0.028, 0.28, 0.012, accent, upper, 0, 0.866, 0.0);
  for (const s of [-1, 1]) {
    rbox(0.035, 0.075, 0.19, 0.016, M.gear, upper, s * 0.172, 0.73, 0.015);
    rbox(0.07, 0.11, 0.105, 0.025, M.gear, upper, s * 0.155, 0.665, 0.025);
  }

  // Arms: built between shoulder, elbow and hand points
  const addArm = (shoulder, elbow, hand, accentBand) => {
    const sh = new THREE.Vector3(...shoulder);
    const el = new THREE.Vector3(...elbow);
    const ha = new THREE.Vector3(...hand);
    const ua = cylinderBetween(sh, el, 0.071, M.shirt, 10);
    upper.add(ua);
    part(new THREE.SphereGeometry(0.074, 10, 8), M.shirt, upper, el.x, el.y, el.z);
    const fa = cylinderBetween(el, ha, 0.059, M.shirt, 10);
    upper.add(fa);
    // Glove
    const glove = part(new THREE.SphereGeometry(0.069, 10, 8), M.gear, upper, ha.x, ha.y, ha.z);
    glove.scale.set(0.92, 0.9, 1.12);
    if (accentBand) {
      const dir = new THREE.Vector3().subVectors(el, sh).normalize();
      const mid = sh.clone().lerp(el, 0.52);
      const band = cylinderBetween(mid.clone().addScaledVector(dir, -0.03), mid.clone().addScaledVector(dir, 0.03), 0.075, accent, 10);
      upper.add(band);
    }
  };
  // Right arm (on +X) grips the pistol grip; left arm (-X) reaches to the handguard
  addArm([0.29, 0.47, 0.0], [0.335, 0.15, -0.08], [0.175, 0.19, -0.3], true);
  addArm([-0.29, 0.47, 0.0], [-0.25, 0.19, -0.26], [0.05, 0.25, -0.54], false);

  // Held rifle
  const rifle = buildHeldRifle(M);
  rifle.position.set(0.15, 0.265, -0.29);
  upper.add(rifle);
  const rifleBase = rifle.position.clone();
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.02, -0.79);
  rifle.add(muzzle);

  // Fake blob shadow. Real-time shadow maps for moving characters forced the
  // whole 1024 px moon shadow map (140+ casters) to re-render every frame on
  // integrated GPUs, so the arena shadow is now baked once and bots get this
  // soft dark decal under their feet instead.
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), shared.blob);
  blob.rotation.x = -Math.PI / 2;
  blob.position.set(0, 0.035, 0.02);
  blob.scale.set(1.5, 1.95, 1);
  blob.renderOrder = 1;
  blob.userData.noBake = true;
  group.add(blob);

  // Muzzle flash sprite, only visible for a blink when the bot fires
  const flashMat = new THREE.SpriteMaterial({
    map: textures.flash,
    color: new THREE.Color(2.1, 1.4, 0.7),
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
  const flash = new THREE.Sprite(flashMat);
  flash.scale.set(0.48, 0.48, 1);
  flash.position.set(0, 0.02, -0.86);
  flash.visible = false;
  rifle.add(flash);

  // Collapse the character into just a few draw calls per operator:
  //   body+head+held rifle: cloth (vertex-coloured Lambert), rifle (vertex-
  //     coloured Standard), accent glow, goggle lens  = 4 meshes
  //   each hip and each knee: one cloth mesh             = 4 meshes
  //   blob shadow                                        = 1 mesh
  // Walking still animates at hips and knees; upper-body sway, aim pitch and
  // recoil animate the merged torso. Head scanning and the tiny rifle recoil
  // slide are dropped because they cost six extra draw calls each.
  for (const leg of legs) {
    mergeRigidMeshes(leg.hip, new Set([leg.knee]));
    mergeRigidMeshes(leg.knee);
    mergeTintedMeshes(leg.hip, clothMats, shared.cloth, new Set([leg.knee]));
    mergeTintedMeshes(leg.knee, clothMats, shared.cloth);
  }
  mergeRigidMeshes(upper);
  mergeTintedMeshes(upper, clothMats, shared.cloth);
  mergeTintedMeshes(upper, rifleMats, shared.rifle);

  // Static moon shadow only: bots do not write into the shadow map at all.
  group.traverse((o) => {
    if (o.isMesh) o.castShadow = false;
  });

  return {
    group,
    body,
    upper,
    legs,
    rifle,
    rifleBase,
    muzzle,
    flash,
    blob,
    head,
    accent,
    mats: M,
  };
}
