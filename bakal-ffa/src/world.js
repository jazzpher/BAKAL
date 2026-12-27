import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createSky, createSkyline } from './world/atmosphere.js';
import { createArenaShell } from './world/structures.js';
import { addContainer, addBarrier } from './world/props.js';
import { createCatwalks } from './world/catwalks.js';
import { addDrum, addLampPost, addFurnace, addGroundGlow } from './world/machines.js';
import { DestructibleManager } from './destructibles.js';
import { HazardManager } from './hazards.js';
import { raycastWorld, isCircleFree } from './physics.js';
import { mulberry32 } from './textures.js';
import { mergeRigidMeshes, mergeTintedRigidMeshes } from './bake.js';
import { cheapenMaterials } from './perf.js';

const FRAME_HEX = {
  teal: 0x143532,
  rust: 0x592817,
  blue: 0x173146,
  olive: 0x2f3723,
  sand: 0x5e4c33,
  gray: 0x32383d,
};
const RIB_HEX = {
  teal: 0x1d4641,
  rust: 0x76351e,
  blue: 0x24465f,
  olive: 0x3f4a2d,
  sand: 0x796244,
  gray: 0x454c53,
};

function makeMaterials(textures) {
  const steelBump = textures.steel;
  const mats = {};

  mats.floor = new THREE.MeshStandardMaterial({
    map: textures.floor,
    bumpMap: textures.floor,
    bumpScale: 0.065,
    color: 0xd2cec3,
    roughness: 0.87,
    metalness: 0.12,
    envMapIntensity: 0.35,
  });

  mats.wall = new THREE.MeshStandardMaterial({
    map: textures.wall,
    bumpMap: textures.wall,
    bumpScale: 0.04,
    color: 0xe2e7ed,
    roughness: 0.7,
    metalness: 0.34,
    envMapIntensity: 0.65,
  });

  const facadeTex = textures.wall.clone();
  facadeTex.repeat.set(3.2, 1.15);
  facadeTex.wrapS = THREE.RepeatWrapping;
  facadeTex.wrapT = THREE.RepeatWrapping;
  facadeTex.needsUpdate = true;
  mats.facade = new THREE.MeshStandardMaterial({
    map: facadeTex,
    bumpMap: facadeTex,
    bumpScale: 0.035,
    color: 0xa9b3be,
    roughness: 0.74,
    metalness: 0.3,
    envMapIntensity: 0.6,
  });

  mats.column = new THREE.MeshStandardMaterial({
    map: textures.steel,
    color: 0x444b54,
    roughness: 0.54,
    metalness: 0.66,
    bumpMap: textures.steel,
    bumpScale: 0.008,
    envMapIntensity: 0.9,
  });
  mats.tank = new THREE.MeshStandardMaterial({ color: 0x303a46, roughness: 0.72, metalness: 0.36 });
  mats.cable = new THREE.MeshStandardMaterial({ color: 0x0b0d10, roughness: 0.82, metalness: 0.25 });

  mats.steelBright = new THREE.MeshStandardMaterial({
    map: textures.steel,
    color: 0xf2f5f8,
    roughness: 0.3,
    metalness: 0.87,
    bumpMap: steelBump,
    bumpScale: 0.006,
    envMapIntensity: 1.45,
  });
  mats.steelDark = new THREE.MeshStandardMaterial({
    map: textures.steel,
    color: 0x636a72,
    roughness: 0.47,
    metalness: 0.73,
    bumpMap: steelBump,
    bumpScale: 0.007,
    envMapIntensity: 1.15,
  });

  mats.concrete = new THREE.MeshStandardMaterial({
    map: textures.concrete,
    bumpMap: textures.concrete,
    bumpScale: 0.04,
    color: 0xd0cbc0,
    roughness: 0.9,
    metalness: 0.06,
    envMapIntensity: 0.3,
  });
  mats.concreteBase = new THREE.MeshStandardMaterial({
    map: textures.concrete,
    bumpMap: textures.concrete,
    bumpScale: 0.035,
    color: 0xa5a196,
    roughness: 0.92,
    metalness: 0.05,
    envMapIntensity: 0.25,
  });

  mats.wood = new THREE.MeshStandardMaterial({
    map: textures.wood,
    bumpMap: textures.wood,
    bumpScale: 0.035,
    color: 0xffffff,
    roughness: 0.84,
    metalness: 0.03,
    envMapIntensity: 0.35,
  });
  mats.woodSlat = new THREE.MeshStandardMaterial({
    map: textures.wood,
    bumpMap: textures.wood,
    bumpScale: 0.03,
    color: 0xeed7b5,
    roughness: 0.82,
    metalness: 0.03,
    envMapIntensity: 0.35,
  });

  const hazardTex = textures.hazard.clone();
  hazardTex.repeat.set(2.3, 1);
  hazardTex.wrapS = THREE.RepeatWrapping;
  hazardTex.needsUpdate = true;
  mats.hazardStripe = new THREE.MeshStandardMaterial({
    map: hazardTex,
    roughness: 0.68,
    metalness: 0.12,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  mats.barrierCap = new THREE.MeshStandardMaterial({ color: 0xd3a036, roughness: 0.62, metalness: 0.16, envMapIntensity: 0.5 });

  mats.containerBody = {};
  mats.containerFrame = {};
  mats.containerRib = {};
  for (const key of Object.keys(FRAME_HEX)) {
    mats.containerBody[key] = new THREE.MeshStandardMaterial({
      map: textures.containers[key],
      bumpMap: textures.containers[key],
      bumpScale: 0.028,
      roughness: 0.58,
      metalness: 0.42,
      envMapIntensity: 0.75,
    });
    mats.containerFrame[key] = new THREE.MeshStandardMaterial({
      color: FRAME_HEX[key],
      roughness: 0.52,
      metalness: 0.56,
      envMapIntensity: 0.8,
    });
    mats.containerRib[key] = new THREE.MeshStandardMaterial({
      color: RIB_HEX[key],
      roughness: 0.5,
      metalness: 0.58,
      envMapIntensity: 0.8,
    });
  }

  mats.drum = {};
  const drumTints = { blue: 0x4b7697, rust: 0xb35933, olive: 0x727a50, gray: 0x7d858d };
  for (const [key, tint] of Object.entries(drumTints)) {
    mats.drum[key] = new THREE.MeshStandardMaterial({
      map: textures.steel,
      bumpMap: textures.steel,
      bumpScale: 0.008,
      color: tint,
      roughness: 0.48,
      metalness: 0.62,
      envMapIntensity: 1.0,
    });
  }
  mats.drumRing = new THREE.MeshStandardMaterial({ color: 0x2d3238, roughness: 0.46, metalness: 0.72, envMapIntensity: 1.0 });
  mats.drumLid = new THREE.MeshStandardMaterial({ map: textures.steel, color: 0x6e767f, roughness: 0.48, metalness: 0.74 });
  mats.fireCore = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.7, 0.85, 0.22), toneMapped: false });

  mats.lampPole = new THREE.MeshStandardMaterial({
    map: textures.steel,
    color: 0x3a4149,
    roughness: 0.48,
    metalness: 0.7,
    envMapIntensity: 1.0,
  });
  mats.lampBulb = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 2.1, 1.15), toneMapped: false, fog: false });

  mats.furnaceBody = new THREE.MeshStandardMaterial({
    map: textures.steel,
    bumpMap: textures.steel,
    bumpScale: 0.025,
    color: 0xa48770,
    roughness: 0.56,
    metalness: 0.58,
    envMapIntensity: 0.8,
  });
  mats.furnaceRib = new THREE.MeshStandardMaterial({
    map: textures.steel,
    color: 0x555b63,
    roughness: 0.46,
    metalness: 0.68,
    envMapIntensity: 1.0,
  });
  mats.furnacePipe = new THREE.MeshStandardMaterial({
    map: textures.steel,
    color: 0x4f555d,
    roughness: 0.5,
    metalness: 0.66,
    envMapIntensity: 0.95,
  });
  mats.furnaceVent = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.8, 0.9, 0.24), toneMapped: false });

  // Molten material is filled by the furnace builder's texture factory
  mats.molten = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.35, 1.15, 1.0), toneMapped: false, fog: false });

  mats.paintYellow = new THREE.MeshStandardMaterial({
    color: 0xdca936,
    roughness: 0.8,
    metalness: 0.08,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  mats.paintWhite = new THREE.MeshStandardMaterial({
    color: 0xcfc8b7,
    roughness: 0.82,
    metalness: 0.06,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  mats.puddle = new THREE.MeshStandardMaterial({
    color: 0x0b1117,
    roughness: 0.06,
    metalness: 0.92,
    transparent: true,
    opacity: 0.44,
    envMapIntensity: 1.35,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  return mats;
}

export function createWorld(scene, renderer, textures) {
  scene.fog = new THREE.FogExp2(0x171d2b, 0.0115);
  scene.background = new THREE.Color(0x070a10);
  textures.floor.repeat.set(20, 20);

  const colliders = [];
  const fires = [];
  const groundGlows = [];
  const mats = makeMaterials(textures);
  const ctx = { scene, textures, colliders, fires, groundGlows, mats };

  const sky = createSky(scene);
  const skyline = createSkyline(scene, textures);

  // Cool moon key with soft shadows
  const hemi = new THREE.HemisphereLight(0x8198c9, 0x2d2019, 0.82);
  scene.add(hemi);

  const moonLight = new THREE.DirectionalLight(0xa9beff, 2.15);
  moonLight.position.set(30, 38, -62);
  moonLight.target.position.set(0, 0, 0);
  // Static 1024 px map refreshed every other frame: 2048 px soft shadows were
  // the single biggest cost on integrated GPUs (~10 ms per frame on Intel UHD).
  moonLight.castShadow = true;
  moonLight.shadow.mapSize.set(1024, 1024);
  moonLight.shadow.radius = 2.4;
  moonLight.shadow.camera.left = -39;
  moonLight.shadow.camera.right = 39;
  moonLight.shadow.camera.top = 39;
  moonLight.shadow.camera.bottom = -39;
  moonLight.shadow.camera.near = 1;
  moonLight.shadow.camera.far = 140;
  moonLight.shadow.bias = -0.00035;
  moonLight.shadow.normalBias = 0.035;
  scene.add(moonLight);
  scene.add(moonLight.target);

  // Low warm bounce from the sunset side
  const warmFill = new THREE.DirectionalLight(0xffa666, 0.36);
  warmFill.position.set(-28, 12, 26);
  scene.add(warmFill);

  createArenaShell(ctx);
  const catwalks = createCatwalks(ctx);

  /* ----------------------------- Cover and landmarks ----------------------------- */
  const crateDefs = [];
  let nextStackId = 1;
  const registerCrateStack = (x, z, sizes, rotY = 0, baseY = 0) => {
    const stackId = nextStackId++;
    let y = baseY;
    for (let i = 0; i < sizes.length; i++) {
      const size = sizes[i];
      crateDefs.push({ x, z, size, rotY: rotY + (i % 2 ? 0.06 : -0.035), baseY: y, stackId, tier: i });
      y += size;
    }
  };

  addContainer(ctx, -17.0, -15.2, 0, 'teal', 2, 'rust');
  addContainer(ctx, 14.5, -15.6, 0, 'rust');
  addContainer(ctx, 17.1, -4.8, Math.PI / 2, 'blue');
  addContainer(ctx, -16.2, 11.8, 0, 'olive');
  addContainer(ctx, -9.4, 16.2, Math.PI / 2, 'rust');
  addContainer(ctx, 11.2, 15.8, 0, 'blue');
  addContainer(ctx, 13.4, 9.4, Math.PI / 2, 'sand');
  addContainer(ctx, -7.6, -3.0, Math.PI / 2, 'gray');
  addContainer(ctx, 6.9, 4.1, 0, 'teal');

  registerCrateStack(-12.4, -6.8, [1.25, 1.05], 0.12);
  registerCrateStack(-21.2, -9.2, [1.1], -0.18);
  registerCrateStack(8.4, -11.3, [1.2, 0.95], 0.1);
  registerCrateStack(21.3, -16.8, [1.15, 1.15], -0.08);
  registerCrateStack(-6.1, -19.0, [1.2, 1.0], 0.2);
  registerCrateStack(21.0, 2.2, [1.25], 0.16);
  registerCrateStack(-21.8, 18.1, [1.2, 1.0], -0.12);
  registerCrateStack(-3.4, 21.2, [1.15, 0.9], 0.08);
  registerCrateStack(18.2, 20.6, [1.25, 1.1], -0.14);
  registerCrateStack(3.6, -21.8, [1.2], 0.22);
  registerCrateStack(-18.2, -1.0, [1.05], -0.2);
  registerCrateStack(22.8, -8.8, [1.1], 0.1);
  registerCrateStack(4.2, 22.4, [1.1, 1.1], 0.06);
  // Tactical high-ground destructible crates on the 3 elevated catwalks
  registerCrateStack(0, -28.4, [1.0], 0.04, catwalks.deckTop);
  registerCrateStack(-28.3, 1.5, [1.0], 0.08, catwalks.deckTop);
  registerCrateStack(28.3, -1.5, [1.0], -0.06, catwalks.deckTop);

  addBarrier(ctx, -3.8, -9.6, true);
  addBarrier(ctx, 5.6, -8.8, true);
  addBarrier(ctx, -11.8, 3.2, false);
  addBarrier(ctx, 12.2, 1.6, false);
  addBarrier(ctx, -4.2, 10.4, true);
  addBarrier(ctx, 5.0, 12.0, true);
  addBarrier(ctx, 22.4, -11.8, true);
  addBarrier(ctx, -23.2, 10.8, false);
  addBarrier(ctx, -4.6, -23.0, true);

  const drumClusters = [
    [20.6, -1.1, 'blue'],
    [21.35, -1.25, 'gray'],
    [20.95, -1.9, 'olive'],
    [-22.8, -11.4, 'rust'],
    [-22.15, -11.55, 'olive'],
    [-22.5, -12.15, 'blue'],
    [-11.6, 22.3, 'blue'],
    [-10.95, 22.5, 'rust'],
    [-11.3, 23.1, 'gray'],
    [3.4, -25.4, 'olive'],
    [4.1, -25.5, 'rust'],
    [26.5, 16.0, 'rust'],
    [25.85, 16.4, 'blue'],
  ];
  for (const [x, z, color] of drumClusters) addDrum(ctx, x, z, color, false);
  addDrum(ctx, -23.8, -8.2, 'rust', true);
  addDrum(ctx, 22.2, 19.0, 'rust', true);
  // Fire-barrel bounce light, faked cheaply on the floor.
  addGroundGlow(ctx, -23.8, -8.2, 4.6, 0xff7a32, 0.42);
  addGroundGlow(ctx, 22.2, 19.0, 4.6, 0xff7a32, 0.42);

  // Only two sodium lamps carry a real PointLight (the furnace is the third).
  // The other two get an additive floor pool so the corner still reads as lit.
  const lamps = [];
  for (const [x, z, real] of [
    [-28, -28, true],
    [28, -28, false],
    [-28, 28, false],
    [28, 28, true],
  ]) {
    lamps.push(addLampPost(ctx, x, z, real));
    if (!real) {
      // Arm reaches ~1.85 m towards the centre of the yard.
      const len = Math.hypot(x, z) || 1;
      const px = x - (x / len) * 1.85;
      const pz = z - (z / len) * 1.85;
      addGroundGlow(ctx, px, pz, 13.5, 0xffa14e, 0.34);
    }
  }

  // Give the furnace its procedural molten surface before building it.
  mats.molten.map = (() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const g = c.getContext('2d');
    const rng = mulberry32(9931);
    const grad = g.createRadialGradient(128, 128, 4, 128, 128, 134);
    grad.addColorStop(0, '#fff3b8');
    grad.addColorStop(0.18, '#ffd154');
    grad.addColorStop(0.42, '#ff8d22');
    grad.addColorStop(0.68, '#d74912');
    grad.addColorStop(0.88, '#6f1e0b');
    grad.addColorStop(1, '#230b06');
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 36; i++) {
      const a = rng() * Math.PI * 2;
      const d = 18 + rng() * 102;
      const x = 128 + Math.cos(a) * d;
      const y = 128 + Math.sin(a) * d;
      const rx = 4 + rng() * 17;
      const ry = 3 + rng() * 10;
      g.save();
      g.translate(x, y);
      g.rotate(rng() * Math.PI);
      const cg = g.createRadialGradient(-rx * 0.25, -ry * 0.25, 1, 0, 0, Math.max(rx, ry));
      cg.addColorStop(0, 'rgba(105,32,10,0.78)');
      cg.addColorStop(0.6, 'rgba(45,15,8,0.82)');
      cg.addColorStop(1, 'rgba(20,8,6,0.15)');
      g.fillStyle = cg;
      g.beginPath();
      g.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    for (let i = 0; i < 22; i++) {
      const a = rng() * Math.PI * 2;
      const d = 30 + rng() * 75;
      const x = 128 + Math.cos(a) * d;
      const y = 128 + Math.sin(a) * d;
      const g2 = g.createRadialGradient(x, y, 0, x, y, 6 + rng() * 14);
      g2.addColorStop(0, 'rgba(255,232,140,0.55)');
      g2.addColorStop(0.5, 'rgba(255,158,48,0.3)');
      g2.addColorStop(1, 'rgba(255,100,20,0)');
      g.fillStyle = g2;
      g.fillRect(x - 24, y - 24, 48, 48);
    }
    const v = g.createRadialGradient(128, 128, 76, 128, 128, 136);
    v.addColorStop(0, 'rgba(12,6,5,0)');
    v.addColorStop(0.82, 'rgba(12,6,5,0.5)');
    v.addColorStop(1, 'rgba(8,5,5,0.95)');
    g.fillStyle = v;
    g.fillRect(0, 0, 256, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  })();
  mats.molten.needsUpdate = true;

  const furnace = addFurnace(ctx);

  /* ----------------------------- Floating dust ----------------------------- */
  const dustRng = mulberry32(31337);
  const dustCount = 280;
  const dustPositions = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    dustPositions[i * 3] = (dustRng() - 0.5) * 58;
    dustPositions[i * 3 + 1] = 0.3 + dustRng() * 7.2;
    dustPositions[i * 3 + 2] = (dustRng() - 0.5) * 58;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
  const dustMat = new THREE.PointsMaterial({
    map: textures.spark,
    color: 0xffd8a8,
    size: 0.065,
    transparent: true,
    opacity: 0.44,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
    toneMapped: false,
    fog: false,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  dust.frustumCulled = false;
  scene.add(dust);

  const destructibles = new DestructibleManager(scene, textures, colliders, crateDefs);

  /* ----------------------------- Explosive hazard barrels ----------------------------- */
  const barrelSlots = [
    // Chain pair 1 (West-Center)
    { primary: [-4.4, -4.8], fallbacks: [[-4.8, -5.6], [-3.8, -4.4]] },
    { primary: [-5.35, -5.4], fallbacks: [[-5.75, -6.2], [-4.75, -3.9]] },
    // Chain pair 2 (Southeast Depot)
    { primary: [7.2, 13.6], fallbacks: [[6.8, 12.8], [7.6, 12.4]] },
    { primary: [8.15, 13.0], fallbacks: [[7.8, 12.1], [8.5, 12.2]] },
    // North A flank (adjacent to crate (3.6, -21.8))
    { primary: [5.2, -20.4], fallbacks: [[5.4, -19.8], [4.9, -21.2]] },
    // Furnace Core B flank
    { primary: [8.8, -4.6], fallbacks: [[9.4, -4.8], [8.4, -3.6]] },
    // Northwest ramp choke
    { primary: [-13.6, -11.4], fallbacks: [[-13.0, -10.8], [-14.2, -10.8]] },
    // Southwest container choke
    { primary: [-12.2, 11.4], fallbacks: [[-12.6, 10.6], [-11.4, 10.8]] },
  ];
  const barrelDefs = [];
  for (let i = 0; i < barrelSlots.length; i++) {
    const slot = barrelSlots[i];
    let chosen = slot.primary;
    const candidates = [slot.primary, ...slot.fallbacks];
    for (const [bx, bz] of candidates) {
      if (isCircleFree(bx, bz, 0.5, colliders, 29.0)) {
        chosen = [bx, bz];
        break;
      }
    }
    barrelDefs.push({ x: chosen[0], z: chosen[1], y: 0, rotY: (i * 1.17) % (Math.PI * 2) });
  }
  const hazards = new HazardManager(scene, textures, colliders, barrelDefs);

  /* ----------------------------- Spawn points ----------------------------- */
  const rawSpawns = [
    [0, 26.6],
    [-24, 24],
    [24, 23.5],
    [-25.5, -2],
    [25.5, 2],
    [-25, -24.5],
    [24.5, -25],
    [-11, -25],
    [11, -25],
    [-24, 8],
    [24, 13],
    [-10, 25.5],
    [10, 25.5],
    [-4.5, -24.8],
    [4.5, 24.8],
    [25, -11],
  ];
  const spawnPoints = rawSpawns
    .filter(([x, z]) => isCircleFree(x, z, 0.6, colliders, 30.0))
    .map(([x, z]) => ({ x, z, yaw: Math.atan2(x, z) }));
  if (spawnPoints.length < 8) {
    throw new Error(`Arena needs at least 8 clear spawn points, found ${spawnPoints.length}`);
  }

  if (groundGlows.length) {
    const glowGeos = [];
    const tmpCol = new THREE.Color();
    for (const gl of groundGlows) {
      const g = new THREE.PlaneGeometry(1, 1);
      g.rotateX(-Math.PI / 2);
      g.scale(gl.size, 1, gl.size);
      g.translate(gl.x, 0.025, gl.z);
      tmpCol.set(gl.color).multiplyScalar(gl.opacity);
      const count = g.attributes.position.count;
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        colors[i * 3] = tmpCol.r;
        colors[i * 3 + 1] = tmpCol.g;
        colors[i * 3 + 2] = tmpCol.b;
      }
      g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      glowGeos.push(g);
    }
    const glowMat = new THREE.MeshBasicMaterial({
      map: textures.glow,
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: true,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const glowMesh = new THREE.Mesh(mergeGeometries(glowGeos, false), glowMat);
    glowMesh.renderOrder = 1;
    glowMesh.userData.noBake = true;
    scene.add(glowMesh);
  }

  // Rough yard surfaces do not need the full PBR shader: swap them for Lambert
  // twins (keeps colour maps, emissive detail and fog). Only mirror-like
  // materials such as the puddles and polished steel keep the physical shader.
  cheapenMaterials(scene, (m) => !m.transparent && (m.metalness || 0) >= 0.86);

  // Batch static arena, skyline, catwalks, and furnace meshes by material. Only live
  // animated meshes (molten disk, beacons marked noBake, sprites, sparks, sky
  // dome, floating dust) stay unmerged.
  const bakeSkip = new Set([sky.sky, sky.moon, sky.moonHalo, dust, destructibles.woodMesh, destructibles.strapMesh, destructibles.plankMesh, hazards.barrelMesh]);
  mergeRigidMeshes(scene, bakeSkip);
  mergeTintedRigidMeshes(scene, bakeSkip);

  function setQualityPreset(preset) {
    const isLow = preset === 'low';
    for (const lamp of lamps) {
      if (lamp && lamp.light) lamp.light.visible = !isLow;
    }
    moonLight.castShadow = !isLow;
    dust.visible = !isLow;
  }

  /* ----------------------------- Per-frame ambience ----------------------------- */
  function update(time, dt, camera = null) {
    if (camera) sky.sky.position.copy(camera.position);
    skyline.update(time);
    furnace.update(time, dt);
    for (const fire of fires) {
      const fl = 0.86 + 0.1 * Math.sin(time * 11.3 + fire.phase) + 0.055 * Math.sin(time * 23.1 + fire.phase * 2.3);
      if (fire.light) fire.light.intensity = fire.baseIntensity * fl;
      for (const { sprite, def } of fire.sprites) {
        const wob = Math.sin(time * def.speed + def.phase);
        const wob2 = Math.sin(time * def.speed * 1.83 + def.phase * 1.7);
        sprite.scale.setScalar(def.scale * (1 + wob * 0.09 + wob2 * 0.045));
        sprite.position.x = def.x + wob2 * 0.035;
        sprite.position.y = def.y + wob * 0.045;
        sprite.material.opacity = def.opacity * (0.88 + 0.1 * wob + 0.04 * wob2);
      }
    }
    if (dust.visible) {
      dust.rotation.y = time * 0.0055;
      dust.position.y = Math.sin(time * 0.22) * 0.12;
    }
  }

  return {
    colliders,
    spawnPoints,
    destructibles,
    hazards,
    catwalks,
    update,
    setQualityPreset,
    raycastWorld: (origin, dir, maxDist = 140) => raycastWorld(origin, dir, colliders, maxDist),
    sky: sky.sky,
    lamps,
    furnace,
    moonLight,
    hemi,
  };
}
