import * as THREE from 'three';
import { mulberry32 } from '../textures.js';
import { makeGlowSprite } from './common.js';

const SKY_VERTEX = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAGMENT = /* glsl */ `
  varying vec3 vDir;

  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;

    vec3 top = vec3(0.014, 0.026, 0.066);
    vec3 upper = vec3(0.050, 0.070, 0.145);
    vec3 mid = vec3(0.185, 0.130, 0.205);
    vec3 horizon = vec3(0.66, 0.265, 0.135);
    vec3 ground = vec3(0.040, 0.040, 0.052);

    vec3 col = mix(mid, upper, smoothstep(0.06, 0.36, h));
    col = mix(col, top, smoothstep(0.3, 0.88, h));
    col = mix(horizon, col, smoothstep(-0.012, 0.085, h));

    // Afterglow toward the sunset azimuth
    vec2 dirFlat = normalize(vec2(d.x, d.z) + vec2(0.00001));
    vec2 sunFlat = normalize(vec2(-0.56, -0.83));
    float az = max(dot(dirFlat, sunFlat), 0.0);
    float low = exp(-abs(h - 0.03) * 10.5);
    col += vec3(1.0, 0.36, 0.12) * low * (0.12 + 0.72 * pow(az, 3.0));

    // Faint sun disc just below the horizon glow
    vec3 sunDir = normalize(vec3(-0.56, 0.035, -0.83));
    float sd = max(dot(d, sunDir), 0.0);
    col += vec3(1.0, 0.44, 0.17) * pow(sd, 28.0) * 0.48;
    col += vec3(1.0, 0.68, 0.38) * pow(sd, 220.0) * 0.85;

    // Distant city haze
    float haze = exp(-max(h, 0.0) * 14.0);
    col += vec3(0.12, 0.065, 0.075) * haze;

    col = mix(col, ground, smoothstep(-0.06, -0.3, h));

    float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
    col += (n - 0.5) * 0.012;

    gl_FragColor = vec4(max(col, 0.0), 1.0);
  }
`;

export function createSky(scene) {
  const skyGeo = new THREE.SphereGeometry(300, 40, 24);
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.renderOrder = -100;
  sky.frustumCulled = false;
  scene.add(sky);

  // Stars, clustered toward the zenith
  const rng = mulberry32(2407);
  const starCount = 240;
  const positions = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const az = rng() * Math.PI * 2;
    const y = 0.12 + rng() * 0.88;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const R = 265;
    positions[i * 3] = Math.cos(az) * r * R;
    positions[i * 3 + 1] = y * R;
    positions[i * 3 + 2] = Math.sin(az) * r * R;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0xd2ddff,
    size: 1.45,
    sizeAttenuation: false,
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  stars.frustumCulled = false;
  stars.renderOrder = -90;
  scene.add(stars);

  // Pale moon hanging over the yard
  const moonDir = new THREE.Vector3(0.36, 0.44, -0.82).normalize();
  const moonPos = moonDir.clone().multiplyScalar(248);
  const moon = new THREE.Mesh(
    new THREE.SphereGeometry(5.2, 24, 18),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(1.7, 1.75, 1.9), fog: false, toneMapped: false })
  );
  moon.position.copy(moonPos);
  scene.add(moon);

  const moonHalo = makeGlowSprite(
    (() => {
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 128;
      const ctx = c.getContext('2d');
      const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, 'rgba(225,235,255,0.72)');
      g.addColorStop(0.22, 'rgba(180,202,255,0.36)');
      g.addColorStop(0.55, 'rgba(135,160,230,0.12)');
      g.addColorStop(1, 'rgba(90,110,180,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 128, 128);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    })(),
    0xaec4ff,
    68,
    0.9
  );
  moonHalo.position.copy(moonPos).multiplyScalar(1.002);
  scene.add(moonHalo);

  return { sky, stars, moon, moonHalo };
}

const BUILDINGS = [
  { x: -48, z: -10, w: 15, h: 19, d: 11, tex: 0 },
  { x: -43, z: -30, w: 13, h: 25, d: 10, tex: 1 },
  { x: -44, z: 17, w: 17, h: 15, d: 12, tex: 2 },
  { x: -31, z: 46, w: 13, h: 21, d: 10, tex: 3 },
  { x: -8, z: 50, w: 18, h: 16, d: 12, tex: 4 },
  { x: 16, z: 48, w: 14, h: 23, d: 10, tex: 5 },
  { x: 40, z: 31, w: 16, h: 17, d: 11, tex: 1 },
  { x: 47, z: 6, w: 13, h: 22, d: 10, tex: 2 },
  { x: 44, z: -21, w: 15, h: 27, d: 11, tex: 3 },
  { x: 25, z: -48, w: 16, h: 19, d: 11, tex: 4 },
  { x: -21, z: -49, w: 15, h: 16, d: 10, tex: 5 },
];

export function createSkyline(scene, textures) {
  const group = new THREE.Group();
  const beacons = [];
  const rng = mulberry32(8821);
  const buildingMats = textures.buildings.map((t) => new THREE.MeshBasicMaterial({ map: t, fog: true }));
  const roofMat = new THREE.MeshBasicMaterial({ color: 0x0c1118, fog: true });
  const mastMat = new THREE.MeshBasicMaterial({ color: 0x0d1118, fog: true });

  BUILDINGS.forEach((b, i) => {
    const mat = buildingMats[b.tex % buildingMats.length];
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), mat);
    mesh.position.set(b.x, b.h / 2, b.z);
    mesh.rotation.y = Math.atan2(-b.x, -b.z) + (rng() - 0.5) * 0.12;
    group.add(mesh);

    // Rooftop block for silhouette variety
    if (i % 2 === 0) {
      const roof = new THREE.Mesh(new THREE.BoxGeometry(b.w * 0.38, 1.8 + rng() * 1.8, b.d * 0.5), roofMat);
      roof.position.set(b.x, b.h + 0.9, b.z);
      roof.rotation.y = mesh.rotation.y;
      group.add(roof);
    }

    // Red aircraft warning lights on the taller blocks
    if (b.h >= 22) {
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 4.4, 6), mastMat);
      mast.position.set(b.x, b.h + 2.2, b.z);
      group.add(mast);
      const beaconMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.0, 0.25, 0.14), fog: false, toneMapped: false });
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), beaconMat);
      beacon.position.set(b.x, b.h + 4.45, b.z);
      beacon.userData.noBake = true;
      group.add(beacon);
      beacons.push({ mat: beaconMat, phase: i * 1.7, speed: 1.25 + rng() * 0.4 });
    }
  });

  // Brick smokestacks rising behind the foundry
  const stacks = [
    { x: 21, z: -41, h: 25, rBottom: 1.55, rTop: 1.05, baseY: 0 },
    { x: -23, z: -43, h: 22, rBottom: 1.38, rTop: 0.95, baseY: 0 },
  ];
  const stackMat = new THREE.MeshStandardMaterial({ map: textures.concrete, color: 0x77757a, roughness: 0.9, metalness: 0.08 });
  const bandMat = new THREE.MeshStandardMaterial({ color: 0x25262b, roughness: 0.65, metalness: 0.35 });

  const smokeSprites = [];
  stacks.forEach((s, idx) => {
    const stack = new THREE.Mesh(new THREE.CylinderGeometry(s.rTop, s.rBottom, s.h, 16, 1), stackMat);
    stack.position.set(s.x, s.h / 2, s.z);
    group.add(stack);

    const collar = new THREE.Mesh(new THREE.CylinderGeometry(s.rTop + 0.2, s.rTop + 0.2, 0.55, 16), bandMat);
    collar.position.set(s.x, s.h - 0.35, s.z);
    group.add(collar);
    const band2 = new THREE.Mesh(new THREE.CylinderGeometry(s.rBottom * 0.9 + 0.12, s.rBottom * 0.9 + 0.12, 0.4, 16), bandMat);
    band2.position.set(s.x, s.h * 0.68, s.z);
    group.add(band2);

    const capMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 0.3, 0.15), fog: false, toneMapped: false });
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 6), capMat);
    cap.position.set(s.x, s.h + 0.22, s.z);
    cap.userData.noBake = true;
    group.add(cap);
    beacons.push({ mat: capMat, phase: idx * 2.1 + 0.4, speed: 1.05 + idx * 0.2 });

    // Four large puffs per stack instead of seven: these are huge alpha-blended
    // billboards, so fewer overlapping layers saves iGPU fill-rate without
    // changing the silhouette of the plume.
    for (let i = 0; i < 4; i++) {
      const smokeMat = new THREE.SpriteMaterial({
        map: textures.smoke,
        color: idx === 0 ? 0x778294 : 0x666f82,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.NormalBlending,
        fog: true,
      });
      const sprite = new THREE.Sprite(smokeMat);
      group.add(sprite);
      smokeSprites.push({
        sprite,
        baseX: s.x,
        baseY: s.h + 0.6,
        baseZ: s.z,
        phase: i / 4 + idx * 0.13,
        speed: 0.036 + idx * 0.007,
        drift: idx === 0 ? 1 : -1,
      });
    }
  });

  scene.add(group);

  function update(time) {
    for (const b of beacons) {
      const pulse = 0.2 + 0.8 * Math.pow(Math.max(0, Math.sin(time * b.speed + b.phase)), 8);
      b.mat.color.setRGB(3.0 * pulse + 0.12, 0.2 * pulse + 0.015, 0.12 * pulse + 0.01);
    }
    for (const s of smokeSprites) {
      const t = (time * s.speed + s.phase) % 1;
      const grow = t * t * (3 - 2 * t);
      s.sprite.position.set(
        s.baseX + s.drift * (1.0 + t * 13.0) + Math.sin(t * 8.0 + s.phase * 12.0) * (0.4 + t * 1.4),
        s.baseY + t * 17.0,
        s.baseZ - 1.2 + t * 2.6
      );
      const scale = 3.9 + grow * 14.5;
      s.sprite.scale.set(scale, scale, 1);
      s.sprite.material.opacity = Math.sin(Math.min(1, t * 1.05) * Math.PI) * 0.3 * (1 - t * 0.4);
    }
  }

  return { group, update };
}
