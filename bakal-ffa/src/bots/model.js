import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { cylinderBetween } from '../world/common.js';
import { mergeRigidMeshes, mergeTintedMeshes } from '../bake.js';

// Materials shared by every operator. Cloth/skin/pouches are collapsed into a
// single vertex-coloured Lambert mesh per rigid limb, while lenses and the
// weapon keep their physical materials (cached here so six bots do not compile
// six identical shader variants).
const SHARED = new WeakMap();
const FALLBACK_TEX = {};
const DEFAULT_BOT_ORDER = ['talon', 'kalaw', 'reaper', 'bagani', 'saber', 'diablo'];

function sharedMaterials(textures) {
  const key = textures && typeof textures === 'object' ? textures : FALLBACK_TEX;
  let s = SHARED.get(key);
  if (s) return s;
  s = {
    cloth: new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, name: 'bot-cloth' }),
    // One tinted physical mesh for the whole held weapon (steel, dark steel, light steel, polymer, wood, shells).
    rifle: new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.55, metalness: 0.35, envMapIntensity: 0.85, name: 'bot-rifle' }),
    // Source tints; these are baked into `rifle` vertex colours and never drawn.
    steel: new THREE.MeshStandardMaterial({ color: 0x6d757d }),
    steelDark: new THREE.MeshStandardMaterial({ color: 0x23282d }),
    steelLight: new THREE.MeshStandardMaterial({ color: 0x9aa4ae }),
    polymer: new THREE.MeshStandardMaterial({ color: 0x1b1f25 }),
    wood: new THREE.MeshStandardMaterial({ color: 0x8c5c3c }),
    shellRed: new THREE.MeshStandardMaterial({ color: 0xa8251e }),
    lens: new THREE.MeshStandardMaterial({ color: 0x2b3a3d, emissive: 0x62817a, emissiveIntensity: 0.35, roughness: 0.18, metalness: 0.85 }),
    blob: new THREE.MeshBasicMaterial({
      map: key.glow || null,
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
  SHARED.set(key, s);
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

// Note: rotating a Y-cylinder by +PI/2 puts `rTop` at +Z (rear) and `rBot` at -Z (muzzle).
function cylZ(rTop, rBot, len, mat, parent, x, y, z, seg = 10) {
  const m = part(new THREE.CylinderGeometry(rTop, rBot, len, seg), mat, parent, x, y, z);
  m.rotation.x = Math.PI / 2;
  return m;
}

const SKIN = [0xb67f5e, 0x8a5a41, 0xcc9a76, 0x6f4b38, 0xa67256, 0xbd8c6b];
const PANTS = [0x22292d, 0x2d2c28, 0x1f262c, 0x2e3029, 0x272a31, 0x302a27];
const SHIRT = [0x343c3e, 0x2b3037, 0x3e3b34, 0x30382f, 0x303137, 0x3a3531];
const VEST = [0x171c20, 0x20231f, 0x1a1e25, 0x22221d, 0x191d24, 0x201c1a];

function buildHeldAkm(M) {
  const g = new THREE.Group();
  rbox(0.046, 0.07, 0.27, 0.008, M.steel, g, 0, 0, 0);
  rbox(0.05, 0.036, 0.24, 0.012, M.steelDark, g, 0, 0.046, 0.01);
  // Wooden stock
  const stock = rbox(0.044, 0.095, 0.28, 0.014, M.wood, g, 0, -0.028, 0.255);
  stock.rotation.x = -0.1;
  rbox(0.048, 0.11, 0.018, 0.006, M.steelDark, g, 0, -0.05, 0.398);
  // Wooden grip
  const grip = rbox(0.04, 0.115, 0.052, 0.012, M.wood, g, 0, -0.095, 0.075);
  grip.rotation.x = -0.3;
  // Curved 7.62 magazine from two angled blocks
  const magA = rbox(0.034, 0.14, 0.085, 0.012, M.steel, g, 0, -0.13, -0.025);
  magA.rotation.x = -0.24;
  const magB = rbox(0.032, 0.105, 0.07, 0.012, M.steel, g, 0, -0.225, -0.085);
  magB.rotation.x = -0.48;
  // Wooden handguards
  rbox(0.056, 0.06, 0.23, 0.014, M.wood, g, 0, -0.012, -0.245);
  rbox(0.042, 0.05, 0.2, 0.014, M.wood, g, 0, 0.04, -0.235);
  rbox(0.06, 0.018, 0.022, 0.005, M.steelDark, g, 0, -0.01, -0.36);
  // Barrel, gas block, front sight, slant brake
  cylZ(0.011, 0.011, 0.45, M.steelDark, g, 0, 0.02, -0.48, 10);
  rbox(0.036, 0.05, 0.04, 0.008, M.steel, g, 0, 0.045, -0.41);
  rbox(0.035, 0.055, 0.028, 0.007, M.steelDark, g, 0, 0.06, -0.635);
  cylZ(0.018, 0.016, 0.065, M.steelDark, g, 0, 0.02, -0.735, 12);
  rbox(0.018, 0.008, 0.075, 0.004, M.steelDark, g, 0, -0.068, 0.025);
  return {
    group: g,
    muzzlePos: new THREE.Vector3(0, 0.02, -0.79),
    flashPos: new THREE.Vector3(0, 0.02, -0.86),
  };
}

function buildHeldM416(M) {
  const g = new THREE.Group();
  // Dark polymer / forged lower & upper receiver
  rbox(0.048, 0.066, 0.26, 0.007, M.polymer, g, 0, 0.002, 0.01);
  rbox(0.052, 0.042, 0.25, 0.008, M.steelDark, g, 0, 0.048, 0.0);
  // Full-length top Picatinny rail
  rbox(0.028, 0.014, 0.44, 0.003, M.steelLight, g, 0, 0.074, -0.11);
  // Armored reflex / holo optic on top rail (lens merges into shared.lens)
  rbox(0.044, 0.022, 0.088, 0.004, M.steelDark, g, 0, 0.09, -0.035);
  rbox(0.052, 0.054, 0.068, 0.006, M.polymer, g, 0, 0.12, -0.035);
  rbox(0.034, 0.032, 0.072, 0.003, M.lens, g, 0, 0.12, -0.035);
  // Buffer tube + collapsible crane stock
  cylZ(0.02, 0.02, 0.22, M.steelDark, g, 0, 0.026, 0.22, 10);
  const stock = rbox(0.05, 0.115, 0.17, 0.014, M.polymer, g, 0, -0.014, 0.34);
  stock.rotation.x = -0.08;
  rbox(0.052, 0.122, 0.02, 0.006, M.steelDark, g, 0, -0.022, 0.43);
  // Ergonomic dark polymer grip + trigger guard
  const grip = rbox(0.04, 0.118, 0.052, 0.012, M.polymer, g, 0, -0.095, 0.075);
  grip.rotation.x = -0.32;
  rbox(0.018, 0.008, 0.075, 0.004, M.polymer, g, 0, -0.068, 0.025);
  // Curved STANAG 5.56 magazine
  const magA = rbox(0.034, 0.135, 0.078, 0.009, M.steelDark, g, 0, -0.12, -0.045);
  magA.rotation.x = -0.1;
  const magB = rbox(0.034, 0.075, 0.076, 0.008, M.polymer, g, 0, -0.205, -0.062);
  magB.rotation.x = -0.22;
  // Vented quad-rail handguard + angled vertical foregrip
  rbox(0.058, 0.068, 0.28, 0.009, M.steel, g, 0, 0.024, -0.265);
  rbox(0.064, 0.02, 0.24, 0.004, M.polymer, g, 0, 0.024, -0.265);
  const fg = rbox(0.032, 0.085, 0.036, 0.009, M.polymer, g, 0, -0.046, -0.27);
  fg.rotation.x = 0.15;
  // Carbine barrel + low-profile gas block + birdcage flash hider
  cylZ(0.012, 0.012, 0.34, M.steelDark, g, 0, 0.028, -0.5, 10);
  rbox(0.03, 0.04, 0.036, 0.006, M.steelDark, g, 0, 0.038, -0.43);
  cylZ(0.017, 0.015, 0.068, M.steelDark, g, 0, 0.028, -0.68, 12);
  return {
    group: g,
    muzzlePos: new THREE.Vector3(0, 0.028, -0.73),
    flashPos: new THREE.Vector3(0, 0.028, -0.8),
  };
}

function buildHeldMp5(M) {
  const g = new THREE.Group();
  // Compact tubular stamped-steel upper receiver + polymer lower
  cylZ(0.027, 0.027, 0.25, M.steel, g, 0, 0.036, -0.015, 12);
  rbox(0.046, 0.052, 0.19, 0.008, M.polymer, g, 0, -0.008, 0.02);
  // Forward cocking tube + left folding charging handle
  cylZ(0.016, 0.016, 0.22, M.steelDark, g, 0, 0.066, -0.23, 10);
  rbox(0.028, 0.014, 0.02, 0.004, M.steelLight, g, -0.028, 0.066, -0.27);
  // Retractable A3 dual-rail wire stock
  rbox(0.052, 0.07, 0.034, 0.007, M.steelDark, g, 0, 0.016, 0.125);
  for (const side of [-1, 1]) {
    rbox(0.008, 0.016, 0.25, 0.003, M.steelLight, g, side * 0.026, 0.02, 0.25);
  }
  rbox(0.048, 0.105, 0.026, 0.008, M.polymer, g, 0, -0.014, 0.375);
  // Compact polymer grip + trigger guard
  const grip = rbox(0.038, 0.11, 0.048, 0.01, M.polymer, g, 0, -0.088, 0.065);
  grip.rotation.x = -0.28;
  rbox(0.018, 0.008, 0.068, 0.004, M.polymer, g, 0, -0.062, 0.018);
  // Slender curved 9mm stick magazine
  const magA = rbox(0.024, 0.135, 0.044, 0.007, M.steelDark, g, 0, -0.115, -0.065);
  magA.rotation.x = -0.18;
  const magB = rbox(0.024, 0.095, 0.042, 0.006, M.steelDark, g, 0, -0.21, -0.095);
  magB.rotation.x = -0.34;
  // Sculpted tropical handguard + stubby vertical foregrip
  rbox(0.06, 0.064, 0.21, 0.018, M.polymer, g, 0, 0.012, -0.225);
  part(new THREE.CylinderGeometry(0.016, 0.016, 0.075, 10), M.polymer, g, 0, -0.052, -0.23);
  // Compact stubby barrel + compensator + hooded front sight ring + rear drum turret
  cylZ(0.012, 0.012, 0.16, M.steelDark, g, 0, 0.024, -0.4, 10);
  cylZ(0.016, 0.015, 0.052, M.steel, g, 0, 0.024, -0.495, 10);
  part(new THREE.TorusGeometry(0.019, 0.004, 6, 12), M.steelDark, g, 0, 0.076, -0.4);
  rbox(0.036, 0.028, 0.044, 0.006, M.steelDark, g, 0, 0.072, -0.07);
  return {
    group: g,
    muzzlePos: new THREE.Vector3(0, 0.024, -0.54),
    flashPos: new THREE.Vector3(0, 0.024, -0.61),
  };
}

function buildHeldShotgun(M) {
  const g = new THREE.Group();
  // Heavy slab-sided machined receiver + top spine
  rbox(0.05, 0.078, 0.24, 0.009, M.steelDark, g, 0, 0.014, 0.01);
  rbox(0.044, 0.016, 0.22, 0.005, M.steel, g, 0, 0.058, 0.01);
  // Left-side 4-shell crimson tactical side saddle
  rbox(0.01, 0.046, 0.135, 0.003, M.polymer, g, -0.028, 0.018, 0.015);
  for (let i = 0; i < 4; i++) {
    part(new THREE.CylinderGeometry(0.009, 0.009, 0.052, 8), M.shellRed, g, -0.036, 0.018, -0.03 + i * 0.03);
  }
  // Swept wooden shotgun stock (wrist + buttstock, no box mag)
  const wrist = rbox(0.042, 0.068, 0.14, 0.014, M.wood, g, 0, -0.048, 0.145);
  wrist.rotation.x = -0.42;
  const butt = rbox(0.046, 0.105, 0.25, 0.016, M.wood, g, 0, -0.078, 0.305);
  butt.rotation.x = -0.14;
  rbox(0.048, 0.112, 0.024, 0.008, M.polymer, g, 0, -0.095, 0.435);
  rbox(0.02, 0.01, 0.08, 0.004, M.steelDark, g, 0, -0.054, 0.055);
  // Heavy barrel + ventilated steel heatshield shroud
  cylZ(0.016, 0.016, 0.62, M.steelDark, g, 0, 0.036, -0.41, 12);
  cylZ(0.02, 0.02, 0.34, M.steel, g, 0, 0.044, -0.28, 10);
  // Full-length underbarrel tubular magazine + silver clamp & cap
  cylZ(0.015, 0.015, 0.56, M.steelDark, g, 0, -0.004, -0.38, 10);
  cylZ(0.017, 0.017, 0.026, M.steelLight, g, 0, -0.004, -0.665, 10);
  rbox(0.038, 0.068, 0.026, 0.005, M.steelLight, g, 0, 0.016, -0.57);
  // Chunky cylindrical wooden pump forend with steel end caps
  cylZ(0.031, 0.031, 0.2, M.wood, g, 0, -0.006, -0.3, 12);
  cylZ(0.032, 0.032, 0.02, M.steelDark, g, 0, -0.006, -0.2, 12);
  cylZ(0.032, 0.032, 0.02, M.steelDark, g, 0, -0.006, -0.4, 12);
  // Ghost-ring rear sight + elevated front sight post
  rbox(0.038, 0.026, 0.045, 0.005, M.steelDark, g, 0, 0.072, -0.05);
  rbox(0.026, 0.038, 0.03, 0.005, M.steelLight, g, 0, 0.066, -0.66);
  return {
    group: g,
    muzzlePos: new THREE.Vector3(0, 0.036, -0.74),
    flashPos: new THREE.Vector3(0, 0.036, -0.82),
  };
}

function buildHeldSniper(M) {
  const g = new THREE.Group();
  // Tactical polymer chassis + elongated forend
  rbox(0.046, 0.068, 0.36, 0.01, M.polymer, g, 0, -0.004, -0.08);
  // Precision skeletonized rear stock + raised cheek rest
  rbox(0.046, 0.044, 0.27, 0.01, M.polymer, g, 0, 0.004, 0.255);
  rbox(0.048, 0.028, 0.14, 0.009, M.steelDark, g, 0, 0.034, 0.295);
  const strut = rbox(0.034, 0.028, 0.23, 0.007, M.polymer, g, 0, -0.088, 0.28);
  strut.rotation.x = -0.1;
  rbox(0.05, 0.13, 0.026, 0.008, M.steelDark, g, 0, -0.042, 0.4);
  // Steep sniper pistol grip + trigger guard + flush 5-rd .308 mag
  const grip = rbox(0.04, 0.115, 0.05, 0.011, M.polymer, g, 0, -0.09, 0.095);
  grip.rotation.x = -0.26;
  rbox(0.018, 0.008, 0.075, 0.004, M.steelDark, g, 0, -0.066, 0.04);
  rbox(0.032, 0.09, 0.075, 0.006, M.steelDark, g, 0, -0.078, -0.045);
  // Cylindrical bolt-action receiver + protruding right-side bolt handle & knob
  cylZ(0.023, 0.023, 0.24, M.steelDark, g, 0, 0.036, -0.01, 12);
  rbox(0.052, 0.012, 0.014, 0.004, M.steelLight, g, 0.036, 0.032, 0.05);
  part(new THREE.SphereGeometry(0.014, 8, 6), M.polymer, g, 0.066, 0.024, 0.052);
  // Folded twin bipod legs tucked beneath forend
  for (const side of [-1, 1]) {
    cylZ(0.01, 0.01, 0.23, M.steelDark, g, side * 0.028, -0.036, -0.32, 8);
  }
  // Extra-long heavy tapered barrel + wide 2-chamber tank muzzle brake
  cylZ(0.018, 0.014, 0.72, M.steelDark, g, 0, 0.034, -0.54, 12);
  rbox(0.038, 0.032, 0.092, 0.005, M.steel, g, 0, 0.034, -0.92);
  // Prominent dual-ring optical scope + flared objective bell + reflective lenses (merged into shared.lens)
  rbox(0.028, 0.012, 0.22, 0.003, M.steelLight, g, 0, 0.062, -0.03);
  for (const rz of [-0.1, 0.03]) {
    rbox(0.036, 0.044, 0.022, 0.005, M.steelDark, g, 0, 0.09, rz);
  }
  cylZ(0.02, 0.02, 0.28, M.polymer, g, 0, 0.126, -0.04, 12);
  cylZ(0.025, 0.021, 0.095, M.steelDark, g, 0, 0.126, 0.115, 12);
  cylZ(0.021, 0.034, 0.12, M.steelDark, g, 0, 0.126, -0.22, 14);
  rbox(0.02, 0.022, 0.02, 0.004, M.steelLight, g, 0, 0.156, -0.045);
  rbox(0.022, 0.02, 0.02, 0.004, M.steelLight, g, 0.028, 0.126, -0.045);
  cylZ(0.029, 0.029, 0.006, M.lens, g, 0, 0.126, -0.281, 12);
  cylZ(0.021, 0.021, 0.006, M.lens, g, 0, 0.126, 0.163, 12);
  return {
    group: g,
    muzzlePos: new THREE.Vector3(0, 0.034, -0.98),
    flashPos: new THREE.Vector3(0, 0.034, -1.06),
  };
}

function buildHeldWeapon(M, weaponId = 'akm') {
  switch (weaponId) {
    case 'm416':
      return buildHeldM416(M);
    case 'mp5':
      return buildHeldMp5(M);
    case 'shotgun':
      return buildHeldShotgun(M);
    case 'sniper':
      return buildHeldSniper(M);
    case 'akm':
    default:
      return buildHeldAkm(M);
  }
}

/**
 * Build a batched tactical humanoid bot model with a per-weapon silhouette.
 * Supports both:
 *   createBotModel(def, textures, weaponId)
 *   createBotModel(def, index, textures, weaponId)
 */
export function createBotModel(def, indexOrTextures, texturesOrWeaponId, weaponIdArg) {
  let index = 0;
  let textures;
  let weaponId;
  if (typeof indexOrTextures === 'number') {
    index = indexOrTextures;
    textures = texturesOrWeaponId;
    weaponId = weaponIdArg || def?.weaponId || 'akm';
  } else {
    const idIdx = DEFAULT_BOT_ORDER.indexOf(String(def?.id || '').toLowerCase());
    index = typeof def?.index === 'number' ? def.index : idIdx >= 0 ? idIdx : 0;
    textures = indexOrTextures;
    weaponId = texturesOrWeaponId || def?.weaponId || 'akm';
  }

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
    steelLight: shared.steelLight,
    polymer: shared.polymer,
    wood: shared.wood,
    shellRed: shared.shellRed,
    accent,
  };
  // Matte, non-textured parts absorbed into one vertex-coloured draw call per limb.
  const clothMats = new Set([M.skin, M.pants, M.shirt, M.vest, M.gear, M.rubber]);
  const rifleMats = new Set([M.steel, M.steelDark, M.steelLight, M.polymer, M.wood, M.shellRed]);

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

  // Held weapon matching bot's assigned weaponId
  const built = buildHeldWeapon(M, weaponId);
  const rifle = built.group;
  rifle.position.set(0.15, 0.265, -0.29);
  upper.add(rifle);
  const rifleBase = rifle.position.clone();
  const muzzle = new THREE.Object3D();
  muzzle.position.copy(built.muzzlePos);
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
    map: textures?.flash || null,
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
  flash.position.copy(built.flashPos);
  flash.visible = false;
  rifle.add(flash);

  // Scope glint for the marksman rifle: a bright lens flare that blinks while
  // the bot is scoped on a target, so players can read "sniper aiming at me".
  let glint = null;
  if (weaponId === 'sniper') {
    const glintMat = new THREE.SpriteMaterial({
      map: textures?.glow || textures?.flash || null,
      color: new THREE.Color(2.8, 2.45, 1.75),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    glint = new THREE.Sprite(glintMat);
    glint.scale.set(0.6, 0.6, 1);
    glint.position.set(0, 0.126, -0.281);
    glint.visible = false;
    rifle.add(glint);
  }

  // Collapse the character into just a few draw calls per operator:
  //   body+head+held weapon: cloth (vertex-coloured Lambert), rifle (vertex-
  //     coloured Standard), accent glow, goggle/optic lens = 4 meshes
  //   each hip and each knee: one cloth mesh               = 4 meshes
  //   blob shadow                                          = 1 mesh
  // Total: 9 meshes per bot regardless of weapon silhouette!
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
    glint,
    blob,
    head,
    accent,
    mats: M,
    weaponId,
  };
}
