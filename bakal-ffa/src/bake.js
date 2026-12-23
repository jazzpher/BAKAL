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
