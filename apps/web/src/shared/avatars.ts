import { Box3, type Group, Mesh, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import party from "./party.json";

const files = import.meta.glob<string>("../../local/party/*.glb", {
  eager: true,
  query: "?url",
  import: "default",
});
const loader = new GLTFLoader();

/** Only bundled models. Feet at y=0, front toward +z, at most 1.82 units tall or wide. */
export async function loadAvatar(id: string): Promise<Group | null> {
  if (!party.characters.some((c) => c.id === id)) return null;
  const url = files[`../../local/party/${id}.glb`];
  if (!url) return null;
  const { scene, animations } = await loader.loadAsync(url);
  scene.animations = animations;
  const box = new Box3().setFromObject(scene);
  const size = box.getSize(new Vector3());
  const scale = 1.82 / Math.max(size.x, size.y);
  scene.scale.setScalar(scale);
  scene.position.y = -box.min.y * scale;
  scene.name = id;
  // Keep the centre of long-tailed models on their own tile.
  scene.position.x = (-(box.min.x + box.max.x) * scale) / 2;
  return scene;
}

export function release(model: Group) {
  model.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    node.geometry.dispose();
    for (const material of [node.material].flat()) {
      material.map?.dispose();
      material.dispose();
    }
  });
}

/** One cache per screen. Clones share geometry and materials but can pose independently. */
export class Cast {
  private readonly models = new Map<string, Promise<Group | null>>();

  async get(id: string) {
    let pending = this.models.get(id);
    if (!pending) {
      pending = loadAvatar(id).catch(() => {
        this.models.delete(id);
        return null;
      });
      this.models.set(id, pending);
    }
    const model = await pending;
    return model && this.models.get(id) === pending ? model.clone() : null;
  }

  dispose() {
    for (const pending of this.models.values()) void pending.then((model) => model && release(model));
    this.models.clear();
  }
}
