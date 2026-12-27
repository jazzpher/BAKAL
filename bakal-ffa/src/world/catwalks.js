import * as THREE from 'three';
import { addCollider, cylinderBetween } from './common.js';

/* ---------------------------------------------------------------------------
   Industrial steel catwalks, balcony overlook spurs, and sloped access ramps.
   Uses ONLY existing ctx.mats (column, steelDark, steelBright, barrierCap,
   hazardStripe) so mergeRigidMeshes + mergeTintedRigidMeshes collapses every
   static beam, plate, cleat, pillar, X-brace, and handrail with +0 draw calls.
   --------------------------------------------------------------------------- */

const DECK_TOP = 2.66;
const DECK_THICK = 0.22;
const DECK_MIN_Y = DECK_TOP - DECK_THICK; // 2.44 m clearance underneath
const RAIL_H = 0.90;
const RAIL_TOP = DECK_TOP + RAIL_H; // 3.56 m
const COL_SIZE = 0.26;

function addBox(parent, w, h, d, x, y, z, mat, cast = true, receive = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  // Match existing arena material shadow flags so mergeRigidMeshes collapses
  // every catwalk part into existing material buckets (+0 extra draw calls).
  if (mat && mat.color) {
    const hex = mat.color.getHex();
    if (hex === 0x2a3038 || hex === 0x6e7680) {
      cast = false;
      receive = false;
    } else if (hex === 0xd3a036 || hex === 0x3b424c) {
      cast = true;
      receive = true;
    }
  }
  m.castShadow = cast;
  m.receiveShadow = receive;
  parent.add(m);
  return m;
}

/** Grounded H-beam steel support column from y=0 to topY. */
function addColumn(parent, colliders, x, z, topY, mats) {
  const h = topY;
  // Center web + thick flange caps
  addBox(parent, COL_SIZE, h, COL_SIZE, x, h / 2, z, mats.column, true, true);
  // Base plate with subtle bolted look
  addBox(parent, COL_SIZE + 0.14, 0.06, COL_SIZE + 0.14, x, 0.03, z, mats.steelDark, false, false);
  // Top gusset collar
  addBox(parent, COL_SIZE + 0.10, 0.09, COL_SIZE + 0.10, x, topY - 0.045, z, mats.steelDark, false, false);
  const half = COL_SIZE * 0.5 + 0.02;
  addCollider(colliders, x - half, x + half, 0, topY, z - half, z + half, 'metal', 'pillar');
}

/** Diagonal tubular steel X-bracing between two vertical column positions. */
function addXBrace(parent, x1, z1, x2, z2, yBot, yTop, mat) {
  const b1 = cylinderBetween([x1, yBot, z1], [x2, yTop, z2], 0.036, mat, 6, false);
  const b2 = cylinderBetween([x2, yBot, z2], [x1, yTop, z1], 0.036, mat, 6, false);
  b1.receiveShadow = false;
  b2.receiveShadow = false;
  parent.add(b1, b2);
}

/** Horizontal ribbed steel deck slab with underside I-beam stringers, joists & hazard trim. */
function addDeck(parent, colliders, minX, maxX, minZ, maxZ, mats, trimEdges = {}) {
  const w = maxX - minX;
  const d = maxZ - minZ;
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;

  // Main deck plate
  addBox(parent, w, 0.08, d, cx, DECK_TOP - 0.04, cz, mats.column, true, true);

  // Subtle ribbed checker-plate strips running lengthwise
  const longX = w >= d;
  const ribCount = Math.max(2, Math.floor((longX ? d : w) / 0.52));
  for (let i = 0; i < ribCount; i++) {
    const t = ribCount === 1 ? 0 : i / (ribCount - 1) - 0.5;
    if (longX) {
      addBox(parent, w - 0.12, 0.018, 0.06, cx, DECK_TOP + 0.005, cz + t * (d - 0.36), mats.steelBright, false, false);
    } else {
      addBox(parent, 0.06, 0.018, d - 0.12, cx + t * (w - 0.36), DECK_TOP + 0.005, cz, mats.steelBright, false, false);
    }
  }

  // Deep steel perimeter stringer beams underneath (DECK_MIN_Y..DECK_TOP-0.08)
  const beamH = DECK_THICK - 0.08;
  const beamY = DECK_MIN_Y + beamH * 0.5;
  const beamT = 0.14;
  addBox(parent, w, beamH, beamT, cx, beamY, minZ + beamT * 0.5, mats.steelDark, false, false);
  addBox(parent, w, beamH, beamT, cx, beamY, maxZ - beamT * 0.5, mats.steelDark, false, false);
  addBox(parent, beamT, beamH, d, minX + beamT * 0.5, beamY, cz, mats.steelDark, false, false);
  addBox(parent, beamT, beamH, d, maxX - beamT * 0.5, beamY, cz, mats.steelDark, false, false);

  // Cross floor joists every ~1.8m
  const span = longX ? w : d;
  const joistCount = Math.max(1, Math.floor(span / 1.85));
  for (let i = 1; i < joistCount; i++) {
    const p = (longX ? minX : minZ) + (i / joistCount) * span;
    if (longX) addBox(parent, 0.10, beamH * 0.85, d - 0.16, p, beamY, cz, mats.steelDark, false, false);
    else addBox(parent, w - 0.16, beamH * 0.85, 0.10, cx, beamY, p, mats.steelDark, false, false);
  }

  // Yellow safety edge trim strips on exposed drop-off edges
  const trimW = 0.11;
  if (trimEdges.minX) addBox(parent, trimW, 0.055, d, minX + trimW * 0.5, DECK_TOP - 0.015, cz, mats.barrierCap, true, true);
  if (trimEdges.maxX) addBox(parent, trimW, 0.055, d, maxX - trimW * 0.5, DECK_TOP - 0.015, cz, mats.barrierCap, true, true);
  if (trimEdges.minZ) addBox(parent, w, 0.055, trimW, cx, DECK_TOP - 0.015, minZ + trimW * 0.5, mats.barrierCap, true, true);
  if (trimEdges.maxZ) addBox(parent, w, 0.055, trimW, cx, DECK_TOP - 0.015, maxZ - trimW * 0.5, mats.barrierCap, true, true);

  addCollider(colliders, minX, maxX, DECK_MIN_Y, DECK_TOP, minZ, maxZ, 'metal', 'catwalk');
}

/**
 * Waist-high industrial steel guardrail segment with posts, kick plate,
 * mid-rail, and yellow safety top cap. Registers a waist-high collider so
 * bullets can clear over the rail while preventing accidental walk-offs.
 */
function addRail(parent, colliders, x1, z1, x2, z2, mats) {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const len = Math.hypot(dx, dz);
  if (len < 0.25) return;
  const cx = (x1 + x2) * 0.5;
  const cz = (z1 + z2) * 0.5;
  const longX = Math.abs(dx) >= Math.abs(dz);
  const thick = 0.07;
  const w = longX ? len : thick;
  const d = longX ? thick : len;

  // Kick plate along deck edge
  addBox(parent, w, 0.14, d, cx, DECK_TOP + 0.07, cz, mats.steelDark, false, false);
  // Mid rail bar
  addBox(parent, w, 0.06, d, cx, DECK_TOP + 0.48, cz, mats.steelBright, false, false);
  // Top painted safety cap rail
  addBox(parent, longX ? len + 0.04 : 0.09, 0.075, longX ? 0.09 : len + 0.04, cx, RAIL_TOP - 0.037, cz, mats.barrierCap, true, true);

  // Vertical stanchion posts every ~1.45m
  const posts = Math.max(2, Math.round(len / 1.45) + 1);
  for (let i = 0; i < posts; i++) {
    const t = posts === 1 ? 0.5 : i / (posts - 1);
    const px = x1 + dx * t;
    const pz = z1 + dz * t;
    addBox(parent, 0.08, RAIL_H, 0.08, px, DECK_TOP + RAIL_H * 0.5, pz, mats.column, true, true);
  }

  const hx = longX ? len * 0.5 : 0.06;
  const hz = longX ? 0.06 : len * 0.5;
  addCollider(colliders, cx - hx, cx + hx, DECK_TOP, DECK_TOP + 0.88, cz - hz, cz + hz, 'metal', 'catwalk');
}

/**
 * Walkable sloped industrial ramp with transverse non-slip steel tread cleats,
 * inclined stringer beams, outer safety handrail, and ramp metadata collider.
 */
function addRamp(parent, colliders, minX, maxX, minZ, maxZ, axis, dir, y0, y1, mats, outerSide = 0) {
  const w = maxX - minX;
  const d = maxZ - minZ;
  const run = axis === 'x' ? w : d;
  const width = axis === 'x' ? d : w;
  const rise = y1 - y0;
  const slopeLen = Math.hypot(run, rise);
  const angle = Math.atan2(rise, run); // positive rise angle
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const cy = (y0 + y1) * 0.5;
  const thick = 0.16;

  // Group tilted around ramp center so deck, cleats, stringers & rails align identically
  const g = new THREE.Group();
  g.position.set(cx, cy, cz);
  if (axis === 'z') {
    // dir = 1 rises toward +Z -> front (+Z) goes UP -> rotate around X by -angle
    g.rotation.x = dir > 0 ? -angle : angle;
  } else {
    // dir = 1 rises toward +X -> (+X) goes UP -> rotate around Z by +angle
    g.rotation.z = dir > 0 ? angle : -angle;
  }

  if (axis === 'z') {
    // Deck slab whose top surface matches y0->y1 exactly
    addBox(g, width, thick, slopeLen, 0, -thick * 0.5, 0, mats.column, true, true);
    // Side stringer channels
    for (const sx of [-1, 1]) {
      addBox(g, 0.12, 0.24, slopeLen, sx * (width * 0.5 - 0.06), -0.09, 0, mats.steelDark, false, false);
      // Yellow non-slip edge trim
      addBox(g, 0.07, 0.032, slopeLen, sx * (width * 0.5 - 0.05), 0.012, 0, mats.barrierCap, true, true);
    }
    // Transverse non-slip steel tread cleats every 0.45m
    const cleatCount = Math.max(4, Math.floor(slopeLen / 0.45));
    for (let i = 0; i <= cleatCount; i++) {
      const lz = -slopeLen * 0.48 + (i / cleatCount) * slopeLen * 0.96;
      addBox(g, width - 0.22, 0.022, 0.065, 0, 0.011, lz, i % 4 === 0 ? mats.barrierCap : mats.steelBright, false, false);
    }
    // Inclined handrail on outer side (and optional low kick on inner side)
    if (outerSide !== 0) {
      const rx = outerSide * (width * 0.5 - 0.05);
      addBox(g, 0.065, 0.065, slopeLen, rx, RAIL_H, 0, mats.barrierCap, true, true);
      addBox(g, 0.048, 0.048, slopeLen, rx, RAIL_H * 0.52, 0, mats.steelBright, false, false);
      const postCount = 5;
      for (let i = 0; i < postCount; i++) {
        const lz = -slopeLen * 0.46 + (i / (postCount - 1)) * slopeLen * 0.92;
        addBox(g, 0.07, RAIL_H, 0.07, rx, RAIL_H * 0.5, lz, mats.column, true, true);
      }
    }
  } else {
    addBox(g, slopeLen, thick, width, 0, -thick * 0.5, 0, mats.column, true, true);
    for (const sz of [-1, 1]) {
      addBox(g, slopeLen, 0.24, 0.12, 0, -0.09, sz * (width * 0.5 - 0.06), mats.steelDark, false, false);
      addBox(g, slopeLen, 0.032, 0.07, 0, 0.012, sz * (width * 0.5 - 0.05), mats.barrierCap, true, true);
    }
    const cleatCount = Math.max(4, Math.floor(slopeLen / 0.45));
    for (let i = 0; i <= cleatCount; i++) {
      const lx = -slopeLen * 0.48 + (i / cleatCount) * slopeLen * 0.96;
      addBox(g, 0.065, 0.022, width - 0.22, lx, 0.011, 0, i % 4 === 0 ? mats.barrierCap : mats.steelBright, false, false);
    }
    if (outerSide !== 0) {
      const rz = outerSide * (width * 0.5 - 0.05);
      addBox(g, slopeLen, 0.065, 0.065, 0, RAIL_H, rz, mats.barrierCap, true, true);
      addBox(g, slopeLen, 0.048, 0.048, 0, RAIL_H * 0.52, rz, mats.steelBright, false, false);
      const postCount = 5;
      for (let i = 0; i < postCount; i++) {
        const lx = -slopeLen * 0.46 + (i / (postCount - 1)) * slopeLen * 0.92;
        addBox(g, 0.07, RAIL_H, 0.07, lx, RAIL_H * 0.5, rz, mats.column, true, true);
      }
    }
  }
  parent.add(g);

  // Mid-height ground support trestle legs under the tall half of each ramp
  const midFrac = 0.62;
  const legTopY = y0 + (y1 - y0) * midFrac - thick * 0.5;
  if (legTopY > 0.6) {
    if (axis === 'z') {
      const lz = dir > 0 ? minZ + run * midFrac : maxZ - run * midFrac;
      addBox(parent, 0.14, legTopY, 0.14, minX + 0.16, legTopY * 0.5, lz, mats.steelDark, false, false);
      addBox(parent, 0.14, legTopY, 0.14, maxX - 0.16, legTopY * 0.5, lz, mats.steelDark, false, false);
      addBox(parent, width - 0.32, 0.10, 0.10, cx, Math.max(0.45, legTopY * 0.45), lz, mats.steelDark, false, false);
    } else {
      const lx = dir > 0 ? minX + run * midFrac : maxX - run * midFrac;
      addBox(parent, 0.14, legTopY, 0.14, lx, legTopY * 0.5, minZ + 0.16, mats.steelDark, false, false);
      addBox(parent, 0.14, legTopY, 0.14, lx, legTopY * 0.5, maxZ - 0.16, mats.steelDark, false, false);
      addBox(parent, 0.10, 0.10, width - 0.32, lx, Math.max(0.45, legTopY * 0.45), cz, mats.steelDark, false, false);
    }
  }

  addCollider(colliders, minX, maxX, Math.min(y0, y1), Math.max(y0, y1), minZ, maxZ, 'metal', 'ramp', {
    ramp: { axis, dir, y0, y1 },
  });
}

export function createCatwalks(ctx) {
  const { scene, colliders, mats } = ctx;
  const root = new THREE.Group();
  root.name = 'catwalks';

  /* ----------------------------- 1. West Overlook Catwalk ----------------------------- */
  // Main deck x: -29.8..-26.8, z: -7.0..+9.0
  addDeck(root, colliders, -29.8, -26.8, -7.0, 9.0, mats, { maxX: true });
  // Balcony spur x: -26.8..-20.2, z: -2.2..+0.6 (open 2.44m clearance underneath)
  addDeck(root, colliders, -26.8, -20.2, -2.2, 0.6, mats, { maxX: true, minZ: true, maxZ: true });
  // Ramps
  addRamp(root, colliders, -29.5, -27.1, -13.6, -7.0, 'z', 1, 0, DECK_TOP, mats, -1);
  addRamp(root, colliders, -29.5, -27.1, 9.0, 15.6, 'z', -1, 0, DECK_TOP, mats, -1);

  // Grounded columns + X-bracing (outer edge + balcony tip)
  addColumn(root, colliders, -29.55, -6.8, DECK_MIN_Y, mats);
  addColumn(root, colliders, -29.55, -2.2, DECK_MIN_Y, mats);
  addColumn(root, colliders, -29.55, 0.6, DECK_MIN_Y, mats);
  addColumn(root, colliders, -29.55, 8.8, DECK_MIN_Y, mats);
  addColumn(root, colliders, -27.0, -6.8, DECK_MIN_Y, mats);
  addColumn(root, colliders, -27.0, 8.8, DECK_MIN_Y, mats);
  addColumn(root, colliders, -20.42, -1.98, DECK_MIN_Y, mats);
  addColumn(root, colliders, -20.42, 0.38, DECK_MIN_Y, mats);
  addXBrace(root, -29.55, -6.8, -27.0, -6.8, 0.25, DECK_MIN_Y - 0.1, mats.steelDark);
  addXBrace(root, -29.55, 8.8, -27.0, 8.8, 0.25, DECK_MIN_Y - 0.1, mats.steelDark);
  addXBrace(root, -20.42, -1.98, -20.42, 0.38, 0.25, DECK_MIN_Y - 0.1, mats.steelDark);

  // Guardrails with open firing embrasures & jump-off gaps
  addRail(root, colliders, -26.86, -6.8, -26.86, -3.5, mats);
  addRail(root, colliders, -26.86, 2.0, -26.86, 7.6, mats);
  addRail(root, colliders, -26.8, -2.14, -22.2, -2.14, mats);
  addRail(root, colliders, -26.8, 0.54, -22.2, 0.54, mats);
  // Short center lip at balcony tip leaves corners open for firing/vaulting
  addRail(root, colliders, -20.26, -1.4, -20.26, -0.2, mats);

  /* ----------------------------- 2. East Overlook Catwalk ----------------------------- */
  // Main deck x: +26.8..+29.8, z: -7.0..+6.5
  addDeck(root, colliders, 26.8, 29.8, -7.0, 6.5, mats, { minX: true });
  // Balcony spur x: +20.2..+26.8, z: +3.2..+5.8 (open 2.44m clearance underneath)
  addDeck(root, colliders, 20.2, 26.8, 3.2, 5.8, mats, { minX: true, minZ: true, maxZ: true });
  // Ramps
  addRamp(root, colliders, 27.1, 29.5, -13.6, -7.0, 'z', 1, 0, DECK_TOP, mats, 1);
  addRamp(root, colliders, 27.1, 29.5, 6.5, 13.1, 'z', -1, 0, DECK_TOP, mats, 1);

  // Grounded columns + X-bracing
  addColumn(root, colliders, 29.55, -6.8, DECK_MIN_Y, mats);
  addColumn(root, colliders, 29.55, 3.2, DECK_MIN_Y, mats);
  addColumn(root, colliders, 29.55, 6.3, DECK_MIN_Y, mats);
  addColumn(root, colliders, 27.0, -6.8, DECK_MIN_Y, mats);
  addColumn(root, colliders, 27.0, 6.3, DECK_MIN_Y, mats);
  addColumn(root, colliders, 20.42, 3.42, DECK_MIN_Y, mats);
  addColumn(root, colliders, 20.42, 5.58, DECK_MIN_Y, mats);
  addXBrace(root, 27.0, -6.8, 29.55, -6.8, 0.25, DECK_MIN_Y - 0.1, mats.steelDark);
  addXBrace(root, 27.0, 6.3, 29.55, 6.3, 0.25, DECK_MIN_Y - 0.1, mats.steelDark);
  addXBrace(root, 20.42, 3.42, 20.42, 5.58, 0.25, DECK_MIN_Y - 0.1, mats.steelDark);

  // Guardrails with open firing embrasures
  addRail(root, colliders, 26.86, -6.8, 26.86, -3.0, mats);
  addRail(root, colliders, 26.86, -1.2, 26.86, 2.0, mats);
  addRail(root, colliders, 22.2, 3.26, 26.8, 3.26, mats);
  addRail(root, colliders, 22.2, 5.74, 26.8, 5.74, mats);
  addRail(root, colliders, 20.26, 3.9, 20.26, 5.1, mats);

  /* ----------------------------- 3. North Foundry Overlook ----------------------------- */
  // Main deck x: -10.5..+10.5, z: -29.8..-27.2 (under BAKAL WORKS facade)
  addDeck(root, colliders, -10.5, 10.5, -29.8, -27.2, mats, { maxZ: true });
  // Ramps
  addRamp(root, colliders, -16.5, -10.5, -29.6, -27.4, 'x', 1, 0, DECK_TOP, mats, -1);
  addRamp(root, colliders, 10.5, 16.5, -29.6, -27.4, 'x', -1, 0, DECK_TOP, mats, -1);

  // Grounded columns + rear wall bracing
  for (const cx of [-10.25, -5.0, 5.0, 10.25]) {
    addColumn(root, colliders, cx, -29.55, DECK_MIN_Y, mats);
    addColumn(root, colliders, cx, -27.45, DECK_MIN_Y, mats);
  }
  addXBrace(root, -10.25, -29.55, -10.25, -27.45, 0.25, DECK_MIN_Y - 0.1, mats.steelDark);
  addXBrace(root, 10.25, -29.55, 10.25, -27.45, 0.25, DECK_MIN_Y - 0.1, mats.steelDark);

  // Guardrails overlooking the central furnace yard (open center gap & jump-offs)
  addRail(root, colliders, -10.3, -27.26, -5.8, -27.26, mats);
  addRail(root, colliders, -3.4, -27.26, -1.5, -27.26, mats);
  addRail(root, colliders, 1.5, -27.26, 3.4, -27.26, mats);
  addRail(root, colliders, 5.8, -27.26, 10.3, -27.26, mats);

  scene.add(root);
  return { group: root, deckTop: DECK_TOP };
}
