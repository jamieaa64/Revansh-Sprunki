import { Box3, Group, Mesh, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import party from "../../../shared/party.json";
import type { CharacterPack, Figure, Motion } from "../dancers.ts";
import { OriginalPack } from "./original.ts";

const files = import.meta.glob<string>("../../../../local/party/*.glb", {
  eager: true,
  query: "?url",
  import: "default",
});

// Each GLB is a static, self-contained export. Share geometry and materials, never poses.
function release(model: Group) {
  model.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    node.geometry.dispose();
    for (const material of [node.material].flat()) material.dispose();
  });
}

export class PartyPack implements CharacterPack {
  readonly id = party.id;
  private readonly original = new OriginalPack();
  private readonly figures: PartyFigure[] = [];
  private readonly models = new Map<string, Promise<Group>>();
  private readonly loader = new GLTFLoader();

  create(seat: number) {
    const figure = new PartyFigure(seat, this.original.create(seat));
    this.figures[seat] = figure;
    return figure;
  }

  choose(seat: number, id: string) {
    const figure = this.figures[seat]!;
    if (figure.id === id) return;
    figure.select(id);
    if (!party.characters.some((character) => character.id === id)) return;
    const url = files[`../../../../local/party/${id}.glb`];
    if (!url) return;
    let model = this.models.get(id);
    if (!model) {
      model = this.loader.loadAsync(url).then(({ scene }) => {
        const box = new Box3().setFromObject(scene);
        const size = box.getSize(new Vector3());
        const scale = Math.min(1.82 / size.y, 1.82 / size.x);
        scene.scale.setScalar(scale);
        scene.position.y = -box.min.y * scale;
        return scene;
      });
      this.models.set(id, model);
    }
    void model
      .then((source) => {
        if (figure.id === id && !figure.model) figure.mount(source.clone());
      })
      .catch(() => {
        if (this.models.get(id) === model) this.models.delete(id);
      });
  }

  dispose() {
    this.original.dispose();
    for (const model of this.models.values()) void model.then(release, () => {});
    this.models.clear();
  }
}

class PartyFigure implements Figure {
  readonly group = new Group();
  private readonly seat: number;
  private readonly fallback: Figure;
  private away = false;
  id = "";
  model: Group | null = null;
  private readonly pivot = new Group();

  constructor(seat: number, fallback: Figure) {
    this.seat = seat;
    this.fallback = fallback;
    this.group.add(fallback.group, this.pivot);
  }

  select(id: string) {
    this.id = id;
    this.pivot.clear();
    this.model = null;
    this.fallback.group.visible = true;
  }

  mount(model: Group) {
    this.model = model;
    this.pivot.add(model);
    this.fallback.group.visible = false;
  }

  set(here: boolean, away: boolean) {
    this.away = away;
    this.fallback.set(here, away);
  }

  pose(m: Motion) {
    if (!this.model) {
      const root = this.fallback.group;
      root.position.set(0, 0, 0);
      root.rotation.y = 0;
      this.fallback.pose(m);
      this.group.position.x += root.position.x;
      this.group.position.y += root.position.y;
      this.group.rotation.y += root.rotation.y;
      root.position.set(0, 0, 0);
      root.rotation.y = 0;
      return;
    }
    const { beat, energy, dancing, calm, flying, here } = m;
    const scale = this.away ? 0.63 : here ? 1 : 0.78;
    const sway = calm || this.away ? 0 : Math.sin(beat * Math.PI + this.seat * 0.4) * (dancing ? 0.15 : 0.035);
    // Face the next seat in pairs. The second dancer answers a beat later.
    const side = this.seat % 2 === 0 ? 1 : -1;
    const time = (beat + Math.floor(this.seat / 2) * 4) % 16;
    const greeting = calm || this.away || flying || time > 4 ? 0 : Math.sin((Math.PI * time) / 4);
    const nod = Math.max(0, 1 - Math.abs(time - (side > 0 ? 1.4 : 2.6)) * 2) * greeting;
    this.pivot.rotation.set(nod * 0.25, side * (greeting * 0.8 - 0.04), sway);
    this.pivot.scale.setScalar(scale);
    if (dancing && !flying) this.group.position.y += Math.abs(sway) * energy * 0.85;
  }

  dispose() {
    this.select("");
    this.fallback.dispose();
  }
}
