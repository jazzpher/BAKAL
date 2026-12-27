import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/* ---------------------------------------------------------------------------
   Explosive Red Hazard Fuel Barrels for BAKAL.
   Renders all barrels through 1 single vertex-colored InstancedMesh
   (+1 draw call total for the entire arena). Shooting a barrel ignites a
   short hissing fuse before detonating with chain-reaction staggering,
   crate shattering, and 25s respawns.
   --------------------------------------------------------------------------- */

export const BARREL_BLAST_RADIUS = 8.2;
export const BARREL_MAX_DAMAGE = 130;
export const BARREL_LETHAL_RADIUS = 2.4;
export const BARREL_MAX_HP = 45;
const BARREL_IGNITE_HP = 22;
const BARREL_IGNITE_FUSE = 0.55;
const BARREL_RESPAWN_TIME = 25.0;

function prepColoredPart(geo, colorHex) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  if (!g.attributes.normal) g.computeVertexNormals();
  const count = g.attributes.position.count;
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
  }
  const c = new THREE.Color(colorHex);
  const cols = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    cols[i * 3] = c.r;
    cols[i * 3 + 1] = c.g;
    cols[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  return g;
}

function torusAtY(radius, tube, y, radial = 6, tubular = 16, colorHex = 0x22262b) {
  const g = new THREE.TorusGeometry(radius, tube, radial, tubular);
  g.rotateX(Math.PI / 2);
  g.translate(0, y, 0);
  return prepColoredPart(g, colorHex);
}

function cylAtY(rTop, rBot, h, y, seg = 16, colorHex = 0xd42c20, x = 0, z = 0) {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, seg);
  g.translate(x, y, z);
  return prepColoredPart(g, colorHex);
}

function buildBarrelGeometry() {
  const parts = [
    // Main crimson fuel drum body
    cylAtY(0.36, 0.36, 1.02, 0.51, 16, 0xd42c20),
    // Bold yellow hazard belly band with black warning trim borders
    cylAtY(0.364, 0.364, 0.16, 0.51, 16, 0xf0ba2e),
    cylAtY(0.366, 0.366, 0.022, 0.60, 16, 0x16191d),
    cylAtY(0.366, 0.366, 0.022, 0.42, 16, 0x16191d),
    // 3 dark steel chine/rolling rings
    torusAtY(0.366, 0.022, 0.22, 6, 16, 0x22262b),
    torusAtY(0.366, 0.022, 0.78, 6, 16, 0x22262b),
    torusAtY(0.368, 0.026, 1.02, 6, 16, 0x22262b),
    // Bottom skirt lip
    torusAtY(0.366, 0.02, 0.025, 6, 16, 0x22262b),
    // Recessed steel top lid + bung cap & vent plug
    cylAtY(0.335, 0.335, 0.024, 1.018, 16, 0x454d56),
    cylAtY(0.042, 0.042, 0.04, 1.04, 8, 0xe8b52c, 0.14, 0.08),
    cylAtY(0.026, 0.026, 0.032, 1.036, 8, 0x22262b, -0.15, -0.09),
  ];

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  return merged;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _pos = new THREE.Vector3();
const _scl = new THREE.Vector3(1, 1, 1);
const _col = new THREE.Color();
const _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
const _tmpPos = new THREE.Vector3();

export class HazardManager {
  constructor(scene, textures, colliders, barrelDefs = []) {
    this.scene = scene;
    this.colliders = colliders;
    this.barrels = [];
    this.byId = new Map();
    this.time = 0;

    const count = Math.max(1, barrelDefs.length);
    const barrelGeo = buildBarrelGeometry();
    const barrelMat = new THREE.MeshLambertMaterial({
      map: textures && textures.steel ? textures.steel : null,
      vertexColors: true,
      color: 0xffffff,
      name: 'hazard-barrel-mat',
    });

    this.barrelMesh = new THREE.InstancedMesh(barrelGeo, barrelMat, count);
    this.barrelMesh.castShadow = false;
    this.barrelMesh.receiveShadow = true;
    this.barrelMesh.frustumCulled = false;
    this.barrelMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.barrelMesh.name = 'hazard-barrels';

    for (let i = 0; i < count; i++) {
      this.barrelMesh.setMatrixAt(i, _zeroMat);
      this.barrelMesh.setColorAt(i, _col.setRGB(1, 1, 1));
    }

    for (let i = 0; i < barrelDefs.length; i++) {
      const def = barrelDefs[i];
      const id = i;
      const x = def.x;
      const z = def.z;
      const y = Number.isFinite(def.y) ? def.y : 0;
      const collider = {
        minX: x - 0.38,
        maxX: x + 0.38,
        minY: y,
        maxY: y + 1.06,
        minZ: z - 0.38,
        maxZ: z + 0.38,
        surface: 'metal',
        kind: 'barrel',
        barrelId: id,
        disabled: false,
      };
      this.colliders.push(collider);

      const rec = {
        id,
        x,
        y,
        z,
        rotY: Number.isFinite(def.rotY) ? def.rotY : (i * 1.17) % (Math.PI * 2),
        maxHp: BARREL_MAX_HP,
        hp: BARREL_MAX_HP,
        ignited: false,
        fuse: 0,
        destroyed: false,
        respawnTimer: 0,
        attacker: null,
        wobble: 0,
        wobblePhase: Math.random() * Math.PI * 2,
        sparkAccum: 0,
        collider,
      };
      this.barrels.push(rec);
      this.byId.set(id, rec);
      this._syncVisual(rec);
    }

    this.barrelMesh.instanceMatrix.needsUpdate = true;
    if (this.barrelMesh.instanceColor) this.barrelMesh.instanceColor.needsUpdate = true;

    if (scene && typeof scene.add === 'function') {
      scene.add(this.barrelMesh);
    }
  }

  _syncVisual(b) {
    if (b.destroyed) {
      this.barrelMesh.setMatrixAt(b.id, _zeroMat);
      return;
    }
    const wob = b.wobble > 0.002 ? Math.sin(b.wobblePhase) * b.wobble * 0.095 : 0;
    const scaleBoost = b.ignited ? 1.0 + (0.025 + 0.02 * Math.sin(this.time * 34 + b.id)) : 1.0;
    _pos.set(b.x, b.y, b.z);
    _e.set(wob * 0.65, b.rotY, wob);
    _q.setFromEuler(_e);
    _scl.set(scaleBoost, scaleBoost, scaleBoost);
    _m.compose(_pos, _q, _scl);
    this.barrelMesh.setMatrixAt(b.id, _m);

    if (b.ignited) {
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 28 + b.id * 1.7);
      _col.setRGB(1.45 + pulse * 0.9, 0.88 + pulse * 0.48, 0.42 + pulse * 0.25);
    } else if (b.hp < b.maxHp) {
      const dmg = 1 - b.hp / b.maxHp;
      _col.setRGB(1.0 + dmg * 0.28, 1.0 - dmg * 0.2, 1.0 - dmg * 0.24);
    } else {
      _col.setRGB(1, 1, 1);
    }
    this.barrelMesh.setColorAt(b.id, _col);
  }

  damage(id, amount, attacker = null, hooks = null) {
    const b = this.byId.get(id);
    if (!b || b.destroyed) return { hit: false, ignited: false, exploded: false, hp: 0 };
    const dmg = Math.max(0, Number(amount) || 0);
    if (dmg <= 0) return { hit: false, ignited: b.ignited, exploded: false, hp: b.hp };

    b.hp = Math.max(0, b.hp - dmg);
    if (attacker) b.attacker = attacker;
    b.wobble = 1.0;

    if (b.hp <= 0) {
      this._detonate(b, hooks);
      return { hit: true, ignited: false, exploded: true, hp: 0 };
    }

    let justIgnited = false;
    if (b.hp <= BARREL_IGNITE_HP && !b.ignited) {
      b.ignited = true;
      b.fuse = BARREL_IGNITE_FUSE;
      b.sparkAccum = 0;
      justIgnited = true;
      if (hooks && hooks.audio && hooks.audio.playBarrelHiss) {
        _tmpPos.set(b.x, b.y + 0.85, b.z);
        hooks.audio.playBarrelHiss(_tmpPos, hooks.listener);
      }
    }

    this._syncVisual(b);
    this.barrelMesh.instanceMatrix.needsUpdate = true;
    if (this.barrelMesh.instanceColor) this.barrelMesh.instanceColor.needsUpdate = true;

    return { hit: true, ignited: b.ignited, justIgnited, exploded: false, hp: b.hp };
  }

  triggerInRadius(center, radius, attacker = null, staggerDelay = 0.18, hooks = null) {
    if (!center) return 0;
    const r = Math.max(0, Number(radius) || 0);
    const rSq = r * r;
    let triggered = 0;
    let dirty = false;

    for (let i = 0; i < this.barrels.length; i++) {
      const b = this.barrels[i];
      if (b.destroyed) continue;
      const dx = b.x - center.x;
      const dy = b.y + 0.5 - center.y;
      const dz = b.z - center.z;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq > rSq || distSq < 0.0001) continue;

      const distFactor = Math.sqrt(distSq) / Math.max(0.1, r);
      const delay = Math.max(0.06, staggerDelay * (0.7 + distFactor * 0.65));
      const wasIgnited = b.ignited;
      b.ignited = true;
      if (attacker) b.attacker = attacker;
      b.fuse = wasIgnited ? Math.min(b.fuse, delay) : delay;
      b.wobble = 1.0;
      b.hp = Math.min(b.hp, BARREL_IGNITE_HP);
      this._syncVisual(b);
      dirty = true;
      triggered++;

      if (!wasIgnited && hooks && hooks.audio && hooks.audio.playBarrelHiss) {
        _tmpPos.set(b.x, b.y + 0.85, b.z);
        hooks.audio.playBarrelHiss(_tmpPos, hooks.listener);
      }
    }

    if (dirty) {
      this.barrelMesh.instanceMatrix.needsUpdate = true;
      if (this.barrelMesh.instanceColor) this.barrelMesh.instanceColor.needsUpdate = true;
    }
    return triggered;
  }

  _detonate(b, hooks = null) {
    if (b.destroyed) return;
    b.destroyed = true;
    b.ignited = false;
    b.fuse = 0;
    b.hp = 0;
    b.wobble = 0;
    b.respawnTimer = BARREL_RESPAWN_TIME;
    b.collider.disabled = true;
    this._syncVisual(b);
    this.barrelMesh.instanceMatrix.needsUpdate = true;
    if (this.barrelMesh.instanceColor) this.barrelMesh.instanceColor.needsUpdate = true;

    const killer = b.attacker;
    b.attacker = null;
    if (hooks && hooks.onExplode) hooks.onExplode(b, killer);
    if (hooks && hooks.onNavChange) hooks.onNavChange(b);
  }

  update(dt, hooks = null) {
    if (dt <= 0) return;
    this.time += dt;
    let matDirty = false;
    let colDirty = false;

    for (let i = 0; i < this.barrels.length; i++) {
      const b = this.barrels[i];
      if (b.destroyed) {
        b.respawnTimer -= dt;
        if (b.respawnTimer <= 0) {
          b.destroyed = false;
          b.ignited = false;
          b.fuse = 0;
          b.hp = b.maxHp;
          b.respawnTimer = 0;
          b.attacker = null;
          b.wobble = 0;
          b.collider.disabled = false;
          this._syncVisual(b);
          matDirty = true;
          colDirty = true;
          if (hooks && hooks.onNavChange) hooks.onNavChange(b);
        }
        continue;
      }

      if (b.wobble > 0) {
        b.wobble = Math.max(0, b.wobble - dt * 2.6);
        b.wobblePhase += dt * 36;
        matDirty = true;
      }

      if (b.ignited) {
        b.wobble = Math.max(b.wobble, 0.55);
        b.wobblePhase += dt * 42;
        b.fuse -= dt;
        b.sparkAccum -= dt;
        if (b.sparkAccum <= 0 && hooks && hooks.effects && hooks.effects.sparks) {
          b.sparkAccum = 0.04;
          for (let s = 0; s < 3; s++) {
            const ang = Math.random() * Math.PI * 2;
            const rSpd = 0.35 + Math.random() * 1.4;
            hooks.effects.sparks.spawn(
              b.x + (Math.random() - 0.5) * 0.25,
              b.y + 1.05,
              b.z + (Math.random() - 0.5) * 0.25,
              Math.cos(ang) * rSpd,
              3.2 + Math.random() * 3.8,
              Math.sin(ang) * rSpd,
              0.24 + Math.random() * 0.16,
              3.0,
              1.35 + Math.random() * 0.8,
              0.3,
              9.5,
              1.1
            );
          }
        }
        if (b.fuse <= 0) {
          this._detonate(b, hooks);
          continue;
        }
        this._syncVisual(b);
        matDirty = true;
        colDirty = true;
      } else if (b.wobble > 0.002 || b.wobble === 0) {
        if (matDirty) this._syncVisual(b);
      }
    }

    if (matDirty) this.barrelMesh.instanceMatrix.needsUpdate = true;
    if (colDirty && this.barrelMesh.instanceColor) this.barrelMesh.instanceColor.needsUpdate = true;
  }

  resetMatch() {
    for (let i = 0; i < this.barrels.length; i++) {
      const b = this.barrels[i];
      b.hp = b.maxHp;
      b.ignited = false;
      b.fuse = 0;
      b.destroyed = false;
      b.respawnTimer = 0;
      b.attacker = null;
      b.wobble = 0;
      b.sparkAccum = 0;
      b.collider.disabled = false;
      this._syncVisual(b);
    }
    this.barrelMesh.instanceMatrix.needsUpdate = true;
    if (this.barrelMesh.instanceColor) this.barrelMesh.instanceColor.needsUpdate = true;
  }

  getRadarItems() {
    const out = [];
    for (let i = 0; i < this.barrels.length; i++) {
      const b = this.barrels[i];
      if (b.destroyed) continue;
      out.push({ x: b.x, z: b.z, ignited: b.ignited });
    }
    return out;
  }

  getState() {
    let intact = 0;
    let ignited = 0;
    let destroyed = 0;
    const barrels = this.barrels.map((b) => {
      if (b.destroyed) destroyed++;
      else {
        intact++;
        if (b.ignited) ignited++;
      }
      return {
        id: b.id,
        x: +b.x.toFixed(2),
        y: +b.y.toFixed(2),
        z: +b.z.toFixed(2),
        hp: +b.hp.toFixed(1),
        ignited: b.ignited,
        fuse: +Math.max(0, b.fuse).toFixed(3),
        destroyed: b.destroyed,
        respawnTimer: +Math.max(0, b.respawnTimer).toFixed(2),
      };
    });
    return { total: this.barrels.length, intact, ignited, destroyed, barrels };
  }
}
