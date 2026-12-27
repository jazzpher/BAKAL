import { isCircleFree } from '../physics.js';

/* 1 m navigation grid over the playable yard, used by the bots for A* routing. */
const N = 60;
const MIN = -30;
const CELL = 1;

export class NavGrid {
  constructor(colliders) {
    this.colliders = colliders;
    this.walk = new Uint8Array(N * N);
    this.g = new Float32Array(N * N);
    this.f = new Float32Array(N * N);
    this.came = new Int32Array(N * N);
    this.closed = new Uint8Array(N * N);
    this.openFlag = new Uint8Array(N * N);
    this.stamp = new Uint32Array(N * N);
    this.open = [];
    this.run = 0;
    this.rebuild();
  }

  _updateCell(ix, iz) {
    const wx = MIN + ix * CELL + CELL * 0.5;
    const wz = MIN + iz * CELL + CELL * 0.5;
    this.walk[iz * N + ix] = isCircleFree(wx, wz, 0.5, this.colliders, 29.35) ? 1 : 0;
  }

  rebuild() {
    for (let z = 0; z < N; z++) {
      for (let x = 0; x < N; x++) this._updateCell(x, z);
    }
  }

  refreshRegion(minX, maxX, minZ, maxZ) {
    const [ix0, iz0] = this.cellOf(minX - 0.5, minZ - 0.5);
    const [ix1, iz1] = this.cellOf(maxX + 0.5, maxZ + 0.5);
    for (let z = iz0; z <= iz1; z++) {
      for (let x = ix0; x <= ix1; x++) this._updateCell(x, z);
    }
  }

  cellOf(x, z) {
    return [Math.max(0, Math.min(N - 1, Math.floor(x - MIN))), Math.max(0, Math.min(N - 1, Math.floor(z - MIN)))];
  }

  center(ix, iz) {
    return { x: MIN + ix * CELL + CELL * 0.5, z: MIN + iz * CELL + CELL * 0.5 };
  }

  walkable(ix, iz) {
    return ix >= 0 && iz >= 0 && ix < N && iz < N && this.walk[iz * N + ix] === 1;
  }

  nearestWalkable(ix, iz, radius = 6) {
    if (this.walkable(ix, iz)) return [ix, iz];
    for (let r = 1; r <= radius; r++) {
      let best = null;
      let bestD = Infinity;
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
          const nx = ix + dx;
          const nz = iz + dz;
          if (!this.walkable(nx, nz)) continue;
          const d = dx * dx + dz * dz;
          if (d < bestD) {
            bestD = d;
            best = [nx, nz];
          }
        }
      }
      if (best) return best;
    }
    return null;
  }

  randomWalkable(rng = Math.random) {
    for (let i = 0; i < 80; i++) {
      const ix = 2 + Math.floor(rng() * (N - 4));
      const iz = 2 + Math.floor(rng() * (N - 4));
      if (this.walkable(ix, iz)) return this.center(ix, iz);
    }
    return { x: 0, z: 24 };
  }

  /** True if every grid cell crossed by the segment is walkable. */
  segmentClear(ax, az, bx, bz) {
    const dx = bx - ax;
    const dz = bz - az;
    const steps = Math.ceil(Math.hypot(dx, dz) / 0.45);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = ax + dx * t;
      const z = az + dz * t;
      const [ix, iz] = this.cellOf(x, z);
      if (!this.walkable(ix, iz)) return false;
    }
    return true;
  }

  findPath(sx, sz, tx, tz) {
    let [six, siz] = this.cellOf(sx, sz);
    let [tix, tiz] = this.cellOf(tx, tz);
    const s = this.nearestWalkable(six, siz, 6);
    const t = this.nearestWalkable(tix, tiz, 6);
    if (!s || !t) return [];
    [six, siz] = s;
    [tix, tiz] = t;
    const start = siz * N + six;
    const goal = tiz * N + tix;
    if (start === goal) return [{ x: tx, z: tz }];

    this.run++;
    const stamp = this.run;
    const open = this.open;
    open.length = 0;
    const g = this.g;
    const f = this.f;
    const came = this.came;

    const push = (idx) => {
      open.push(idx);
      let i = open.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (f[open[p]] <= f[open[i]]) break;
        const tmp = open[p];
        open[p] = open[i];
        open[i] = tmp;
        i = p;
      }
    };
    const pop = () => {
      const top = open[0];
      const last = open.pop();
      if (open.length > 0) {
        open[0] = last;
        let i = 0;
        for (;;) {
          const l = i * 2 + 1;
          const r = l + 1;
          let m = i;
          if (l < open.length && f[open[l]] < f[open[m]]) m = l;
          if (r < open.length && f[open[r]] < f[open[m]]) m = r;
          if (m === i) break;
          const tmp = open[m];
          open[m] = open[i];
          open[i] = tmp;
          i = m;
        }
      }
      return top;
    };

    const heur = (idx) => {
      const x = idx % N;
      const z = (idx / N) | 0;
      const dx = Math.abs(x - tix);
      const dz = Math.abs(z - tiz);
      return Math.max(dx, dz) + 0.4142 * Math.min(dx, dz);
    };

    this.stamp[start] = stamp;
    g[start] = 0;
    f[start] = heur(start);
    came[start] = -1;
    this.closed[start] = 0;
    this.openFlag[start] = 1;
    push(start);

    let found = false;
    let iterations = 0;
    while (open.length > 0 && iterations++ < 4200) {
      const cur = pop();
      if (this.closed[cur] === 1 && this.stamp[cur] === stamp) continue;
      this.closed[cur] = 1;
      if (cur === goal) {
        found = true;
        break;
      }
      const cx = cur % N;
      const cz = (cur / N) | 0;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dz === 0) continue;
          const nx = cx + dx;
          const nz = cz + dz;
          if (!this.walkable(nx, nz)) continue;
          if (dx !== 0 && dz !== 0) {
            // Do not cut corners through cover
            if (!this.walkable(cx + dx, cz) || !this.walkable(cx, cz + dz)) continue;
          }
          const nidx = nz * N + nx;
          const step = dx !== 0 && dz !== 0 ? 1.4142 : 1;
          const tentative = g[cur] + step;
          if (this.stamp[nidx] !== stamp) {
            this.stamp[nidx] = stamp;
            this.closed[nidx] = 0;
            this.openFlag[nidx] = 0;
            g[nidx] = Infinity;
          }
          if (this.closed[nidx] === 1) continue;
          if (tentative < g[nidx]) {
            g[nidx] = tentative;
            f[nidx] = tentative + heur(nidx);
            came[nidx] = cur;
            push(nidx);
          }
        }
      }
    }

    if (!found) return [];
    const cells = [];
    let c = goal;
    let guard = 0;
    while (c !== -1 && guard++ < 5000) {
      cells.push(c);
      if (c === start) break;
      c = came[c];
    }
    cells.reverse();
    const pts = cells.map((idx) => this.center(idx % N, (idx / N) | 0));
    if (pts.length > 0) pts[pts.length - 1] = { x: tx, z: tz };
    // String-pull: drop waypoints that can be skipped in a straight line
    const out = [];
    let anchorX = sx;
    let anchorZ = sz;
    let i = 0;
    while (i < pts.length) {
      let far = i;
      for (let j = pts.length - 1; j > i; j--) {
        if (this.segmentClear(anchorX, anchorZ, pts[j].x, pts[j].z)) {
          far = j;
          break;
        }
      }
      out.push(pts[far]);
      anchorX = pts[far].x;
      anchorZ = pts[far].z;
      i = far + 1;
    }
    return out;
  }
}
