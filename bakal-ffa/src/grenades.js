import * as THREE from 'three';
import { raycastWorld, rampSurfaceY } from './physics.js';
import { mergeRigidMeshes, mergeTintedMeshes } from './bake.js';

/* ---------------------------------------------------------------------------
   M67 Frag Grenade ballistics, world bounce physics, LED fuse telegraphing,
   and LOS-occluded blast splash damage.
   Pooled (6 grenades) with baked single-mesh static bodies so each live
   grenade costs <= 2 draw calls (1 body mesh + 1 HDR blinking fuse LED).
   --------------------------------------------------------------------------- */

export const GRENADE_POOL_SIZE = 6;
export const GRENADE_GRAVITY = 18.5;
export const GRENADE_RADIUS = 0.08;
export const GRENADE_RESTITUTION = 0.42;
export const GRENADE_FRICTION = 0.78;
export const GRENADE_ARENA_LIMIT = 29.8;

export const GRENADE_DEFAULT_FUSE = 2.25;
export const GRENADE_DEFAULT_SPEED = 17.5;
export const GRENADE_UP_BOOST = 3.6;
export const GRENADE_INHERIT_VEL = 0.35;

export const GRENADE_BLAST_RADIUS = 7.2;
export const GRENADE_LETHAL_RADIUS = 1.8;
export const GRENADE_MAX_DAMAGE = 115;
export const GRENADE_GLANCING_RADIUS = 2.2;
export const GRENADE_GLANCING_MULT = 0.15;

export const SMOKE_FUSE = 1.1;
export const SMOKE_RADIUS = 4.6;
export const SMOKE_DURATION = 9.0;
const SMOKE_CLOUD_MAX = 4;
const SMOKE_PUFFS_PER_CLOUD = 14;
const SMOKE_PUFF_CAP = SMOKE_CLOUD_MAX * SMOKE_PUFFS_PER_CLOUD;

const MAX_SUBSTEP_DT = 0.008;
const MAX_SUBSTEP_DIST = GRENADE_RADIUS * 0.45;
const MAX_SUBSTEPS = 256;
const BOUNCE_SLEEP_SPEED = 0.55;
const BOUNCE_AUDIO_MIN_SPEED = 1.8;
const BOUNCE_AUDIO_COOLDOWN = 0.085;
const ROLL_DAMPING = 3.4;
const REST_SPEED_SQ = 0.0064; // (0.08 m/s)^2
const RAY_CLEARANCE = 0.25;
const SHOULDER_OFFSET = 0.28;

// Reusable scratch math objects (zero per-frame heap churn)
const _dir = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _qStep = new THREE.Quaternion();
const _blastOrigin = new THREE.Vector3();
const _samplePt = new THREE.Vector3();
const _rayDir = new THREE.Vector3();
const _smokeMat = new THREE.Matrix4();
const _smokePos = new THREE.Vector3();
const _smokeQuat = new THREE.Quaternion();
const _smokeScale = new THREE.Vector3();
const _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
const _rayOut = {
  distance: 0,
  hit: false,
  point: new THREE.Vector3(),
  normal: new THREE.Vector3(),
  surface: 'concrete',
  collider: null,
  kind: 'world',
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/**
 * Smooth quadratic blast falloff:
 * - dist <= lethalRadius: maxDamage (inner lethal core)
 * - lethalRadius < dist < radius: maxDamage * (1 - (dist - lethalRadius) / (radius - lethalRadius))^2
 * - dist >= radius: 0
 */
export function computeBlastFalloffDamage(dist, radius = GRENADE_BLAST_RADIUS, maxDamage = GRENADE_MAX_DAMAGE, lethalRadius = GRENADE_LETHAL_RADIUS) {
  if (!Number.isFinite(dist) || dist >= radius) return 0;
  if (dist <= lethalRadius) return maxDamage;
  const u = 1 - (dist - lethalRadius) / Math.max(0.01, radius - lethalRadius);
  return maxDamage * u * u;
}

function isBlastRayClear(origin, tx, ty, tz, colliders) {
  const dx = tx - origin.x;
  const dy = ty - origin.y;
  const dz = tz - origin.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist <= RAY_CLEARANCE + 0.03) return true;
  _rayDir.set(dx / dist, dy / dist, dz / dist);
  const maxDist = dist - RAY_CLEARANCE;
  const res = raycastWorld(origin, _rayDir, colliders, maxDist, _rayOut);
  return !res.hit;
}

function evaluateExposure(blastOrigin, c, blastDist, colliders) {
  const torsoY = c.y + Math.max(0.55, c.eyeHeight * 0.56);
  if (isBlastRayClear(blastOrigin, c.x, torsoY, c.z, colliders)) return 1.0;
  if (blastDist > GRENADE_GLANCING_RADIUS) return 0;

  const headY = c.y + Math.max(0.85, c.eyeHeight - 0.06);
  if (isBlastRayClear(blastOrigin, c.x, headY, c.z, colliders)) return GRENADE_GLANCING_MULT;

  const hdx = c.x - blastOrigin.x;
  const hdz = c.z - blastOrigin.z;
  const hLen = Math.hypot(hdx, hdz);
  if (hLen > 1e-4) {
    const perpX = (-hdz / hLen) * SHOULDER_OFFSET;
    const perpZ = (hdx / hLen) * SHOULDER_OFFSET;
    const shoulderY = c.y + Math.max(0.7, c.eyeHeight * 0.68);
    if (
      isBlastRayClear(blastOrigin, c.x + perpX, shoulderY, c.z + perpZ, colliders) ||
      isBlastRayClear(blastOrigin, c.x - perpX, shoulderY, c.z - perpZ, colliders)
    ) {
      return GRENADE_GLANCING_MULT;
    }
  }
  return 0;
}

/**
 * Shared cover-occluded explosion hit evaluator used by frag grenades and
 * explosive red hazard fuel barrels.
 */
export function evaluateBlastHits(blastPos, radius, maxDamage, lethalRadius, combatants, colliders) {
  const hits = [];
  if (!blastPos || !combatants || !combatants.length) return hits;

  let liftY = blastPos.y + 0.14;
  for (let i = 0; i < colliders.length; i++) {
    const col = colliders[i];
    if (col.disabled || col.bulletIgnore) continue;
    if (
      blastPos.x >= col.minX && blastPos.x <= col.maxX &&
      blastPos.z >= col.minZ && blastPos.z <= col.maxZ &&
      liftY >= col.minY && liftY <= col.maxY
    ) {
      liftY = blastPos.y + 0.02;
      break;
    }
  }
  _blastOrigin.set(blastPos.x, liftY, blastPos.z);

  for (let i = 0; i < combatants.length; i++) {
    const c = parseCombatant(combatants[i]);
    if (!c) continue;

    const closestY = clamp(blastPos.y, c.y, c.y + c.eyeHeight);
    const dx = c.x - blastPos.x;
    const dy = closestY - blastPos.y;
    const dz = c.z - blastPos.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist >= radius) continue;

    const baseDmg = computeBlastFalloffDamage(dist, radius, maxDamage, lethalRadius);
    if (baseDmg <= 0) continue;

    const exposure = evaluateExposure(_blastOrigin, c, dist, colliders);
    if (exposure <= 0) continue;

    const dmg = Math.round(baseDmg * exposure * 100) / 100;
    if (dmg <= 0) continue;

    _samplePt.set(c.x, c.y + Math.max(0.55, c.eyeHeight * 0.56), c.z);
    const hitDir = _samplePt.clone().sub(blastPos);
    if (hitDir.lengthSq() > 1e-8) hitDir.normalize();
    else hitDir.set(0, 1, 0);

    hits.push({ combatant: c.combatant, dmg, dist, dir: hitDir });
  }

  hits.sort((a, b) => a.dist - b.dist);
  return hits;
}

/**
 * Build a single baked static M67 frag grenade geometry (1 draw call) plus a
 * shared LED sphere geometry (1 draw call -> 2 draw calls total per active grenade).
 */
function buildGrenadePrototype(textures) {
  const proto = new THREE.Group();

  // Source tint materials baked into vertex colours of one shared physical mesh
  const M = {
    oliveBody: new THREE.MeshStandardMaterial({ color: 0x4b5836 }),
    oliveGroove: new THREE.MeshStandardMaterial({ color: 0x2e3722 }),
    ordnanceBand: new THREE.MeshStandardMaterial({ color: 0xcfa73b }),
    capMetal: new THREE.MeshStandardMaterial({ color: 0x252b30 }),
    spoonMetal: new THREE.MeshStandardMaterial({ color: 0x3b4438 }),
    pinMetal: new THREE.MeshStandardMaterial({ color: 0xc2c9d0 }),
    brassPin: new THREE.MeshStandardMaterial({ color: 0xb1914a }),
  };

  const addPart = (geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.scale.set(sx, sy, sz);
    m.castShadow = false;
    m.receiveShadow = true;
    proto.add(m);
    return m;
  };

  // 1. Cast segmented steel M67 body (oblate sphere seated cleanly around GRENADE_RADIUS = 0.08m)
  addPart(new THREE.SphereGeometry(0.064, 16, 12), M.oliveBody, 0, 0, 0, 0, 0, 0, 1, 1.12, 1);

  // Flat stamped bottom cap
  addPart(new THREE.CylinderGeometry(0.031, 0.026, 0.012, 12), M.oliveGroove, 0, -0.068, 0);

  // Horizontal fragmentation grooves / raised steel ribs
  addPart(new THREE.TorusGeometry(0.0565, 0.0048, 5, 16), M.oliveGroove, 0, -0.032, 0, Math.PI / 2, 0, 0);
  addPart(new THREE.TorusGeometry(0.0635, 0.005, 5, 16), M.oliveGroove, 0, 0.0, 0, Math.PI / 2, 0, 0);
  addPart(new THREE.TorusGeometry(0.0595, 0.0046, 5, 16), M.oliveGroove, 0, 0.026, 0, Math.PI / 2, 0, 0);

  // Vertical meridian segmentation bands (4 full rings -> 8 crisp cast-iron segments)
  for (let i = 0; i < 4; i++) {
    addPart(new THREE.TorusGeometry(0.0618, 0.0042, 5, 16), M.oliveGroove, 0, 0, 0, 0, (i * Math.PI) / 4, 0, 1, 1.11, 1);
  }

  // Iconic M67 yellow HE identification band around upper shoulder
  addPart(new THREE.CylinderGeometry(0.0535, 0.0598, 0.0115, 16), M.ordnanceBand, 0, 0.037, 0);

  // 2. Dark metal threaded neck collar & M213-style fuse cap housing
  addPart(new THREE.CylinderGeometry(0.026, 0.031, 0.018, 12), M.capMetal, 0, 0.072, 0);
  addPart(new THREE.CylinderGeometry(0.022, 0.024, 0.024, 8), M.capMetal, 0, 0.091, 0);
  // Striker head / hinge saddle
  addPart(new THREE.BoxGeometry(0.044, 0.015, 0.022), M.capMetal, 0.004, 0.105, 0);
  // Brass hinge axle pin
  addPart(new THREE.CylinderGeometry(0.0045, 0.0045, 0.028, 8), M.brassPin, 0.021, 0.105, 0, Math.PI / 2, 0, 0);

  // 3. Curved safety spoon lever hugging the +X side of the body
  addPart(new THREE.BoxGeometry(0.032, 0.007, 0.018), M.spoonMetal, 0.028, 0.109, 0, 0, 0, -0.22);
  addPart(new THREE.BoxGeometry(0.008, 0.042, 0.018), M.spoonMetal, 0.052, 0.088, 0, 0, 0, 0.58);
  addPart(new THREE.BoxGeometry(0.0075, 0.078, 0.017), M.spoonMetal, 0.071, 0.036, 0, 0, 0, 0.12);
  addPart(new THREE.BoxGeometry(0.0075, 0.034, 0.016), M.spoonMetal, 0.069, -0.014, 0, 0, 0, -0.28);

  // 4. Cotter pin & steel pull ring on the -X side of the fuse head
  addPart(new THREE.CylinderGeometry(0.003, 0.003, 0.038, 6), M.pinMetal, -0.016, 0.096, 0, 0, 0, Math.PI / 2);
  addPart(new THREE.TorusGeometry(0.019, 0.0032, 6, 14), M.pinMetal, -0.042, 0.092, 0, 0.35, 0.25, 0);

  // Batch per-material groups with mergeRigidMeshes, then collapse all static
  // metal/olive tints into 1 single vertex-coloured draw call.
  const bodyMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.44,
    metalness: 0.56,
    bumpMap: textures && textures.steel ? textures.steel : null,
    bumpScale: 0.01,
    envMapIntensity: 1.05,
    name: 'grenade-m67-body',
  });

  mergeRigidMeshes(proto);
  mergeTintedMeshes(proto, Object.values(M), bodyMaterial);

  const bakedMesh = proto.children.find((c) => c.isMesh);
  const bodyGeometry = bakedMesh ? bakedMesh.geometry : new THREE.SphereGeometry(GRENADE_RADIUS, 12, 10);

  // Dispose temporary source tint materials (no longer referenced)
  for (const mat of Object.values(M)) mat.dispose();

  // Shared LED dome geometry (each pooled grenade gets its own lightweight BasicMaterial for independent pulsing)
  const ledGeometry = new THREE.SphereGeometry(0.017, 10, 8);

  return { bodyGeometry, bodyMaterial, ledGeometry };
}

/**
 * Extract normalized combatant attributes from either `{ kind, bot, alive, pos, eyeHeight, spawnShield, combatant }`
 * or raw `{ alive, x, y, z, eyeHeight, spawnShield }` entries.
 */
function parseCombatant(entry) {
  if (!entry || typeof entry !== 'object') return null;

  const botRef = entry.bot || null;
  const alive = entry.alive !== undefined ? Boolean(entry.alive) : botRef && botRef.alive !== undefined ? Boolean(botRef.alive) : true;
  if (!alive) return null;

  const spawnShield =
    entry.spawnShield !== undefined
      ? entry.spawnShield
      : botRef && botRef.spawnShield !== undefined
        ? botRef.spawnShield
        : 0;
  if (spawnShield > 0) return null;

  let px, py, pz;
  if (entry.pos && entry.pos.x !== undefined && entry.pos.z !== undefined) {
    px = entry.pos.x;
    py = entry.pos.y ?? 0;
    pz = entry.pos.z;
  } else if (botRef && botRef.pos && botRef.pos.x !== undefined && botRef.pos.z !== undefined) {
    px = botRef.pos.x;
    py = botRef.pos.y ?? 0;
    pz = botRef.pos.z;
  } else if (entry.x !== undefined && entry.z !== undefined) {
    px = entry.x;
    py = entry.y ?? 0;
    pz = entry.z;
  } else {
    return null;
  }

  if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) return null;

  const rawEye = entry.eyeHeight;
  const eyeHeight = Number.isFinite(rawEye) && rawEye > 0.2 ? rawEye : 1.68;
  const combatant = entry.combatant !== undefined ? entry.combatant : entry;

  return { x: px, y: py, z: pz, eyeHeight, combatant };
}

/**
 * Build a single baked static M18 cylindrical smoke canister geometry.
 */
function buildSmokeCanisterPrototype(textures) {
  const proto = new THREE.Group();
  const M = {
    body: new THREE.MeshStandardMaterial({ color: 0x5c685e }),
    band: new THREE.MeshStandardMaterial({ color: 0x4ca66a }),
    cap: new THREE.MeshStandardMaterial({ color: 0x252b30 }),
    ring: new THREE.MeshStandardMaterial({ color: 0xc2c9d0 }),
  };
  const addPart = (geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = false;
    m.receiveShadow = true;
    proto.add(m);
  };
  addPart(new THREE.CylinderGeometry(0.044, 0.044, 0.145, 14), M.body, 0, 0, 0);
  addPart(new THREE.CylinderGeometry(0.045, 0.045, 0.028, 14), M.band, 0, 0.024, 0);
  addPart(new THREE.CylinderGeometry(0.045, 0.045, 0.014, 14), M.cap, 0, 0.072, 0);
  addPart(new THREE.CylinderGeometry(0.045, 0.045, 0.012, 14), M.cap, 0, -0.072, 0);
  addPart(new THREE.CylinderGeometry(0.018, 0.022, 0.022, 10), M.cap, 0, 0.088, 0);
  addPart(new THREE.BoxGeometry(0.008, 0.09, 0.016), M.cap, 0.046, 0.036, 0, 0, 0, 0.08);
  addPart(new THREE.TorusGeometry(0.016, 0.003, 6, 12), M.ring, -0.032, 0.09, 0, 0.35, 0.25, 0);

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.56,
    metalness: 0.38,
    bumpMap: textures && textures.steel ? textures.steel : null,
    bumpScale: 0.008,
    name: 'grenade-m18-body',
  });
  mergeRigidMeshes(proto);
  mergeTintedMeshes(proto, Object.values(M), bodyMat);
  const baked = proto.children.find((c) => c.isMesh);
  const geo = baked ? baked.geometry : new THREE.CylinderGeometry(0.044, 0.044, 0.145, 12);
  for (const m of Object.values(M)) m.dispose();
  return { geometry: geo, material: bodyMat };
}

/**
 * Single pooled InstancedMesh (56 puffs = 4 clouds x 14 puffs) using a soft-edge
 * Fresnel volumetric ShaderMaterial. Hidden when no smoke cloud is active (+0 idle calls).
 */
function buildSmokeCloudMesh() {
  const geo = new THREE.IcosahedronGeometry(1, 2);
  const alphas = new Float32Array(SMOKE_PUFF_CAP);
  geo.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(alphas, 1));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: true,
    uniforms: {
      fogColor: { value: new THREE.Color(0x171d2b) },
      fogDensity: { value: 0.0115 },
    },
    vertexShader: /* glsl */ `
      attribute float aAlpha;
      varying float vAlpha;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying float vFogDepth;
      varying float vHeight;
      void main() {
        vAlpha = aAlpha;
        vec4 localPos = instanceMatrix * vec4(position, 1.0);
        vec4 mvPos = modelViewMatrix * localPos;
        vec3 worldN = mat3(instanceMatrix) * normal;
        vNormalView = normalize(mat3(modelViewMatrix) * worldN);
        vViewDir = normalize(-mvPos.xyz);
        vFogDepth = -mvPos.z;
        vHeight = clamp(position.y * 0.5 + 0.5, 0.0, 1.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 fogColor;
      uniform float fogDensity;
      varying float vAlpha;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying float vFogDepth;
      varying float vHeight;
      void main() {
        float ndv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
        float soft = pow(ndv, 1.45);
        float alpha = soft * vAlpha * 0.88;
        if (alpha < 0.01) discard;
        vec3 lowCol = vec3(0.42, 0.47, 0.53);
        vec3 highCol = vec3(0.76, 0.81, 0.86);
        vec3 col = mix(lowCol, highCol, vHeight * 0.72 + ndv * 0.28);
        float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
        col = mix(col, fogColor, clamp(fogFactor * 0.55, 0.0, 0.6));
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const mesh = new THREE.InstancedMesh(geo, mat, SMOKE_PUFF_CAP);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 5;
  mesh.visible = false;
  mesh.name = 'smoke-cloud-mesh';
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < SMOKE_PUFF_CAP; i++) {
    mesh.setMatrixAt(i, _zeroMat);
  }
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

export class GrenadeManager {
  constructor(scene, world, textures, effects, audio) {
    this.scene = scene;
    this.world = world;
    this.textures = textures || null;
    this.effects = effects || null;
    this.audio = audio || null;

    const { bodyGeometry, bodyMaterial, ledGeometry } = buildGrenadePrototype(this.textures);
    this.bodyGeometry = bodyGeometry;
    this.bodyMaterial = bodyMaterial;
    this.ledGeometry = ledGeometry;

    const smokeProto = buildSmokeCanisterPrototype(this.textures);
    this.smokeBodyGeometry = smokeProto.geometry;
    this.smokeBodyMaterial = smokeProto.material;

    this.smokeCloudMesh = buildSmokeCloudMesh();
    this.smokeClouds = [];
    this.smokeTime = 0;
    if (scene && typeof scene.add === 'function') {
      scene.add(this.smokeCloudMesh);
    }

    this.pool = [];
    for (let i = 0; i < GRENADE_POOL_SIZE; i++) {
      const group = new THREE.Group();
      group.name = `grenade-${i}`;
      group.visible = false;

      // Draw call 1: merged static M67 frag body OR M18 smoke canister
      const bodyMesh = new THREE.Mesh(bodyGeometry, bodyMaterial);
      bodyMesh.castShadow = false;
      bodyMesh.receiveShadow = true;
      group.add(bodyMesh);

      const smokeCanisterMesh = new THREE.Mesh(this.smokeBodyGeometry, this.smokeBodyMaterial);
      smokeCanisterMesh.castShadow = false;
      smokeCanisterMesh.receiveShadow = true;
      smokeCanisterMesh.visible = false;
      group.add(smokeCanisterMesh);

      // Draw call 2: HDR blinking fuse LED (red for frag, sage-green for smoke)
      const ledMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(3.6, 0.24, 0.12),
        toneMapped: false,
        fog: false,
        name: `grenade-led-${i}`,
      });
      const ledMesh = new THREE.Mesh(ledGeometry, ledMat);
      ledMesh.position.set(0, 0.118, 0);
      ledMesh.castShadow = false;
      ledMesh.receiveShadow = false;
      group.add(ledMesh);

      if (scene && typeof scene.add === 'function') {
        scene.add(group);
      }

      this.pool.push({
        id: i,
        kind: 'frag',
        active: false,
        resting: false,
        mesh: group,
        bodyMesh,
        smokeCanisterMesh,
        ledMesh,
        ledMat,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        fuse: 0,
        maxFuse: GRENADE_DEFAULT_FUSE,
        blinkPhase: 0,
        bounces: 0,
        bounceSoundCooldown: 0,
        thrower: null,
      });
    }
  }

  _getColliders() {
    if (!this.world) return [];
    if (Array.isArray(this.world)) return this.world;
    return Array.isArray(this.world.colliders) ? this.world.colliders : [];
  }

  /** Deactivate and hide all pooled grenades and smoke clouds. */
  resetMatch() {
    for (let i = 0; i < this.pool.length; i++) {
      const g = this.pool[i];
      g.kind = 'frag';
      g.active = false;
      g.resting = false;
      g.fuse = 0;
      g.maxFuse = GRENADE_DEFAULT_FUSE;
      g.blinkPhase = 0;
      g.bounces = 0;
      g.bounceSoundCooldown = 0;
      g.thrower = null;
      g.pos.set(0, 0, 0);
      g.vel.set(0, 0, 0);
      g.angVel.set(0, 0, 0);
      g.mesh.visible = false;
      g.bodyMesh.visible = true;
      g.smokeCanisterMesh.visible = false;
      g.mesh.position.set(0, 0, 0);
      g.mesh.quaternion.identity();
      g.ledMesh.position.set(0, 0.118, 0);
      g.ledMesh.scale.setScalar(1);
    }
    this.smokeClouds.length = 0;
    this.smokeTime = 0;
    const alphaAttr = this.smokeCloudMesh.geometry.attributes.aAlpha;
    alphaAttr.array.fill(0);
    alphaAttr.needsUpdate = true;
    for (let i = 0; i < SMOKE_PUFF_CAP; i++) this.smokeCloudMesh.setMatrixAt(i, _zeroMat);
    this.smokeCloudMesh.instanceMatrix.needsUpdate = true;
    this.smokeCloudMesh.visible = false;
  }

  _spawnOrdnance(kind, origin, dir, thrower, { velocity = null, fuse = GRENADE_DEFAULT_FUSE, speed = GRENADE_DEFAULT_SPEED } = {}) {
    let slot = null;
    for (let i = 0; i < this.pool.length; i++) {
      if (!this.pool[i].active) {
        slot = this.pool[i];
        break;
      }
    }
    if (!slot) return false;

    const dx = dir && Number.isFinite(dir.x) ? dir.x : 0;
    const dy = dir && Number.isFinite(dir.y) ? dir.y : 0;
    const dz = dir && Number.isFinite(dir.z) ? dir.z : -1;
    const dLen = Math.hypot(dx, dy, dz);
    if (dLen > 1e-6) _dir.set(dx / dLen, dy / dLen, dz / dLen);
    else _dir.set(0, 0, -1);

    const ox = origin && Number.isFinite(origin.x) ? origin.x : 0;
    const oy = origin && Number.isFinite(origin.y) ? origin.y : 1.5;
    const oz = origin && Number.isFinite(origin.z) ? origin.z : 0;

    slot.pos.set(
      clamp(ox, -GRENADE_ARENA_LIMIT, GRENADE_ARENA_LIMIT),
      Math.max(GRENADE_RADIUS, oy),
      clamp(oz, -GRENADE_ARENA_LIMIT, GRENADE_ARENA_LIMIT)
    );

    const throwSpeed = Number.isFinite(speed) ? speed : GRENADE_DEFAULT_SPEED;
    const ivx = velocity && Number.isFinite(velocity.x) ? velocity.x * GRENADE_INHERIT_VEL : 0;
    const ivy = velocity && Number.isFinite(velocity.y) ? velocity.y * GRENADE_INHERIT_VEL : 0;
    const ivz = velocity && Number.isFinite(velocity.z) ? velocity.z * GRENADE_INHERIT_VEL : 0;

    slot.vel.set(
      _dir.x * throwSpeed + ivx,
      _dir.y * throwSpeed + GRENADE_UP_BOOST + ivy,
      _dir.z * throwSpeed + ivz
    );

    const hLen = Math.hypot(_dir.x, _dir.z);
    const rx = hLen > 1e-4 ? -_dir.z / hLen : 1;
    const rz = hLen > 1e-4 ? _dir.x / hLen : 0;
    const spinRate = 9.5 + (slot.id % 3) * 1.4;
    slot.angVel.set(rx * spinRate, 2.8 * (slot.id % 2 === 0 ? 1 : -1), rz * spinRate);

    const isSmoke = kind === 'smoke';
    const fuseSec = Math.max(0, Number.isFinite(fuse) ? fuse : (isSmoke ? SMOKE_FUSE : GRENADE_DEFAULT_FUSE));
    slot.kind = isSmoke ? 'smoke' : 'frag';
    slot.fuse = fuseSec;
    slot.maxFuse = Math.max(0.001, fuseSec);
    slot.blinkPhase = 0;
    slot.bounces = 0;
    slot.bounceSoundCooldown = 0;
    slot.resting = false;
    slot.thrower = thrower || null;
    slot.active = true;

    slot.bodyMesh.visible = !isSmoke;
    slot.smokeCanisterMesh.visible = isSmoke;
    slot.ledMesh.position.set(0, isSmoke ? 0.102 : 0.118, 0);
    slot.mesh.position.copy(slot.pos);
    slot.mesh.quaternion.identity();
    slot.mesh.visible = true;
    this._updateLed(slot, 0);

    this.audio?.playGrenadeThrow?.();
    return true;
  }

  /**
   * Launch a pooled frag grenade from `origin` along `dir`.
   */
  throwGrenade(origin, dir, thrower, opts = {}) {
    return this._spawnOrdnance('frag', origin, dir, thrower, opts);
  }

  /**
   * Launch a pooled M18 tactical smoke canister from `origin` along `dir`.
   */
  throwSmoke(origin, dir, thrower, opts = {}) {
    return this._spawnOrdnance('smoke', origin, dir, thrower, {
      velocity: opts.velocity || null,
      fuse: opts.fuse !== undefined ? opts.fuse : SMOKE_FUSE,
      speed: opts.speed !== undefined ? opts.speed : 15.8,
    });
  }

  /**
   * Step ballistics, bounces, spin, fuse LED pulsing, and blast detonation.
   */
  update(dt, combatants, listener, onBlastDamage) {
    if (!Number.isFinite(dt) || dt <= 0) return;

    const colliders = this._getColliders();

    for (let i = 0; i < this.pool.length; i++) {
      const g = this.pool[i];
      if (!g.active) continue;

      // Advance physics only up to the moment of detonation
      const simDt = Math.min(dt, Math.max(0, g.fuse));
      if (simDt > 0) {
        this._stepGrenadePhysics(g, simDt, colliders, listener);
      }

      g.fuse -= dt;

      if (g.fuse <= 1e-6) {
        if (g.kind === 'smoke') this._detonateSmoke(g, listener);
        else this._detonate(g, combatants, listener, onBlastDamage);
      } else {
        g.mesh.position.copy(g.pos);
        this._updateLed(g, dt);
      }
    }

    if (this.smokeClouds.length > 0) {
      this._updateSmokeClouds(dt);
    }
  }

  _stepGrenadePhysics(g, simDt, colliders, listener) {
    const speed = g.vel.length();
    // Estimate max displacement including gravity acceleration over simDt
    const estDist = (speed + GRENADE_GRAVITY * simDt) * simDt;
    const steps = clamp(
      Math.max(1, Math.ceil(simDt / MAX_SUBSTEP_DT), Math.ceil(estDist / MAX_SUBSTEP_DIST)),
      1,
      MAX_SUBSTEPS
    );
    const h = simDt / steps;
    const r = GRENADE_RADIUS;
    const r2 = r * r;

    for (let s = 0; s < steps; s++) {
      const prevY = g.pos.y;
      if (g.bounceSoundCooldown > 0) {
        g.bounceSoundCooldown = Math.max(0, g.bounceSoundCooldown - h);
      }

      // Semi-implicit Euler integration
      g.vel.y -= GRENADE_GRAVITY * h;
      g.pos.x += g.vel.x * h;
      g.pos.y += g.vel.y * h;
      g.pos.z += g.vel.z * h;

      let groundedThisSubstep = false;
      let stepMaxImpact = 0;

      // Up to 2 solver passes cleanly handle corners (floor + wall or adjacent crates)
      for (let iter = 0; iter < 2; iter++) {
        let collided = false;

        // 1. Floor plane y = GRENADE_RADIUS
        if (g.pos.y < r) {
          g.pos.y = r;
          const impact = this._applySurfaceContact(g, 0, 1, 0, h);
          if (impact > stepMaxImpact) stepMaxImpact = impact;
          collided = true;
          groundedThisSubstep = true;
        }

        // 2. Arena walls (±29.8 m)
        if (g.pos.x > GRENADE_ARENA_LIMIT) {
          g.pos.x = GRENADE_ARENA_LIMIT;
          const impact = this._applySurfaceContact(g, -1, 0, 0, h);
          if (impact > stepMaxImpact) stepMaxImpact = impact;
          collided = true;
        } else if (g.pos.x < -GRENADE_ARENA_LIMIT) {
          g.pos.x = -GRENADE_ARENA_LIMIT;
          const impact = this._applySurfaceContact(g, 1, 0, 0, h);
          if (impact > stepMaxImpact) stepMaxImpact = impact;
          collided = true;
        }

        if (g.pos.z > GRENADE_ARENA_LIMIT) {
          g.pos.z = GRENADE_ARENA_LIMIT;
          const impact = this._applySurfaceContact(g, 0, 0, -1, h);
          if (impact > stepMaxImpact) stepMaxImpact = impact;
          collided = true;
        } else if (g.pos.z < -GRENADE_ARENA_LIMIT) {
          g.pos.z = -GRENADE_ARENA_LIMIT;
          const impact = this._applySurfaceContact(g, 0, 0, 1, h);
          if (impact > stepMaxImpact) stepMaxImpact = impact;
          collided = true;
        }

        // 3. World AABB & sloped ramp colliders (containers, crates, barriers, ramps, etc.)
        for (let ci = 0; ci < colliders.length; ci++) {
          const c = colliders[ci];
          if (c.disabled || c.bulletIgnore || c.maxY <= 0.01) continue;
          if (c.ramp) {
            if (
              g.pos.x + r < c.minX || g.pos.x - r > c.maxX ||
              g.pos.z + r < c.minZ || g.pos.z - r > c.maxZ
            ) {
              continue;
            }
            const surfY = rampSurfaceY(c, g.pos.x, g.pos.z);
            if (g.pos.y - r <= surfY && g.pos.y >= c.minY - r) {
              g.pos.y = surfY + r + 0.0002;
              const rr = c.ramp;
              const span = rr.axis === 'x' ? Math.max(0.001, c.maxX - c.minX) : Math.max(0.001, c.maxZ - c.minZ);
              const k = ((rr.y1 - rr.y0) / span) * (rr.dir < 0 ? -1 : 1);
              const invLen = 1 / Math.hypot(k, 1);
              const rnx = rr.axis === 'x' ? -k * invLen : 0;
              const rny = invLen;
              const rnz = rr.axis === 'z' ? -k * invLen : 0;
              const impact = this._applySurfaceContact(g, rnx, rny, rnz, h);
              if (impact > stepMaxImpact) stepMaxImpact = impact;
              groundedThisSubstep = true;
              collided = true;
            }
            continue;
          }
          if (
            g.pos.x + r < c.minX || g.pos.x - r > c.maxX ||
            g.pos.y + r < c.minY || g.pos.y - r > c.maxY ||
            g.pos.z + r < c.minZ || g.pos.z - r > c.maxZ
          ) {
            continue;
          }

          const x = g.pos.x;
          const y = g.pos.y;
          const z = g.pos.z;
          const cx = x < c.minX ? c.minX : x > c.maxX ? c.maxX : x;
          const cy = y < c.minY ? c.minY : y > c.maxY ? c.maxY : y;
          const cz = z < c.minZ ? c.minZ : z > c.maxZ ? c.maxZ : z;

          const dx = x - cx;
          const dy = y - cy;
          const dz = z - cz;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 >= r2) continue;

          let nx = 0;
          let ny = 0;
          let nz = 0;

          if (d2 > 1e-10) {
            const d = Math.sqrt(d2);
            nx = dx / d;
            ny = dy / d;
            nz = dz / d;
            const pen = r - d + 0.0002;
            g.pos.x += nx * pen;
            g.pos.y += ny * pen;
            g.pos.z += nz * pen;
          } else {
            // Sphere center penetrated inside AABB: eject along shallowest valid face
            const left = x - c.minX;
            const right = c.maxX - x;
            const top = c.maxY - y;
            const bottom = c.minY > r ? y - c.minY : Infinity;
            const back = z - c.minZ;
            const front = c.maxZ - z;

            if (prevY >= c.maxY - 0.01 && top <= Math.min(left, right, back, front) + r) {
              nx = 0; ny = 1; nz = 0;
              g.pos.y = c.maxY + r + 0.0002;
            } else {
              let minPen = top;
              nx = 0; ny = 1; nz = 0;
              if (left < minPen) { minPen = left; nx = -1; ny = 0; nz = 0; }
              if (right < minPen) { minPen = right; nx = 1; ny = 0; nz = 0; }
              if (back < minPen) { minPen = back; nx = 0; ny = 0; nz = -1; }
              if (front < minPen) { minPen = front; nx = 0; ny = 0; nz = 1; }
              if (bottom < minPen) { minPen = bottom; nx = 0; ny = -1; nz = 0; }
              const push = minPen + r + 0.0002;
              g.pos.x += nx * push;
              g.pos.y += ny * push;
              g.pos.z += nz * push;
            }
          }

          const impact = this._applySurfaceContact(g, nx, ny, nz, h);
          if (impact > stepMaxImpact) stepMaxImpact = impact;
          if (ny > 0.7) groundedThisSubstep = true;
          collided = true;
        }

        if (!collided) break;
      }

      // Throttled bounce audio on significant impacts (> 1.8 m/s) at exact contact position
      if (stepMaxImpact > BOUNCE_AUDIO_MIN_SPEED && g.bounceSoundCooldown <= 0) {
        g.bounceSoundCooldown = BOUNCE_AUDIO_COOLDOWN;
        this.audio?.playGrenadeBounce?.(g.pos, listener, stepMaxImpact);
      }

      // Natural spin update: integrate angular velocity via quaternion step
      const angSpeed = g.angVel.length();
      if (angSpeed > 1e-4) {
        _axis.copy(g.angVel).multiplyScalar(1 / angSpeed);
        _qStep.setFromAxisAngle(_axis, angSpeed * h);
        g.mesh.quaternion.premultiply(_qStep).normalize();
      }

      // Settle cleanly to rest on floor/crate top when linear motion dies down
      const linSpeedSq = g.vel.lengthSq();
      if (groundedThisSubstep && linSpeedSq < REST_SPEED_SQ && Math.abs(g.vel.y) < 0.05) {
        g.vel.set(0, 0, 0);
        g.angVel.multiplyScalar(Math.exp(-16 * h));
        if (g.angVel.lengthSq() < 0.01) g.angVel.set(0, 0, 0);
        g.resting = true;
      } else {
        g.resting = false;
      }
    }
  }

  /**
   * Resolve velocity reflection, tangential friction, rolling drag, and bounce spin
   * against a surface with outward unit normal `(nx, ny, nz)`.
   * Returns positive `impactSpeed` if moving into the surface, else `0`.
   */
  _applySurfaceContact(g, nx, ny, nz, subDt) {
    const vx = g.vel.x;
    const vy = g.vel.y;
    const vz = g.vel.z;
    const vn = vx * nx + vy * ny + vz * nz;
    if (vn >= 0) return 0;

    const impactSpeed = -vn;
    const vnX = vn * nx;
    const vnY = vn * ny;
    const vnZ = vn * nz;
    const vtX = vx - vnX;
    const vtY = vy - vnY;
    const vtZ = vz - vnZ;

    if (impactSpeed >= BOUNCE_SLEEP_SPEED) {
      // Discrete bounce with restitution 0.42 & tangential friction 0.78
      g.vel.x = vtX * GRENADE_FRICTION - vnX * GRENADE_RESTITUTION;
      g.vel.y = vtY * GRENADE_FRICTION - vnY * GRENADE_RESTITUTION;
      g.vel.z = vtZ * GRENADE_FRICTION - vnZ * GRENADE_RESTITUTION;
      g.bounces++;

      // Couple bounce impact into realistic tumbling spin (n x v_t / r)
      const rollX = (ny * g.vel.z - nz * g.vel.y) / GRENADE_RADIUS;
      const rollY = (nz * g.vel.x - nx * g.vel.z) / GRENADE_RADIUS;
      const rollZ = (nx * g.vel.y - ny * g.vel.x) / GRENADE_RADIUS;
      g.angVel.set(
        g.angVel.x * 0.45 + rollX * 0.35,
        g.angVel.y * 0.45 + rollY * 0.35,
        g.angVel.z * 0.45 + rollZ * 0.35
      );
    } else {
      // Continuous rolling / sliding contact without micro-bounce jitter
      const drag = Math.exp(-ROLL_DAMPING * subDt);
      g.vel.x = vtX * drag;
      g.vel.y = vtY * drag;
      g.vel.z = vtZ * drag;

      // Match rolling angular velocity ω = (n × v) / r on horizontal supports
      if (ny > 0.7) {
        const rollX = g.vel.z / GRENADE_RADIUS;
        const rollZ = -g.vel.x / GRENADE_RADIUS;
        const blend = 1 - Math.exp(-14 * subDt);
        g.angVel.x += (rollX - g.angVel.x) * blend;
        g.angVel.y *= Math.exp(-10 * subDt);
        g.angVel.z += (rollZ - g.angVel.z) * blend;
      }
    }

    return impactSpeed;
  }

  _updateLed(g, dt) {
    const fuseRatio = clamp(g.fuse / g.maxFuse, 0, 1);
    const urgency = 1 - fuseRatio;
    const blinkHz = g.kind === 'smoke' ? 2.5 + 8.0 * urgency : 3.0 + 12.0 * urgency * urgency;
    g.blinkPhase += dt * blinkHz * Math.PI * 2;

    const wave = 0.5 + 0.5 * Math.sin(g.blinkPhase);
    const pulse = wave * Math.sqrt(wave);

    if (g.kind === 'smoke') {
      g.ledMat.color.setRGB(
        0.14 + (0.65 - 0.14) * pulse,
        0.38 + (2.4 - 0.38) * pulse,
        0.22 + (1.15 - 0.22) * pulse
      );
    } else {
      const peakR = 3.6 + 2.0 * urgency;
      const peakG = 0.22 + 0.24 * urgency;
      const peakB = 0.1 + 0.08 * urgency;
      g.ledMat.color.setRGB(
        0.45 + (peakR - 0.45) * pulse,
        0.04 + (peakG - 0.04) * pulse,
        0.02 + (peakB - 0.02) * pulse
      );
    }
    g.ledMesh.scale.setScalar(0.82 + 0.68 * pulse);
  }

  _detonateSmoke(g, listener) {
    const pos = g.pos.clone();
    g.active = false;
    g.resting = false;
    g.fuse = 0;
    g.thrower = null;
    g.vel.set(0, 0, 0);
    g.angVel.set(0, 0, 0);
    g.mesh.visible = false;

    this.audio?.playSmokePop?.({ position: pos, listener });

    // Build 14 varied volumetric puffs anchored near ground
    const puffs = [];
    for (let i = 0; i < SMOKE_PUFFS_PER_CLOUD; i++) {
      const ring = i < 8 ? 0 : i < 12 ? 1 : 2;
      const ang = (i * 2.39996) + (Math.random() - 0.5) * 0.45;
      const horiz = ring === 0 ? (0.4 + Math.random() * 2.35) : ring === 1 ? (0.6 + Math.random() * 1.5) : (Math.random() * 0.7);
      const oy = ring === 0 ? (0.65 + Math.random() * 0.85) : ring === 1 ? (1.55 + Math.random() * 0.95) : (2.25 + Math.random() * 0.75);
      const baseR = ring === 0 ? (1.65 + Math.random() * 0.65) : ring === 1 ? (1.55 + Math.random() * 0.55) : (1.35 + Math.random() * 0.45);
      puffs.push({
        ox: Math.cos(ang) * horiz,
        oy,
        oz: Math.sin(ang) * horiz,
        r: baseR,
        phase: Math.random() * Math.PI * 2,
        drift: 0.14 + Math.random() * 0.16,
      });
    }

    if (this.smokeClouds.length >= SMOKE_CLOUD_MAX) {
      this.smokeClouds.shift();
    }
    this.smokeClouds.push({
      x: pos.x,
      y: Math.max(0, pos.y),
      z: pos.z,
      radius: SMOKE_RADIUS,
      age: 0,
      duration: SMOKE_DURATION,
      density: 0.15,
      densityScale: 0.25,
      puffs,
    });
    this._syncSmokeMesh();
  }

  _updateSmokeClouds(dt) {
    this.smokeTime += dt;
    for (let i = this.smokeClouds.length - 1; i >= 0; i--) {
      const c = this.smokeClouds[i];
      c.age += dt;
      if (c.age >= c.duration) {
        this.smokeClouds.splice(i, 1);
        continue;
      }
      // 0.85s bloom -> 6.65s full -> 1.5s fade
      if (c.age < 0.85) {
        const u = c.age / 0.85;
        const ease = 1 - Math.pow(1 - u, 2.2);
        c.density = ease;
        c.densityScale = 0.22 + 0.78 * ease;
      } else if (c.age > c.duration - 1.5) {
        const u = Math.max(0, (c.duration - c.age) / 1.5);
        c.density = u;
        c.densityScale = 0.78 + 0.22 * u;
      } else {
        c.density = 1.0;
        c.densityScale = 1.0;
      }
    }
    this._syncSmokeMesh();
  }

  _syncSmokeMesh() {
    if (this.smokeClouds.length === 0) {
      this.smokeCloudMesh.visible = false;
      return;
    }
    this.smokeCloudMesh.visible = true;
    const alphaAttr = this.smokeCloudMesh.geometry.attributes.aAlpha;
    const alphas = alphaAttr.array;
    let idx = 0;
    const t = this.smokeTime;

    for (let ci = 0; ci < this.smokeClouds.length; ci++) {
      const c = this.smokeClouds[ci];
      const ds = c.densityScale;
      for (let pi = 0; pi < c.puffs.length && idx < SMOKE_PUFF_CAP; pi++, idx++) {
        const p = c.puffs[pi];
        const wobX = Math.sin(t * 0.55 + p.phase) * p.drift;
        const wobY = Math.cos(t * 0.42 + p.phase * 1.3) * 0.14;
        const wobZ = Math.sin(t * 0.48 + p.phase * 0.7) * p.drift;
        _smokePos.set(c.x + p.ox * ds + wobX, c.y + p.oy * (0.45 + 0.55 * ds) + wobY, c.z + p.oz * ds + wobZ);
        _smokeQuat.identity();
        const r = p.r * ds * (0.96 + 0.06 * Math.sin(t * 0.9 + p.phase));
        _smokeScale.set(r * 1.08, r * 0.88, r * 1.08);
        _smokeMat.compose(_smokePos, _smokeQuat, _smokeScale);
        this.smokeCloudMesh.setMatrixAt(idx, _smokeMat);
        alphas[idx] = c.density;
      }
    }
    for (; idx < SMOKE_PUFF_CAP; idx++) {
      this.smokeCloudMesh.setMatrixAt(idx, _zeroMat);
      alphas[idx] = 0;
    }
    this.smokeCloudMesh.instanceMatrix.needsUpdate = true;
    alphaAttr.needsUpdate = true;
  }

  /**
   * 3D segment-to-sphere intersection test against active smoke clouds.
   * Zero allocations; returns true when line of sight crosses dense smoke.
   */
  isSegmentBlockedBySmoke(a, b) {
    if (!this.smokeClouds.length || !a || !b) return false;
    const ax = a.x;
    const ay = a.y;
    const az = a.z;
    const abx = b.x - ax;
    const aby = b.y - ay;
    const abz = b.z - az;
    const abLenSq = abx * abx + aby * aby + abz * abz;

    for (let i = 0; i < this.smokeClouds.length; i++) {
      const c = this.smokeClouds[i];
      if (c.density <= 0.35) continue;
      const cx = c.x;
      const cy = c.y + c.radius * 0.42;
      const cz = c.z;
      const r = c.radius * 0.92 * c.densityScale;
      const rSq = r * r;

      let t = 0;
      if (abLenSq > 1e-6) {
        t = ((cx - ax) * abx + (cy - ay) * aby + (cz - az) * abz) / abLenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
      }
      const dx = ax + abx * t - cx;
      const dy = ay + aby * t - cy;
      const dz = az + abz * t - cz;
      if (dx * dx + dy * dy + dz * dz <= rSq) return true;
    }
    return false;
  }

  _detonate(g, combatants, listener, onBlastDamage) {
    const blastPos = g.pos.clone();
    const thrower = g.thrower;

    g.active = false;
    g.resting = false;
    g.fuse = 0;
    g.thrower = null;
    g.vel.set(0, 0, 0);
    g.angVel.set(0, 0, 0);
    g.mesh.visible = false;

    this.effects?.explosion?.(blastPos);
    this.audio?.playExplosion?.({ position: blastPos, listener });

    const colliders = this._getColliders();
    const hits = evaluateBlastHits(
      blastPos,
      GRENADE_BLAST_RADIUS,
      GRENADE_MAX_DAMAGE,
      GRENADE_LETHAL_RADIUS,
      combatants,
      colliders
    );

    onBlastDamage?.({
      pos: blastPos.clone(),
      radius: GRENADE_BLAST_RADIUS,
      thrower,
      hits,
    });
  }

  /** Active frag/smoke canisters for tactical radar display. */
  getRadarItems() {
    const items = [];
    for (let i = 0; i < this.pool.length; i++) {
      const g = this.pool[i];
      if (!g.active || g.kind === 'smoke') continue;
      items.push({
        x: g.pos.x,
        z: g.pos.z,
        fuseRatio: clamp(g.fuse / g.maxFuse, 0, 1),
      });
    }
    return items;
  }

  /** Active smoke screens for tactical radar display. */
  getRadarSmokes() {
    const items = [];
    for (let i = 0; i < this.smokeClouds.length; i++) {
      const c = this.smokeClouds[i];
      items.push({
        x: c.x,
        z: c.z,
        radius: c.radius * c.densityScale,
        alpha: c.density,
      });
    }
    return items;
  }

  /** Serializable snapshot of active grenade & smoke state for HUD/debugging/tests. */
  getState() {
    const grenades = [];
    for (let i = 0; i < this.pool.length; i++) {
      const g = this.pool[i];
      if (!g.active) continue;
      grenades.push({
        id: g.id,
        kind: g.kind,
        x: +g.pos.x.toFixed(3),
        y: +g.pos.y.toFixed(3),
        z: +g.pos.z.toFixed(3),
        vx: +g.vel.x.toFixed(3),
        vy: +g.vel.y.toFixed(3),
        vz: +g.vel.z.toFixed(3),
        fuse: +Math.max(0, g.fuse).toFixed(3),
        fuseRatio: +clamp(g.fuse / g.maxFuse, 0, 1).toFixed(3),
        bounces: g.bounces,
        resting: g.resting,
      });
    }
    const smokeClouds = this.smokeClouds.map((c) => ({
      x: +c.x.toFixed(2),
      y: +c.y.toFixed(2),
      z: +c.z.toFixed(2),
      radius: +c.radius.toFixed(2),
      age: +c.age.toFixed(2),
      duration: c.duration,
      density: +c.density.toFixed(3),
    }));
    return {
      active: grenades.length,
      grenades,
      smokeClouds,
    };
  }
}
