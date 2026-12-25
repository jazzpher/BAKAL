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
const _col = new THREE.Color();
const _bounceOut = { bounced: false, surface: 'concrete' };

const TRACER_CAP = 28;
const DECAL_CAP_PER_MAT = 24;
const CASING_CAP = 28;

const rnd = (a, b) => a + Math.random() * (b - a);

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
    this.sparks = new ParticlePool(scene, textures.spark, { capacity: 420, size: 0.085, blending: THREE.AdditiveBlending });
    this.smoke = new ParticlePool(scene, textures.smoke, { capacity: 180, size: 0.52, blending: THREE.AdditiveBlending });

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
  }

  setMuzzleParent(parent) {
    if (this.flashGroup.parent) this.flashGroup.parent.remove(this.flashGroup);
    parent.add(this.flashGroup);
    this.flashGroup.position.set(0, 0, 0);
  }

  muzzleFlash() {
    this.flashLife = 0.055;
    this.flashGroup.visible = true;
    const s = rnd(0.82, 1.25);
    this.flashStar.scale.set(0.23 * s, 0.23 * s, 1);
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

  tracer(from, to) {
    const dist = from.distanceTo(to);
    if (dist < 1.2) return;
    const idx = this.tracerCursor;
    this.tracerCursor = (this.tracerCursor + 1) % TRACER_CAP;
    const t = this.tracerPool[idx];
    t.active = true;
    t.from.copy(from);
    t.to.copy(to);
    t.t = 0;
    t.len = Math.min(dist * 0.42, 7.5);
    t.dur = Math.max(0.035, Math.min(0.15, dist / 260));
    _col.setRGB(2.4, 1.55, 0.72);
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
    const puffs = isMetal ? 2 : 4;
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

  update(dt, colliders = null, onShellBounce = null) {
    this.time += dt;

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
