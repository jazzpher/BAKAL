import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { isCircleFree } from './physics.js';

/* ---------------------------------------------------------------------------
   Conquest 3-Flag Objectives System for BAKAL.
   Renders poles, sliding team banners, and ground capture rings via 3 tiny
   InstancedMeshes (count 3 each) that stay hidden in FFA (+0 FFA draw calls,
   +3 draw calls in Conquest).
   --------------------------------------------------------------------------- */

export const CONQUEST_START_TICKETS = 150;
export const OBJECTIVE_RADIUS = 5.0;
const OBJECTIVE_HEIGHT_TOL = 3.5;
const CAPTURE_BASE_RATE = 0.15;
const TICK_INTERVAL = 0.55;
const KILL_TICKET_COST = 2;

const COLOR_NEUTRAL = 0xd8c59e;
const COLOR_BLUE = 0x3eb8ff;
const COLOR_RED = 0xff4236;
const COLOR_CONTESTED = 0xffb347;

const SECTOR_SLOTS = [
  {
    id: 'A',
    name: 'NORTH FOUNDRY',
    primary: [0.0, -19.5],
    fallbacks: [[0.0, -18.5], [-1.8, -19.5], [1.8, -20.0]],
  },
  {
    id: 'B',
    name: 'FURNACE CORE',
    primary: [5.4, -1.6],
    fallbacks: [[5.8, -2.0], [0.0, 5.4], [-4.2, 4.6]],
  },
  {
    id: 'C',
    name: 'SOUTH DEPOT',
    primary: [0.0, 20.8],
    fallbacks: [[0.0, 19.6], [1.2, 20.5], [-1.5, 20.2]],
  },
];

function prepColoredPart(geo, colorHex) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  if (!g.attributes.normal) g.computeVertexNormals();
  const count = g.attributes.position.count;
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

function buildPoleGeometry() {
  const parts = [];
  // Hexagonal bolted pedestal base
  const ped = new THREE.CylinderGeometry(0.46, 0.56, 0.24, 6);
  ped.translate(0, 0.12, 0);
  parts.push(prepColoredPart(ped, 0x2d333b));

  const collar = new THREE.CylinderGeometry(0.16, 0.24, 0.26, 8);
  collar.translate(0, 0.34, 0);
  parts.push(prepColoredPart(collar, 0x4b5563));

  // Main 5.2m steel mast
  const mast = new THREE.CylinderGeometry(0.055, 0.085, 5.2, 10);
  mast.translate(0, 2.6, 0);
  parts.push(prepColoredPart(mast, 0x9aa4b0));

  // Top finial ring & glowing cap
  const finial = new THREE.SphereGeometry(0.13, 10, 8);
  finial.translate(0, 5.26, 0);
  parts.push(prepColoredPart(finial, 0xf2c96b));

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function buildFlagGeometry() {
  // Tapered 1.35m x 0.72m tactical banner extending along +X from mast
  const shape = new THREE.Shape();
  shape.moveTo(0.06, -0.36);
  shape.lineTo(1.38, -0.22);
  shape.lineTo(1.16, 0.0);
  shape.lineTo(1.38, 0.22);
  shape.lineTo(0.06, 0.36);
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function parseParticipant(c) {
  if (!c) return null;
  if (c.kind === 'player') {
    if (!c.alive) return null;
    return { x: c.x, y: c.y, z: c.z, team: c.team || null, isPlayer: true };
  }
  const b = c.bot || c;
  if (!b || !b.alive || !b.pos) return null;
  const team = c.team || b.team || (b.combatant && b.combatant.team) || null;
  return { x: b.pos.x, y: b.pos.y, z: b.pos.z, team, isPlayer: false };
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _pos = new THREE.Vector3();
const _scl = new THREE.Vector3(1, 1, 1);
const _col = new THREE.Color();
const _proj = new THREE.Vector3();
const _camPos = new THREE.Vector3();

export class ObjectiveManager {
  constructor(scene, colliders, tagsEl = null) {
    this.scene = scene;
    this.colliders = colliders;
    this.tagsEl = tagsEl;
    this.enabled = false;
    this.blueTickets = CONQUEST_START_TICKETS;
    this.redTickets = CONQUEST_START_TICKETS;
    this.activeCapture = null;
    this._tickAccum = 0;

    // Resolve clear sector positions
    this.flags = SECTOR_SLOTS.map((slot, i) => {
      let chosen = slot.primary;
      const candidates = [slot.primary, ...slot.fallbacks];
      for (const [cx, cz] of candidates) {
        if (isCircleFree(cx, cz, 0.45, colliders, 29.0)) {
          chosen = [cx, cz];
          break;
        }
      }
      return {
        index: i,
        id: slot.id,
        name: slot.name,
        x: chosen[0],
        y: 0,
        z: chosen[1],
        owner: null, // null | 'blue' | 'red'
        progress: 0, // -1 (red) .. 0 (neutral) .. +1 (blue)
        contested: false,
        blueCount: 0,
        redCount: 0,
        playerInside: false,
        tagEl: null,
        tagDistEl: null,
        lastTagTx: '',
      };
    });

    const poleGeo = buildPoleGeometry();
    const poleMat = new THREE.MeshLambertMaterial({
      vertexColors: true,
      color: 0xffffff,
      name: 'obj-pole-mat',
    });
    this.poleMesh = new THREE.InstancedMesh(poleGeo, poleMat, 3);
    this.poleMesh.castShadow = false;
    this.poleMesh.receiveShadow = true;
    this.poleMesh.frustumCulled = false;
    this.poleMesh.visible = false;
    this.poleMesh.name = 'conquest-poles';

    const flagGeo = buildFlagGeometry();
    const flagMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      name: 'obj-flag-mat',
    });
    this.flagMesh = new THREE.InstancedMesh(flagGeo, flagMat, 3);
    this.flagMesh.castShadow = false;
    this.flagMesh.receiveShadow = false;
    this.flagMesh.frustumCulled = false;
    this.flagMesh.visible = false;
    this.flagMesh.name = 'conquest-flags';

    const ringGeo = new THREE.RingGeometry(OBJECTIVE_RADIUS - 0.16, OBJECTIVE_RADIUS, 40);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.44,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      name: 'obj-ring-mat',
    });
    this.ringMesh = new THREE.InstancedMesh(ringGeo, ringMat, 3);
    this.ringMesh.castShadow = false;
    this.ringMesh.receiveShadow = false;
    this.ringMesh.frustumCulled = false;
    this.ringMesh.renderOrder = 2;
    this.ringMesh.visible = false;
    this.ringMesh.name = 'conquest-rings';

    for (let i = 0; i < this.flags.length; i++) {
      const f = this.flags[i];
      _pos.set(f.x, f.y, f.z);
      _q.identity();
      _scl.set(1, 1, 1);
      _m.compose(_pos, _q, _scl);
      this.poleMesh.setMatrixAt(i, _m);

      _pos.set(f.x, 0.04, f.z);
      _m.compose(_pos, _q, _scl);
      this.ringMesh.setMatrixAt(i, _m);
      this.ringMesh.setColorAt(i, _col.setHex(COLOR_NEUTRAL));

      this.flagMesh.setColorAt(i, _col.setHex(COLOR_NEUTRAL));
    }
    this.poleMesh.instanceMatrix.needsUpdate = true;
    this.ringMesh.instanceMatrix.needsUpdate = true;
    if (this.ringMesh.instanceColor) this.ringMesh.instanceColor.needsUpdate = true;
    if (this.flagMesh.instanceColor) this.flagMesh.instanceColor.needsUpdate = true;

    if (scene && typeof scene.add === 'function') {
      scene.add(this.poleMesh, this.flagMesh, this.ringMesh);
    }

    // Create 3 floating in-world DOM sector badges
    if (typeof document !== 'undefined' && this.tagsEl) {
      for (const f of this.flags) {
        const el = document.createElement('div');
        el.className = 'obj-tag';
        el.dataset.sector = f.id;
        el.innerHTML = `<div class="obj-diamond"><span>${f.id}</span></div><div class="obj-dist">--m</div>`;
        this.tagsEl.appendChild(el);
        f.tagEl = el;
        f.tagDistEl = el.querySelector('.obj-dist');
      }
    }

    this._syncVisuals(0);
    this.setEnabled(false);
  }

  _ownerColor(owner) {
    if (owner === 'blue') return COLOR_BLUE;
    if (owner === 'red') return COLOR_RED;
    return COLOR_NEUTRAL;
  }

  _syncVisuals(time) {
    for (let i = 0; i < this.flags.length; i++) {
      const f = this.flags[i];
      // Slide banner height [1.15m .. 4.65m] by capture magnitude
      const bannerY = 1.15 + Math.abs(f.progress) * 3.5;
      const sway = Math.sin(time * 2.8 + i * 1.9) * 0.14;
      const flutter = Math.sin(time * 6.5 + i * 2.3) * 0.04;
      _pos.set(f.x, bannerY, f.z);
      _e.set(flutter, sway + 0.35, 0);
      _q.setFromEuler(_e);
      _scl.set(1, 1, 1);
      _m.compose(_pos, _q, _scl);
      this.flagMesh.setMatrixAt(i, _m);

      let colHex = this._ownerColor(f.owner);
      if (!f.owner && Math.abs(f.progress) > 0.05) {
        colHex = f.progress > 0 ? COLOR_BLUE : COLOR_RED;
      }
      if (f.contested) {
        const pulse = 0.5 + 0.5 * Math.sin(time * 12);
        _col.setHex(pulse > 0.5 ? COLOR_CONTESTED : 0xffffff);
      } else {
        _col.setHex(colHex);
      }
      this.flagMesh.setColorAt(i, _col);

      // Ring pulse scales gently when contested or actively capturing
      const ringActive = f.contested || f.blueCount !== f.redCount;
      const ringCol = f.contested
        ? COLOR_CONTESTED
        : f.owner === 'blue'
          ? COLOR_BLUE
          : f.owner === 'red'
            ? COLOR_RED
            : f.progress > 0.05
              ? COLOR_BLUE
              : f.progress < -0.05
                ? COLOR_RED
                : COLOR_NEUTRAL;
      _col.setHex(ringCol);
      if (ringActive) {
        const p = 0.72 + 0.55 * (0.5 + 0.5 * Math.sin(time * 8 + i));
        _col.multiplyScalar(p);
      }
      this.ringMesh.setColorAt(i, _col);
    }
    this.flagMesh.instanceMatrix.needsUpdate = true;
    if (this.flagMesh.instanceColor) this.flagMesh.instanceColor.needsUpdate = true;
    if (this.ringMesh.instanceColor) this.ringMesh.instanceColor.needsUpdate = true;
  }

  setEnabled(on) {
    this.enabled = !!on;
    this.poleMesh.visible = this.enabled;
    this.flagMesh.visible = this.enabled;
    this.ringMesh.visible = this.enabled;
    if (!this.enabled) {
      this.activeCapture = null;
      for (const f of this.flags) {
        if (f.tagEl) f.tagEl.classList.remove('is-visible');
      }
    }
  }

  resetMatch(enabled = false) {
    this.blueTickets = CONQUEST_START_TICKETS;
    this.redTickets = CONQUEST_START_TICKETS;
    this.activeCapture = null;
    this._tickAccum = 0;

    // Neutral start for B; slight home advantage feel keeps opening fast
    for (const f of this.flags) {
      f.owner = null;
      f.progress = 0;
      f.contested = false;
      f.blueCount = 0;
      f.redCount = 0;
      f.playerInside = false;
      f.lastTagTx = '';
      if (f.tagEl) {
        f.tagEl.classList.remove('is-visible', 'is-blue', 'is-red', 'is-contested');
      }
    }
    this.setEnabled(enabled);
    if (this.enabled) this._syncVisuals(0);
  }

  onKill(victimTeam) {
    if (!this.enabled) return;
    if (victimTeam === 'blue') {
      this.blueTickets = Math.max(0, this.blueTickets - KILL_TICKET_COST);
    } else if (victimTeam === 'red') {
      this.redTickets = Math.max(0, this.redTickets - KILL_TICKET_COST);
    }
  }

  getWinner() {
    if (!this.enabled) return null;
    if (this.redTickets <= 0) return 'blue';
    if (this.blueTickets <= 0) return 'red';
    return null;
  }

  update(dt, time, combatants = [], camera = null, hooks = null) {
    if (!this.enabled) return;
    const radSq = OBJECTIVE_RADIUS * OBJECTIVE_RADIUS;

    let blueHeld = 0;
    let redHeld = 0;
    let playerCap = null;
    let tickingPlayerCap = false;

    for (const f of this.flags) {
      let blueCount = 0;
      let redCount = 0;
      let playerIn = false;

      for (let i = 0; i < combatants.length; i++) {
        const p = parseParticipant(combatants[i]);
        if (!p || !p.team) continue;
        if (Math.abs(p.y - f.y) > OBJECTIVE_HEIGHT_TOL) continue;
        const dx = p.x - f.x;
        const dz = p.z - f.z;
        if (dx * dx + dz * dz <= radSq) {
          if (p.team === 'blue') blueCount++;
          else if (p.team === 'red') redCount++;
          if (p.isPlayer) playerIn = true;
        }
      }

      f.blueCount = blueCount;
      f.redCount = redCount;
      f.playerInside = playerIn;
      f.contested = blueCount > 0 && blueCount === redCount;

      if (!f.contested && blueCount !== redCount) {
        const prevOwner = f.owner;
        const prevProg = f.progress;
        const sign = blueCount > redCount ? 1 : -1;
        const diff = Math.abs(blueCount - redCount);
        const rate = CAPTURE_BASE_RATE * Math.min(2.4, 1 + (diff - 1) * 0.55);
        f.progress = Math.max(-1, Math.min(1, f.progress + sign * rate * dt));

        // Enemy -> Neutralized transition
        if (prevOwner === 'red' && f.progress >= 0) {
          f.owner = null;
          if (hooks && hooks.onNeutralized) hooks.onNeutralized(f, 'blue', f.playerInside);
        } else if (prevOwner === 'blue' && f.progress <= 0) {
          f.owner = null;
          if (hooks && hooks.onNeutralized) hooks.onNeutralized(f, 'red', f.playerInside);
        }

        // Neutral -> Captured transition
        if (f.progress >= 1 && prevOwner !== 'blue') {
          f.owner = 'blue';
          if (hooks && hooks.onCaptured) hooks.onCaptured(f, 'blue', f.playerInside);
        } else if (f.progress <= -1 && prevOwner !== 'red') {
          f.owner = 'red';
          if (hooks && hooks.onCaptured) hooks.onCaptured(f, 'red', f.playerInside);
        }

        if (playerIn && Math.abs(f.progress - prevProg) > 1e-4) {
          tickingPlayerCap = true;
        }
      }

      if (f.owner === 'blue') blueHeld++;
      else if (f.owner === 'red') redHeld++;

      if (playerIn) {
        playerCap = {
          id: f.id,
          name: f.name,
          owner: f.owner,
          progress: +f.progress.toFixed(3),
          contested: f.contested,
          blueCount,
          redCount,
        };
      }
    }

    this.activeCapture = playerCap;

    if (tickingPlayerCap && hooks && hooks.onCaptureTick) {
      this._tickAccum -= dt;
      if (this._tickAccum <= 0) {
        this._tickAccum = TICK_INTERVAL;
        hooks.onCaptureTick(playerCap ? Math.abs(playerCap.progress) : 0.5);
      }
    } else {
      this._tickAccum = Math.min(this._tickAccum, 0.15);
    }

    // Majority ticket bleed
    if (blueHeld >= 3) {
      this.redTickets = Math.max(0, this.redTickets - 2.5 * dt);
    } else if (blueHeld === 2) {
      this.redTickets = Math.max(0, this.redTickets - 1.0 * dt);
    }
    if (redHeld >= 3) {
      this.blueTickets = Math.max(0, this.blueTickets - 2.5 * dt);
    } else if (redHeld === 2) {
      this.blueTickets = Math.max(0, this.blueTickets - 1.0 * dt);
    }

    this._syncVisuals(time);
    this._updateTags(camera);
  }

  _updateTags(camera) {
    if (!camera || typeof window === 'undefined') return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.getWorldPosition(_camPos);

    for (const f of this.flags) {
      const el = f.tagEl;
      if (!el) continue;
      _proj.set(f.x, f.y + 5.65, f.z);
      const dist = Math.round(_camPos.distanceTo(_proj));
      _proj.project(camera);
      if (_proj.z < -1 || _proj.z > 1 || Math.abs(_proj.x) > 1.06 || Math.abs(_proj.y) > 1.06) {
        el.classList.remove('is-visible');
        continue;
      }
      const px = (_proj.x * 0.5 + 0.5) * w;
      const py = (-_proj.y * 0.5 + 0.5) * h;
      const tx = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -100%)`;
      if (f.lastTagTx !== tx) {
        f.lastTagTx = tx;
        el.style.transform = tx;
      }
      if (f.tagDistEl) f.tagDistEl.textContent = `${dist}m`;
      el.classList.add('is-visible');
      el.classList.toggle('is-blue', f.owner === 'blue');
      el.classList.toggle('is-red', f.owner === 'red');
      el.classList.toggle('is-contested', f.contested);
    }
  }

  getRadarObjectives() {
    if (!this.enabled) return [];
    return this.flags.map((f) => ({
      id: f.id,
      x: f.x,
      z: f.z,
      owner: f.owner,
      progress: f.progress,
      contested: f.contested,
      radius: OBJECTIVE_RADIUS,
    }));
  }

  getState() {
    return {
      enabled: this.enabled,
      blueTickets: +this.blueTickets.toFixed(1),
      redTickets: +this.redTickets.toFixed(1),
      startTickets: CONQUEST_START_TICKETS,
      activeCapture: this.activeCapture,
      flags: this.flags.map((f) => ({
        id: f.id,
        name: f.name,
        x: f.x,
        z: f.z,
        owner: f.owner,
        progress: +f.progress.toFixed(3),
        contested: f.contested,
        blueCount: f.blueCount,
        redCount: f.redCount,
        playerInside: f.playerInside,
      })),
    };
  }
}
