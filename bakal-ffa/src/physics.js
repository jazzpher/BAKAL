import * as THREE from 'three';

export const ARENA_HALF = 30.4;
export const PLAYER_RADIUS = 0.38;
export const BOT_RADIUS = 0.4;

const GRID_MIN = -34;
const GRID_MAX = 34;
const CELL_SIZE = 4;
const GRID_N = Math.ceil((GRID_MAX - GRID_MIN) / CELL_SIZE); // 17x17 buckets

function cellCoord(v) {
  const c = Math.floor((v - GRID_MIN) / CELL_SIZE);
  return c < 0 ? 0 : c >= GRID_N ? GRID_N - 1 : c;
}

/**
 * Build a uniform 2D spatial grid over [-34, 34] (4 m cells, 17x17 buckets).
 * Uses a monotonic stamp array to deduplicate multi-cell colliders with zero allocations.
 */
export function createColliderIndex(colliders) {
  const buckets = new Array(GRID_N * GRID_N);
  for (let i = 0; i < buckets.length; i++) buckets[i] = [];

  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const minCX = cellCoord(c.minX);
    const maxCX = cellCoord(c.maxX);
    const minCZ = cellCoord(c.minZ);
    const maxCZ = cellCoord(c.maxZ);
    for (let cz = minCZ; cz <= maxCZ; cz++) {
      const row = cz * GRID_N;
      for (let cx = minCX; cx <= maxCX; cx++) {
        buckets[row + cx].push(i);
      }
    }
  }

  return {
    buckets,
    stamp: new Uint32Array(colliders.length),
    run: 0,
    size: colliders.length,
  };
}

function nextStamp(index) {
  if (index.run >= 0xfffffffe) {
    index.stamp.fill(0);
    index.run = 1;
  } else {
    index.run++;
  }
  return index.run;
}

function forEachCandidate(colliders, minX, minZ, maxX, maxZ, visitor) {
  const index = colliders._index;
  if (!index || index.size !== colliders.length) {
    for (let i = 0; i < colliders.length; i++) visitor(colliders[i]);
    return;
  }
  const minCX = cellCoord(minX);
  const maxCX = cellCoord(maxX);
  const minCZ = cellCoord(minZ);
  const maxCZ = cellCoord(maxZ);
  const mark = nextStamp(index);
  const stamp = index.stamp;
  const buckets = index.buckets;

  for (let cz = minCZ; cz <= maxCZ; cz++) {
    const row = cz * GRID_N;
    for (let cx = minCX; cx <= maxCX; cx++) {
      const bucket = buckets[row + cx];
      for (let k = 0; k < bucket.length; k++) {
        const ci = bucket[k];
        if (stamp[ci] === mark) continue;
        stamp[ci] = mark;
        visitor(colliders[ci]);
      }
    }
  }
}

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

/** Linear height of a sloped ramp collider at world (x, z). */
export function rampSurfaceY(c, x, z) {
  const r = c.ramp;
  const span = r.axis === 'x' ? Math.max(0.001, c.maxX - c.minX) : Math.max(0.001, c.maxZ - c.minZ);
  let u = r.axis === 'x' ? (x - c.minX) / span : (z - c.minZ) / span;
  if (r.dir < 0) u = 1 - u;
  if (u < 0) u = 0;
  else if (u > 1) u = 1;
  return r.y0 + (r.y1 - r.y0) * u;
}

/**
 * Ray against a sloped ramp wedge (AABB clipped by y <= rampSurfaceY(b, x, z)).
 * Returns entry distance and exact tilted top-face normal, or null.
 */
function rayRamp(ox, oy, oz, dx, dy, dz, b, maxDist = Infinity) {
  let tmin = 0;
  let tmax = maxDist;
  let hitAxis = -1;
  let hitSign = 0;
  let hitSlope = false;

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

  // Clip against sloped plane: y - (y0 + slope * s) <= 0
  const r = b.ramp;
  const span = r.axis === 'x' ? Math.max(0.001, b.maxX - b.minX) : Math.max(0.001, b.maxZ - b.minZ);
  const k = ((r.y1 - r.y0) / span) * (r.dir < 0 ? -1 : 1);
  const ref = r.axis === 'x' ? (r.dir < 0 ? b.maxX : b.minX) : (r.dir < 0 ? b.maxZ : b.minZ);
  const p0 = r.axis === 'x' ? ox : oz;
  const pd = r.axis === 'x' ? dx : dz;
  const f0 = oy - (r.y0 + k * (p0 - ref));
  const df = dy - k * pd;

  if (Math.abs(df) < 1e-9) {
    if (f0 > 0) return null;
  } else {
    const ts = -f0 / df;
    if (df < 0) {
      // Entering the wedge through the top sloped face
      if (ts > tmin) {
        tmin = ts;
        hitSlope = true;
      }
    } else {
      // Exiting the wedge through the top sloped face
      if (ts < tmax) tmax = ts;
    }
    if (tmin > tmax) return null;
  }

  if ((!hitSlope && hitAxis === -1) || tmin > maxDist) return null;
  if (hitSlope) {
    const invLen = 1 / Math.hypot(k, 1);
    if (r.axis === 'x') return { distance: tmin, nx: -k * invLen, ny: invLen, nz: 0 };
    return { distance: tmin, nx: 0, ny: invLen, nz: -k * invLen };
  }
  return {
    distance: tmin,
    nx: hitAxis === 0 ? hitSign : 0,
    ny: hitAxis === 1 ? hitSign : 0,
    nz: hitAxis === 2 ? hitSign : 0,
  };
}

/**
 * Full hitscan world test including the floor. Direction must be normalized.
 * When `out` is supplied, it is populated in-place to avoid heap allocations.
 */
export function raycastWorld(origin, dir, colliders, maxDist = 140, out = null) {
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
    if (c.disabled || c.bulletIgnore) continue;
    const hit = c.ramp
      ? rayRamp(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, c, bestDist)
      : rayAABB(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, c, bestDist);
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

  const isHit = bestDist < maxDist - 1e-5;
  if (out) {
    out.distance = bestDist;
    out.hit = isHit;
    out.point.set(origin.x + dir.x * bestDist, origin.y + dir.y * bestDist, origin.z + dir.z * bestDist);
    out.normal.set(bestNx, bestNy, bestNz);
    out.surface = bestSurface;
    out.collider = bestCollider;
    out.kind = bestKind;
    return out;
  }

  return {
    distance: bestDist,
    hit: isHit,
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
    if (c.disabled || c.bulletIgnore) continue;
    const hit = c.ramp
      ? rayRamp(ox, oy, oz, vx, vy, vz, c, limit)
      : rayAABB(ox, oy, oz, vx, vy, vz, c, limit);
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
  let free = true;
  forEachCandidate(colliders, x - r, z - r, x + r, z + r, (c) => {
    if (!free || c.disabled || c.maxY <= 0.25 || c.minY >= 1.95) return;
    if (circleIntersectsBox(x, z, r, c)) free = false;
  });
  return free;
}

/**
 * Move a circle-like character with substepped closest-point MTV resolution and smooth wall sliding.
 * `opts` supports { minY = 0.25, maxY = 1.85, stepHeight = 0, outNormal = null }.
 */
export function moveCircle(pos, dx, dz, r, colliders, limit = 30.05, opts = null) {
  const minY = opts && opts.minY !== undefined ? opts.minY : 0.25;
  const maxY = opts && opts.maxY !== undefined ? opts.maxY : 1.85;
  const stepHeight = opts && opts.stepHeight !== undefined ? opts.stepHeight : 0;
  const outNormal = opts ? opts.outNormal || null : null;
  const blockMinY = minY + stepHeight;
  const r2 = r * r;

  if (outNormal) {
    outNormal.x = 0;
    outNormal.z = 0;
  }

  let blocked = false;
  let normX = 0;
  let normZ = 0;

  const dist = Math.hypot(dx, dz);
  const maxStep = Math.max(0.05, r * 0.45);
  const steps = Math.max(1, Math.ceil(dist / maxStep));
  const stepX = dx / steps;
  const stepZ = dz / steps;

  const pad = r + 0.02;

  for (let s = 0; s < steps; s++) {
    pos.x += stepX;
    pos.z += stepZ;

    for (let iter = 0; iter < 3; iter++) {
      let pushed = false;

      if (pos.x > limit) {
        pos.x = limit;
        blocked = true;
        normX -= 1;
      } else if (pos.x < -limit) {
        pos.x = -limit;
        blocked = true;
        normX += 1;
      }
      if (pos.z > limit) {
        pos.z = limit;
        blocked = true;
        normZ -= 1;
      } else if (pos.z < -limit) {
        pos.z = -limit;
        blocked = true;
        normZ += 1;
      }

      forEachCandidate(colliders, pos.x - pad, pos.z - pad, pos.x + pad, pos.z + pad, (c) => {
        if (c.disabled || c.maxY <= blockMinY || c.minY >= maxY) return;
        const cx = pos.x < c.minX ? c.minX : pos.x > c.maxX ? c.maxX : pos.x;
        const cz = pos.z < c.minZ ? c.minZ : pos.z > c.maxZ ? c.maxZ : pos.z;
        const vx = pos.x - cx;
        const vz = pos.z - cz;
        const d2 = vx * vx + vz * vz;
        if (d2 >= r2) return;

        if (c.ramp) {
          const surfY = rampSurfaceY(c, pos.x, pos.z);
          if (surfY <= minY + Math.max(stepHeight, 0.62)) return;
        }

        blocked = true;
        pushed = true;

        if (d2 > 1e-10) {
          const d = Math.sqrt(d2);
          const nx = vx / d;
          const nz = vz / d;
          const pen = r - d + 0.0005;
          pos.x += nx * pen;
          pos.z += nz * pen;
          normX += nx;
          normZ += nz;
        } else {
          // Circle center lies inside the box: eject along minimum penetration axis.
          const left = pos.x - c.minX;
          const right = c.maxX - pos.x;
          const back = pos.z - c.minZ;
          const front = c.maxZ - pos.z;
          let minPen = left;
          let nx = -1;
          let nz = 0;
          if (right < minPen) { minPen = right; nx = 1; nz = 0; }
          if (back < minPen) { minPen = back; nx = 0; nz = -1; }
          if (front < minPen) { minPen = front; nx = 0; nz = 1; }
          const push = minPen + r + 0.0005;
          pos.x += nx * push;
          pos.z += nz * push;
          normX += nx;
          normZ += nz;
        }
      });

      if (!pushed) break;
    }

    if (pos.x > limit) pos.x = limit;
    else if (pos.x < -limit) pos.x = -limit;
    if (pos.z > limit) pos.z = limit;
    else if (pos.z < -limit) pos.z = -limit;
  }

  if (outNormal && blocked) {
    const nLen = Math.hypot(normX, normZ);
    if (nLen > 1e-6) {
      outNormal.x = normX / nLen;
      outNormal.z = normZ / nLen;
    }
  }

  return blocked;
}

/**
 * Frame-rate-independent 3D vertical character physics with midpoint integration,
 * ceiling clamping, smooth step-up ledges, sloped ramp adhesion, and elevated cover landing.
 */
export function resolveVertical(
  pos,
  velY,
  dt,
  r,
  playerHeight,
  colliders,
  { gravity = 20.0, stepHeight = 0.28, wasOnGround = false } = {}
) {
  let nextVelY = velY - gravity * dt;
  const dy = (velY + nextVelY) * 0.5 * dt;
  let nextY = pos.y + dy;

  let supportY = 0;
  let supportIsRamp = false;
  let ceilingY = Infinity;
  const supportR = r * 0.9;

  forEachCandidate(colliders, pos.x - r, pos.z - r, pos.x + r, pos.z + r, (c) => {
    if (c.disabled || c.bulletIgnore) return;
    if (c.ramp) {
      if (circleIntersectsBox(pos.x, pos.z, supportR, c)) {
        const surfY = rampSurfaceY(c, pos.x, pos.z);
        if (surfY <= pos.y + Math.max(stepHeight, 0.62) && surfY > supportY) {
          supportY = surfY;
          supportIsRamp = true;
        }
      }
      return;
    }
    // Ceiling test when rising
    if (dy > 0 && c.minY >= pos.y + playerHeight - 0.08) {
      if (circleIntersectsBox(pos.x, pos.z, r, c)) {
        if (nextY + playerHeight > c.minY && c.minY < ceilingY) {
          ceilingY = c.minY;
        }
      }
    }
    // Support surface test (floor + elevated props we are above or within stepHeight)
    if (c.maxY <= pos.y + stepHeight + 0.02 && c.maxY > supportY) {
      if (circleIntersectsBox(pos.x, pos.z, supportR, c)) {
        supportY = c.maxY;
        supportIsRamp = false;
      }
    }
  });

  if (ceilingY < Infinity) {
    nextY = Math.max(pos.y, ceilingY - playerHeight);
    nextVelY = 0;
  }

  let onGround = false;
  let landed = false;
  let impactSpeed = 0;

  if (nextVelY <= 0 && nextY <= supportY + 0.002) {
    impactSpeed = -nextVelY;
    pos.y = supportY;
    nextVelY = 0;
    onGround = true;
    landed = !wasOnGround;
  } else if (pos.y <= supportY + 0.02 && nextVelY <= 0 && supportY > pos.y) {
    // Smooth step-up onto low edges / ramp lips / crate edges
    pos.y = supportY;
    nextVelY = 0;
    onGround = true;
    landed = !wasOnGround;
  } else if (wasOnGround && nextVelY <= 0 && supportY > 0.001 && pos.y > supportY && pos.y - supportY <= 0.36 && supportIsRamp) {
    // Smooth downhill ramp adhesion prevents hopping while descending slopes
    pos.y = supportY;
    nextVelY = 0;
    onGround = true;
    landed = false;
  } else {
    pos.y = Math.max(0, nextY);
    onGround = false;
  }

  return { velY: nextVelY, onGround, landed, impactSpeed, supportY };
}

/** True if standing up at (x, y, z) does not clip into an overhead collider. */
export function canStandAt(x, y, z, r, standingHeight, colliders) {
  let clear = true;
  const minHead = y + 0.35;
  const maxHead = y + standingHeight;
  forEachCandidate(colliders, x - r, z - r, x + r, z + r, (c) => {
    if (!clear || c.disabled || c.bulletIgnore) return;
    if (c.maxY <= minHead || c.minY >= maxHead) return;
    if (circleIntersectsBox(x, z, r, c)) clear = false;
  });
  return clear;
}

/**
 * Soft-solid horizontal separation between the player and living bots,
 * clamped afterward with moveCircle so the player is never pushed inside a wall.
 */
export function resolveBodySeparation(pos, r, bots, colliders, limit = 29.85, minY = 0, maxY = 1.68) {
  if (!bots || !bots.length) return false;
  const minDist = r + BOT_RADIUS * 0.85;
  const minDistSq = minDist * minDist;
  let pushX = 0;
  let pushZ = 0;
  let pushed = false;

  for (let i = 0; i < bots.length; i++) {
    const b = bots[i];
    if (!b.alive) continue;
    if (b.pos.y + 1.85 <= minY || b.pos.y >= maxY) continue;
    const dx = pos.x - b.pos.x;
    const dz = pos.z - b.pos.z;
    const d2 = dx * dx + dz * dz;
    if (d2 >= minDistSq) continue;
    pushed = true;
    if (d2 > 1e-6) {
      const d = Math.sqrt(d2);
      const overlap = minDist - d;
      pushX += (dx / d) * overlap * 0.72;
      pushZ += (dz / d) * overlap * 0.72;
    } else {
      pushX += 0.08;
    }
  }

  if (pushed) {
    moveCircle(pos, pushX, pushZ, r, colliders, limit, { minY, maxY, stepHeight: 0.28 });
  }
  return pushed;
}

/**
 * World bounce check for ejected shell casings and tiny debris points.
 * Checks the floor plane and nearby AABBs/ramps, reflecting velocity across the crossed axis.
 */
export function collidePointWithWorld(prevX, prevY, prevZ, pos, vel, colliders, restitution = 0.36, friction = 0.6, out = null) {
  let bounced = false;
  let surface = 'concrete';

  if (pos.y < 0.018) {
    pos.y = 0.018;
    if (vel.y < 0) {
      vel.y *= -restitution;
      vel.x *= friction;
      vel.z *= friction;
      bounced = true;
      surface = 'concrete';
    }
  }

  if (colliders) {
    const minX = Math.min(prevX, pos.x) - 0.03;
    const maxX = Math.max(prevX, pos.x) + 0.03;
    const minZ = Math.min(prevZ, pos.z) - 0.03;
    const maxZ = Math.max(prevZ, pos.z) + 0.03;

    forEachCandidate(colliders, minX, minZ, maxX, maxZ, (c) => {
      if (bounced || c.disabled || c.bulletIgnore || c.maxY <= 0.01) return;
      if (c.ramp) {
        if (pos.x < c.minX || pos.x > c.maxX || pos.z < c.minZ || pos.z > c.maxZ) return;
        const surfY = rampSurfaceY(c, pos.x, pos.z);
        if (pos.y <= surfY + 0.018 && pos.y >= c.minY - 0.05) {
          pos.y = surfY + 0.018;
          if (vel.y < 0) vel.y = Math.abs(vel.y) * restitution;
          vel.x *= friction;
          vel.z *= friction;
          bounced = true;
          surface = c.surface || 'metal';
        }
        return;
      }
      if (
        pos.x < c.minX || pos.x > c.maxX ||
        pos.y < c.minY || pos.y > c.maxY ||
        pos.z < c.minZ || pos.z > c.maxZ
      ) {
        return;
      }

      bounced = true;
      surface = c.surface || 'metal';

      // Reflect across the face crossed since the previous tick.
      if (prevY >= c.maxY - 0.02) {
        pos.y = c.maxY + 0.012;
        vel.y = Math.abs(vel.y) * restitution;
        vel.x *= friction;
        vel.z *= friction;
      } else if (prevX <= c.minX) {
        pos.x = c.minX - 0.012;
        vel.x = -Math.abs(vel.x) * restitution;
        vel.y *= friction;
        vel.z *= friction;
      } else if (prevX >= c.maxX) {
        pos.x = c.maxX + 0.012;
        vel.x = Math.abs(vel.x) * restitution;
        vel.y *= friction;
        vel.z *= friction;
      } else if (prevZ <= c.minZ) {
        pos.z = c.minZ - 0.012;
        vel.z = -Math.abs(vel.z) * restitution;
        vel.x *= friction;
        vel.y *= friction;
      } else if (prevZ >= c.maxZ) {
        pos.z = c.maxZ + 0.012;
        vel.z = Math.abs(vel.z) * restitution;
        vel.x *= friction;
        vel.y *= friction;
      } else {
        pos.y = c.maxY + 0.012;
        vel.y = Math.abs(vel.y) * restitution;
      }
    });
  }

  if (out) {
    out.bounced = bounced;
    out.surface = surface;
    return out;
  }
  return { bounced, surface };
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
