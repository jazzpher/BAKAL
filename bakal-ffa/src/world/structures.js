import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { addCollider, cylinderBetween, makeGlowSprite } from './common.js';
import { mulberry32 } from '../textures.js';

function makeWindowTexture(seed, cols = 4, rows = 3) {
  const w = 192;
  const h = 120;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  const rng = mulberry32(seed);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#ffd389');
  g.addColorStop(0.52, '#df8e44');
  g.addColorStop(1, '#8d4925');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  const cw = w / cols;
  const ch = h / rows;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      if (rng() < 0.22) {
        ctx.fillStyle = `rgba(20,16,18,${0.42 + rng() * 0.35})`;
        ctx.fillRect(col * cw + 3, r * ch + 3, cw - 6, ch - 6);
      } else if (rng() < 0.32) {
        // blinds or dirty glass
        ctx.fillStyle = 'rgba(55,30,18,0.26)';
        for (let y = r * ch + 5; y < (r + 1) * ch - 5; y += 5) ctx.fillRect(col * cw + 4, y, cw - 8, 1.6);
      }
    }
  }

  // Mullions and heavy outer frame
  ctx.fillStyle = '#15171a';
  for (let col = 1; col < cols; col++) ctx.fillRect(col * cw - 3, 0, 6, h);
  for (let r = 1; r < rows; r++) ctx.fillRect(0, r * ch - 3, w, 6);
  ctx.lineWidth = 10;
  ctx.strokeStyle = '#15171a';
  ctx.strokeRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function addCable(ctx, a, b, sag = 1.2, radius = 0.026) {
  const start = new THREE.Vector3(...a);
  const end = new THREE.Vector3(...b);
  const mid = start.clone().add(end).multiplyScalar(0.5);
  mid.y -= sag;
  const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
  const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 22, radius, 5, false), ctx.mats.cable);
  ctx.scene.add(mesh);
}

export function createArenaShell(ctx) {
  const { scene, textures, mats, colliders } = ctx;

  /* ----------------------------- Concrete floor ----------------------------- */
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(128, 128), mats.floor);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  /* ----------------------------- Perimeter walls ----------------------------- */
  const wallGeoLong = new THREE.BoxGeometry(8.04, 4.8, 0.75);
  const centers = [-28, -20, -12, -4, 4, 12, 20, 28];
  for (const pos of centers) {
    for (const side of [-1, 1]) {
      const northSouth = new THREE.Mesh(wallGeoLong, mats.wall);
      northSouth.position.set(pos, 2.4, side * 31.0);
      northSouth.receiveShadow = true;
      scene.add(northSouth);

      const eastWest = new THREE.Mesh(wallGeoLong, mats.wall);
      eastWest.position.set(side * 31.0, 2.4, pos);
      eastWest.rotation.y = Math.PI / 2;
      eastWest.receiveShadow = true;
      scene.add(eastWest);
    }
  }

  // Concrete skirting, top rails and steel columns
  const baseLong = new THREE.BoxGeometry(62.4, 0.62, 0.24);
  const baseSide = new THREE.BoxGeometry(0.24, 0.62, 62.4);
  for (const side of [-1, 1]) {
    const b1 = new THREE.Mesh(baseLong, mats.concreteBase);
    b1.position.set(0, 0.31, side * 30.55);
    b1.receiveShadow = true;
    scene.add(b1);
    const b2 = new THREE.Mesh(baseSide, mats.concreteBase);
    b2.position.set(side * 30.55, 0.31, 0);
    b2.receiveShadow = true;
    scene.add(b2);

    const rail1 = new THREE.Mesh(new THREE.BoxGeometry(62.5, 0.16, 0.26), mats.column);
    rail1.position.set(0, 4.88, side * 30.62);
    scene.add(rail1);
    const rail2 = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.16, 62.5), mats.column);
    rail2.position.set(side * 30.62, 4.88, 0);
    scene.add(rail2);
  }
  for (const pos of centers) {
    for (const side of [-1, 1]) {
      const col1 = new THREE.Mesh(new THREE.BoxGeometry(0.34, 5.02, 0.38), mats.column);
      col1.position.set(pos, 2.51, side * 30.63);
      col1.castShadow = true;
      col1.receiveShadow = true;
      scene.add(col1);
      const col2 = new THREE.Mesh(new THREE.BoxGeometry(0.38, 5.02, 0.34), mats.column);
      col2.position.set(side * 30.63, 2.51, pos);
      col2.castShadow = true;
      col2.receiveShadow = true;
      scene.add(col2);
    }
  }

  // Boundary hitscan boxes
  addCollider(colliders, -33, 33, 0, 5.0, -33, -30.5, 'metal', 'wall');
  addCollider(colliders, -33, 33, 0, 5.0, 30.5, 33, 'metal', 'wall');
  addCollider(colliders, -33, -30.5, 0, 5.0, -33, 33, 'metal', 'wall');
  addCollider(colliders, 30.5, 33, 0, 5.0, -33, 33, 'metal', 'wall');

  /* ----------------------------- Foundry facade (north) ----------------------------- */
  const factory = new THREE.Group();
  const main = new THREE.Mesh(new THREE.BoxGeometry(29, 10.8, 6), mats.facade);
  main.position.set(0, 5.4, -35.0);
  main.receiveShadow = true;
  factory.add(main);

  const parapet = new THREE.Mesh(new THREE.BoxGeometry(29.5, 0.36, 6.4), mats.column);
  parapet.position.set(0, 10.96, -35.0);
  factory.add(parapet);
  const penthouse = new THREE.Mesh(new THREE.BoxGeometry(12.5, 2.3, 4.6), mats.facade);
  penthouse.position.set(-5.2, 12.2, -36.0);
  penthouse.receiveShadow = true;
  factory.add(penthouse);
  const pentRoof = new THREE.Mesh(new THREE.BoxGeometry(12.9, 0.25, 4.95), mats.column);
  pentRoof.position.set(-5.2, 13.44, -36.0);
  factory.add(pentRoof);

  // Rooftop water tank silhouette
  const tankMat = mats.tank;
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.55, 2.4, 14), tankMat);
  tank.position.set(8.2, 12.85, -36.2);
  factory.add(tank);
  const tankRoof = new THREE.Mesh(new THREE.ConeGeometry(1.7, 0.9, 14), mats.column);
  tankRoof.position.set(8.2, 14.5, -36.2);
  factory.add(tankRoof);
  for (const [lx, lz] of [
    [-1.0, -1.0],
    [1.0, -1.0],
    [-1.0, 1.0],
    [1.0, 1.0],
  ]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.5, 0.12), mats.column);
    leg.position.set(8.2 + lx, 10.95, -36.2 + lz);
    factory.add(leg);
  }

  // Warm paned windows above the wall
  const winTexA = makeWindowTexture(31, 4, 3);
  const winTexB = makeWindowTexture(77, 5, 3);
  const winMatA = new THREE.MeshBasicMaterial({ map: winTexA, color: new THREE.Color(1.3, 1.1, 0.95), toneMapped: false, fog: true });
  const winMatB = new THREE.MeshBasicMaterial({ map: winTexB, color: new THREE.Color(1.15, 1.0, 0.9), toneMapped: false, fog: true });
  for (const [wx, mat, ww] of [
    [-11.1, winMatA, 2.8],
    [-6.9, winMatB, 2.6],
    [6.9, winMatA, 2.6],
    [11.1, winMatB, 2.8],
  ]) {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(ww + 0.28, 2.12, 0.12), mats.column);
    frame.position.set(wx, 6.22, -31.98);
    factory.add(frame);
    const win = new THREE.Mesh(new THREE.PlaneGeometry(ww, 1.86), mat);
    win.position.set(wx, 6.22, -31.9);
    factory.add(win);
  }

  // Big foundry sign
  const signBacking = new THREE.Mesh(new THREE.BoxGeometry(14.25, 3.85, 0.16), mats.column);
  signBacking.position.set(0, 8.92, -31.95);
  factory.add(signBacking);
  const signMat = new THREE.MeshBasicMaterial({ map: textures.signBakal, transparent: true, depthWrite: false, color: 0xeee2cf, fog: true });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(13.6, 3.4), signMat);
  sign.position.set(0, 8.92, -31.85);
  factory.add(sign);

  // Two facade flood lamps (visual glow only; the furnace lights this side)
  for (const fx of [-12.4, 12.4]) {
    const fixture = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.28, 0.42), mats.column);
    fixture.position.set(fx, 9.9, -31.55);
    factory.add(fixture);
    const bulb = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.22), mats.lampBulb);
    bulb.position.set(fx, 9.72, -31.32);
    bulb.rotation.x = Math.PI / 2;
    factory.add(bulb);
    const halo = makeGlowSprite(textures.glow, 0xffb15c, 2.3, 0.62);
    halo.position.set(fx, 9.65, -31.25);
    factory.add(halo);
  }

  scene.add(factory);

  /* ----------------------------- Overhead cables ----------------------------- */
  addCable(ctx, [-27.25, 6.38, -27.25], [-12.8, 9.7, -32.25], 1.3, 0.028);
  addCable(ctx, [-27.05, 6.26, -27.1], [-13.6, 9.35, -32.25], 1.8, 0.022);
  addCable(ctx, [27.25, 6.38, -27.25], [12.8, 9.7, -32.25], 1.25, 0.028);
  addCable(ctx, [27.05, 6.26, -27.1], [13.6, 9.35, -32.25], 1.75, 0.022);

  /* ----------------------------- Painted markings (merged) ----------------------------- */
  const yellowGeos = [];
  // Segmented safety ring around the cauldron
  for (let i = 0; i < 4; i++) {
    const g = new THREE.RingGeometry(3.08, 3.23, 18, 1, i * (Math.PI / 2) + 0.1, Math.PI / 2 - 0.2);
    g.rotateX(-Math.PI / 2);
    g.translate(0, 0.02, 0);
    yellowGeos.push(g);
  }
  // Worn lane edges
  for (const lx of [-2.3, 2.3]) {
    const g = new THREE.PlaneGeometry(0.11, 17.6);
    g.rotateX(-Math.PI / 2);
    g.translate(lx, 0.017, 17.7);
    yellowGeos.push(g);
  }
  // Worn hazard brackets around each corner lamp base
  for (const [px, pz] of [
    [-28, -28],
    [28, -28],
    [-28, 28],
    [28, 28],
  ]) {
    const g = new THREE.RingGeometry(0.62, 0.74, 20);
    g.rotateX(-Math.PI / 2);
    g.translate(px, 0.018, pz);
    yellowGeos.push(g);
  }
  const yellowMesh = new THREE.Mesh(mergeGeometries(yellowGeos, false), mats.paintYellow);
  yellowMesh.userData.noBake = true;
  scene.add(yellowMesh);

  // Crosswalk from the south gate to the cauldron
  const whiteGeos = [];
  for (let i = 0; i < 6; i++) {
    const g = new THREE.PlaneGeometry(3.2, 0.34);
    g.rotateX(-Math.PI / 2);
    g.translate(0, 0.018, 22.1 + i * 0.82);
    whiteGeos.push(g);
  }
  const whiteMesh = new THREE.Mesh(mergeGeometries(whiteGeos, false), mats.paintWhite);
  whiteMesh.userData.noBake = true;
  scene.add(whiteMesh);

  /* ----------------------------- Puddles (merged) ----------------------------- */
  const puddles = [
    [-5.4, 14.0, 2.5, 1.2, 0.4],
    [7.4, -12.7, 2.0, 0.95, 0.9],
    [19.7, 3.0, 2.2, 1.1, 0.3],
    [-20.5, 4.2, 1.9, 1.0, 1.1],
    [1.9, 19.2, 1.5, 0.72, 0.5],
    [-13.6, -8.3, 2.3, 1.15, 0.2],
    [13.4, 21.6, 2.1, 0.95, 1.4],
    [-1.6, -14.6, 1.7, 0.8, 0.6],
  ];
  const puddleGeos = puddles.map(([px, pz, sx, sz, rot]) => {
    const g = new THREE.CircleGeometry(1, 26);
    g.rotateX(-Math.PI / 2);
    g.scale(sx, 1, sz);
    g.rotateY(rot);
    g.translate(px, 0.015, pz);
    return g;
  });
  const puddleMesh = new THREE.Mesh(mergeGeometries(puddleGeos, false), mats.puddle);
  puddleMesh.renderOrder = 1;
  puddleMesh.userData.noBake = true;
  scene.add(puddleMesh);
}
