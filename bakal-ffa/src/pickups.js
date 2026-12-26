import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { isCircleFree } from './physics.js';
import { mergeRigidMeshes, mergeTintedRigidMeshes } from './bake.js';

/* ---------------------------------------------------------------------------
   Arena Pickup & Kill-Drop system for BAKAL.
   - 6 fixed tactical pickup pads across the foundry yard:
       2 health medkits   (respawn 14s, +45 HP)
       2 armor vests      (respawn 18s, +50 AP)
       2 ammo crates      (respawn 15s, +1 mag reserve)
   - Pool of up to 6 temporary tactical kill-drops (despawn 18s, +20 HP,
     +15 AP, partial ammo).
   - Ultra-low draw-call budget (4 drawables total even when all 6 pads and
     all 6 drops are simultaneously active; castShadow/receiveShadow disabled):
       1. Static merged pad bases (mergeRigidMeshes + mergeTintedRigidMeshes)
       2. Single unified 12-bone rigid SkinnedMesh combining all 6 fixed
          pickups + 6 pooled kill-drops with per-vertex HDR emissive accents
       3. InstancedMesh for all 6 animated respawn/status pad rings
       4. InstancedMesh for all 12 soft additive floor glow pools
   --------------------------------------------------------------------------- */

const ARENA_LIMIT = 28.5;
const PAD_CLEAR_RADIUS = 0.85;
const PICKUP_RADIUS = 1.35;
const PICKUP_RADIUS_SQ = PICKUP_RADIUS * PICKUP_RADIUS;
const PICKUP_HEIGHT_TOL = 1.5;
const DROP_POOL_SIZE = 6;
const DROP_LIFETIME = 18.0;

const PICKUP_CONFIG = {
  health: {
    type: 'health',
    label: 'MEDKIT // +45 HP',
    hp: 45,
    armor: 0,
    ammoFraction: 0,
    respawnTime: 14.0,
    ringColor: [0.26, 1.48, 0.56],
    glowColor: [0.16, 0.78, 0.32],
    padInlayHex: 0x2a7a42,
    spinSpeed: 1.15,
  },
  armor: {
    type: 'armor',
    label: 'ARMOR VEST // +50 AP',
    hp: 0,
    armor: 50,
    ammoFraction: 0,
    respawnTime: 18.0,
    ringColor: [0.20, 1.55, 2.02],
    glowColor: [0.14, 0.76, 1.05],
    padInlayHex: 0x1e6f8c,
    spinSpeed: 1.05,
  },
  ammo: {
    type: 'ammo',
    label: 'AMMO CRATE // +1 MAG',
    hp: 0,
    armor: 0,
    ammoFraction: 1.0,
    respawnTime: 15.0,
    ringColor: [1.88, 1.16, 0.20],
    glowColor: [0.95, 0.58, 0.12],
    padInlayHex: 0x99631c,
    spinSpeed: 1.0,
  },
  drop: {
    type: 'drop',
    label: 'SUPPLY DROP // +20 HP +15 AP',
    hp: 20,
    armor: 15,
    ammoFraction: 0.5,
    lifetime: DROP_LIFETIME,
    glowColor: [0.98, 0.74, 0.34],
    spinSpeed: 2.05,
  },
};

/* Tactical pad layout distributed around the central furnace yard with
   curated fallbacks verified against the foundry collider layout. */
const PAD_SLOTS = [
  {
    type: 'health',
    primary: [-15.5, 4.5],
    fallbacks: [[-19.5, 5.5], [-14.0, 2.0], [-19.0, -4.5], [-8.5, 6.5]],
  },
  {
    type: 'health',
    primary: [12.5, -6.5],
    fallbacks: [[11.0, -5.0], [19.5, -10.5], [9.5, -4.5], [14.5, -10.5]],
  },
  {
    type: 'armor',
    primary: [0.0, -14.5],
    fallbacks: [[-1.0, -17.5], [4.0, -15.5], [0.0, -12.0], [-6.5, -13.5]],
  },
  {
    type: 'armor',
    primary: [0.0, 15.5],
    fallbacks: [[0.0, 18.5], [-3.0, 15.5], [3.5, 16.0], [0.0, 11.5]],
  },
  {
    type: 'ammo',
    primary: [-11.0, -14.5],
    fallbacks: [[-11.5, -19.5], [-16.5, -21.0], [-14.0, -10.0], [-10.0, -18.5]],
  },
  {
    type: 'ammo',
    primary: [19.0, 10.5],
    fallbacks: [[19.0, 6.5], [22.0, 10.0], [17.0, 14.5], [16.5, 5.5]],
  },
];

/* Zero-allocation scratch math objects for per-frame updates. */
const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _mat = new THREE.Matrix4();
const _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
const _col = new THREE.Color();

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function isFarEnough(x, z, placed, minDistSq) {
  for (let i = 0; i < placed.length; i++) {
    const dx = x - placed[i].x;
    const dz = z - placed[i].z;
    if (dx * dx + dz * dz < minDistSq) return false;
  }
  return true;
}

/**
 * Resolve a clear floor coordinate verified via `isCircleFree(x, z, 0.85, colliders, 28.5)`.
 * Tries primary -> curated fallbacks -> deterministic ring search -> yard grid scan.
 */
function resolvePadPosition(slot, colliders, placed) {
  const minSepSq = 3.0 * 3.0;
  const tries = [slot.primary, ...slot.fallbacks];
  for (let i = 0; i < tries.length; i++) {
    const [tx, tz] = tries[i];
    if (isCircleFree(tx, tz, PAD_CLEAR_RADIUS, colliders, ARENA_LIMIT) && isFarEnough(tx, tz, placed, minSepSq)) {
      return { x: tx, z: tz };
    }
  }

  // Deterministic expanding ring search around primary spot
  const [px, pz] = slot.primary;
  for (let r = 1.5; r <= 12.0; r += 1.5) {
    const steps = 12;
    for (let s = 0; s < steps; s++) {
      const a = (s / steps) * Math.PI * 2;
      const cx = +clamp(px + Math.cos(a) * r, -ARENA_LIMIT, ARENA_LIMIT).toFixed(2);
      const cz = +clamp(pz + Math.sin(a) * r, -ARENA_LIMIT, ARENA_LIMIT).toFixed(2);
      if (isCircleFree(cx, cz, PAD_CLEAR_RADIUS, colliders, ARENA_LIMIT) && isFarEnough(cx, cz, placed, minSepSq)) {
        return { x: cx, z: cz };
      }
    }
  }

  // Broad yard grid fallback
  for (let gx = -24; gx <= 24; gx += 4) {
    for (let gz = -24; gz <= 24; gz += 4) {
      if (isCircleFree(gx, gz, PAD_CLEAR_RADIUS, colliders, ARENA_LIMIT) && isFarEnough(gx, gz, placed, 2.0 * 2.0)) {
        return { x: gx, z: gz };
      }
    }
  }

  return {
    x: clamp(px, -ARENA_LIMIT, ARENA_LIMIT),
    z: clamp(pz, -ARENA_LIMIT, ARENA_LIMIT),
  };
}

/** Resolve drop position clamped to ±28.5m; nudge out only if embedded in a collider. */
function resolveDropPosition(x, z, colliders) {
  const cx = clamp(x, -ARENA_LIMIT, ARENA_LIMIT);
  const cz = clamp(z, -ARENA_LIMIT, ARENA_LIMIT);
  if (!colliders.length || isCircleFree(cx, cz, 0.42, colliders, ARENA_LIMIT)) {
    return { x: cx, z: cz };
  }
  for (let r = 0.6; r <= 3.0; r += 0.6) {
    for (let s = 0; s < 8; s++) {
      const a = (s / 8) * Math.PI * 2;
      const nx = clamp(cx + Math.cos(a) * r, -ARENA_LIMIT, ARENA_LIMIT);
      const nz = clamp(cz + Math.sin(a) * r, -ARENA_LIMIT, ARENA_LIMIT);
      if (isCircleFree(nx, nz, 0.42, colliders, ARENA_LIMIT)) {
        return { x: nx, z: nz };
      }
    }
  }
  return { x: cx, z: cz };
}

/* ----------------------------- Procedural builders ----------------------------- */

function addPart(parent, geometry, material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  if (rx || ry || rz) m.rotation.set(rx, ry, rz);
  m.castShadow = false;
  m.receiveShadow = false;
  parent.add(m);
  return m;
}

function lambert(color, map = null) {
  return new THREE.MeshLambertMaterial({ color, map });
}

function emissive(r, g, b) {
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), toneMapped: false });
}

/**
 * Bake a multi-part prototype Group into ONE unified non-indexed BufferGeometry
 * with linear vertex `color` and per-vertex `aEmissive` (0 = shaded Lambert,
 * 1 = unlit HDR bloom accent) via BAKAL's rigid + tinted mesh batchers.
 */
function bakeUnifiedPrototype(buildFn) {
  const proto = new THREE.Group();
  const tempGeos = [];
  const tempMats = [];
  const trackGeo = (g) => {
    tempGeos.push(g);
    return g;
  };
  const trackMat = (m) => {
    tempMats.push(m);
    return m;
  };

  buildFn(proto, trackGeo, trackMat);

  mergeRigidMeshes(proto);
  mergeTintedRigidMeshes(proto);

  const partGeos = [];
  const bakedMats = new Set();
  proto.traverse((obj) => {
    if (!obj.isMesh) return;
    bakedMats.add(obj.material);
    const g = obj.geometry.index ? obj.geometry.toNonIndexed() : obj.geometry.clone();
    const count = g.attributes.position.count;
    const isAccent = !!obj.material.isMeshBasicMaterial;

    if (!g.attributes.color) {
      const colors = new Float32Array(count * 3);
      const c = obj.material.color;
      for (let i = 0; i < count; i++) {
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }
      g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    }

    const emissiveAttr = new Float32Array(count);
    if (isAccent) emissiveAttr.fill(1.0);
    g.setAttribute('aEmissive', new THREE.Float32BufferAttribute(emissiveAttr, 1));

    // Normalize attribute set across all layers before merging
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv' && key !== 'color' && key !== 'aEmissive') {
        g.deleteAttribute(key);
      }
    }
    partGeos.push(g);
    obj.geometry.dispose();
  });

  const unified = partGeos.length === 1 ? partGeos[0] : mergeGeometries(partGeos, false);
  if (partGeos.length > 1) {
    for (let i = 0; i < partGeos.length; i++) partGeos[i].dispose();
  }
  for (let i = 0; i < tempGeos.length; i++) tempGeos[i].dispose();
  for (let i = 0; i < tempMats.length; i++) tempMats[i].dispose();
  for (const m of bakedMats) m.dispose();

  return unified;
}

/**
 * Shared vertex-colored Lambert material extended with per-vertex `aEmissive`
 * so shaded matte shells and glowing HDR accents render in ONE draw call.
 */
function createPickupMaterial() {
  const mat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    vertexColors: true,
    name: 'pickup-unified-emissive',
  });
  mat.customProgramCacheKey = () => 'bakal-pickup-vertex-emissive-v1';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <color_pars_vertex>',
        '#include <color_pars_vertex>\nattribute float aEmissive;\nvarying float vEmissive;'
      )
      .replace('#include <color_vertex>', '#include <color_vertex>\nvEmissive = aEmissive;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_pars_fragment>', '#include <color_pars_fragment>\nvarying float vEmissive;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vEmissive;\ndiffuseColor.rgb *= ( 1.0 - vEmissive );'
      );
  };
  return mat;
}

/** Health Medkit: white/crimson cross medical case with latches, bumpers, handle & green status strips. */
function buildHealthPrototype(root, geo, mat) {
  const shellWhite = mat(lambert(0xeef2f6));
  const shellMid = mat(lambert(0xcfd8e2));
  const gasketDark = mat(lambert(0x28313a));
  const steelLatch = mat(lambert(0x98a5b2));
  const crimsonBezel = mat(lambert(0xb91c28));
  const crossGlow = mat(emissive(2.05, 0.045, 0.065));
  const statusGreen = mat(emissive(0.06, 1.78, 0.28));

  // Rounded clinical medical case shell
  addPart(root, geo(new RoundedBoxGeometry(0.50, 0.36, 0.19, 2, 0.032)), shellWhite, 0, 0, 0);
  // Central dark rubber watertight perimeter gasket
  addPart(root, geo(new THREE.BoxGeometry(0.514, 0.372, 0.036)), gasketDark, 0, 0, 0);
  // Recessed bevel panel on front & back
  const plateGeo = geo(new RoundedBoxGeometry(0.41, 0.27, 0.022, 1, 0.008));
  addPart(root, plateGeo, shellMid, 0, -0.005, 0.092);
  addPart(root, plateGeo, shellMid, 0, -0.005, -0.092);

  // Corner impact bumpers (4 corners)
  const bumperGeo = geo(new THREE.BoxGeometry(0.082, 0.072, 0.205));
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      addPart(root, bumperGeo, gasketDark, sx * 0.218, sy * 0.15, 0);
    }
  }

  // Top sculpted carry handle + stanchions
  const postGeo = geo(new THREE.BoxGeometry(0.036, 0.068, 0.056));
  addPart(root, postGeo, gasketDark, -0.095, 0.206, 0);
  addPart(root, postGeo, gasketDark, 0.095, 0.206, 0);
  addPart(root, geo(new RoundedBoxGeometry(0.23, 0.034, 0.048, 1, 0.01)), gasketDark, 0, 0.244, 0);
  addPart(root, geo(new THREE.BoxGeometry(0.14, 0.038, 0.054)), crimsonBezel, 0, 0.244, 0);

  // Twin steel compression latches on upper front & back edges
  const latchGeo = geo(new THREE.BoxGeometry(0.056, 0.044, 0.026));
  for (const sx of [-0.155, 0.155]) {
    for (const sz of [-0.096, 0.096]) {
      addPart(root, latchGeo, steelLatch, sx, 0.145, sz);
    }
  }

  // Raised crimson bezel squares behind medical crosses
  const bezelGeo = geo(new THREE.BoxGeometry(0.235, 0.205, 0.014));
  addPart(root, bezelGeo, crimsonBezel, 0, -0.005, 0.102);
  addPart(root, bezelGeo, crimsonBezel, 0, -0.005, -0.102);

  // Crisp 3D glowing crimson medical cross on both faces
  const crossV = geo(new THREE.BoxGeometry(0.056, 0.168, 0.02));
  const crossH = geo(new THREE.BoxGeometry(0.168, 0.056, 0.02));
  for (const sz of [0.108, -0.108]) {
    addPart(root, crossV, crossGlow, 0, -0.005, sz);
    addPart(root, crossH, crossGlow, 0, -0.005, sz);
  }

  // Subtle green medical charge LED strips on left & right flanks
  const ledGeo = geo(new THREE.BoxGeometry(0.014, 0.12, 0.028));
  addPart(root, ledGeo, statusGreen, 0.256, 0, 0);
  addPart(root, ledGeo, statusGreen, -0.256, 0, 0);
}

/** Armor Ballistic Vest: sculpted dark-slate plate carrier with shooter's-cut SAPI plates, MOLLE & cyan trim. */
function buildArmorPrototype(root, geo, mat) {
  const carrierDark = mat(lambert(0x1f2731));
  const plateSlate = mat(lambert(0x33404f));
  const plateEdge = mat(lambert(0x465668));
  const strapDark = mat(lambert(0x151b22));
  const buckleSteel = mat(lambert(0x7c8b9a));
  const cyanTrim = mat(emissive(0.06, 1.58, 2.18));
  const cyanCore = mat(emissive(0.16, 1.98, 2.48));

  // Inner ballistic torso shell & lower waist harness
  addPart(root, geo(new RoundedBoxGeometry(0.38, 0.42, 0.18, 1, 0.028)), carrierDark, 0, -0.02, 0);
  // Side cummerbund wings wrapping left & right
  const wingGeo = geo(new RoundedBoxGeometry(0.068, 0.22, 0.21, 1, 0.014));
  addPart(root, wingGeo, strapDark, -0.205, -0.08, 0);
  addPart(root, wingGeo, strapDark, 0.205, -0.08, 0);
  // Side trauma plates on cummerbund
  const sidePlateGeo = geo(new THREE.BoxGeometry(0.032, 0.16, 0.14));
  addPart(root, sidePlateGeo, plateSlate, -0.236, -0.08, 0);
  addPart(root, sidePlateGeo, plateSlate, 0.236, -0.08, 0);

  // Sculpted front & back shooter's-cut SAPI ceramic armor plates
  const lowerPlateGeo = geo(new RoundedBoxGeometry(0.33, 0.26, 0.056, 1, 0.016));
  const upperPlateGeo = geo(new RoundedBoxGeometry(0.23, 0.135, 0.052, 1, 0.014));
  const shoulderBevelGeo = geo(new THREE.BoxGeometry(0.082, 0.125, 0.046));
  for (const sz of [1, -1]) {
    addPart(root, lowerPlateGeo, plateSlate, 0, -0.075, sz * 0.095);
    addPart(root, upperPlateGeo, plateEdge, 0, 0.105, sz * 0.092);
    // Angled shooter's cut bevel shoulders
    addPart(root, shoulderBevelGeo, plateSlate, -0.115, 0.072, sz * 0.089, 0, 0, -0.44);
    addPart(root, shoulderBevelGeo, plateSlate, 0.115, 0.072, sz * 0.089, 0, 0, 0.44);
  }

  // Arched shoulder straps + neck yoke forming the vest silhouette
  const strapTopGeo = geo(new RoundedBoxGeometry(0.095, 0.044, 0.22, 1, 0.012));
  const strapDropGeo = geo(new THREE.BoxGeometry(0.086, 0.11, 0.036));
  const buckleGeo = geo(new THREE.BoxGeometry(0.068, 0.034, 0.048));
  for (const sx of [-0.125, 0.125]) {
    addPart(root, strapTopGeo, strapDark, sx, 0.235, 0);
    addPart(root, strapDropGeo, carrierDark, sx, 0.185, 0.092, 0.14, 0, 0);
    addPart(root, strapDropGeo, carrierDark, sx, 0.185, -0.092, -0.14, 0, 0);
    addPart(root, buckleGeo, buckleSteel, sx, 0.175, 0.108);
  }
  // Collar guard on back neck
  addPart(root, geo(new RoundedBoxGeometry(0.18, 0.064, 0.048, 1, 0.012)), plateEdge, 0, 0.228, -0.095);

  // Horizontal PALS / MOLLE tactical webbing + twin lower mag pouches on front
  const molleGeo = geo(new THREE.BoxGeometry(0.285, 0.022, 0.018));
  for (const my of [-0.155, -0.10, -0.045]) {
    addPart(root, molleGeo, strapDark, 0, my, 0.125);
    addPart(root, molleGeo, strapDark, 0, my, -0.125);
  }
  const pouchGeo = geo(new RoundedBoxGeometry(0.10, 0.115, 0.042, 1, 0.01));
  addPart(root, pouchGeo, carrierDark, -0.078, -0.115, 0.138);
  addPart(root, pouchGeo, carrierDark, 0.078, -0.115, 0.138);

  // Glowing cyan tactical trim + chest shield core on both front and back
  const topBarGeo = geo(new THREE.BoxGeometry(0.19, 0.018, 0.016));
  const sideBarGeo = geo(new THREE.BoxGeometry(0.018, 0.165, 0.016));
  const coreDiamondGeo = geo(new THREE.BoxGeometry(0.072, 0.072, 0.02));
  const coreBarGeo = geo(new THREE.BoxGeometry(0.15, 0.016, 0.016));
  for (const sz of [1, -1]) {
    addPart(root, topBarGeo, cyanTrim, 0, 0.165, sz * 0.118);
    addPart(root, sideBarGeo, cyanTrim, -0.158, -0.068, sz * 0.124);
    addPart(root, sideBarGeo, cyanTrim, 0.158, -0.068, sz * 0.124);
    addPart(root, coreBarGeo, cyanTrim, 0, -0.195, sz * 0.124);
    addPart(root, coreDiamondGeo, cyanCore, 0, 0.055, sz * 0.122, 0, 0, Math.PI / 4);
  }
  // Shoulder strap cyan micro-tabs
  const tabGeo = geo(new THREE.BoxGeometry(0.065, 0.014, 0.036));
  addPart(root, tabGeo, cyanTrim, -0.125, 0.258, 0);
  addPart(root, tabGeo, cyanTrim, 0.125, 0.258, 0);
}

/** Ammo Supply Crate: olive/amber stenciled heavy steel M2A1-inspired ammunition box. */
function buildAmmoPrototype(root, geo, mat) {
  const oliveMain = mat(lambert(0x556638));
  const oliveLid = mat(lambert(0x45542d));
  const steelDark = mat(lambert(0x282f36));
  const brassMetal = mat(lambert(0xc48b2a));
  const amberGlow = mat(emissive(2.22, 1.04, 0.05));
  const amberWarm = mat(emissive(1.88, 0.72, 0.04));

  // Main stamped steel ammo box body + base flange
  addPart(root, geo(new RoundedBoxGeometry(0.52, 0.255, 0.255, 1, 0.016)), oliveMain, 0, -0.015, 0);
  addPart(root, geo(new THREE.BoxGeometry(0.535, 0.026, 0.268)), steelDark, 0, -0.145, 0);

  // Overhanging hinged lid + folded seal rim
  addPart(root, geo(new RoundedBoxGeometry(0.552, 0.068, 0.282, 1, 0.014)), oliveLid, 0, 0.14, 0);
  addPart(root, geo(new THREE.BoxGeometry(0.544, 0.018, 0.274)), steelDark, 0, 0.106, 0);

  // Structural vertical stiffening ribs on front & back faces
  const ribGeo = geo(new THREE.BoxGeometry(0.024, 0.215, 0.018));
  for (const sx of [-0.21, -0.12, 0.12, 0.21]) {
    addPart(root, ribGeo, oliveLid, sx, -0.015, 0.13);
    addPart(root, ribGeo, oliveLid, sx, -0.015, -0.13);
  }

  // Heavy front cam draw-latch + brass clasp + rear hinge barrels
  addPart(root, geo(new THREE.BoxGeometry(0.072, 0.092, 0.032)), steelDark, 0, 0.088, 0.142);
  addPart(root, geo(new THREE.BoxGeometry(0.044, 0.048, 0.022)), brassMetal, 0, 0.055, 0.156);
  const hingeGeo = geo(new THREE.CylinderGeometry(0.016, 0.016, 0.08, 8));
  addPart(root, hingeGeo, steelDark, -0.16, 0.12, -0.142, 0, 0, Math.PI / 2);
  addPart(root, hingeGeo, steelDark, 0.16, 0.12, -0.142, 0, 0, Math.PI / 2);

  // Folding steel top carry handle & twin end-wall handles
  const hPostGeo = geo(new THREE.BoxGeometry(0.026, 0.052, 0.032));
  addPart(root, hPostGeo, steelDark, -0.105, 0.194, 0);
  addPart(root, hPostGeo, steelDark, 0.105, 0.194, 0);
  addPart(root, geo(new RoundedBoxGeometry(0.24, 0.024, 0.034, 1, 0.008)), steelDark, 0, 0.222, 0);
  const sideHandleGeo = geo(new THREE.BoxGeometry(0.024, 0.026, 0.115));
  addPart(root, sideHandleGeo, steelDark, -0.272, 0.03, 0);
  addPart(root, sideHandleGeo, steelDark, 0.272, 0.03, 0);

  // Corner steel reinforcement caps on lid
  const capGeo = geo(new THREE.BoxGeometry(0.062, 0.074, 0.062));
  for (const sx of [-0.252, 0.252]) {
    for (const sz of [-0.118, 0.118]) {
      addPart(root, capGeo, steelDark, sx, 0.14, sz);
    }
  }

  // Glowing amber stenciled ammo stripes & 3-round cartridge icon on front & back
  const stripeGeo = geo(new THREE.BoxGeometry(0.42, 0.02, 0.012));
  const roundBodyGeo = geo(new THREE.BoxGeometry(0.022, 0.082, 0.014));
  const roundTipGeo = geo(new THREE.BoxGeometry(0.014, 0.026, 0.014));
  for (const sz of [1, -1]) {
    addPart(root, stripeGeo, amberWarm, 0, -0.095, sz * 0.132);
    for (const rx of [-0.044, 0, 0.044]) {
      addPart(root, roundBodyGeo, amberGlow, rx, -0.015, sz * 0.134);
      addPart(root, roundTipGeo, amberWarm, rx, 0.038, sz * 0.134);
    }
  }
  // Glowing amber lid corner beacons
  const lidStripGeo = geo(new THREE.BoxGeometry(0.18, 0.014, 0.018));
  addPart(root, lidStripGeo, amberGlow, 0, 0.178, 0.122);
  addPart(root, lidStripGeo, amberGlow, 0, 0.178, -0.122);
}

/** Kill-Drop Pouch: compact glowing amber/teal tactical field resupply pouch. */
function buildDropPrototype(root, geo, mat) {
  const nylonDark = mat(lambert(0x232b34));
  const alloyCap = mat(lambert(0x3a4654));
  const strapBlack = mat(lambert(0x14191f));
  const buckleGray = mat(lambert(0x8896a4));
  const amberGlow = mat(emissive(2.26, 1.06, 0.05));
  const tealGlow = mat(emissive(0.05, 1.92, 1.72));

  // Compact rounded ballistic field pouch body
  addPart(root, geo(new RoundedBoxGeometry(0.30, 0.22, 0.16, 2, 0.03)), nylonDark, 0, 0, 0);
  // Upper flap cap & lower rubberized bumper
  addPart(root, geo(new RoundedBoxGeometry(0.312, 0.068, 0.172, 1, 0.016)), alloyCap, 0, 0.088, 0);
  addPart(root, geo(new THREE.BoxGeometry(0.28, 0.026, 0.168)), strapBlack, 0, -0.105, 0);

  // Twin vertical retention straps + central metallic clasp
  const strapGeo = geo(new THREE.BoxGeometry(0.034, 0.232, 0.174));
  addPart(root, strapGeo, strapBlack, -0.078, 0, 0);
  addPart(root, strapGeo, strapBlack, 0.078, 0, 0);
  const claspGeo = geo(new THREE.BoxGeometry(0.056, 0.044, 0.024));
  addPart(root, claspGeo, buckleGray, 0, 0.042, 0.088);
  addPart(root, claspGeo, buckleGray, 0, 0.042, -0.088);

  // Left micro medical stim canister + right compact spare mag pod
  addPart(root, geo(new THREE.CylinderGeometry(0.026, 0.026, 0.155, 10)), alloyCap, -0.172, -0.005, 0);
  addPart(root, geo(new THREE.CylinderGeometry(0.0285, 0.0285, 0.062, 10)), tealGlow, -0.172, 0.005, 0);
  addPart(root, geo(new RoundedBoxGeometry(0.052, 0.14, 0.078, 1, 0.01)), alloyCap, 0.174, -0.01, 0);
  addPart(root, geo(new THREE.BoxGeometry(0.058, 0.042, 0.052)), amberGlow, 0.174, 0.01, 0);

  // Top carabiner drop loop
  addPart(root, geo(new THREE.TorusGeometry(0.042, 0.01, 6, 14)), buckleGray, 0, 0.145, 0);

  // Glowing amber top trim & teal front/back tactical bio-core bars
  const amberBandGeo = geo(new THREE.BoxGeometry(0.24, 0.018, 0.016));
  const tealCoreGeo = geo(new THREE.BoxGeometry(0.095, 0.032, 0.018));
  for (const sz of [1, -1]) {
    addPart(root, amberBandGeo, amberGlow, 0, 0.098, sz * 0.088);
    addPart(root, tealCoreGeo, tealGlow, 0, -0.032, sz * 0.086);
  }
}

/**
 * Assemble a single rigid-skinned SkinnedMesh for all 6 fixed pads + 6 kill-drops
 * (12 bones total -> guaranteed 1 draw call regardless of WebGL extensions).
 */
function buildUnifiedSkinnedPickups(pads, dropPoolSize) {
  const protos = {
    health: bakeUnifiedPrototype(buildHealthPrototype),
    armor: bakeUnifiedPrototype(buildArmorPrototype),
    ammo: bakeUnifiedPrototype(buildAmmoPrototype),
    drop: bakeUnifiedPrototype(buildDropPrototype),
  };

  const slotTypes = [];
  for (let i = 0; i < pads.length; i++) slotTypes.push(pads[i].type);
  for (let i = 0; i < dropPoolSize; i++) slotTypes.push('drop');

  const slotGeos = [];
  for (let slot = 0; slot < slotTypes.length; slot++) {
    const g = protos[slotTypes[slot]].clone();
    const vCount = g.attributes.position.count;
    const skinIndices = new Uint16Array(vCount * 4);
    const skinWeights = new Float32Array(vCount * 4);
    for (let v = 0; v < vCount; v++) {
      skinIndices[v * 4] = slot;
      skinWeights[v * 4] = 1.0;
    }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
    slotGeos.push(g);
  }

  const mergedGeo = mergeGeometries(slotGeos, false);
  for (let i = 0; i < slotGeos.length; i++) slotGeos[i].dispose();
  for (const g of Object.values(protos)) g.dispose();

  const material = createPickupMaterial();
  const mesh = new THREE.SkinnedMesh(mergedGeo, material);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.name = 'pickup-items-skinned';

  const boneRoot = new THREE.Group();
  boneRoot.name = 'pickup-bones';
  const bones = [];
  const boneInverses = [];
  for (let i = 0; i < slotTypes.length; i++) {
    const bone = new THREE.Bone();
    bone.rotation.order = 'YXZ';
    boneRoot.add(bone);
    bones.push(bone);
    boneInverses.push(new THREE.Matrix4());
  }
  mesh.add(boneRoot);
  const skeleton = new THREE.Skeleton(bones, boneInverses);
  mesh.bind(skeleton, new THREE.Matrix4());

  return { mesh, bones, boneRoot };
}

/** Static merged floor docking pads for all 6 fixed pickups (collapses to 1 draw call). */
function buildMergedPadBases(pads, steelTex) {
  const group = new THREE.Group();
  const baseSteel = lambert(steelTex ? 0x86919d : 0x3b434d, steelTex);
  const innerWell = lambert(steelTex ? 0x4b535d : 0x20262d, steelTex);
  const clampSteel = lambert(steelTex ? 0xaab4bf : 0x56606b, steelTex);
  const inlayMats = {
    health: lambert(steelTex ? 0x52b86d : PICKUP_CONFIG.health.padInlayHex, steelTex),
    armor: lambert(steelTex ? 0x40b2d4 : PICKUP_CONFIG.armor.padInlayHex, steelTex),
    ammo: lambert(steelTex ? 0xd99b38 : PICKUP_CONFIG.ammo.padInlayHex, steelTex),
  };

  const outerGeo = new THREE.CylinderGeometry(0.68, 0.76, 0.042, 8);
  const wellGeo = new THREE.CylinderGeometry(0.55, 0.57, 0.022, 8);
  const socketGeo = new THREE.CylinderGeometry(0.15, 0.19, 0.022, 8);
  const clampGeo = new THREE.BoxGeometry(0.16, 0.052, 0.095);

  for (let i = 0; i < pads.length; i++) {
    const p = pads[i];
    const padGroup = new THREE.Group();
    padGroup.position.set(p.x, 0, p.z);

    addPart(padGroup, outerGeo, baseSteel, 0, 0.021, 0);
    addPart(padGroup, wellGeo, innerWell, 0, 0.035, 0);
    addPart(padGroup, socketGeo, inlayMats[p.type], 0, 0.044, 0);

    for (let k = 0; k < 4; k++) {
      const a = k * (Math.PI / 2) + Math.PI / 4;
      addPart(padGroup, clampGeo, clampSteel, Math.cos(a) * 0.64, 0.028, Math.sin(a) * 0.64, 0, -a, 0);
    }
    group.add(padGroup);
  }

  mergeRigidMeshes(group);
  mergeTintedRigidMeshes(group);

  // Dispose temporary source geometries/materials now that static geometry is baked
  outerGeo.dispose();
  wellGeo.dispose();
  socketGeo.dispose();
  clampGeo.dispose();
  baseSteel.dispose();
  innerWell.dispose();
  clampSteel.dispose();
  for (const m of Object.values(inlayMats)) m.dispose();

  group.traverse((obj) => {
    if (obj.isMesh) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.name = 'pickup-pad-bases';
    }
  });
  return group;
}

/* ----------------------------- PickupManager ----------------------------- */

export class PickupManager {
  constructor(scene, textures, colliders) {
    this.scene = scene;
    this.textures = textures || {};
    this.colliders = Array.isArray(colliders) ? colliders : [];

    this.root = new THREE.Group();
    this.root.name = 'pickup-manager';
    this.scene.add(this.root);

    const steelTex = this.textures.steel || null;
    const glowTex = this.textures.glow || null;

    // Resolve and create the 6 fixed tactical pickup pads
    this.pads = [];
    for (let i = 0; i < PAD_SLOTS.length; i++) {
      const slot = PAD_SLOTS[i];
      const pos = resolvePadPosition(slot, this.colliders, this.pads);
      const cfg = PICKUP_CONFIG[slot.type];
      this.pads.push({
        index: i,
        boneIndex: i,
        type: slot.type,
        x: pos.x,
        z: pos.z,
        active: true,
        timer: 0,
        respawnTime: cfg.respawnTime,
        phase: i * 1.13,
        spinSpeed: cfg.spinSpeed,
      });
    }

    // Create the kill-drop pool (up to 6 simultaneous drops)
    this.drops = [];
    for (let i = 0; i < DROP_POOL_SIZE; i++) {
      this.drops.push({
        index: i,
        boneIndex: this.pads.length + i,
        type: 'drop',
        active: false,
        x: 0,
        z: 0,
        age: 0,
        ttl: 0,
        phase: i * 1.37 + 0.5,
      });
    }

    // 1) Static merged floor pad bases (1 draw call for all 6 pads)
    this.padBaseGroup = buildMergedPadBases(this.pads, steelTex);
    this.root.add(this.padBaseGroup);

    // 2) Unified rigid-skinned pickup mesh (1 draw call for all 6 pads + 6 drops)
    const skinned = buildUnifiedSkinnedPickups(this.pads, DROP_POOL_SIZE);
    this.pickupMesh = skinned.mesh;
    this._bones = skinned.bones;
    this._boneRoot = skinned.boneRoot;
    this.root.add(this.pickupMesh);

    // 3) Instanced pad progress/status rings (1 draw call for all 6 pads)
    const ringGeo = new THREE.TorusGeometry(0.51, 0.022, 6, 28);
    ringGeo.rotateX(Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      toneMapped: false,
    });
    this.padRingMesh = new THREE.InstancedMesh(ringGeo, ringMat, this.pads.length);
    this.padRingMesh.castShadow = false;
    this.padRingMesh.receiveShadow = false;
    this.padRingMesh.frustumCulled = false;
    this.padRingMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.padRingMesh.name = 'pickup-pad-rings';
    this.root.add(this.padRingMesh);

    // 4) Instanced soft floor glow pools for 6 pads + 6 drops (1 draw call)
    const glowGeo = glowTex ? new THREE.PlaneGeometry(1, 1) : new THREE.CircleGeometry(0.5, 18);
    glowGeo.rotateX(-Math.PI / 2);
    const glowMat = new THREE.MeshBasicMaterial({
      map: glowTex,
      color: 0xffffff,
      transparent: true,
      opacity: glowTex ? 0.52 : 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      toneMapped: false,
    });
    this.floorGlowMesh = new THREE.InstancedMesh(glowGeo, glowMat, this.pads.length + DROP_POOL_SIZE);
    this.floorGlowMesh.castShadow = false;
    this.floorGlowMesh.receiveShadow = false;
    this.floorGlowMesh.frustumCulled = false;
    this.floorGlowMesh.renderOrder = 2;
    this.floorGlowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.floorGlowMesh.name = 'pickup-floor-glows';
    this.root.add(this.floorGlowMesh);

    this._lastTime = 0;
    this.resetMatch();
  }

  resetMatch() {
    for (let i = 0; i < this.pads.length; i++) {
      this.pads[i].active = true;
      this.pads[i].timer = 0;
    }
    for (let i = 0; i < this.drops.length; i++) {
      this.drops[i].active = false;
      this.drops[i].age = 0;
      this.drops[i].ttl = 0;
    }
    this._syncVisuals(this._lastTime);
  }

  spawnDrop(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
    const pos = resolveDropPosition(x, z, this.colliders);

    let target = null;
    for (let i = 0; i < this.drops.length; i++) {
      if (!this.drops[i].active) {
        target = this.drops[i];
        break;
      }
    }
    if (!target) {
      // Pool full: recycle the oldest active drop
      target = this.drops[0];
      for (let i = 1; i < this.drops.length; i++) {
        if (this.drops[i].age > target.age) target = this.drops[i];
      }
    }

    target.active = true;
    target.x = pos.x;
    target.z = pos.z;
    target.age = 0;
    target.ttl = DROP_LIFETIME;

    this._syncVisuals(this._lastTime);
    return true;
  }

  _isBeneficial(type, player) {
    if (type === 'health') return player.hp < 100;
    if (type === 'armor') return (player.armor || 0) < 50;
    return true; // ammo and kill-drops are always useful
  }

  update(dt, time, player, ps, onPickup) {
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const t = Number.isFinite(time) ? time : this._lastTime + step;
    this._lastTime = t;

    // 1. Tick pad respawn timers
    for (let i = 0; i < this.pads.length; i++) {
      const pad = this.pads[i];
      if (!pad.active) {
        pad.timer -= step;
        if (pad.timer <= 0) {
          pad.timer = 0;
          pad.active = true;
        }
      }
    }

    // 2. Tick & expire temporary kill-drops
    for (let i = 0; i < this.drops.length; i++) {
      const drop = this.drops[i];
      if (!drop.active) continue;
      drop.age += step;
      drop.ttl -= step;
      if (drop.ttl <= 0) {
        drop.active = false;
        drop.ttl = 0;
      }
    }

    // 3. Player proximity & beneficial pickup collection
    if (player && player.alive) {
      const pPos = ps && ps.pos ? ps.pos : player;
      const px = pPos && Number.isFinite(pPos.x) ? pPos.x : null;
      const py = pPos && Number.isFinite(pPos.y) ? pPos.y : 0;
      const pz = pPos && Number.isFinite(pPos.z) ? pPos.z : null;

      if (px !== null && pz !== null && Math.abs(py) < PICKUP_HEIGHT_TOL) {
        for (let i = 0; i < this.pads.length; i++) {
          const pad = this.pads[i];
          if (!pad.active) continue;
          const dx = px - pad.x;
          const dz = pz - pad.z;
          if (dx * dx + dz * dz >= PICKUP_RADIUS_SQ) continue;
          if (!this._isBeneficial(pad.type, player)) continue;

          pad.active = false;
          pad.timer = pad.respawnTime;
          if (typeof onPickup === 'function') {
            const cfg = PICKUP_CONFIG[pad.type];
            onPickup({
              type: pad.type,
              label: cfg.label,
              hp: cfg.hp,
              armor: cfg.armor,
              ammoFraction: cfg.ammoFraction,
              x: pad.x,
              z: pad.z,
            });
          }
        }

        for (let i = 0; i < this.drops.length; i++) {
          const drop = this.drops[i];
          if (!drop.active) continue;
          const dx = px - drop.x;
          const dz = pz - drop.z;
          if (dx * dx + dz * dz >= PICKUP_RADIUS_SQ) continue;
          if (!this._isBeneficial('drop', player)) continue;

          drop.active = false;
          drop.ttl = 0;
          if (typeof onPickup === 'function') {
            const cfg = PICKUP_CONFIG.drop;
            onPickup({
              type: 'drop',
              label: cfg.label,
              hp: cfg.hp,
              armor: cfg.armor,
              ammoFraction: cfg.ammoFraction,
              x: drop.x,
              z: drop.z,
            });
          }
        }
      }
    }

    // 4. Animate rigid bones, pad rings, and glow pools
    this._syncVisuals(t);
  }

  _syncVisuals(t) {
    let anyPickupVisible = false;

    // Update fixed pads (bob + spin, pad ring progress scale, pad floor glow)
    for (let i = 0; i < this.pads.length; i++) {
      const pad = this.pads[i];
      const cfg = PICKUP_CONFIG[pad.type];
      const bone = this._bones[pad.boneIndex];

      if (pad.active) {
        anyPickupVisible = true;
        const bobY = 0.56 + Math.sin(t * 2.4 + pad.phase) * 0.085;
        const rotY = t * pad.spinSpeed + pad.phase;
        const tilt = Math.sin(t * 1.45 + pad.phase) * 0.055;
        bone.position.set(pad.x, bobY, pad.z);
        bone.rotation.set(0.06, rotY, tilt);
        bone.scale.set(1, 1, 1);

        // Pad ring: full scale with subtle breathing pulse
        const ringS = 1.0 + Math.sin(t * 3.0 + pad.phase) * 0.038;
        _pos.set(pad.x, 0.056, pad.z);
        _quat.identity();
        _scale.set(ringS, 0.65, ringS);
        _mat.compose(_pos, _quat, _scale);
        this.padRingMesh.setMatrixAt(i, _mat);
        const pulse = 0.92 + Math.sin(t * 3.0 + pad.phase) * 0.1;
        _col.setRGB(cfg.ringColor[0] * pulse, cfg.ringColor[1] * pulse, cfg.ringColor[2] * pulse);
        this.padRingMesh.setColorAt(i, _col);

        // Floor glow pool: warm/tactical active aura
        const glowS = 1.72 + Math.sin(t * 2.4 + pad.phase) * 0.14;
        _pos.set(pad.x, 0.03, pad.z);
        _scale.set(glowS, 1, glowS);
        _mat.compose(_pos, _quat, _scale);
        this.floorGlowMesh.setMatrixAt(i, _mat);
        _col.setRGB(cfg.glowColor[0], cfg.glowColor[1], cfg.glowColor[2]);
        this.floorGlowMesh.setColorAt(i, _col);
      } else {
        // Park inactive bone underground at non-singular micro-scale (safe normals, 0 pixels)
        bone.position.set(0, -50, 0);
        bone.rotation.set(0, 0, 0);
        bone.scale.setScalar(0.0001);

        // Pad ring: smoothly scales up as respawn approaches 0
        const progress = clamp(1 - pad.timer / pad.respawnTime, 0, 1);
        const ringS = 0.16 + 0.78 * progress;
        _pos.set(pad.x, 0.056, pad.z);
        _quat.identity();
        _scale.set(ringS, 0.55, ringS);
        _mat.compose(_pos, _quat, _scale);
        this.padRingMesh.setMatrixAt(i, _mat);
        const dim = 0.28 + 0.44 * progress;
        _col.setRGB(cfg.ringColor[0] * dim, cfg.ringColor[1] * dim, cfg.ringColor[2] * dim);
        this.padRingMesh.setColorAt(i, _col);

        // Dimmed charging floor glow
        const glowS = 0.42 + 0.85 * progress;
        _pos.set(pad.x, 0.03, pad.z);
        _scale.set(glowS, 1, glowS);
        _mat.compose(_pos, _quat, _scale);
        this.floorGlowMesh.setMatrixAt(i, _mat);
        const gDim = 0.22 + 0.28 * progress;
        _col.setRGB(cfg.glowColor[0] * gDim, cfg.glowColor[1] * gDim, cfg.glowColor[2] * gDim);
        this.floorGlowMesh.setColorAt(i, _col);
      }
    }

    // Update pooled kill-drops
    const dropCfg = PICKUP_CONFIG.drop;
    const padCount = this.pads.length;

    for (let i = 0; i < this.drops.length; i++) {
      const drop = this.drops[i];
      const bone = this._bones[drop.boneIndex];
      const glowSlot = padCount + i;

      if (drop.active) {
        anyPickupVisible = true;
        const popT = clamp(drop.age / 0.25, 0, 1);
        const easeOut = 1 - (1 - popT) * (1 - popT) * (1 - popT);
        // Blink warning during final 3.5 seconds before despawn
        const blink = drop.ttl < 3.5 ? (Math.sin(t * 18.0 + drop.phase) > -0.35 ? 1.0 : 0.22) : 1.0;
        const s = (0.35 + 0.65 * easeOut) * blink;

        const settleY = (1 - easeOut) * 0.22;
        const bobY = 0.38 + settleY + Math.sin(t * 3.3 + drop.phase) * 0.065;
        const rotY = t * dropCfg.spinSpeed + drop.phase;
        bone.position.set(drop.x, bobY, drop.z);
        bone.rotation.set(0.14, rotY, Math.sin(t * 2.2 + drop.phase) * 0.08);
        bone.scale.setScalar(s);

        const glowS = (1.18 + Math.sin(t * 3.6 + drop.phase) * 0.14) * (0.45 + 0.55 * blink);
        _pos.set(drop.x, 0.03, drop.z);
        _quat.identity();
        _scale.set(glowS, 1, glowS);
        _mat.compose(_pos, _quat, _scale);
        this.floorGlowMesh.setMatrixAt(glowSlot, _mat);
        const shift = 0.5 + 0.5 * Math.sin(t * 3.8 + drop.phase);
        _col.setRGB(
          (0.45 + 0.62 * shift) * blink,
          (0.84 - 0.12 * shift) * blink,
          (0.82 - 0.56 * shift) * blink
        );
        this.floorGlowMesh.setColorAt(glowSlot, _col);
      } else {
        bone.position.set(0, -50, 0);
        bone.rotation.set(0, 0, 0);
        bone.scale.setScalar(0.0001);
        this.floorGlowMesh.setMatrixAt(glowSlot, _zeroMat);
        _col.setRGB(0, 0, 0);
        this.floorGlowMesh.setColorAt(glowSlot, _col);
      }
    }

    // Keep skinned mesh & GPU buffers synchronized
    this.pickupMesh.visible = anyPickupVisible;
    this._boneRoot.updateMatrixWorld(true);
    this.padRingMesh.instanceMatrix.needsUpdate = true;
    if (this.padRingMesh.instanceColor) this.padRingMesh.instanceColor.needsUpdate = true;
    this.floorGlowMesh.instanceMatrix.needsUpdate = true;
    if (this.floorGlowMesh.instanceColor) this.floorGlowMesh.instanceColor.needsUpdate = true;
  }

  getRadarItems() {
    const items = [];
    for (let i = 0; i < this.pads.length; i++) {
      const p = this.pads[i];
      if (p.active) items.push({ x: p.x, z: p.z, type: p.type, active: true });
    }
    for (let i = 0; i < this.drops.length; i++) {
      const d = this.drops[i];
      if (d.active) items.push({ x: d.x, z: d.z, type: d.type, active: true });
    }
    return items;
  }

  getState() {
    let activeDrops = 0;
    for (let i = 0; i < this.drops.length; i++) {
      if (this.drops[i].active) activeDrops++;
    }
    return {
      pads: this.pads.map((p) => ({
        type: p.type,
        active: p.active,
        x: p.x,
        z: p.z,
        cooldown: +p.timer.toFixed(2),
      })),
      activeDrops,
    };
  }
}
