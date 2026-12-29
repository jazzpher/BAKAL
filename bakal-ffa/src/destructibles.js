import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { collidePointWithWorld } from './physics.js';

/* ---------------------------------------------------------------------------
   Destructible wooden crate cover & flying 3D plank debris.
   All intact crates render through just 2 InstancedMeshes (wood + steel straps),
   replacing the old static wood/woodSlat buckets for 0 net extra draw calls.
   Flying planks use 1 pooled InstancedMesh hidden when idle (0 idle draw calls).
   --------------------------------------------------------------------------- */

const PLANK_CAP = 96;
const PLANK_LIFE = 2.4;
const CRATE_MAX_HP = 85;
const FALL_GRAVITY = 18.0;

function boxPartColored(w, h, d, x, y, z, rx, ry, rz, colorHex) {
  let geo = new THREE.BoxGeometry(w, h, d);
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(1, 1, 1)
  );
  geo.applyMatrix4(m);
  if (geo.index) {
    const ni = geo.toNonIndexed();
    geo.dispose();
    geo = ni;
  }
  const c = new THREE.Color(colorHex);
  const count = geo.attributes.position.count;
  const cols = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    cols[i * 3] = c.r;
    cols[i * 3 + 1] = c.g;
    cols[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  return geo;
}

function buildCrateGeometries() {
  // Canonical 1x1x1 crate centered vertically on [0..1] (base at y=0)
  const woodParts = [];
  // Inner recessed panel box
  woodParts.push(boxPartColored(0.92, 0.92, 0.92, 0, 0.5, 0, 0, 0, 0, 0xffffff));

  const t = 0.1;
  const p = 0.5 - t / 2;
  // 4 corner posts
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      woodParts.push(boxPartColored(t, 1.0, t, sx * p, 0.5, sz * p, 0, 0, 0, 0xeed7b5));
    }
  }
  // Horizontal top/bottom rails on all 4 sides
  const railW = 1.0 - t * 1.85;
  const railT = 0.085;
  const outer = 0.5 - 0.026;
  for (const y of [0.11, 0.89]) {
    for (const sz of [-1, 1]) {
      woodParts.push(boxPartColored(1.0 - t * 0.55, railT, 0.07, 0, y, sz * outer, 0, 0, 0, 0xeed7b5));
    }
    for (const sx of [-1, 1]) {
      woodParts.push(boxPartColored(0.07, railT, 1.0 - t * 0.55, sx * outer, y, 0, 0, 0, 0, 0xeed7b5));
    }
  }
  // Diagonal braces on front & back
  const diagLen = Math.hypot(railW, railW) * 0.92;
  for (const sz of [-1, 1]) {
    woodParts.push(boxPartColored(diagLen, 0.075, 0.065, 0, 0.5, sz * (outer + 0.004), 0, 0, sz * 0.72, 0xeed7b5));
  }

  const woodGeo = mergeGeometries(woodParts, false);
  woodParts.forEach((g) => g.dispose());
  woodGeo.computeBoundingSphere();

  const strapParts = [
    boxPartColored(0.985, 0.034, 0.985, 0, 0.30, 0, 0, 0, 0, 0xffffff),
    boxPartColored(0.985, 0.034, 0.985, 0, 0.72, 0, 0, 0, 0, 0xffffff),
  ];
  const strapGeo = mergeGeometries(strapParts, false);
  strapParts.forEach((g) => g.dispose());
  strapGeo.computeBoundingSphere();

  return { woodGeo, strapGeo };
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _pos = new THREE.Vector3();
const _scl = new THREE.Vector3();
const _col = new THREE.Color();
const _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
const _bounceOut = { bounced: false, surface: 'concrete' };

export class DestructibleManager {
  constructor(scene, textures, colliders, crateDefs = []) {
    this.scene = scene;
    this.colliders = colliders;
    this.crates = [];
    this.byId = new Map();
    // Set when a crate is destroyed, collapses or lands: the main loop refreshes
    // the frozen static shadow map once per event instead of every frame.
    this.shadowDirty = false;

    const count = Math.max(1, crateDefs.length);
    const { woodGeo, strapGeo } = buildCrateGeometries();

    const woodMat = new THREE.MeshLambertMaterial({
      map: textures && textures.wood ? textures.wood : null,
      vertexColors: true,
      color: 0xffffff,
    });
    const strapMat = new THREE.MeshLambertMaterial({
      color: 0x2a3038,
    });

    this.woodMesh = new THREE.InstancedMesh(woodGeo, woodMat, count);
    this.woodMesh.castShadow = true;
    this.woodMesh.receiveShadow = true;
    this.woodMesh.frustumCulled = false;
    this.woodMesh.name = 'destructible-crates-wood';

    this.strapMesh = new THREE.InstancedMesh(strapGeo, strapMat, count);
    this.strapMesh.castShadow = false;
    this.strapMesh.receiveShadow = true;
    this.strapMesh.frustumCulled = false;
    this.strapMesh.name = 'destructible-crates-straps';

    // Initialize instanceColor buffer so per-crate damage darkening works universally
    for (let i = 0; i < count; i++) {
      this.woodMesh.setMatrixAt(i, _zeroMat);
      this.woodMesh.setColorAt(i, _col.setHex(0xffffff));
      this.strapMesh.setMatrixAt(i, _zeroMat);
    }

    // Build crate records & register colliders with destructibleId
    for (let i = 0; i < crateDefs.length; i++) {
      const def = crateDefs[i];
      const id = i;
      const c = Math.abs(Math.cos(def.rotY));
      const s = Math.abs(Math.sin(def.rotY));
      const hx = (def.size / 2) * (c + s) + 0.035;
      const collider = {
        minX: def.x - hx,
        maxX: def.x + hx,
        minY: def.baseY,
        maxY: def.baseY + def.size,
        minZ: def.z - hx,
        maxZ: def.z + hx,
        surface: 'wood',
        kind: 'crate',
        destructibleId: id,
        disabled: false,
      };
      this.colliders.push(collider);

      const rec = {
        id,
        x: def.x,
        z: def.z,
        size: def.size,
        rotY: def.rotY,
        origBaseY: def.baseY,
        baseY: def.baseY,
        vy: 0,
        falling: false,
        stackId: def.stackId,
        tier: def.tier,
        maxHp: CRATE_MAX_HP,
        hp: CRATE_MAX_HP,
        destroyed: false,
        wobble: 0,
        wobblePhase: Math.random() * Math.PI * 2,
        collider,
      };
      this.crates.push(rec);
      this.byId.set(id, rec);
      this._syncCrateVisual(rec);
    }

    this.woodMesh.instanceMatrix.needsUpdate = true;
    if (this.woodMesh.instanceColor) this.woodMesh.instanceColor.needsUpdate = true;
    this.strapMesh.instanceMatrix.needsUpdate = true;

    // Pooled 3D tumbling wooden planks (hidden when idle -> 0 idle draw calls)
    const plankGeo = new THREE.BoxGeometry(0.42, 0.048, 0.14);
    const plankMat = new THREE.MeshLambertMaterial({
      map: textures && textures.wood ? textures.wood : null,
      color: 0xc8a47c,
    });
    this.plankMesh = new THREE.InstancedMesh(plankGeo, plankMat, PLANK_CAP);
    this.plankMesh.castShadow = false;
    this.plankMesh.receiveShadow = true;
    this.plankMesh.frustumCulled = false;
    this.plankMesh.visible = false;
    this.plankMesh.name = 'destructible-planks';

    this.planks = new Array(PLANK_CAP);
    for (let i = 0; i < PLANK_CAP; i++) {
      this.planks[i] = {
        active: false,
        life: 0,
        maxLife: PLANK_LIFE,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        euler: new THREE.Euler(),
        rotVel: new THREE.Vector3(),
        sx: 1,
        sy: 1,
        sz: 1,
      };
      this.plankMesh.setMatrixAt(i, _zeroMat);
    }
    this.plankCursor = 0;
    this.activePlanks = 0;

    if (scene && typeof scene.add === 'function') {
      scene.add(this.woodMesh, this.strapMesh, this.plankMesh);
    }
  }

  _damageTint(hpRatio) {
    if (hpRatio >= 0.67) return 0xffffff;
    if (hpRatio >= 0.34) return 0xcfb396;
    return 0x9c7b5f;
  }

  _syncCrateVisual(rec) {
    if (rec.destroyed) {
      this.woodMesh.setMatrixAt(rec.id, _zeroMat);
      this.strapMesh.setMatrixAt(rec.id, _zeroMat);
      return;
    }
    const wob = rec.wobble > 0.001 ? Math.sin(rec.wobblePhase) * rec.wobble * 0.08 : 0;
    _pos.set(rec.x, rec.baseY, rec.z);
    _e.set(wob * 0.7, rec.rotY, wob);
    _q.setFromEuler(_e);
    _scl.setScalar(rec.size);
    _m.compose(_pos, _q, _scl);
    this.woodMesh.setMatrixAt(rec.id, _m);
    this.strapMesh.setMatrixAt(rec.id, _m);
    _col.setHex(this._damageTint(rec.hp / rec.maxHp));
    this.woodMesh.setColorAt(rec.id, _col);
  }

  _spawnPlanks(rec, hitDir = null, count = 20) {
    const cx = rec.x;
    const cy = rec.baseY + rec.size * 0.5;
    const cz = rec.z;
    for (let i = 0; i < count; i++) {
      const p = this.planks[this.plankCursor];
      this.plankCursor = (this.plankCursor + 1) % PLANK_CAP;
      if (!p.active) this.activePlanks++;
      p.active = true;
      p.maxLife = PLANK_LIFE * (0.78 + Math.random() * 0.38);
      p.life = p.maxLife;
      const ox = (Math.random() - 0.5) * rec.size * 0.85;
      const oy = (Math.random() - 0.5) * rec.size * 0.75;
      const oz = (Math.random() - 0.5) * rec.size * 0.85;
      p.pos.set(cx + ox, cy + oy, cz + oz);
      const outLen = Math.hypot(ox, oz) || 1;
      const push = 2.8 + Math.random() * 4.4;
      p.vel.set(
        (ox / outLen) * push + (hitDir ? hitDir.x * 2.2 : 0),
        2.2 + Math.random() * 4.8,
        (oz / outLen) * push + (hitDir ? hitDir.z * 2.2 : 0)
      );
      p.euler.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
      p.rotVel.set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14);
      p.sx = 0.7 + Math.random() * 0.9;
      p.sy = 0.8 + Math.random() * 0.5;
      p.sz = 0.7 + Math.random() * 0.7;
    }
    this.plankMesh.visible = this.activePlanks > 0;
  }

  _triggerUpperCollapse(destroyedCrate) {
    for (let i = 0; i < this.crates.length; i++) {
      const other = this.crates[i];
      if (!other.destroyed && other.stackId === destroyedCrate.stackId && other.tier > destroyedCrate.tier) {
        other.falling = true;
        this.shadowDirty = true;
      }
    }
  }

  _computeSupportY(rec) {
    let supportY = rec.origBaseY >= 2.0 ? 2.66 : 0;
    for (let i = 0; i < this.crates.length; i++) {
      const other = this.crates[i];
      if (other.id === rec.id || other.destroyed) continue;
      if (other.stackId === rec.stackId && other.tier < rec.tier) {
        const top = other.baseY + other.size;
        if (top > supportY) supportY = top;
      }
    }
    return supportY;
  }

  damage(id, amount, hitPoint = null, hitNormal = null, hooks = {}) {
    const rec = this.byId.get(id);
    if (!rec || rec.destroyed || !(amount > 0)) return { hit: false, destroyed: false };

    rec.hp = Math.max(0, rec.hp - amount);
    rec.wobble = Math.min(1.0, rec.wobble + 0.55);
    const fxPos = hitPoint || { x: rec.x, y: rec.baseY + rec.size * 0.5, z: rec.z };

    if (rec.hp <= 0) {
      rec.destroyed = true;
      rec.falling = false;
      rec.vy = 0;
      rec.collider.disabled = true;
      this.shadowDirty = true;
      this._syncCrateVisual(rec);
      this.woodMesh.instanceMatrix.needsUpdate = true;
      if (this.woodMesh.instanceColor) this.woodMesh.instanceColor.needsUpdate = true;
      this.strapMesh.instanceMatrix.needsUpdate = true;

      this._spawnPlanks(rec, hitNormal, 20);
      hooks.effects?.woodSplinter?.(fxPos, hitNormal, 22);
      hooks.audio?.playWoodBreak?.(fxPos, hooks.listener);
      this._triggerUpperCollapse(rec);
      hooks.onDestroy?.(rec);
      return { hit: true, destroyed: true, hp: 0 };
    }

    this._syncCrateVisual(rec);
    this.woodMesh.instanceMatrix.needsUpdate = true;
    if (this.woodMesh.instanceColor) this.woodMesh.instanceColor.needsUpdate = true;
    this.strapMesh.instanceMatrix.needsUpdate = true;

    hooks.effects?.woodSplinter?.(fxPos, hitNormal, 8);
    hooks.audio?.playWoodHit?.(fxPos, hooks.listener);
    return { hit: true, destroyed: false, hp: rec.hp };
  }

  damageInRadius(pos, radius, maxDmg, hooks = {}) {
    if (!pos || !(radius > 0) || !(maxDmg > 0)) return 0;
    const r2 = radius * radius;
    const targets = [];
    for (let i = 0; i < this.crates.length; i++) {
      const rec = this.crates[i];
      if (rec.destroyed) continue;
      const cy = rec.baseY + rec.size * 0.5;
      const dx = rec.x - pos.x;
      const dy = cy - pos.y;
      const dz = rec.z - pos.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) continue;
      const dist = Math.sqrt(d2);
      let dmg = maxDmg;
      if (dist > 1.8) {
        const t = Math.max(0, 1 - (dist - 1.8) / Math.max(0.01, radius - 1.8));
        dmg = maxDmg * t;
      }
      if (dmg > 1) {
        const inv = 1 / Math.max(0.01, dist);
        targets.push({ rec, dmg, pt: { x: rec.x, y: cy, z: rec.z }, dir: { x: dx * inv, y: dy * inv, z: dz * inv } });
      }
    }
    let destroyedCount = 0;
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      const res = this.damage(t.rec.id, t.dmg, t.pt, t.dir, hooks);
      if (res.destroyed) destroyedCount++;
    }
    return destroyedCount;
  }

  update(dt, colliders = this.colliders, hooks = {}) {
    if (!(dt > 0)) return;
    let crateDirty = false;
    let colorDirty = false;

    for (let i = 0; i < this.crates.length; i++) {
      const rec = this.crates[i];
      if (rec.destroyed) continue;

      let moved = false;
      if (rec.wobble > 0.001) {
        rec.wobble = Math.max(0, rec.wobble - dt * 4.5);
        rec.wobblePhase += dt * 42;
        moved = true;
      }

      if (rec.falling) {
        const targetY = this._computeSupportY(rec);
        rec.vy -= FALL_GRAVITY * dt;
        rec.baseY += rec.vy * dt;
        if (rec.baseY <= targetY) {
          rec.baseY = targetY;
          const impact = -rec.vy;
          rec.vy = 0;
          rec.falling = false;
          this.shadowDirty = true;
          rec.collider.minY = rec.baseY;
          rec.collider.maxY = rec.baseY + rec.size;
          if (impact > 2.2) {
            this.damage(rec.id, 35, { x: rec.x, y: rec.baseY + 0.15, z: rec.z }, { x: 0, y: 1, z: 0 }, hooks);
            colorDirty = true;
          }
        } else {
          rec.collider.minY = rec.baseY;
          rec.collider.maxY = rec.baseY + rec.size;
        }
        moved = true;
      }

      if (moved) {
        this._syncCrateVisual(rec);
        crateDirty = true;
      }
    }

    if (crateDirty) {
      this.woodMesh.instanceMatrix.needsUpdate = true;
      this.strapMesh.instanceMatrix.needsUpdate = true;
    }
    if (colorDirty && this.woodMesh.instanceColor) {
      this.woodMesh.instanceColor.needsUpdate = true;
    }

    // Step flying 3D wooden planks
    if (this.activePlanks > 0) {
      let alive = 0;
      for (let i = 0; i < PLANK_CAP; i++) {
        const p = this.planks[i];
        if (!p.active) continue;
        p.life -= dt;
        if (p.life <= 0) {
          p.active = false;
          this.plankMesh.setMatrixAt(i, _zeroMat);
          continue;
        }
        alive++;
        const prevX = p.pos.x;
        const prevY = p.pos.y;
        const prevZ = p.pos.z;
        p.vel.y -= 17.5 * dt;
        p.pos.x += p.vel.x * dt;
        p.pos.y += p.vel.y * dt;
        p.pos.z += p.vel.z * dt;
        p.euler.x += p.rotVel.x * dt;
        p.euler.y += p.rotVel.y * dt;
        p.euler.z += p.rotVel.z * dt;

        collidePointWithWorld(prevX, prevY, prevZ, p.pos, p.vel, colliders, 0.28, 0.68, _bounceOut);
        if (_bounceOut.bounced) {
          p.rotVel.multiplyScalar(0.62);
        }

        const fade = p.life < 0.45 ? Math.max(0.01, p.life / 0.45) : 1;
        _q.setFromEuler(p.euler);
        _scl.set(p.sx * fade, p.sy * fade, p.sz * fade);
        _m.compose(p.pos, _q, _scl);
        this.plankMesh.setMatrixAt(i, _m);
      }
      this.activePlanks = alive;
      this.plankMesh.instanceMatrix.needsUpdate = true;
      this.plankMesh.visible = alive > 0;
    }
  }

  resetMatch() {
    for (let i = 0; i < this.crates.length; i++) {
      const rec = this.crates[i];
      rec.destroyed = false;
      rec.falling = false;
      rec.vy = 0;
      rec.hp = rec.maxHp;
      rec.wobble = 0;
      rec.baseY = rec.origBaseY;
      rec.collider.minY = rec.origBaseY;
      rec.collider.maxY = rec.origBaseY + rec.size;
      rec.collider.disabled = false;
      this._syncCrateVisual(rec);
    }
    this.woodMesh.instanceMatrix.needsUpdate = true;
    if (this.woodMesh.instanceColor) this.woodMesh.instanceColor.needsUpdate = true;
    this.strapMesh.instanceMatrix.needsUpdate = true;
    this.shadowDirty = true;

    for (let i = 0; i < PLANK_CAP; i++) {
      this.planks[i].active = false;
      this.plankMesh.setMatrixAt(i, _zeroMat);
    }
    this.activePlanks = 0;
    this.plankMesh.instanceMatrix.needsUpdate = true;
    this.plankMesh.visible = false;
  }

  getState() {
    let intact = 0;
    let destroyed = 0;
    for (let i = 0; i < this.crates.length; i++) {
      if (this.crates[i].destroyed) destroyed++;
      else intact++;
    }
    return {
      total: this.crates.length,
      intact,
      destroyed,
      activePlanks: this.activePlanks,
      crates: this.crates.map((r) => ({
        id: r.id,
        x: r.x,
        z: r.z,
        baseY: +r.baseY.toFixed(3),
        size: r.size,
        hp: Math.round(r.hp),
        maxHp: r.maxHp,
        destroyed: r.destroyed,
        falling: r.falling,
        stackId: r.stackId,
        tier: r.tier,
      })),
    };
  }
}
