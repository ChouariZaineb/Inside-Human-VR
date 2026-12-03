/** Libère les ressources appartenant à un groupe qu'on retire définitivement de la scène. */
export function disposeSceneResources(root) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  root.traverse((object) => {
    if (object.isInstancedMesh) object.dispose();
    if (object.geometry) geometries.add(object.geometry);
    for (const material of [].concat(object.material ?? [])) materials.add(material);
  });
  for (const material of materials) {
    // Les cartes GLTF et les CanvasTexture sont stockées sur les matériaux.
    for (const value of Object.values(material)) {
      if (value?.isTexture) textures.add(value);
    }
    material.dispose();
  }
  for (const geometry of geometries) geometry.dispose();
  for (const texture of textures) texture.dispose();
}
