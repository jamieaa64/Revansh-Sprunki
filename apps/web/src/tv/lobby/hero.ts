import type { Poster } from "@gamerr/kit/stage";
import { Box3, Group, InstancedMesh, type Material, Mesh, type Object3D, Sprite, Texture, Vector3 } from "three";
import { loadAvatar, release } from "../../shared/avatars.ts";
import { performer } from "../../shared/performance.ts";
import type { Rhythm } from "./rhythm.ts";

/** Every game brings its own. Only the one of the picked game is loaded. */
const found = import.meta.glob<{ poster: Poster; avatarCount?: number }>("../../../../../games/[!_]*/poster.ts");
const POSTERS = new Map(Object.entries(found).map(([path, load]) => [path.split("/").at(-2) as string, load]));

/** The room on the turntable. */
const WIDE = 7;
const HIGH = 4.7;

interface Shown {
  game: string;
  /** Scaled to the room. */
  root: Group;
  actors: { root: Object3D; y: number; scale: Vector3; dance?: ReturnType<typeof performer> }[];
}

/** The figures of the picked game on their turntable. They change places when another game is picked. */
export class Hero {
  readonly group = new Group();
  private wanted = "";
  private choices: readonly string[] = [];
  private time = 0;
  private ticket = 0;
  private shown: Shown | null = null;
  private next: Shown | null = null;
  /** 0 is gone, 1 is there. */
  private grown = 0;
  private leap = 0;

  private readonly warm: (root: Object3D) => void;

  /** `warm` gets the shaders and pictures of what will be shown next ready. */
  constructor(warm: (root: Object3D) => void) {
    this.warm = warm;
  }

  async show(game: string, avatars: readonly string[]): Promise<void> {
    const choices = avatars.filter((id) => id !== "original").slice(0, 3);
    if (game === this.wanted && choices.join() === this.choices.join()) return;
    this.choices = choices;
    this.wanted = game;
    const request = ++this.ticket;
    try {
      const file = await POSTERS.get(game)?.();
      if (this.ticket !== request) return;
      let next: Shown;
      if (choices.length) {
        const models = await Promise.all(
          choices.slice(0, file?.avatarCount ?? 3).map((id) => loadAvatar(id).catch(() => null)),
        );
        if (this.ticket !== request) {
          for (const model of models) if (model) release(model);
          return;
        }
        const lineup = models.filter((m): m is Group => !!m);
        const figures = file?.avatarCount
          ? file.poster(models)
          : lineup.map((model, i) => {
              const stand = new Group();
              const side = i - (lineup.length - 1) / 2;
              stand.position.set(side * 1.83, 0, side === 0 ? 0.35 : 0);
              stand.rotation.y = -side * 0.32;
              stand.add(model);
              return stand;
            });
        if (!figures.length) return;
        next = build(game, figures);
        for (const model of lineup) {
          const actor = next.actors.find((a) => a.root.getObjectById(model.id));
          if (actor) actor.dance = performer(model);
        }
      } else {
        next = file ? build(game, file.poster()) : { game, root: new Group(), actors: [] };
      }
      if (this.next) free(this.next.root);
      this.next = next;
      this.warm(this.next.root);
    } catch (error) {
      // The rest of the lobby does not need it.
      console.error(error);
    }
  }

  cheer(): void {
    this.leap = 1;
  }

  /** Returns true in the moment in which new figures arrive. */
  update(dt: number, { beat, hit, energy, seconds }: Rhythm, calm: boolean): boolean {
    let arrived = false;
    if (this.next) {
      this.grown = this.shown ? this.grown - dt * 6 : 0;
      if (this.grown <= 0) {
        if (this.shown) {
          this.group.remove(this.shown.root);
          free(this.shown.root);
        }
        this.shown = this.next;
        this.next = null;
        this.grown = 0;
        this.group.add(this.shown.root);
        arrived = this.shown.actors.length > 0;
      }
    } else this.grown = Math.min(1, this.grown + dt * 2.2);
    if (!this.shown) return arrived;
    const { root, actors } = this.shown;
    const t = this.grown;
    // A little too large at first, then right.
    const size = this.next ? t : 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2;
    root.scale.setScalar(Math.max(size, 0.001));
    root.rotation.y = Math.sin(beat * Math.PI * 0.125) * 0.38 + (1 - t) * 3;
    this.leap = Math.max(0, this.leap - dt * 1.8);
    const jump = Math.sin(this.leap * Math.PI) * 0.8;
    const e = calm ? 0 : energy;
    if (!calm) this.time += dt;
    actors.forEach((actor, i) => {
      if (!calm) actor.dance?.(seconds ?? this.time);
      // They take turns. Whoever is alone jumps on every beat.
      const own = actors.length > 1 ? (beat + i) / 2 : beat;
      const up = Math.max(0, Math.sin((own % 1) * Math.PI * (actors.length > 1 ? 2 : 1)));
      const squash = hit * 0.09 * e * (up < 0.3 ? 1 : 0);
      actor.root.position.y = actor.y + (up * 0.3 * e + jump) / (root.userData.fit as number);
      actor.root.scale.copy(actor.scale);
      actor.root.scale.y *= 1 - squash;
      actor.root.scale.x *= 1 + squash * 0.5;
    });
    return arrived;
  }

  dispose(): void {
    this.ticket++;
    this.wanted = "";
    for (const s of [this.shown, this.next]) if (s) free(s.root);
  }
}

/** Finds the size that fills the turntable. */
function build(game: string, figures: Object3D[]): Shown {
  const inner = new Group();
  inner.add(...figures);
  inner.updateMatrixWorld(true);
  const box = grow(new Box3(), inner);
  const size = box.getSize(new Vector3());
  const middle = box.getCenter(new Vector3());
  // It turns a little to both sides, and then its depth shows too.
  const fit = Math.min(WIDE / Math.max(size.x * 0.93 + size.z * 0.37, size.z), HIGH / size.y);
  inner.scale.setScalar(fit);
  inner.position.set(-middle.x * fit, -box.min.y * fit, -middle.z * fit);
  const actors = figures
    .filter((f) => !f.userData.still)
    .map((f) => ({ root: f, y: f.position.y, scale: f.scale.clone() }));
  const root = new Group();
  root.userData.fit = fit;
  root.add(inner);
  return { game, root, actors };
}

const part = new Box3();

/** Only what can be seen counts. A heap without anything in it would still cost a draw call. */
function grow(box: Box3, o: Object3D): Box3 {
  if (!o.visible) return box;
  if (o instanceof Mesh) {
    const own = o instanceof InstancedMesh ? o : o.geometry;
    own.computeBoundingBox();
    part.copy(own.boundingBox as Box3);
    if (o instanceof InstancedMesh && (part.isEmpty() || part.min.equals(part.max))) o.visible = false;
    else box.union(part.applyMatrix4(o.matrixWorld));
  }
  for (const child of o.children) grow(box, child);
  return box;
}

/** Everything in it was made for it alone. */
function free(root: Object3D): void {
  root.traverse((o) => {
    if (!(o instanceof Mesh || o instanceof Sprite)) return;
    o.geometry.dispose();
    if (o instanceof InstancedMesh) o.dispose();
    for (const material of [o.material].flat() as Material[]) {
      for (const value of Object.values(material)) if (value instanceof Texture) value.dispose();
      material.dispose();
    }
  });
}
