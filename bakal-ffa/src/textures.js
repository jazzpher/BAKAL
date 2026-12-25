import * as THREE from 'three';

/* ---------------------------------------------------------------------------
   Procedural art department. Every texture in BAKAL is painted onto a canvas
   at load time, so the finished game stays self-contained in one HTML file.
   --------------------------------------------------------------------------- */

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function toTexture(canvas, { srgb = true, repeat = null, anisotropy = 4, clamp = false } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (clamp) {
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
  } else if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat[0], repeat[1]);
  }
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function addNoise(ctx, w, h, rng, amount = 14, mono = true) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rng() - 0.5) * 2 * amount;
    if (mono) {
      d[i] = Math.max(0, Math.min(255, d[i] + n));
      d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
      d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
    } else {
      d[i] = Math.max(0, Math.min(255, d[i] + n + (rng() - 0.5) * amount * 0.6));
      d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
      d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n - (rng() - 0.5) * amount * 0.5));
    }
  }
  ctx.putImageData(img, 0, 0);
}

function drawBlotches(ctx, w, h, rng, count, palette, minR, maxR, alpha = 0.1) {
  for (let i = 0; i < count; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const r = minR + rng() * (maxR - minR);
    const col = palette[Math.floor(rng() * palette.length)];
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${col}, ${alpha})`);
    g.addColorStop(0.55, `rgba(${col}, ${alpha * 0.55})`);
    g.addColorStop(1, `rgba(${col}, 0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
}

function drawCrack(ctx, rng, x, y, steps, color, width = 1.2) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x, y);
  let ang = rng() * Math.PI * 2;
  for (let i = 0; i < steps; i++) {
    ang += (rng() - 0.5) * 0.9;
    x += Math.cos(ang) * (6 + rng() * 14);
    y += Math.sin(ang) * (6 + rng() * 14);
    ctx.lineTo(x, y);
    if (rng() < 0.18) {
      ctx.moveTo(x, y);
      const bx = x + Math.cos(ang + 0.9) * (8 + rng() * 14);
      const by = y + Math.sin(ang + 0.9) * (8 + rng() * 14);
      ctx.lineTo(bx, by);
      ctx.moveTo(x, y);
    }
  }
  ctx.stroke();
  ctx.restore();
}

/* ----------------------------- Concrete ----------------------------- */

function makeConcreteFloor(rng) {
  const s = 768;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#7e7b71';
  ctx.fillRect(0, 0, s, s);

  // Big worn slabs, one per tile
  drawBlotches(ctx, s, s, rng, 26, ['48,46,42', '155,148,133', '64,62,57', '122,111,94'], 40, 190, 0.17);
  drawBlotches(ctx, s, s, rng, 14, ['40,38,35', '176,163,137'], 20, 80, 0.13);

  // Aggregate flecks
  for (let i = 0; i < 3800; i++) {
    const x = rng() * s;
    const y = rng() * s;
    const r = rng() * 2.1 + 0.3;
    ctx.fillStyle = rng() > 0.5 ? `rgba(220,212,194,${0.05 + rng() * 0.13})` : `rgba(22,21,19,${0.06 + rng() * 0.16})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Long cracks
  for (let i = 0; i < 7; i++) {
    drawCrack(ctx, rng, rng() * s, rng() * s, 12 + Math.floor(rng() * 16), 'rgba(24,23,21,0.45)', 1 + rng() * 1.3);
  }

  // Tire scuffs / dragged dirt
  for (let i = 0; i < 12; i++) {
    ctx.save();
    ctx.translate(rng() * s, rng() * s);
    ctx.rotate(rng() * Math.PI);
    const g = ctx.createLinearGradient(-110, 0, 110, 0);
    g.addColorStop(0, 'rgba(20,18,16,0)');
    g.addColorStop(0.5, `rgba(20,18,16,${0.08 + rng() * 0.11})`);
    g.addColorStop(1, 'rgba(20,18,16,0)');
    ctx.fillStyle = g;
    ctx.fillRect(-110, -4 - rng() * 6, 220, 8 + rng() * 12);
    ctx.restore();
  }

  addNoise(ctx, s, s, rng, 15, true);

  // Expansion joints, tile edges
  ctx.fillStyle = 'rgba(19,18,16,0.62)';
  ctx.fillRect(0, 0, 4, s);
  ctx.fillRect(0, 0, s, 4);
  ctx.fillStyle = 'rgba(195,184,160,0.1)';
  ctx.fillRect(4, 0, 2, s);
  ctx.fillRect(0, 4, s, 2);

  // Stains gathering in corners
  drawBlotches(ctx, s, s, rng, 8, ['25,22,18'], 50, 140, 0.23);
  return c;
}

function makeConcrete(rng) {
  const s = 384;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#858278';
  ctx.fillRect(0, 0, s, s);
  drawBlotches(ctx, s, s, rng, 20, ['49,46,41', '170,163,148', '100,94,83'], 25, 110, 0.18);
  for (let i = 0; i < 22; i++) {
    // rain streaks
    const x = rng() * s;
    const len = 40 + rng() * 180;
    const g = ctx.createLinearGradient(0, 0, 0, len);
    g.addColorStop(0, `rgba(28,26,23,${0.12 + rng() * 0.16})`);
    g.addColorStop(1, 'rgba(28,26,23,0)');
    ctx.save();
    ctx.translate(x, rng() * s * 0.55);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 2 + rng() * 8, len);
    ctx.restore();
  }
  for (let i = 0; i < 7; i++) {
    drawCrack(ctx, rng, rng() * s, rng() * s, 8 + Math.floor(rng() * 12), 'rgba(27,25,22,0.4)', 1 + rng());
  }
  addNoise(ctx, s, s, rng, 17, true);
  return c;
}

/* ----------------------------- Metal ----------------------------- */

function makeWeatheredMetal(rng, base, dark, light, rust, seedShift = 0) {
  const s = 512;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, s, s);

  // Corrugation vertical bands
  const bands = 20;
  const bw = s / bands;
  for (let i = 0; i < bands; i++) {
    const x = i * bw;
    const g = ctx.createLinearGradient(x, 0, x + bw, 0);
    g.addColorStop(0, 'rgba(0,0,0,0.30)');
    g.addColorStop(0.2, 'rgba(255,255,255,0.16)');
    g.addColorStop(0.46, 'rgba(255,255,255,0.04)');
    g.addColorStop(0.62, 'rgba(0,0,0,0.05)');
    g.addColorStop(1, 'rgba(0,0,0,0.34)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, bw, s);
  }

  // Top to bottom lighting
  const shade = ctx.createLinearGradient(0, 0, 0, s);
  shade.addColorStop(0, 'rgba(255,255,255,0.11)');
  shade.addColorStop(0.3, 'rgba(0,0,0,0)');
  shade.addColorStop(0.74, 'rgba(0,0,0,0.10)');
  shade.addColorStop(1, 'rgba(0,0,0,0.4)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, s, s);

  // Paint variation and chipped rust patches
  drawBlotches(ctx, s, s, rng, 20, ['0,0,0', '255,255,255'], 25, 110, 0.09);
  for (let i = 0; i < 24; i++) {
    const x = rng() * s;
    const y = rng() * s;
    const r = 3 + rng() * 17;
    ctx.fillStyle = rust;
    ctx.globalAlpha = 0.2 + rng() * 0.45;
    ctx.beginPath();
    const pts = 7 + Math.floor(rng() * 4);
    for (let p = 0; p < pts; p++) {
      const a = (p / pts) * Math.PI * 2;
      const rr = r * (0.55 + rng() * 0.65);
      const px = x + Math.cos(a) * rr * (0.7 + rng() * 0.6);
      const py = y + Math.sin(a) * rr;
      if (p === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.globalAlpha = 1;

  // Rust drips and vertical grime
  for (let i = 0; i < 26; i++) {
    const x = rng() * s;
    const y = rng() * s * 0.8;
    const len = 24 + rng() * 165;
    const w = 1 + rng() * 4.5;
    const g = ctx.createLinearGradient(0, y, 0, y + len);
    g.addColorStop(0, rng() > 0.3 ? `rgba(110,57,29,${0.22 + rng() * 0.28})` : `rgba(18,16,14,${0.2 + rng() * 0.22})`);
    g.addColorStop(1, 'rgba(40,24,15,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, len);
  }

  // Scratches
  ctx.lineCap = 'round';
  for (let i = 0; i < 42; i++) {
    const x = rng() * s;
    const y = rng() * s;
    const len = 8 + rng() * 55;
    const ang = -0.25 + rng() * 0.5;
    ctx.strokeStyle = rng() > 0.5 ? `rgba(225,210,184,${0.1 + rng() * 0.25})` : `rgba(10,10,10,${0.15 + rng() * 0.25})`;
    ctx.lineWidth = 0.5 + rng() * 1.3;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }

  // Dirt band along bottom and weld seam hints
  const dirt = ctx.createLinearGradient(0, s * 0.78, 0, s);
  dirt.addColorStop(0, 'rgba(19,16,13,0)');
  dirt.addColorStop(1, 'rgba(19,16,13,0.46)');
  ctx.fillStyle = dirt;
  ctx.fillRect(0, s * 0.78, s, s * 0.22);

  addNoise(ctx, s, s, rng, 10, true);
  return c;
}

function makeBrushedSteel(rng) {
  const s = 512;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  // Richer blued/parkerized stamped-steel base
  ctx.fillStyle = '#737982';
  ctx.fillRect(0, 0, s, s);

  // Subtle oil patina and mill-scale blotches
  drawBlotches(ctx, s, s, rng, 20, ['20,24,30', '165,174,186', '54,48,44', '34,42,52'], 22, 96, 0.14);

  // Fine directional stamped/machined grain
  for (let i = 0; i < 1850; i++) {
    const x = rng() * s;
    const y = rng() * s;
    const len = 14 + rng() * 190;
    ctx.strokeStyle = rng() > 0.44 ? `rgba(218,224,232,${0.03 + rng() * 0.075})` : `rgba(18,21,26,${0.04 + rng() * 0.1})`;
    ctx.lineWidth = 0.5 + rng() * 1.2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len, y + (rng() - 0.5) * 4);
    ctx.stroke();
  }

  // Crisp worn-silver edge scratches and handling marks
  for (let i = 0; i < 48; i++) {
    const x = rng() * s;
    const y = rng() * s;
    const len = 10 + rng() * 82;
    const ang = (rng() - 0.5) * 1.2;
    ctx.strokeStyle = `rgba(232,236,240,${0.16 + rng() * 0.34})`;
    ctx.lineWidth = 0.6 + rng() * 0.9;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
  addNoise(ctx, s, s, rng, 12, true);
  return c;
}

function makeLaminatedWood(rng, size = 512) {
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  // Warm chestnut/amber-reddish Russian AKM laminated birch base
  ctx.fillStyle = '#7b3c1d';
  ctx.fillRect(0, 0, size, size);

  // Alternating fine horizontal ply veneer layers and dark glue seams
  let y = 0;
  let layer = 0;
  while (y < size) {
    const h = 5 + rng() * 12;
    if (layer % 2 === 0) {
      ctx.fillStyle = `rgba(188,111,56,${0.26 + rng() * 0.24})`; // warm honey ply
    } else {
      ctx.fillStyle = `rgba(92,38,17,${0.22 + rng() * 0.24})`; // darker chestnut ply
    }
    ctx.fillRect(0, y, size, h);
    // Thin dark glue seam between plies
    ctx.fillStyle = `rgba(56,22,10,${0.55 + rng() * 0.35})`;
    ctx.fillRect(0, y + h - 1.2, size, 1.3 + rng() * 0.7);
    y += h;
    layer++;
  }

  // Wavy wood grain & laminated scarf bands cutting slightly across plies
  for (let i = 0; i < 150; i++) {
    const y0 = rng() * size;
    const amp = 1.5 + rng() * 9.5;
    const freq = 0.005 + rng() * 0.016;
    const phase = rng() * Math.PI * 2;
    const isLight = rng() > 0.62;
    ctx.strokeStyle = isLight ? '#d28647' : '#321207';
    ctx.globalAlpha = isLight ? 0.14 + rng() * 0.22 : 0.18 + rng() * 0.36;
    ctx.lineWidth = 0.6 + rng() * 2.0;
    ctx.beginPath();
    for (let x = -10; x <= size + 10; x += 8) {
      const yy = y0 + Math.sin(x * freq + phase) * amp + Math.sin(x * freq * 2.2 + phase) * amp * 0.3;
      if (x === -10) ctx.moveTo(x, yy);
      else ctx.lineTo(x, yy);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Fine wood pores
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = `rgba(38,14,6,${0.16 + rng() * 0.28})`;
    ctx.fillRect(rng() * size, rng() * size, 1.5 + rng() * 7, 0.7 + rng() * 1.1);
  }

  // Subtle oil-rubbed hand sheen and lacquer wear
  drawBlotches(ctx, size, size, rng, 18, ['218,145,78', '42,16,8', '145,72,30'], 24, 90, 0.11);
  for (let i = 0; i < 24; i++) {
    const x = rng() * size;
    const sy = rng() * size;
    const len = 8 + rng() * 44;
    ctx.strokeStyle = `rgba(218,158,98,${0.09 + rng() * 0.16})`;
    ctx.lineWidth = 0.6 + rng() * 0.8;
    ctx.beginPath();
    ctx.moveTo(x, sy);
    ctx.lineTo(x + len, sy + (rng() - 0.5) * 14);
    ctx.stroke();
  }
  addNoise(ctx, size, size, rng, 8, true);
  return c;
}

function makeCheckeredGrip(rng, size = 256) {
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  // Classic AKM reddish-brown Bakelite / polymer base
  ctx.fillStyle = '#4e2015';
  ctx.fillRect(0, 0, size, size);

  // Subtle Bakelite swirl marbling
  drawBlotches(ctx, size, size, rng, 28, ['110,42,24', '46,14,9', '132,62,32'], 10, 48, 0.22);

  // Crisp diagonal diamond checkering grooves
  const step = 10;
  ctx.lineWidth = 2.0;
  for (let d = -size; d <= size * 2; d += step) {
    // Dark cut groove
    ctx.strokeStyle = 'rgba(18,6,4,0.82)';
    ctx.beginPath();
    ctx.moveTo(d, 0);
    ctx.lineTo(d + size, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(d, size);
    ctx.lineTo(d + size, 0);
    ctx.stroke();

    // Raised diamond facet highlight along the adjacent ridge
    ctx.strokeStyle = 'rgba(162,82,56,0.34)';
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(d + step * 0.5, 0);
    ctx.lineTo(d + size + step * 0.5, size);
    ctx.stroke();
    ctx.lineWidth = 2.0;
  }

  // Handling wear slightly smoothing high spots
  drawBlotches(ctx, size, size, rng, 10, ['128,58,38', '32,10,6'], 16, 44, 0.14);
  addNoise(ctx, size, size, rng, 9, true);
  return c;
}

/* ----------------------------- Wood ----------------------------- */

function makeWood(rng, { size = 512, base = '#764723', dark = '#3c2111', light = '#b27a45', grainCount = 85, horizontal = true } = {}) {
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);

  ctx.save();
  if (!horizontal) {
    ctx.translate(size, 0);
    ctx.rotate(Math.PI / 2);
  }

  // Wide tonal ribbons
  for (let i = 0; i < 22; i++) {
    const y = rng() * size;
    const h = 4 + rng() * 28;
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    const col = rng() > 0.5 ? '0,0,0' : '255,200,140';
    g.addColorStop(0, `rgba(${col},0)`);
    g.addColorStop(0.5, `rgba(${col},${0.04 + rng() * 0.09})`);
    g.addColorStop(1, `rgba(${col},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, y, size, h);
  }

  // Wavy grain lines
  for (let i = 0; i < grainCount; i++) {
    const y0 = rng() * size;
    const amp = 1 + rng() * 8;
    const freq = 0.005 + rng() * 0.018;
    const phase = rng() * Math.PI * 2;
    ctx.strokeStyle = rng() > 0.35 ? dark : light;
    ctx.globalAlpha = 0.12 + rng() * 0.34;
    ctx.lineWidth = 0.6 + rng() * 2.1;
    ctx.beginPath();
    for (let x = -10; x <= size + 10; x += 8) {
      const y = y0 + Math.sin(x * freq + phase) * amp + Math.sin(x * freq * 2.3 + phase) * amp * 0.35;
      if (x === -10) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Knots
  for (let k = 0; k < 3; k++) {
    const x = rng() * size;
    const y = rng() * size;
    for (let r = 4; r < 26; r += 4) {
      ctx.strokeStyle = `rgba(45,24,12,${0.32 - r * 0.008})`;
      ctx.lineWidth = 1 + rng();
      ctx.beginPath();
      ctx.ellipse(x, y, r * 1.7, r * 0.65, 0.15, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Small pores
  for (let i = 0; i < 500; i++) {
    ctx.fillStyle = `rgba(25,13,8,${0.12 + rng() * 0.22})`;
    ctx.fillRect(rng() * size, rng() * size, 1 + rng() * 5, 0.8 + rng());
  }
  ctx.restore();

  addNoise(ctx, size, size, rng, 7, true);
  return c;
}

/* ----------------------------- Hazard paint ----------------------------- */

function makeHazard(rng) {
  const w = 512;
  const h = 128;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#d5a129';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#171614';
  for (let x = -h; x < w + h; x += 88) {
    ctx.beginPath();
    ctx.moveTo(x, h);
    ctx.lineTo(x + 44, h);
    ctx.lineTo(x + 44 + h, 0);
    ctx.lineTo(x + h, 0);
    ctx.closePath();
    ctx.fill();
  }
  // Grime and chips
  for (let i = 0; i < 150; i++) {
    ctx.fillStyle = `rgba(30,25,19,${0.06 + rng() * 0.2})`;
    ctx.beginPath();
    ctx.ellipse(rng() * w, rng() * h, 1 + rng() * 12, 1 + rng() * 3, rng() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  addNoise(ctx, w, h, rng, 14, true);
  return c;
}

/* ----------------------------- Skyline windows ----------------------------- */

function makeBuilding(rng, { cols = 7, rows = 12, base = '#111823', litChance = 0.26, warm = true } = {}) {
  const w = 256;
  const h = 512;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, base);
  g.addColorStop(1, '#080b10');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // Concrete floor bands
  ctx.fillStyle = 'rgba(0,0,0,0.26)';
  for (let r = 0; r <= rows; r++) {
    ctx.fillRect(0, (r / rows) * h, w, 4);
  }
  // Brick / panel noise
  for (let i = 0; i < 420; i++) {
    ctx.fillStyle = `rgba(255,255,255,${rng() * 0.035})`;
    ctx.fillRect(rng() * w, rng() * h, 5 + rng() * 24, 2 + rng() * 8);
  }

  const cellW = w / cols;
  const cellH = h / rows;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const x = col * cellW + cellW * 0.23;
      const y = r * cellH + cellH * 0.26;
      const ww = cellW * 0.54;
      const hh = cellH * 0.48;
      const lit = rng() < litChance;
      if (lit) {
        const warmPick = warm && rng() > 0.22;
        const bright = 0.45 + rng() * 0.55;
        const wg = ctx.createLinearGradient(0, y, 0, y + hh);
        if (warmPick) {
          wg.addColorStop(0, `rgba(255,206,124,${bright})`);
          wg.addColorStop(1, `rgba(222,128,54,${bright * 0.8})`);
        } else {
          wg.addColorStop(0, `rgba(160,214,234,${bright * 0.85})`);
          wg.addColorStop(1, `rgba(70,130,160,${bright * 0.6})`);
        }
        ctx.fillStyle = wg;
        ctx.fillRect(x, y, ww, hh);
        // mullions
        ctx.fillStyle = 'rgba(8,10,12,0.65)';
        ctx.fillRect(x + ww * 0.48, y, 1.5, hh);
        ctx.fillRect(x, y + hh * 0.48, ww, 1.5);
      } else {
        ctx.fillStyle = rng() > 0.5 ? 'rgba(4,7,10,0.74)' : 'rgba(45,58,70,0.3)';
        ctx.fillRect(x, y, ww, hh);
      }
    }
  }
  return c;
}

/* ----------------------------- Effects textures ----------------------------- */

function makeFlash() {
  const s = 256;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  ctx.translate(s / 2, s / 2);
  ctx.globalCompositeOperation = 'lighter';

  // Hot core
  const core = ctx.createRadialGradient(0, 0, 0, 0, 0, 84);
  core.addColorStop(0, 'rgba(255,255,245,1)');
  core.addColorStop(0.16, 'rgba(255,241,180,0.98)');
  core.addColorStop(0.42, 'rgba(255,172,58,0.72)');
  core.addColorStop(0.75, 'rgba(255,96,16,0.22)');
  core.addColorStop(1, 'rgba(255,60,0,0)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(0, 0, 100, 0, Math.PI * 2);
  ctx.fill();

  // Spiky star
  const spikes = 9;
  const rng = mulberry32(747);
  for (let pass = 0; pass < 2; pass++) {
    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const a = (i / (spikes * 2)) * Math.PI * 2 + 0.13;
      const outer = i % 2 === 0;
      const r = outer ? (pass === 0 ? 64 + rng() * 56 : 30 + rng() * 36) : 12 + rng() * 11;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r * (0.72 + rng() * 0.25);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    const fg = ctx.createRadialGradient(0, 0, 0, 0, 0, 124);
    fg.addColorStop(0, pass === 0 ? 'rgba(255,252,222,0.98)' : 'rgba(255,255,250,1)');
    fg.addColorStop(0.32, 'rgba(255,206,98,0.9)');
    fg.addColorStop(0.72, 'rgba(255,115,24,0.5)');
    fg.addColorStop(1, 'rgba(255,70,0,0)');
    ctx.fillStyle = fg;
    ctx.fill();
  }

  // Flying embers
  for (let i = 0; i < 22; i++) {
    const a = rng() * Math.PI * 2;
    const d = 40 + rng() * 80;
    ctx.fillStyle = `rgba(255,${160 + Math.floor(rng() * 80)},${50 + Math.floor(rng() * 70)},${0.35 + rng() * 0.6})`;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * d, Math.sin(a) * d, 0.8 + rng() * 2.4, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

function makeGlow() {
  const s = 128;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.16, 'rgba(255,245,218,0.94)');
  g.addColorStop(0.4, 'rgba(255,196,115,0.4)');
  g.addColorStop(0.72, 'rgba(255,145,55,0.1)');
  g.addColorStop(1, 'rgba(255,120,30,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  return c;
}

function makeSmoke() {
  const s = 128;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  const rng = mulberry32(998);
  for (let i = 0; i < 9; i++) {
    const x = 34 + rng() * 60;
    const y = 34 + rng() * 60;
    const r = 22 + rng() * 26;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,0.26)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.11)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  }
  return c;
}

function makeSpark() {
  const s = 48;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,238,180,0.95)');
  g.addColorStop(0.6, 'rgba(255,150,50,0.45)');
  g.addColorStop(1, 'rgba(255,90,20,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  return c;
}

function makeDecal(type) {
  const s = 96;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  const rng = mulberry32(type === 'metal' ? 31 : type === 'wood' ? 52 : 73);
  ctx.translate(s / 2, s / 2);

  // Soot / dust halo
  const halo = ctx.createRadialGradient(0, 0, 2, 0, 0, s * 0.46);
  if (type === 'metal') {
    halo.addColorStop(0, 'rgba(12,10,9,0.95)');
    halo.addColorStop(0.28, 'rgba(40,34,28,0.72)');
    halo.addColorStop(0.55, 'rgba(110,104,94,0.3)');
    halo.addColorStop(1, 'rgba(110,104,94,0)');
  } else if (type === 'wood') {
    halo.addColorStop(0, 'rgba(17,10,5,0.96)');
    halo.addColorStop(0.32, 'rgba(74,45,22,0.65)');
    halo.addColorStop(0.68, 'rgba(140,100,62,0.22)');
    halo.addColorStop(1, 'rgba(140,100,62,0)');
  } else {
    halo.addColorStop(0, 'rgba(18,16,14,0.95)');
    halo.addColorStop(0.3, 'rgba(78,74,67,0.68)');
    halo.addColorStop(0.62, 'rgba(176,167,148,0.27)');
    halo.addColorStop(1, 'rgba(176,167,148,0)');
  }
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, s * 0.46, 0, Math.PI * 2);
  ctx.fill();

  // Jagged rim
  ctx.beginPath();
  const pts = 16;
  for (let i = 0; i < pts; i++) {
    const a = (i / pts) * Math.PI * 2;
    const r = (i % 2 === 0 ? 11 : 7) + rng() * 3.5;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = 'rgba(8,7,7,0.98)';
  ctx.fill();

  if (type === 'metal') {
    // Bright exposed alloy lip
    for (let i = 0; i < 13; i++) {
      const a = rng() * Math.PI * 2;
      const r = 10 + rng() * 7;
      ctx.strokeStyle = `rgba(205,202,190,${0.35 + rng() * 0.45})`;
      ctx.lineWidth = 0.8 + rng() * 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, r, a, a + 0.15 + rng() * 0.4);
      ctx.stroke();
    }
    // Little scorch rays
    for (let i = 0; i < 10; i++) {
      const a = rng() * Math.PI * 2;
      const len = 14 + rng() * 19;
      ctx.strokeStyle = `rgba(30,27,24,${0.25 + rng() * 0.35})`;
      ctx.lineWidth = 1 + rng() * 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 9, Math.sin(a) * 9);
      ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
      ctx.stroke();
    }
  } else if (type === 'wood') {
    // Pale splinters
    for (let i = 0; i < 14; i++) {
      const a = rng() * Math.PI * 2;
      const r1 = 8 + rng() * 7;
      const r2 = r1 + 8 + rng() * 16;
      ctx.strokeStyle = `rgba(198,153,96,${0.3 + rng() * 0.45})`;
      ctx.lineWidth = 0.9 + rng() * 1.5;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.lineTo(Math.cos(a + (rng() - 0.5) * 0.2) * r2, Math.sin(a) * r2);
      ctx.stroke();
    }
  } else {
    // Crumbly concrete chips
    for (let i = 0; i < 12; i++) {
      const a = rng() * Math.PI * 2;
      const r = 12 + rng() * 16;
      ctx.fillStyle = `rgba(186,177,158,${0.18 + rng() * 0.34})`;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * r, Math.sin(a) * r, 1 + rng() * 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return c;
}

/* ----------------------------- Public API ----------------------------- */

export function createTextures(renderer, { integrated = false } = {}) {
  const aniso = Math.min(integrated ? 4 : 8, renderer.capabilities.getMaxAnisotropy());
  const rng = mulberry32(1337);

  const floorCanvas = makeConcreteFloor(rng);
  const concreteCanvas = makeConcrete(rng);
  const steelCanvas = makeBrushedSteel(rng);
  const hazardCanvas = makeHazard(rng);
  const woodCanvas = makeWood(rng, { size: 512, base: '#603b22', dark: '#2f1b0f', light: '#94683f', grainCount: 86 });
  const rifleWoodCanvas = makeLaminatedWood(mulberry32(4711), 512);
  const rifleGripCanvas = makeCheckeredGrip(mulberry32(76239), 256);

  const containerDefs = {
    teal: ['#22514c', '#143936', '#4f8278', '#9a5634'],
    rust: ['#994827', '#6d2d19', '#cc7d4c', '#d4915c'],
    blue: ['#2a4f6c', '#19354b', '#5d86a3', '#9b5d38'],
    olive: ['#4b5437', '#303924', '#7c875a', '#985a34'],
    sand: ['#98805d', '#67543a', '#c3ac83', '#8d4e2e'],
    gray: ['#565d63', '#373d42', '#8d979e', '#9a5732'],
  };

  const textures = {
    floor: toTexture(floorCanvas, { repeat: [14, 14], anisotropy: aniso }),
    concrete: toTexture(concreteCanvas, { repeat: [1, 1], anisotropy: aniso }),
    hazard: toTexture(hazardCanvas, { repeat: [1, 1], anisotropy: aniso }),
    wood: toTexture(woodCanvas, { repeat: [1, 1], anisotropy: aniso }),
    rifleWood: toTexture(rifleWoodCanvas, { repeat: [1, 1], anisotropy: aniso }),
    rifleGrip: toTexture(rifleGripCanvas, { repeat: [2, 2], anisotropy: aniso }),
    steel: toTexture(steelCanvas, { repeat: [1, 1], anisotropy: aniso }),
    wall: toTexture(makeWeatheredMetal(mulberry32(810), '#38444d', '#1b2329', '#6a7c86', '#885234'), { repeat: [1, 1], anisotropy: aniso }),
    containers: {},
    flash: toTexture(makeFlash(), { clamp: true, anisotropy: 1 }),
    glow: toTexture(makeGlow(), { clamp: true, anisotropy: 1 }),
    smoke: toTexture(makeSmoke(), { clamp: true, srgb: false, anisotropy: 1 }),
    spark: toTexture(makeSpark(), { clamp: true, anisotropy: 1 }),
    decalMetal: toTexture(makeDecal('metal'), { clamp: true, anisotropy: aniso }),
    decalConcrete: toTexture(makeDecal('concrete'), { clamp: true, anisotropy: aniso }),
    decalWood: toTexture(makeDecal('wood'), { clamp: true, anisotropy: aniso }),
    buildings: [],
    signBakal: null,
    signWorks: null,
    signCaution: null,
    signBay: null,
  };

  // Container skins
  let seed = 200;
  for (const [key, [base, dark, light, rust]] of Object.entries(containerDefs)) {
    textures.containers[key] = toTexture(makeWeatheredMetal(mulberry32(seed++), base, dark, light, rust), {
      repeat: [1, 1],
      anisotropy: aniso,
    });
  }

  // Distant skyline facades
  for (let i = 0; i < 6; i++) {
    const b = makeBuilding(mulberry32(900 + i * 13), {
      cols: 5 + (i % 3) * 2,
      rows: 10 + (i % 4) * 2,
      base: i % 2 === 0 ? '#101823' : '#14161d',
      litChance: 0.19 + (i % 3) * 0.05,
      warm: i % 3 !== 0,
    });
    textures.buildings.push(toTexture(b, { clamp: true, anisotropy: 4 }));
  }

  // Sign textures use the display fonts once they are ready.
  textures.signBakal = makeTextTexture('BAKAL WORKS', {
    width: 1024,
    height: 256,
    fontSize: 176,
    color: '#f1e3ca',
    font: '900',
    letterSpacing: 10,
    underline: '#ff9a3c',
    sub: 'FOUNDRY // EST. 1974',
  });
  textures.signWorks = makeTextTexture('BAY 07', {
    width: 512,
    height: 256,
    fontSize: 150,
    color: '#e8d9bd',
    font: '800',
    letterSpacing: 8,
    align: 'center',
    sub: 'HEAVY METAL ZONE',
  });
  textures.signCaution = makeTextTexture('CAUTION // HOT METAL', {
    width: 1024,
    height: 128,
    fontSize: 72,
    color: '#17130f',
    font: '800',
    letterSpacing: 5,
    background: '#dba432',
    align: 'center',
  });
  textures.signBay = makeTextTexture('NO ALLIES', {
    width: 512,
    height: 160,
    fontSize: 86,
    color: '#f2e4ca',
    font: '800',
    letterSpacing: 6,
    underline: '#ff9a3c',
  });

  return textures;
}

/**
 * Draw a transparent sign texture. Canvas letterSpacing is supported by modern
 * browsers; the fallback simply ignores it.
 */
export function makeTextTexture(text, opts = {}) {
  const {
    width = 512,
    height = 128,
    fontSize = 72,
    color = '#f4e8d2',
    font = '800',
    letterSpacing = 2,
    align = 'left',
    background = null,
    underline = null,
    sub = null,
  } = opts;
  const c = makeCanvas(width, height);
  const ctx = c.getContext('2d');
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
    // worn paint texture on solid signs
    const rng = mulberry32(513);
    for (let i = 0; i < 90; i++) {
      ctx.fillStyle = `rgba(25,20,15,${rng() * 0.12})`;
      ctx.fillRect(rng() * width, rng() * height, 4 + rng() * 36, 1 + rng() * 4);
    }
  }
  ctx.textBaseline = 'middle';
  ctx.textAlign = align;
  ctx.fillStyle = color;
  try {
    ctx.letterSpacing = `${letterSpacing}px`;
  } catch {
    /* optional */
  }
  const mainY = sub ? height * 0.43 : height * 0.52;
  ctx.font = `${font} ${fontSize}px "Barlow Condensed", "Arial Narrow", Impact, sans-serif`;
  const x = align === 'center' ? width / 2 : align === 'right' ? width - 12 : 8;
  ctx.fillText(text, x, mainY);

  if (underline) {
    const m = ctx.measureText(text);
    const uw = Math.min(m.width, width - 20);
    const ux = align === 'center' ? width / 2 - uw / 2 : 8;
    ctx.fillStyle = underline;
    ctx.fillRect(ux, mainY + fontSize * 0.48, uw, Math.max(4, fontSize * 0.045));
  }
  if (sub) {
    ctx.fillStyle = 'rgba(232,214,184,0.62)';
    ctx.font = `500 ${Math.max(18, Math.floor(fontSize * 0.21))}px "IBM Plex Mono", monospace`;
    ctx.fillText(sub, x, height * 0.82);
  }
  const tex = toTexture(c, { clamp: true, anisotropy: 8 });
  tex.userData = { aspect: width / height };
  return tex;
}
