import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/* Static batching: collapses rigid, never-animated meshes into one draw call per
   material. The arena has hundreds of small procedural props, and without this
   pass every bolt, plank and corrugated panel costs its own draw call on the CPU. */

function attributeSignature(geometry) {
  return Object.keys(geometry.attributes)
    .sort()
    .map((name) => `${name}:${geometry.attributes[name].itemSize}`)
    .join(',');
}

/**
 * Merge all eligible meshes inside `root` into one mesh per material / shadow /
 * attribute layout. `skip` is a Set of objects whose subtrees stay untouched.
 * Only opaque, non-instanced, non-skinned meshes are merged; everything else is
 * left exactly where it was.
 */
export function mergeRigidMeshes(root, skip = new Set()) {
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const relMatrix = new THREE.Matrix4();
  const buckets = new Map();
  const victims = [];

  const visit = (obj) => {
    if (skip.has(obj)) return;
    if (obj !== root && (obj.isMesh || obj.isInstancedMesh || obj.isSkinnedMesh || obj.isSprite || obj.isPoints || obj.isLine)) {
      const m = obj;
      const mat = m.material;
      const eligible =
        m.isMesh &&
        !m.isInstancedMesh &&
        !m.isSkinnedMesh &&
        mat &&
        !Array.isArray(mat) &&
        mat.visible !== false &&
        !mat.transparent &&
        !m.userData.noBake &&
        m.geometry &&
        m.geometry.attributes &&
        m.geometry.attributes.position &&
        m.geometry.attributes.normal &&
        m.geometry.attributes.uv;
      if (eligible) {
        relMatrix.multiplyMatrices(invRoot, m.matrixWorld);
        const key = [
          mat.uuid,
          m.castShadow ? 1 : 0,
          m.receiveShadow ? 1 : 0,
          m.renderOrder || 0,
          attributeSignature(m.geometry),
          relMatrix.determinant() < 0 ? 'neg' : 'pos',
        ].join('|');
        let bucket = buckets.get(key);
        if (!bucket) {
          bucket = { material: mat, cast: m.castShadow, receive: m.receiveShadow, order: m.renderOrder || 0, geos: [] };
          buckets.set(key, bucket);
        }
        const src = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
        src.applyMatrix4(relMatrix);
        bucket.geos.push(src);
        victims.push(m);
        return; // do not descend into a merged mesh
      }
    }
    for (const child of obj.children.slice()) visit(child);
  };
  visit(root);

  // Detach the original meshes before inserting the baked ones.
  for (const m of victims) {
    if (m.parent) m.parent.remove(m);
  }

  let merged = 0;
  for (const bucket of buckets.values()) {
    const geometry = bucket.geos.length === 1 ? bucket.geos[0] : mergeGeometries(bucket.geos, false);
    if (!geometry) {
      // Extremely defensive fallback: this bucket is simply dropped. It should
      // never happen because the bucket key pins the attribute layout.
      continue;
    }
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();
    const mesh = new THREE.Mesh(geometry, bucket.material);
    mesh.castShadow = bucket.cast;
    mesh.receiveShadow = bucket.receive;
    mesh.renderOrder = bucket.order;
    mesh.matrixAutoUpdate = false;
    // Bounds are in the root's local space, so normal frustum culling works and
    // skips whole material batches that are behind the player.
    mesh.frustumCulled = true;
    mesh.name = `baked:${bucket.material.name || bucket.material.uuid.slice(0, 6)}`;
    root.add(mesh);
    merged++;
  }
  return { merged, absorbed: victims.length };
}

/**
 * Collapse several same-shape, colour-only materials into one vertex-coloured
 * mesh. Useful for characters: cloth, skin, pouches and boots are all matte
 * non-textured parts that only differ in tint, so a single draw call can carry
 * them all once their colours are baked into a vertex colour attribute.
 *
 * `materials` is the exact set of material objects to absorb; anything else
 * (and any subtree listed in `skip`) is left untouched. Call it after
 * mergeRigidMeshes so each material bucket has already been collapsed.
 */
export function mergeTintedMeshes(root, materials, targetMaterial, skip = new Set()) {
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const relMatrix = new THREE.Matrix4();
  const matSet = materials instanceof Set ? materials : new Set(materials);
  const geos = [];
  const victims = [];

  const visit = (obj) => {
    if (skip.has(obj)) return;
    if (obj !== root && (obj.isMesh || obj.isInstancedMesh || obj.isSkinnedMesh || obj.isSprite || obj.isPoints || obj.isLine)) {
      const m = obj;
      const mat = m.material;
      const eligible =
        m.isMesh &&
        !m.isInstancedMesh &&
        !m.isSkinnedMesh &&
        mat &&
        matSet.has(mat) &&
        !mat.transparent &&
        !m.userData.noBake &&
        m.geometry &&
        m.geometry.attributes &&
        m.geometry.attributes.position &&
        m.geometry.attributes.normal &&
        m.geometry.attributes.uv;
      if (eligible) {
        relMatrix.multiplyMatrices(invRoot, m.matrixWorld);
        const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
        g.applyMatrix4(relMatrix);
        // Replace any existing tint with this material's linear colour.
        const count = g.attributes.position.count;
        const colors = new Float32Array(count * 3);
        const c = mat.color;
        for (let i = 0; i < count; i++) {
          colors[i * 3] = c.r;
          colors[i * 3 + 1] = c.g;
          colors[i * 3 + 2] = c.b;
        }
        g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        geos.push(g);
        victims.push(m);
        return;
      }
    }
    for (const child of obj.children.slice()) visit(child);
  };
  visit(root);
  if (!geos.length) return 0;

  for (const m of victims) if (m.parent) m.parent.remove(m);
  const geometry = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
  if (!geometry) return 0;
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  const mesh = new THREE.Mesh(geometry, targetMaterial);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  mesh.frustumCulled = true;
  mesh.name = 'baked:tinted';
  root.add(mesh);
  return victims.length;
}

/**
 * Losslessly collapse static opaque MeshBasicMaterial / MeshLambertMaterial
 * meshes that share identical shader state and differ only by `mat.color`.
 * Each geometry's linear `mat.color` (including HDR values when
 * `toneMapped: false`) is baked into a vertex `color` attribute so output
 * pixels match the unmerged scene while eliminating dozens of draw calls.
 */
export function mergeTintedRigidMeshes(root, skip = new Set()) {
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const relMatrix = new THREE.Matrix4();
  const buckets = new Map();

  const visit = (obj) => {
    if (skip.has(obj)) return;
    if (obj !== root && (obj.isMesh || obj.isInstancedMesh || obj.isSkinnedMesh || obj.isSprite || obj.isPoints || obj.isLine)) {
      const m = obj;
      const mat = m.material;
      const matOk =
        mat &&
        !Array.isArray(mat) &&
        mat.visible !== false &&
        !mat.transparent &&
        !mat.alphaMap &&
        !mat.bumpMap &&
        !mat.envMap &&
        !mat.vertexColors &&
        !mat.polygonOffset &&
        (mat.alphaTest || 0) === 0 &&
        mat.blending === THREE.NormalBlending &&
        (mat.isMeshBasicMaterial ||
          (mat.isMeshLambertMaterial && !mat.emissiveMap && mat.emissive.r === 0 && mat.emissive.g === 0 && mat.emissive.b === 0));
      const eligible =
        m.isMesh &&
        !m.isInstancedMesh &&
        !m.isSkinnedMesh &&
        !m.userData.noBake &&
        matOk &&
        m.geometry &&
        m.geometry.attributes &&
        m.geometry.attributes.position &&
        m.geometry.attributes.normal &&
        m.geometry.attributes.uv &&
        !m.geometry.attributes.color;
      if (eligible) {
        relMatrix.multiplyMatrices(invRoot, m.matrixWorld);
        const key = [
          mat.type,
          mat.map ? mat.map.uuid : 'none',
          m.castShadow ? 1 : 0,
          m.receiveShadow ? 1 : 0,
          mat.side,
          mat.fog ? 1 : 0,
          mat.toneMapped ? 1 : 0,
          m.renderOrder || 0,
          attributeSignature(m.geometry),
          relMatrix.determinant() < 0 ? 'neg' : 'pos',
        ].join('|');
        let bucket = buckets.get(key);
        if (!bucket) {
          bucket = {
            sampleMat: mat,
            cast: m.castShadow,
            receive: m.receiveShadow,
            order: m.renderOrder || 0,
            items: [],
          };
          buckets.set(key, bucket);
        }
        bucket.items.push({ mesh: m, mat, relMatrix: relMatrix.clone() });
        return;
      }
    }
    for (const child of obj.children.slice()) visit(child);
  };
  visit(root);

  let merged = 0;
  let absorbed = 0;
  for (const bucket of buckets.values()) {
    if (bucket.items.length <= 1) continue;
    const geos = [];
    for (const item of bucket.items) {
      const g = item.mesh.geometry.index ? item.mesh.geometry.toNonIndexed() : item.mesh.geometry.clone();
      g.applyMatrix4(item.relMatrix);
      const count = g.attributes.position.count;
      const colors = new Float32Array(count * 3);
      const c = item.mat.color;
      for (let i = 0; i < count; i++) {
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }
      g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      geos.push(g);
    }
    const geometry = mergeGeometries(geos, false);
    if (!geometry) continue;
    for (const item of bucket.items) {
      if (item.mesh.parent) item.mesh.parent.remove(item.mesh);
    }
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();
    const s = bucket.sampleMat;
    const matOpts = {
      color: 0xffffff,
      vertexColors: true,
      map: s.map || null,
      side: s.side,
      fog: s.fog,
      toneMapped: s.toneMapped,
    };
    const mergedMat = s.isMeshBasicMaterial
      ? new THREE.MeshBasicMaterial(matOpts)
      : new THREE.MeshLambertMaterial(matOpts);
    const mesh = new THREE.Mesh(geometry, mergedMat);
    mesh.castShadow = bucket.cast;
    mesh.receiveShadow = bucket.receive;
    mesh.renderOrder = bucket.order;
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = true;
    mesh.name = 'baked:tint';
    root.add(mesh);
    merged++;
    absorbed += bucket.items.length;
  }
  return { merged, absorbed };
}
