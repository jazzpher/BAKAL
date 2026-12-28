import * as THREE from 'three';
import { collidePointWithWorld } from './physics.js';

/* ---------------------------------------------------------------------------
   Combat feedback: InstancedMesh tracers, decals & world-bouncing brass,
   muzzle flash + smoke wisps, and impact sparks. Pooled & batched so intense
   firefights cost only a handful of draw calls.
   --------------------------------------------------------------------------- */

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qRoll = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _up = new THREE.Vector3(0, 1, 0);
const _fwd = new THREE.Vector3(0, 0, 1);
const _m = new THREE.Matrix4();
const _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
const _idQuat = new THREE.Quaternion();
const _col = new THREE.Color();
const _bounceOut = { bounced: false, surface: 'concrete' };

const TRACER_CAP = 28;
const DECAL_CAP_PER_MAT = 24;
const CASING_CAP = 28;
const EXPLOSION_CAP = 6;
const ARTILLERY_RING_CAP = 4;

const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

class ParticlePool {
  constructor(scene, texture, { capacity = 300, size = 0.09, blending = THREE.AdditiveBlending, depthWrite = false } = {}) {
    this.capacity = capacity;
    this.cursor = 0;
    this.activeCount = 0;
    this.pos = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.baseCol = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.drag = new Float32Array(capacity);
    this.gravity = new Float32Array(capacity);
    this.alive = new Uint8Array(capacity);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.geo = geo;
    this.mat = new THREE.PointsMaterial({
      map: texture,
      size,
      vertexColors: true,
      transparent: true,
      opacity: 1,
      blending,
      depthWrite,
      sizeAttenuation: true,
      toneMapped: false,
      fog: false,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  spawn(x, y, z, vx, vy, vz, life, r, g, b, gravity = 9, drag = 1.2) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    if (!this.alive[i]) this.activeCount++;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.baseCol[i * 3] = r;
    this.baseCol[i * 3 + 1] = g;
    this.baseCol[i * 3 + 2] = b;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.drag[i] = drag;
    this.gravity[i] = gravity;
    this.alive[i] = 1;
  }

  update(dt) {
    if (this.activeCount === 0) return;
    let dirty = false;
    for (let i = 0; i < this.capacity; i++) {
      if (!this.alive[i]) continue;
      dirty = true;
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.alive[i] = 0;
        this.activeCount = Math.max(0, this.activeCount - 1);
        this.col[i * 3] = 0;
        this.col[i * 3 + 1] = 0;
        this.col[i * 3 + 2] = 0;
        continue;
      }
      const k = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i * 3] *= k;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * k - this.gravity[i] * dt;
      this.vel[i * 3 + 2] *= k;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.pos[i * 3 + 1] < 0.012) {
        this.pos[i * 3 + 1] = 0.012;
        this.vel[i * 3 + 1] *= -0.32;
        this.vel[i * 3] *= 0.55;
        this.vel[i * 3 + 2] *= 0.55;
      }
      const f = this.life[i] / this.maxLife[i];
      const fade = f * f;
      this.col[i * 3] = this.baseCol[i * 3] * fade;
      this.col[i * 3 + 1] = this.baseCol[i * 3 + 1] * fade;
      this.col[i * 3 + 2] = this.baseCol[i * 3 + 2] * fade;
    }
    if (dirty) {
      this.geo.attributes.position.needsUpdate = true;
      this.geo.attributes.color.needsUpdate = true;
    }
  }

  clear() {
    this.alive.fill(0);
    this.col.fill(0);
    this.activeCount = 0;
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
  }
}

export class Effects {
  constructor(scene, textures) {
    this.scene = scene;
    this.textures = textures;
    this.time = 0;

    /* ----------------------------- Instanced Tracers (1 draw call) ----------------------------- */
    const tracerGeo = new THREE.CylinderGeometry(0.0065, 0.0065, 1, 5, 1, true);
    const tracerMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    this.tracerMesh = new THREE.InstancedMesh(tracerGeo, tracerMat, TRACER_CAP);
    this.tracerMesh.frustumCulled = false;
    this.tracerMesh.renderOrder = 6;
    this.tracerMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tracerPool = [];
    _col.setRGB(0, 0, 0);
    for (let i = 0; i < TRACER_CAP; i++) {
      this.tracerMesh.setMatrixAt(i, _zeroMat);
      this.tracerMesh.setColorAt(i, _col);
      this.tracerPool.push({ active: false, from: new THREE.Vector3(), to: new THREE.Vector3(), t: 0, dur: 0.1, len: 4 });
    }
    this.tracerMesh.instanceMatrix.needsUpdate = true;
    if (this.tracerMesh.instanceColor) this.tracerMesh.instanceColor.needsUpdate = true;
    scene.add(this.tracerMesh);
    this.tracerCursor = 0;

    /* ----------------------------- Muzzle flash ----------------------------- */
    this.flashGroup = new THREE.Group();
    const starMat = new THREE.SpriteMaterial({
      map: textures.flash,
      color: new THREE.Color(2.2, 1.45, 0.72),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      toneMapped: false,
      fog: false,
    });
    this.flashStar = new THREE.Sprite(starMat);
    this.flashStar.scale.set(0.26, 0.26, 1);
    this.flashStar.position.z = -0.05;
    this.flashStar.renderOrder = 20;
    this.flashGroup.add(this.flashStar);
    const glowMat = new THREE.SpriteMaterial({
      map: textures.glow,
      color: new THREE.Color(1.9, 0.95, 0.42),
      transparent: true,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      toneMapped: false,
      fog: false,
    });
    this.flashGlow = new THREE.Sprite(glowMat);
    this.flashGlow.scale.set(0.48, 0.48, 1);
    this.flashGlow.position.z = -0.02;
    this.flashGlow.renderOrder = 19;
    this.flashGroup.add(this.flashGlow);
    this.flashLife = 0;
    this.flashGroup.visible = false;

    /* ----------------------------- Impact particles ----------------------------- */
    this.sparks = new ParticlePool(scene, textures.spark, { capacity: 560, size: 0.085, blending: THREE.AdditiveBlending });
    this.smoke = new ParticlePool(scene, textures.smoke, { capacity: 260, size: 0.52, blending: THREE.AdditiveBlending });

    /* ----------------------------- Instanced Decals (3 draw calls) ----------------------------- */
    const decalGeo = new THREE.PlaneGeometry(1, 1);
    const makeDecalBatch = (map, opacity) => {
      const mat = new THREE.MeshBasicMaterial({
        map,
        transparent: true,
        opacity,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
        toneMapped: false,
      });
      const im = new THREE.InstancedMesh(decalGeo, mat, DECAL_CAP_PER_MAT);
      im.frustumCulled = false;
      im.renderOrder = 2;
      for (let i = 0; i < DECAL_CAP_PER_MAT; i++) im.setMatrixAt(i, _zeroMat);
      im.instanceMatrix.needsUpdate = true;
      scene.add(im);
      return { mesh: im, cursor: 0 };
    };
    this.decalBatches = {
      metal: makeDecalBatch(textures.decalMetal, 0.92),
      concrete: makeDecalBatch(textures.decalConcrete, 0.88),
      wood: makeDecalBatch(textures.decalWood, 0.88),
    };

    /* ----------------------------- Instanced Shell Casings (1 draw call) ----------------------------- */
    const casingGeo = new THREE.CylinderGeometry(0.0065, 0.006, 0.026, 8);
    casingGeo.rotateX(Math.PI / 2);
    const casingMat = new THREE.MeshStandardMaterial({ color: 0xc99a46, metalness: 0.92, roughness: 0.28, envMapIntensity: 1.6 });
    this.casingMesh = new THREE.InstancedMesh(casingGeo, casingMat, CASING_CAP);
    this.casingMesh.frustumCulled = false;
    this.casingMesh.castShadow = false;
    this.casingMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.casings = [];
    _col.setHex(0xffffff);
    for (let i = 0; i < CASING_CAP; i++) {
      this.casingMesh.setMatrixAt(i, _zeroMat);
      this.casingMesh.setColorAt(i, _col);
      this.casings.push({
        active: false,
        resting: false,
        life: 0,
        bounces: 0,
        scaleX: 1,
        scaleY: 1,
        scaleZ: 1,
        pos: new THREE.Vector3(),
        euler: new THREE.Euler(),
        vel: new THREE.Vector3(),
        rot: new THREE.Vector3(),
      });
    }
    this.casingMesh.instanceMatrix.needsUpdate = true;
    if (this.casingMesh.instanceColor) this.casingMesh.instanceColor.needsUpdate = true;
    scene.add(this.casingMesh);
    this.casingCursor = 0;

    /* ----------------------------- Pooled Explosion Shockwave & Core Flash ----------------------------- */
    const ringGeo = new THREE.RingGeometry(0.54, 1.0, 36, 3);
    ringGeo.rotateX(-Math.PI / 2);
    const ringPos = ringGeo.attributes.position;
    const ringCols = new Float32Array(ringPos.count * 3);
    for (let i = 0; i < ringPos.count; i++) {
      const r = Math.hypot(ringPos.getX(i), ringPos.getZ(i));
      const u = Math.max(0, Math.min(1, (r - 0.54) / 0.46));
      let cr;
      let cg;
      let cb;
      if (u < 0.64) {
        const k = u / 0.64;
        const k2 = k * k;
        cr = k2;
        cg = 0.84 * k2;
        cb = 0.52 * k2 * k;
      } else {
        const k = 1 - (u - 0.64) / 0.36;
        cr = k;
        cg = 0.84 * k * k;
        cb = 0.52 * k * k * k;
      }
      ringCols[i * 3] = cr;
      ringCols[i * 3 + 1] = cg;
      ringCols[i * 3 + 2] = cb;
    }
    ringGeo.setAttribute('color', new THREE.BufferAttribute(ringCols, 3));
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      fog: false,
    });
    this.blastRingMesh = new THREE.InstancedMesh(ringGeo, ringMat, EXPLOSION_CAP);
    this.blastRingMesh.frustumCulled = false;
    this.blastRingMesh.renderOrder = 8;
    this.blastRingMesh.visible = false;
    this.blastRingMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const coreGeo = new THREE.SphereGeometry(1, 24, 16);
    const coreMat = new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `
        varying vec3 vViewNormal;
        varying vec3 vViewDir;
        varying vec3 vInstCol;
        void main() {
          vec4 localPos = vec4(position, 1.0);
          vec3 localNormal = normal;
          #ifdef USE_INSTANCING
            localPos = instanceMatrix * localPos;
            localNormal = mat3(instanceMatrix) * localNormal;
          #endif
          vec4 mvPosition = modelViewMatrix * localPos;
          vec3 vn = mat3(modelViewMatrix) * localNormal;
          float nLen = length(vn);
          vViewNormal = nLen > 1e-5 ? vn / nLen : vec3(0.0, 0.0, 1.0);
          float dLen = length(mvPosition.xyz);
          vViewDir = dLen > 1e-5 ? -mvPosition.xyz / dLen : vec3(0.0, 0.0, 1.0);
          #ifdef USE_INSTANCING_COLOR
            vInstCol = instanceColor;
          #else
            vInstCol = vec3(1.0);
          #endif
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vViewNormal;
        varying vec3 vViewDir;
        varying vec3 vInstCol;
        void main() {
          float ndv = clamp(dot(normalize(vViewNormal), normalize(vViewDir)), 0.0, 1.0);
          float edgeMask = smoothstep(0.04, 0.38, ndv);
          float outerHalo = pow(ndv, 2.6) * edgeMask;
          float innerCore = pow(ndv, 6.5) * edgeMask;
          vec3 haloTint = vec3(1.0, 0.44, 0.10);
          vec3 coreTint = vec3(1.0, 0.92, 0.72);
          vec3 col = vInstCol * (haloTint * outerHalo * 0.65 + coreTint * innerCore * 1.15);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    this.blastCoreMesh = new THREE.InstancedMesh(coreGeo, coreMat, EXPLOSION_CAP);
    this.blastCoreMesh.frustumCulled = false;
    this.blastCoreMesh.renderOrder = 9;
    this.blastCoreMesh.visible = false;
    this.blastCoreMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    this.explosions = [];
    _col.setRGB(0, 0, 0);
    for (let i = 0; i < EXPLOSION_CAP; i++) {
      this.blastRingMesh.setMatrixAt(i, _zeroMat);
      this.blastRingMesh.setColorAt(i, _col);
      this.blastCoreMesh.setMatrixAt(i, _zeroMat);
      this.blastCoreMesh.setColorAt(i, _col);
      this.explosions.push({
        active: false,
        pos: new THREE.Vector3(),
        t: 0,
        ringDur: 0.48,
        coreDur: 0.3,
        maxRadius: 7.4,
      });
    }
    this.blastRingMesh.instanceMatrix.needsUpdate = true;
    if (this.blastRingMesh.instanceColor) this.blastRingMesh.instanceColor.needsUpdate = true;
    this.blastCoreMesh.instanceMatrix.needsUpdate = true;
    if (this.blastCoreMesh.instanceColor) this.blastCoreMesh.instanceColor.needsUpdate = true;
    scene.add(this.blastRingMesh);
    scene.add(this.blastCoreMesh);
    this.explosionCursor = 0;
    this.activeExplosions = 0;

    /* ----------------------------- Pooled Artillery Warning Rings (+0 idle draw calls) ----------------------------- */
    const warnGeo = new THREE.RingGeometry(0.18, 1.0, 40, 4);
    warnGeo.rotateX(-Math.PI / 2);
    const warnPos = warnGeo.attributes.position;
    const warnCols = new Float32Array(warnPos.count * 3);
    for (let i = 0; i < warnPos.count; i++) {
      const wx = warnPos.getX(i);
      const wz = warnPos.getZ(i);
      const r = Math.hypot(wx, wz);
      const ang = Math.atan2(wz, wx);
      let cr = 0;
      let cg = 0;
      let cb = 0;
      if (r >= 0.80) {
        const t = Math.max(0, Math.min(1, (r - 0.80) / 0.20));
        const edge = Math.sin(t * Math.PI);
        const notch = 0.72 + 0.28 * Math.max(0, Math.cos(ang * 8));
        cr = (0.94 * edge + 0.26 * t) * notch;
        cg = (0.36 * edge + 0.14 * t * t) * notch;
        cb = 0.08 * edge * notch;
      } else if (r <= 0.36) {
        const t = Math.max(0, Math.min(1, (r - 0.18) / 0.18));
        const core = Math.sin(t * Math.PI);
        cr = 0.96 * core;
        cg = 0.56 * core;
        cb = 0.14 * core;
      } else {
        const u = (r - 0.36) / 0.44;
        const wash = 0.18 + 0.22 * u * u;
        cr = wash * 0.95;
        cg = wash * 0.20;
        cb = wash * 0.04;
      }
      warnCols[i * 3] = cr;
      warnCols[i * 3 + 1] = cg;
      warnCols[i * 3 + 2] = cb;
    }
    warnGeo.setAttribute('color', new THREE.BufferAttribute(warnCols, 3));
    this.artilleryRings = [];
    for (let i = 0; i < ARTILLERY_RING_CAP; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        vertexColors: true,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
        fog: false,
      });
      const m = new THREE.Mesh(warnGeo, mat);
      m.visible = false;
      m.frustumCulled = false;
      m.renderOrder = 7;
      scene.add(m);
      this.artilleryRings.push({
        mesh: m,
        mat,
        active: false,
        pos: new THREE.Vector3(),
        t: 0,
        dur: 0.85,
        radius: 4.2,
      });
    }
    this.artilleryRingCursor = 0;
    this.activeArtilleryRings = 0;
  }

  setMuzzleParent(parent) {
    if (this.flashGroup.parent) this.flashGroup.parent.remove(this.flashGroup);
    parent.add(this.flashGroup);
    this.flashGroup.position.set(0, 0, 0);
  }

  muzzleFlash(scale = 1) {
    this.flashLife = 0.055;
    this.flashGroup.visible = true;
    const s = rnd(0.82, 1.25) * clamp(scale, 0.6, 1.7);
    this.flashStar.scale.set(0.23 * s, 0.23 * s, 1);
    this.flashGlow.scale.set(0.46 * s, 0.46 * s, 1);
    this.flashStar.material.rotation = Math.random() * Math.PI * 2;
    this.flashStar.material.opacity = 1;
    this.flashGlow.material.opacity = 0.72;
    this.flashGroup.rotation.z = Math.random() * Math.PI * 2;
  }

  /** Subtle warm gunsmoke wisps rising from the barrel muzzle. */
  muzzleSmoke(pos, dir) {
    const count = Math.random() < 0.5 ? 2 : 1;
    for (let i = 0; i < count; i++) {
      this.smoke.spawn(
        pos.x + dir.x * 0.06,
        pos.y + dir.y * 0.06,
        pos.z + dir.z * 0.06,
        dir.x * rnd(0.8, 1.8) + rnd(-0.22, 0.22),
        dir.y * rnd(0.4, 1.0) + rnd(0.35, 0.75),
        dir.z * rnd(0.8, 1.8) + rnd(-0.22, 0.22),
        rnd(0.32, 0.62),
        0.18, 0.16, 0.14,
        -0.55, 2.2
      );
    }
  }

  tracer(from, to, strength = 1) {
    const dist = from.distanceTo(to);
    if (dist < 1.2) return;
    const idx = this.tracerCursor;
    this.tracerCursor = (this.tracerCursor + 1) % TRACER_CAP;
    const t = this.tracerPool[idx];
    const k = clamp(strength, 0.6, 1.5);
    t.active = true;
    t.from.copy(from);
    t.to.copy(to);
    t.t = 0;
    t.len = Math.min(dist * 0.42, 7.5) * (0.8 + 0.25 * k);
    t.dur = Math.max(0.035, Math.min(0.15, dist / 260));
    _col.setRGB(2.4 * (0.75 + 0.3 * k), 1.55 * (0.75 + 0.3 * k), 0.72 * (0.75 + 0.3 * k));
    this.tracerMesh.setColorAt(idx, _col);
    if (this.tracerMesh.instanceColor) this.tracerMesh.instanceColor.needsUpdate = true;
  }

  /** Spawn sparks, a puff and a scorch decal where a round lands. */
  impact(point, normal, surface = 'metal') {
    const nx = normal.x;
    const ny = normal.y;
    const nz = normal.z;
    const isMetal = surface === 'metal';
    const isWood = surface === 'wood';

    // Instanced scorch decal
    const batch = this.decalBatches[isMetal ? 'metal' : isWood ? 'wood' : 'concrete'];
    const idx = batch.cursor;
    batch.cursor = (batch.cursor + 1) % DECAL_CAP_PER_MAT;
    _pos.set(point.x + nx * 0.012, point.y + ny * 0.012, point.z + nz * 0.012);
    _q.setFromUnitVectors(_fwd, normal);
    _qRoll.setFromAxisAngle(_fwd, Math.random() * Math.PI * 2);
    _q.multiply(_qRoll);
    const ds = rnd(0.16, 0.26) * (isMetal ? 0.8 : 1);
    _scale.set(ds, ds, 1);
    _m.compose(_pos, _q, _scale);
    batch.mesh.setMatrixAt(idx, _m);
    batch.mesh.instanceMatrix.needsUpdate = true;

    // Hot sparks
    const sparkCount = isMetal ? 15 : isWood ? 7 : 8;
    for (let i = 0; i < sparkCount; i++) {
      _v1.set(rnd(-0.85, 0.85), rnd(-0.25, 0.9), rnd(-0.85, 0.85));
      _v1.addScaledVector(normal, rnd(0.55, 1.4)).normalize();
      const sp = rnd(2.2, isMetal ? 9.5 : 5.4);
      if (isMetal) {
        this.sparks.spawn(point.x, point.y, point.z, _v1.x * sp, _v1.y * sp, _v1.z * sp, rnd(0.16, 0.52), 2.6, rnd(1.0, 1.8), rnd(0.25, 0.6), 11, 0.9);
      } else {
        const g = isWood ? 0.42 : 0.72;
        this.sparks.spawn(point.x, point.y, point.z, _v1.x * sp, _v1.y * sp, _v1.z * sp, rnd(0.12, 0.36), 1.8, 1.35 * g + 0.2, 0.7 * g + 0.1, 10, 1.4);
      }
    }
    // Dust / smoke puff
    const puffs = isMetal ? 2 : 5;
    for (let i = 0; i < puffs; i++) {
      const dx = nx * rnd(0.2, 0.9) + rnd(-0.28, 0.28);
      const dy = ny * rnd(0.2, 0.8) + rnd(0.08, 0.5);
      const dz = nz * rnd(0.2, 0.9) + rnd(-0.28, 0.28);
      if (isMetal) {
        this.smoke.spawn(point.x + nx * 0.04, point.y + ny * 0.04, point.z + nz * 0.04, dx * 0.9, dy * 0.9, dz * 0.9, rnd(0.28, 0.55), 0.22, 0.18, 0.14, -0.6, 2.4);
      } else {
        const c = isWood ? 0.25 : 0.4;
        this.smoke.spawn(point.x + nx * 0.04, point.y + ny * 0.04, point.z + nz * 0.04, dx * 1.15, dy * 1.1, dz * 1.15, rnd(0.4, 0.85), c * 0.95, c * 0.82, c * 0.64, -0.45, 2.0);
      }
    }
    // One slow hanging cloud so concrete/wood hits read as thick dust at range
    if (!isMetal) {
      const c = isWood ? 0.26 : 0.42;
      this.smoke.spawn(point.x + nx * 0.08, point.y + ny * 0.08, point.z + nz * 0.08, nx * 0.35 + rnd(-0.12, 0.12), rnd(0.18, 0.42), nz * 0.35 + rnd(-0.12, 0.12), rnd(0.85, 1.25), c * 0.9, c * 0.78, c * 0.62, -0.25, 1.3);
    }
  }

  /** Small red-orange spark burst when a round finds a body. */
  hitSpark(point, dir, color = [1.9, 0.48, 0.25], count = 9) {
    for (let i = 0; i < count; i++) {
      const sp = rnd(1.1, 4.2);
      this.sparks.spawn(
        point.x, point.y, point.z,
        (dir.x * 0.5 + rnd(-0.8, 0.8)) * sp,
        (dir.y * 0.35 + rnd(-0.25, 0.85)) * sp,
        (dir.z * 0.5 + rnd(-0.8, 0.8)) * sp,
        rnd(0.14, 0.34),
        color[0], color[1], color[2],
        6.5, 1.5
      );
    }
  }

  /** Pooled grenade explosion: XZ shockwave ring, core flash sphere, fireball/smoke burst & hot spark shower. */
  explosion(pos) {
    if (!pos) return;
    const px = pos.x || 0;
    const py = pos.y || 0;
    const pz = pos.z || 0;

    // Activate pooled shockwave ring + core flash sphere (zero allocations)
    const idx = this.explosionCursor;
    this.explosionCursor = (this.explosionCursor + 1) % EXPLOSION_CAP;
    const e = this.explosions[idx];
    if (!e.active) this.activeExplosions++;
    e.active = true;
    e.pos.set(px, py, pz);
    e.t = 0;
    e.ringDur = 0.48;
    e.coreDur = 0.3;
    e.maxRadius = 7.4;

    // Immediate first-frame pose so detonation flashes on frame 0
    _pos.set(px, Math.max(py, 0.06) + 0.05, pz);
    _scale.set(0.42, 1, 0.42);
    _m.compose(_pos, _idQuat, _scale);
    this.blastRingMesh.setMatrixAt(idx, _m);
    _col.setRGB(3.2, 2.05, 1.0);
    this.blastRingMesh.setColorAt(idx, _col);
    this.blastRingMesh.instanceMatrix.needsUpdate = true;
    if (this.blastRingMesh.instanceColor) this.blastRingMesh.instanceColor.needsUpdate = true;
    this.blastRingMesh.visible = true;

    _pos.set(px, Math.max(py, 0.28), pz);
    _scale.set(0.38, 0.38, 0.38);
    _m.compose(_pos, _idQuat, _scale);
    this.blastCoreMesh.setMatrixAt(idx, _m);
    _col.setRGB(2.6, 2.1, 1.4);
    this.blastCoreMesh.setColorAt(idx, _col);
    this.blastCoreMesh.instanceMatrix.needsUpdate = true;
    if (this.blastCoreMesh.instanceColor) this.blastCoreMesh.instanceColor.needsUpdate = true;
    this.blastCoreMesh.visible = true;

    // Ground scorch crater decal when blast occurs near the floor
    if (py <= 1.25 && this.decalBatches && this.decalBatches.concrete) {
      const batch = this.decalBatches.concrete;
      const dIdx = batch.cursor;
      batch.cursor = (batch.cursor + 1) % DECAL_CAP_PER_MAT;
      _pos.set(px, 0.015, pz);
      _q.setFromUnitVectors(_fwd, _up);
      _qRoll.setFromAxisAngle(_fwd, Math.random() * Math.PI * 2);
      _q.multiply(_qRoll);
      const ds = rnd(1.8, 2.35);
      _scale.set(ds, ds, 1);
      _m.compose(_pos, _q, _scale);
      batch.mesh.setMatrixAt(dIdx, _m);
      batch.mesh.instanceMatrix.needsUpdate = true;
    }

    const spawnY = Math.max(py, 0.14);

    // Heavy glowing fireball burst
    for (let i = 0; i < 20; i++) {
      const ang = Math.random() * Math.PI * 2;
      const elev = rnd(0.08, 1.15);
      const sp = rnd(1.8, 6.6);
      const c = Math.cos(elev);
      const hot = i < 10;
      this.smoke.spawn(
        px + rnd(-0.28, 0.28),
        spawnY + rnd(0, 0.35),
        pz + rnd(-0.28, 0.28),
        Math.cos(ang) * c * sp,
        Math.sin(elev) * sp + rnd(0.8, 2.4),
        Math.sin(ang) * c * sp,
        rnd(0.42, 0.92),
        hot ? 2.4 : 1.75,
        hot ? rnd(0.95, 1.35) : rnd(0.42, 0.68),
        hot ? 0.26 : 0.12,
        rnd(-1.8, -0.9),
        2.35
      );
    }

    // Thick warm-gray foundry blast smoke billows
    for (let i = 0; i < 16; i++) {
      const ang = Math.random() * Math.PI * 2;
      const elev = rnd(0.15, 1.25);
      const sp = rnd(1.4, 5.2);
      const c = Math.cos(elev);
      const shade = rnd(0.2, 0.34);
      this.smoke.spawn(
        px + rnd(-0.45, 0.45),
        spawnY + rnd(0.05, 0.55),
        pz + rnd(-0.45, 0.45),
        Math.cos(ang) * c * sp,
        Math.sin(elev) * sp + rnd(0.7, 2.1),
        Math.sin(ang) * c * sp,
        rnd(0.85, 1.65),
        shade * 1.04,
        shade * 0.94,
        shade * 0.84,
        -0.85,
        1.75
      );
    }

    // Blazing hot shrapnel & foundry spark shower
    for (let i = 0; i < 44; i++) {
      const ang = Math.random() * Math.PI * 2;
      const elev = rnd(0.12, 1.32);
      const sp = rnd(4.5, 16.5);
      const c = Math.cos(elev);
      const whiteHot = i < 14;
      this.sparks.spawn(
        px + rnd(-0.18, 0.18),
        spawnY + rnd(0, 0.25),
        pz + rnd(-0.18, 0.18),
        Math.cos(ang) * c * sp,
        Math.sin(elev) * sp + rnd(1.0, 3.8),
        Math.sin(ang) * c * sp,
        rnd(0.32, 0.96),
        whiteHot ? 3.1 : 2.65,
        whiteHot ? rnd(1.65, 2.3) : rnd(0.78, 1.35),
        whiteHot ? rnd(0.55, 0.95) : rnd(0.16, 0.36),
        13.5,
        0.75
      );
    }
  }

  /** Crisp cyan-blue/white Kevlar ceramic shatter burst when armor breaks. */
  armorBreakSpark(pos, dir = null) {
    if (!pos) return;
    const px = pos.x || 0;
    const py = pos.y || 0;
    const pz = pos.z || 0;
    const dx = dir ? dir.x || 0 : 0;
    const dy = dir ? dir.y || 0 : 0;
    const dz = dir ? dir.z || 0 : 0;

    for (let i = 0; i < 20; i++) {
      const sp = rnd(2.2, 7.6);
      const bright = i < 8;
      this.sparks.spawn(
        px + rnd(-0.08, 0.08),
        py + rnd(-0.08, 0.08),
        pz + rnd(-0.08, 0.08),
        (dx * 0.45 + rnd(-0.95, 0.95)) * sp,
        (dy * 0.35 + rnd(-0.15, 1.05)) * sp,
        (dz * 0.45 + rnd(-0.95, 0.95)) * sp,
        rnd(0.18, 0.46),
        bright ? 1.65 : 0.32,
        bright ? 2.55 : rnd(1.45, 2.05),
        bright ? 3.0 : 2.85,
        9.5,
        1.4
      );
    }

    for (let i = 0; i < 4; i++) {
      this.smoke.spawn(
        px + rnd(-0.1, 0.1),
        py + rnd(-0.1, 0.1),
        pz + rnd(-0.1, 0.1),
        dx * rnd(0.3, 0.9) + rnd(-0.85, 0.85),
        rnd(0.25, 0.95),
        dz * rnd(0.3, 0.9) + rnd(-0.85, 0.85),
        rnd(0.24, 0.46),
        0.24,
        0.48,
        0.62,
        -0.45,
        2.4
      );
    }
  }

  /** Warm timber splinter chips and sawdust puff when wooden crates take hits or shatter. */
  woodSplinter(pos, normal = null, count = 10) {
    if (!pos) return;
    const px = pos.x || 0;
    const py = pos.y || 0;
    const pz = pos.z || 0;
    const nx = normal ? normal.x || 0 : 0;
    const ny = normal ? normal.y || 0 : 0.35;
    const nz = normal ? normal.z || 0 : 0;

    const chips = Math.max(4, Math.min(28, count));
    for (let i = 0; i < chips; i++) {
      const sp = rnd(2.2, 6.8);
      const tone = rnd(0.75, 1.15);
      this.sparks.spawn(
        px + rnd(-0.12, 0.12),
        py + rnd(-0.12, 0.12),
        pz + rnd(-0.12, 0.12),
        (nx * 0.6 + rnd(-0.85, 0.85)) * sp,
        (ny * 0.55 + rnd(0.1, 1.05)) * sp,
        (nz * 0.6 + rnd(-0.85, 0.85)) * sp,
        rnd(0.22, 0.52),
        0.92 * tone,
        0.62 * tone,
        0.34 * tone,
        13.5,
        0.95
      );
    }

    const puffs = chips >= 16 ? 6 : 2;
    for (let i = 0; i < puffs; i++) {
      const shade = rnd(0.38, 0.52);
      this.smoke.spawn(
        px + rnd(-0.18, 0.18),
        py + rnd(-0.12, 0.18),
        pz + rnd(-0.18, 0.18),
        nx * rnd(0.5, 1.4) + rnd(-1.1, 1.1),
        rnd(0.35, 1.25),
        nz * rnd(0.5, 1.4) + rnd(-1.1, 1.1),
        rnd(0.32, 0.62),
        shade * 1.15,
        shade * 0.90,
        shade * 0.62,
        -0.38,
        2.1
      );
    }
  }

  /** Low concrete dust and boot-scrape spark puff behind player feet during tactical slides. */
  slideDust(pos, vel = null) {
    if (!pos) return;
    const px = pos.x || 0;
    const py = Math.max(0.06, (pos.y || 0) + 0.08);
    const pz = pos.z || 0;

    let bx = 0;
    let bz = 0;
    if (vel) {
      _v1.set(vel.x || 0, 0, vel.z || 0);
      const hLen = _v1.length();
      if (hLen > 0.1) {
        bx = -_v1.x / hLen;
        bz = -_v1.z / hLen;
      }
    }

    // Low concrete dust puffs trailing feet
    for (let i = 0; i < 3; i++) {
      const shade = rnd(0.24, 0.35);
      this.smoke.spawn(
        px + bx * rnd(0.15, 0.42) + rnd(-0.22, 0.22),
        py + rnd(0, 0.12),
        pz + bz * rnd(0.15, 0.42) + rnd(-0.22, 0.22),
        bx * rnd(0.6, 1.9) + rnd(-0.65, 0.65),
        rnd(0.32, 1.05),
        bz * rnd(0.6, 1.9) + rnd(-0.65, 0.65),
        rnd(0.34, 0.65),
        shade * 1.05,
        shade * 0.96,
        shade * 0.84,
        -0.32,
        2.3
      );
    }

    // Low friction sparks & concrete grit flecks
    for (let i = 0; i < 4; i++) {
      const isSpark = i < 2;
      this.sparks.spawn(
        px + bx * rnd(0.1, 0.32) + rnd(-0.18, 0.18),
        py,
        pz + bz * rnd(0.1, 0.32) + rnd(-0.18, 0.18),
        bx * rnd(1.5, 4.2) + rnd(-0.95, 0.95),
        rnd(0.55, 1.85),
        bz * rnd(1.5, 4.2) + rnd(-0.95, 0.95),
        rnd(0.14, 0.32),
        isSpark ? 2.1 : 1.15,
        isSpark ? 1.35 : 0.98,
        isSpark ? 0.62 : 0.8,
        11.5,
        1.6
      );
    }
  }

  /** Pooled crimson-amber ground warning ring for incoming Foundry Barrage mortar shells (+0 idle draw calls). */
  artilleryWarning(pos, radius = 4.2, duration = 0.85) {
    if (!pos) return;
    const px = Number.isFinite(pos.x) ? pos.x : 0;
    const py = Number.isFinite(pos.y) ? pos.y : 0;
    const pz = Number.isFinite(pos.z) ? pos.z : 0;
    const rad = Number.isFinite(radius) && radius > 0.1 ? radius : 4.2;
    const dur = Number.isFinite(duration) && duration > 0.05 ? duration : 0.85;

    const idx = this.artilleryRingCursor;
    this.artilleryRingCursor = (this.artilleryRingCursor + 1) % ARTILLERY_RING_CAP;
    const r = this.artilleryRings[idx];
    if (!r.active) this.activeArtilleryRings++;
    r.active = true;
    r.pos.set(px, Math.max(py, 0.04) + 0.06, pz);
    r.t = 0;
    r.dur = dur;
    r.radius = rad;

    r.mesh.position.copy(r.pos);
    r.mesh.scale.set(rad * 1.04, 1, rad * 1.04);
    r.mesh.rotation.y = 0;
    r.mat.color.setRGB(1.85, 1.45, 1.0);
    r.mat.opacity = 0.9;
    r.mesh.visible = true;
  }

  /** Celebratory golden/amber spark burst on kills and headshots (reuses existing spark ParticlePool, +0 draw calls). */
  killBurst(pos, isHeadshot = false) {
    if (!pos) return;
    const px = Number.isFinite(pos.x) ? pos.x : 0;
    const py = (Number.isFinite(pos.y) ? pos.y : 0) + (isHeadshot ? 0.12 : 0.0);
    const pz = Number.isFinite(pos.z) ? pos.z : 0;

    const count = isHeadshot ? 26 : 16;
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const elev = isHeadshot ? rnd(0.18, 1.28) : rnd(0.05, 1.05);
      const sp = isHeadshot ? rnd(3.0, 9.2) : rnd(2.1, 6.6);
      const c = Math.cos(elev);
      const vx = Math.cos(ang) * c * sp;
      const vy = Math.sin(elev) * sp + (isHeadshot ? rnd(1.0, 2.8) : rnd(0.5, 1.6));
      const vz = Math.sin(ang) * c * sp;
      if (isHeadshot && i < 10) {
        // Radiant white-gold crown sparks
        this.sparks.spawn(
          px + rnd(-0.08, 0.08),
          py + rnd(-0.06, 0.10),
          pz + rnd(-0.08, 0.08),
          vx, vy, vz,
          rnd(0.28, 0.66),
          3.4, rnd(2.55, 2.95), rnd(1.05, 1.45),
          8.5, 1.2
        );
      } else {
        // Rich molten-gold / foundry amber sparks
        this.sparks.spawn(
          px + rnd(-0.1, 0.1),
          py + rnd(-0.08, 0.1),
          pz + rnd(-0.1, 0.1),
          vx, vy, vz,
          isHeadshot ? rnd(0.26, 0.62) : rnd(0.20, 0.50),
          isHeadshot ? 3.05 : 2.7,
          isHeadshot ? rnd(1.85, 2.35) : rnd(1.45, 1.95),
          isHeadshot ? rnd(0.32, 0.58) : rnd(0.24, 0.48),
          isHeadshot ? 8.8 : 9.4,
          isHeadshot ? 1.25 : 1.4
        );
      }
    }
  }

  ejectShell(position, cameraQuat, inheritVel = null, shellColor = 'brass') {
    const idx = this.casingCursor;
    this.casingCursor = (this.casingCursor + 1) % CASING_CAP;
    const c = this.casings[idx];
    const isRed = shellColor === 'red';
    c.active = true;
    c.resting = false;
    c.life = 4.5;
    c.bounces = 0;
    c.scaleX = isRed ? 1.6 : 1;
    c.scaleY = isRed ? 1.6 : 1;
    c.scaleZ = isRed ? 1.5 : 1;
    c.pos.copy(position);
    c.euler.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    // Throw brass/shell up and to the right relative to the camera + inherit player momentum
    _v1.set(1, 0.5, 0).applyQuaternion(cameraQuat);
    _v2.set(0, 0.2, -0.35).applyQuaternion(cameraQuat);
    c.vel.set(
      _v1.x * rnd(1.8, 2.8) + _v2.x * rnd(0.3, 1.0) + (inheritVel ? inheritVel.x * 0.65 : 0),
      rnd(1.8, 2.9) + (inheritVel ? Math.max(-1, inheritVel.y * 0.35) : 0),
      _v1.z * rnd(1.8, 2.8) + _v2.z * rnd(0.3, 1.0) + (inheritVel ? inheritVel.z * 0.65 : 0)
    );
    c.rot.set(rnd(-18, 18), rnd(-14, 14), rnd(-18, 18));
    _q.setFromEuler(c.euler);
    _scale.set(c.scaleX, c.scaleY, c.scaleZ);
    _m.compose(c.pos, _q, _scale);
    this.casingMesh.setMatrixAt(idx, _m);
    _col.setHex(isRed ? 0xb8241d : 0xffffff);
    this.casingMesh.setColorAt(idx, _col);
    this.casingMesh.instanceMatrix.needsUpdate = true;
    if (this.casingMesh.instanceColor) this.casingMesh.instanceColor.needsUpdate = true;
  }

  update(dt, colliders = null, onShellBounce = null, extraCb = null) {
    if (typeof colliders === 'number') {
      // Support both update(dt, colliders, onShellBounce) and update(dt, time, colliders, onShellBounce)
      this.time = colliders;
      colliders = onShellBounce ?? null;
      onShellBounce = extraCb ?? null;
    } else {
      this.time += dt;
    }

    // Muzzle flash
    if (this.flashLife > 0) {
      this.flashLife -= dt;
      if (this.flashLife <= 0) {
        this.flashGroup.visible = false;
      } else {
        const f = this.flashLife / 0.055;
        this.flashStar.material.opacity = f;
        this.flashGlow.material.opacity = f * 0.7;
      }
    }

    // Instanced tracers
    let tracerMatDirty = false;
    let tracerColDirty = false;
    _scale.set(1, 1, 1);
    for (let i = 0; i < TRACER_CAP; i++) {
      const t = this.tracerPool[i];
      if (!t.active) continue;
      t.t += dt / t.dur;
      if (t.t >= 1) {
        t.active = false;
        this.tracerMesh.setMatrixAt(i, _zeroMat);
        _col.setRGB(0, 0, 0);
        this.tracerMesh.setColorAt(i, _col);
        tracerMatDirty = true;
        tracerColDirty = true;
        continue;
      }
      _v1.subVectors(t.to, t.from);
      const dist = _v1.length();
      _v1.multiplyScalar(1 / Math.max(dist, 0.001));
      const head = t.t * (dist + t.len);
      const tail = Math.max(0, head - t.len);
      const a = Math.min(t.t * 3, 1);
      const segStart = Math.min(tail, dist);
      const segEnd = Math.min(head, dist);
      const segLen = Math.max(0.001, segEnd - segStart);
      _pos.copy(t.from).addScaledVector(_v1, (segStart + segEnd) * 0.5);
      _q.setFromUnitVectors(_up, _v1);
      _scale.set(1, segLen, 1);
      _m.compose(_pos, _q, _scale);
      this.tracerMesh.setMatrixAt(i, _m);
      const fade = 0.95 * (1 - t.t * t.t) * a;
      _col.setRGB(2.4 * fade, 1.55 * fade, 0.72 * fade);
      this.tracerMesh.setColorAt(i, _col);
      tracerMatDirty = true;
      tracerColDirty = true;
    }
    if (tracerMatDirty) this.tracerMesh.instanceMatrix.needsUpdate = true;
    if (tracerColDirty && this.tracerMesh.instanceColor) this.tracerMesh.instanceColor.needsUpdate = true;

    // Pooled explosion shockwave rings & core flash spheres
    if (this.activeExplosions > 0) {
      let blastDirty = false;
      let aliveCount = 0;
      for (let i = 0; i < EXPLOSION_CAP; i++) {
        const e = this.explosions[i];
        if (!e.active) continue;
        blastDirty = true;
        e.t += dt;

        const ur = e.t / e.ringDur;
        if (ur < 1) {
          const ease = 1 - Math.pow(1 - ur, 3);
          const rad = 0.42 + (e.maxRadius - 0.42) * ease;
          _pos.set(e.pos.x, Math.max(e.pos.y, 0.06) + 0.05 + ur * 0.18, e.pos.z);
          _scale.set(rad, 1, rad);
          _m.compose(_pos, _idQuat, _scale);
          this.blastRingMesh.setMatrixAt(i, _m);
          const fade = (1 - ur) * (1 - ur * 0.65);
          _col.setRGB(
            (3.2 - ur * 0.9) * fade,
            (2.05 - ur * 1.25) * fade,
            (1.0 - ur * 0.85) * fade
          );
          this.blastRingMesh.setColorAt(i, _col);
        } else {
          this.blastRingMesh.setMatrixAt(i, _zeroMat);
          _col.setRGB(0, 0, 0);
          this.blastRingMesh.setColorAt(i, _col);
        }

        const uc = e.t / e.coreDur;
        if (uc < 1) {
          const cr = 0.35 + 1.3 * Math.sin(Math.min(1, uc * 1.45) * Math.PI * 0.5);
          _pos.set(e.pos.x, Math.max(e.pos.y, 0.28) + uc * 0.32, e.pos.z);
          _scale.set(cr, cr, cr);
          _m.compose(_pos, _idQuat, _scale);
          this.blastCoreMesh.setMatrixAt(i, _m);
          const fade = Math.pow(1 - uc, 2.1);
          _col.setRGB(
            (2.6 - uc * 0.8) * fade,
            (2.1 - uc * 1.4) * fade,
            (1.4 - uc * 1.25) * fade
          );
          this.blastCoreMesh.setColorAt(i, _col);
        } else {
          this.blastCoreMesh.setMatrixAt(i, _zeroMat);
          _col.setRGB(0, 0, 0);
          this.blastCoreMesh.setColorAt(i, _col);
        }

        if (ur >= 1 && uc >= 1) {
          e.active = false;
        } else {
          aliveCount++;
        }
      }
      this.activeExplosions = aliveCount;
      if (blastDirty) {
        this.blastRingMesh.instanceMatrix.needsUpdate = true;
        if (this.blastRingMesh.instanceColor) this.blastRingMesh.instanceColor.needsUpdate = true;
        this.blastCoreMesh.instanceMatrix.needsUpdate = true;
        if (this.blastCoreMesh.instanceColor) this.blastCoreMesh.instanceColor.needsUpdate = true;
      }
      if (aliveCount === 0) {
        this.blastRingMesh.visible = false;
        this.blastCoreMesh.visible = false;
      }
    }

    // Pooled artillery barrage ground warning rings
    if (this.activeArtilleryRings > 0) {
      let aliveRings = 0;
      for (let i = 0; i < ARTILLERY_RING_CAP; i++) {
        const r = this.artilleryRings[i];
        if (!r.active) continue;
        r.t += dt;
        const u = r.t / r.dur;
        if (u >= 1) {
          r.active = false;
          r.mesh.visible = false;
          r.mat.opacity = 0;
          continue;
        }
        aliveRings++;
        const pulse = 0.5 + 0.5 * Math.sin(r.t * 28);
        const s = Math.max(0.25, r.radius * (1.04 - 0.42 * u * u + 0.055 * Math.sin(r.t * 26)));
        r.mesh.scale.set(s, 1, s);
        r.mesh.rotation.y = r.t * 0.95;
        const fadeIn = u < 0.08 ? u / 0.08 : 1;
        const intensity = (1.55 + u * 1.15) * (0.76 + 0.34 * pulse);
        r.mat.color.setRGB(intensity, intensity * (0.76 + 0.14 * u), intensity * (0.48 + 0.18 * u));
        r.mat.opacity = fadeIn * (0.78 + 0.22 * pulse);
      }
      this.activeArtilleryRings = aliveRings;
    }

    this.sparks.update(dt);
    this.smoke.update(dt);

    // Instanced world-colliding shell casings
    let casingsDirty = false;
    _scale.set(1, 1, 1);
    for (let i = 0; i < CASING_CAP; i++) {
      const c = this.casings[i];
      if (!c.active) continue;
      c.life -= dt;
      if (c.life <= 0) {
        c.active = false;
        c.resting = false;
        this.casingMesh.setMatrixAt(i, _zeroMat);
        casingsDirty = true;
        continue;
      }
      if (c.resting) continue;

      const prevX = c.pos.x;
      const prevY = c.pos.y;
      const prevZ = c.pos.z;
      const preSpeed = c.vel.length();

      c.vel.y -= 9.8 * dt;
      c.pos.addScaledVector(c.vel, dt);
      c.euler.x += c.rot.x * dt;
      c.euler.y += c.rot.y * dt;
      c.euler.z += c.rot.z * dt;

      const hit = collidePointWithWorld(prevX, prevY, prevZ, c.pos, c.vel, colliders, 0.36, 0.6, _bounceOut);
      if (hit.bounced) {
        if (c.bounces < 2 && preSpeed > 0.55) {
          c.bounces++;
          c.rot.multiplyScalar(0.55);
          if (onShellBounce) onShellBounce(hit.surface, preSpeed);
        } else {
          c.vel.set(0, 0, 0);
          c.rot.set(0, 0, 0);
          c.euler.x = 0;
          c.resting = true;
        }
      }

      _q.setFromEuler(c.euler);
      _scale.set(c.scaleX, c.scaleY, c.scaleZ);
      _m.compose(c.pos, _q, _scale);
      this.casingMesh.setMatrixAt(i, _m);
      casingsDirty = true;
    }
    if (casingsDirty) this.casingMesh.instanceMatrix.needsUpdate = true;
  }

  clear() {
    _col.setRGB(0, 0, 0);
    for (let i = 0; i < TRACER_CAP; i++) {
      this.tracerPool[i].active = false;
      this.tracerMesh.setMatrixAt(i, _zeroMat);
      this.tracerMesh.setColorAt(i, _col);
    }
    this.tracerMesh.instanceMatrix.needsUpdate = true;
    if (this.tracerMesh.instanceColor) this.tracerMesh.instanceColor.needsUpdate = true;

    for (let i = 0; i < EXPLOSION_CAP; i++) {
      this.explosions[i].active = false;
      this.explosions[i].t = 0;
      this.blastRingMesh.setMatrixAt(i, _zeroMat);
      this.blastRingMesh.setColorAt(i, _col);
      this.blastCoreMesh.setMatrixAt(i, _zeroMat);
      this.blastCoreMesh.setColorAt(i, _col);
    }
    this.activeExplosions = 0;
    this.blastRingMesh.instanceMatrix.needsUpdate = true;
    if (this.blastRingMesh.instanceColor) this.blastRingMesh.instanceColor.needsUpdate = true;
    this.blastCoreMesh.instanceMatrix.needsUpdate = true;
    if (this.blastCoreMesh.instanceColor) this.blastCoreMesh.instanceColor.needsUpdate = true;
    this.blastRingMesh.visible = false;
    this.blastCoreMesh.visible = false;

    for (let i = 0; i < ARTILLERY_RING_CAP; i++) {
      const r = this.artilleryRings[i];
      r.active = false;
      r.t = 0;
      r.mesh.visible = false;
      r.mat.opacity = 0;
    }
    this.activeArtilleryRings = 0;
    this.artilleryRingCursor = 0;

    for (const key of Object.keys(this.decalBatches)) {
      const batch = this.decalBatches[key];
      batch.cursor = 0;
      for (let i = 0; i < DECAL_CAP_PER_MAT; i++) batch.mesh.setMatrixAt(i, _zeroMat);
      batch.mesh.instanceMatrix.needsUpdate = true;
    }

    for (let i = 0; i < CASING_CAP; i++) {
      this.casings[i].active = false;
      this.casings[i].resting = false;
      this.casingMesh.setMatrixAt(i, _zeroMat);
    }
    this.casingMesh.instanceMatrix.needsUpdate = true;

    this.sparks.clear();
    this.smoke.clear();
    this.flashLife = 0;
    this.flashGroup.visible = false;
  }
}
