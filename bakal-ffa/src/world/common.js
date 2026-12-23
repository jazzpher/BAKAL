import * as THREE from 'three';

/** A capped cylinder stretched between two world-space points. */
export function cylinderBetween(a, b, radius, material, radialSegments = 10, castShadow = true) {
  const start = a.isVector3 ? a : new THREE.Vector3(a[0], a[1], a[2]);
  const end = b.isVector3 ? b : new THREE.Vector3(b[0], b[1], b[2]);
  const dir = new THREE.Vector3().subVectors(end, start);
  const length = dir.length();
  const geo = new THREE.CylinderGeometry(radius, radius, length, radialSegments, 1, false);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.copy(start).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  return mesh;
}

export function addCollider(colliders, minX, maxX, minY, maxY, minZ, maxZ, surface = 'metal', kind = 'prop', extra = {}) {
  const c = { minX, maxX, minY, maxY, minZ, maxZ, surface, kind, ...extra };
  colliders.push(c);
  return c;
}

export function makeGlowSprite(texture, color, scale, opacity = 0.7, additive = true) {
  const material = new THREE.SpriteMaterial({
    map: texture,
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    toneMapped: false,
    fog: false,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(scale, scale, 1);
  return sprite;
}

export function setShadow(obj, cast = true, receive = true) {
  obj.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = cast;
      o.receiveShadow = receive;
    }
  });
  return obj;
}
