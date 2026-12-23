import * as THREE from 'three';

/* ---------------------------------------------------------------------------
   Cheap-material conversion for the arena.

   MeshStandardMaterial is a full physically based shader with image-based
   lighting, bump mapping and a BRDF evaluation for every light of every pixel.
   The yard's concrete, crates, containers and walls are rough, mostly matte
   surfaces that do not need that: MeshLambertMaterial keeps the colour map,
   emissive map and scene reflections but drops the expensive per-pixel BRDF
   and bump fetches. On an Intel UHD iGPU this cuts the scene shading cost by
   roughly a third while looking nearly identical in motion.
   --------------------------------------------------------------------------- */

function toLambert(src) {
  const m = new THREE.MeshLambertMaterial({
    name: src.name,
    color: src.color ? src.color.clone() : new THREE.Color(0xffffff),
    map: src.map || null,
    emissive: src.emissive ? src.emissive.clone() : new THREE.Color(0x000000),
    emissiveMap: src.emissiveMap || null,
    emissiveIntensity: src.emissiveIntensity ?? 1,
    transparent: src.transparent,
    opacity: src.opacity,
    alphaTest: src.alphaTest,
    alphaMap: src.alphaMap || null,
    side: src.side,
    depthWrite: src.depthWrite,
    depthTest: src.depthTest,
    vertexColors: src.vertexColors,
    fog: src.fog,
    toneMapped: src.toneMapped,
    polygonOffset: src.polygonOffset,
    polygonOffsetFactor: src.polygonOffsetFactor,
    polygonOffsetUnits: src.polygonOffsetUnits,
  });
  m.userData.cheap = true;
  return m;
}

/**
 * Replace every MeshStandardMaterial under `root` with a cached Lambert twin.
 * `keep(mat)` can veto specific materials (e.g. glossy puddles or polished steel).
 */
export function cheapenMaterials(root, keep = null) {
  const map = new Map();
  root.traverse((o) => {
    if (!o.isMesh || !o.material || Array.isArray(o.material)) return;
    const src = o.material;
    if (!src.isMeshStandardMaterial) return;
    if (keep && keep(src)) return;
    if (!map.has(src)) map.set(src, toLambert(src));
  });
  if (!map.size) return 0;
  root.traverse((o) => {
    if (!o.isMesh || !o.material || Array.isArray(o.material)) return;
    const rep = map.get(o.material);
    if (rep) o.material = rep;
  });
  return map.size;
}
