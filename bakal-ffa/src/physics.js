import * as THREE from 'three';

export const ARENA_HALF = 30.4;
export const PLAYER_RADIUS = 0.38;
export const BOT_RADIUS = 0.4;

/**
 * Ray against an axis-aligned box. Returns entry distance and face normal,
 * or null when there is no hit within maxDist.
 */
export function rayAABB(ox, oy, oz, dx, dy, dz, b, maxDist = Infinity) {
  let tmin = 0;
  let tmax = maxDist;
  let hitAxis = -1;
  let hitSign = 0;

  // X slab
  if (Math.abs(dx) < 1e-9) {
    if (ox < b.minX || ox > b.maxX) return null;
  } else {
    const inv = 1 / dx;
    let t1 = (b.minX - ox) * inv;
    let t2 = (b.maxX - ox) * inv;
    let sign = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      sign = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      hitAxis = 0;
      hitSign = sign;
    }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  // Y slab
  if (Math.abs(dy) < 1e-9) {
    if (oy < b.minY || oy > b.maxY) return null;
  } else {
    const inv = 1 / dy;
    let t1 = (b.minY - oy) * inv;
    let t2 = (b.maxY - oy) * inv;
    let sign = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      sign = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      hitAxis = 1;
      hitSign = sign;
    }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  // Z slab
  if (Math.abs(dz) < 1e-9) {
    if (oz < b.minZ || oz > b.maxZ) return null;
  } else {
    const inv = 1 / dz;
    let t1 = (b.minZ - oz) * inv;
    let t2 = (b.maxZ - oz) * inv;
    let sign = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      sign = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      hitAxis = 2;
      hitSign = sign;
    }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  if (hitAxis === -1 || tmin > maxDist) return null;
  const nx = hitAxis === 0 ? hitSign : 0;
  const ny = hitAxis === 1 ? hitSign : 0;
  const nz = hitAxis === 2 ? hitSign : 0;
  return { distance: tmin, nx, ny, nz };
}

/**
 * Full hitscan world test including the floor. Direction must be normalized.
 * Returns a fresh hit record with point and normal vectors.
 */
export function raycastWorld(origin, dir, colliders, maxDist = 140) {
  let bestDist = maxDist;
  let bestNx = 0;
  let bestNy = 1;
  let bestNz = 0;
  let bestSurface = 'concrete';
  let bestCollider = null;
  let bestKind = 'world';

  // Floor plane y = 0
  if (dir.y < -1e-6) {
    const t = -origin.y / dir.y;
    if (t >= 0 && t < bestDist) {
      bestDist = t;
      bestNx = 0;
      bestNy = 1;
      bestNz = 0;
      bestSurface = 'concrete';
      bestCollider = null;
      bestKind = 'floor';
    }
  }

  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (c.bulletIgnore) continue;
    // Cheap reject: if ray origin is far outside slab on all axes, skip? rayAABB is cheap enough.
    const hit = rayAABB(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, c, bestDist);
    if (hit && hit.distance < bestDist) {
      bestDist = hit.distance;
      bestNx = hit.nx;
      bestNy = hit.ny;
      bestNz = hit.nz;
      bestSurface = c.surface || 'metal';
      bestCollider = c;
      bestKind = c.kind || 'prop';
    }
  }

  return {
    distance: bestDist,
    hit: bestDist < maxDist - 1e-5,
    point: new THREE.Vector3(origin.x + dir.x * bestDist, origin.y + dir.y * bestDist, origin.z + dir.z * bestDist),
    normal: new THREE.Vector3(bestNx, bestNy, bestNz),
    surface: bestSurface,
    collider: bestCollider,
    kind: bestKind,
  };
}

/** True when no world geometry blocks the straight line between two points. */
export function hasLineOfSight(from, to, colliders) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 0.05) return true;
  const inv = 1 / dist;
  const ox = from.x;
  const oy = from.y;
  const oz = from.z;
  const vx = dx * inv;
  const vy = dy * inv;
  const vz = dz * inv;
  const limit = dist - 0.22;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (c.bulletIgnore) continue;
    const hit = rayAABB(ox, oy, oz, vx, vy, vz, c, limit);
    if (hit) return false;
  }
  return true;
}

export function circleIntersectsBox(x, z, r, b) {
  const cx = x < b.minX ? b.minX : x > b.maxX ? b.maxX : x;
  const cz = z < b.minZ ? b.minZ : z > b.maxZ ? b.maxZ : z;
  const dx = x - cx;
  const dz = z - cz;
  return dx * dx + dz * dz < r * r;
}

export function isCircleFree(x, z, r, colliders, limit = 30.05) {
  if (Math.abs(x) > limit || Math.abs(z) > limit) return false;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (c.maxY <= 0.25) continue;
    if (circleIntersectsBox(x, z, r, c)) return false;
  }
  return true;
}

/**
 * Move a circle-like character with wall sliding. pos is any object with x/z.
 * Mutates pos and returns whether it hit something on either axis.
 */
export function moveCircle(pos, dx, dz, r, colliders, limit = 30.05) {
  let blocked = false;

  if (dx !== 0) {
    let nx = pos.x + dx;
    if (nx > limit) {
      nx = limit;
      blocked = true;
    } else if (nx < -limit) {
      nx = -limit;
      blocked = true;
    }
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      if (c.maxY <= 0.25) continue;
      if (circleIntersectsBox(nx, pos.z, r, c)) {
        if (dx > 0) nx = Math.min(nx, c.minX - r - 0.001);
        else nx = Math.max(nx, c.maxX + r + 0.001);
        blocked = true;
      }
    }
    pos.x = nx;
  }

  if (dz !== 0) {
    let nz = pos.z + dz;
    if (nz > limit) {
      nz = limit;
      blocked = true;
    } else if (nz < -limit) {
      nz = -limit;
      blocked = true;
    }
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      if (c.maxY <= 0.25) continue;
      if (circleIntersectsBox(pos.x, nz, r, c)) {
        if (dz > 0) nz = Math.min(nz, c.minZ - r - 0.001);
        else nz = Math.max(nz, c.maxZ + r + 0.001);
        blocked = true;
      }
    }
    pos.z = nz;
  }

  return blocked;
}

/** Ray vs sphere, returns distance or Infinity. */
export function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, radius) {
  const lx = cx - ox;
  const ly = cy - oy;
  const lz = cz - oz;
  const tca = lx * dx + ly * dy + lz * dz;
  if (tca < 0) return Infinity;
  const d2 = lx * lx + ly * ly + lz * lz - tca * tca;
  const r2 = radius * radius;
  if (d2 > r2) return Infinity;
  const thc = Math.sqrt(r2 - d2);
  const t = tca - thc;
  return t >= 0 ? t : tca + thc;
}
