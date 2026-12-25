import { type Camera, Group, Mesh, type Object3D, type Scene, SRGBColorSpace, Texture, WebGLRenderer } from "three";
import type { Steps } from "./ahead.ts";
import type { ViewContext } from "./game.ts";
import { Pace, QUALITY, type Quality } from "./quality.ts";

export * from "./ahead.ts";
export * from "./quality.ts";

/**
 * What the lobby shows of a game: its `poster.ts` exports a function `poster` of this kind, made from the figures and
 * things that the match shows. They stand together on y = 0 and face +z. They jump to the music in turns, except for
 * those with `userData.still`. The lobby finds the size that fits, lights them and frees them.
 */
/** A poster may export avatarCount to request models for its first seats. */
export type Poster = (avatars?: readonly (import("three").Group | null)[]) => Object3D[];

/** Share the same mounting point and orientation between a poster and live play. */
export function mountAvatar(
  parent: Object3D,
  model: Group | undefined | null,
  options: Parameters<NonNullable<ViewContext["dress"]>>[2],
) {
  if (!model) return;
  const mount = new Group();
  mount.scale.setScalar(options.height / 1.82);
  mount.position.set(options.x ?? 0, options.y ?? 0, options.z ?? 0);
  mount.rotation.y = options.turn ?? 0;
  mount.add(model);
  parent.add(mount);
  for (const part of options.hide ?? []) part.visible = false;
}

export const STAGE_WIDTH = 1920;
export const STAGE_HEIGHT = 1080;

/** Numbers for the busiest frame so far. The playtest reads them. */
export interface DrawStats {
  calls: number;
  triangles: number;
  scale: number;
  quality: Quality;
}

/**
 * A WebGL canvas sized for a TV. When pictures take too long it draws fewer pixels, which takes effect at
 * once. What it needed decides the quality of the next match.
 */
export class Stage {
  readonly renderer: WebGLRenderer;
  readonly quality: Quality;
  readonly stats: DrawStats;
  readonly pace: Pace;
  private readonly kept = new Set<object>();

  constructor(root: HTMLElement, quality: Quality) {
    this.quality = quality;
    const settings = QUALITY[quality];
    this.renderer = new WebGLRenderer({
      antialias: settings.antialias,
      powerPreference: "high-performance",
      stencil: false,
    });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.setPixelRatio(1);
    this.renderer.shadowMap.enabled = settings.shadowMap > 0;
    this.pace = new Pace(quality);
    this.resize();
    const canvas = this.renderer.domElement;
    canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%";
    root.append(canvas);
    this.stats = { calls: 0, triangles: 0, scale: this.pace.scale, quality };
    last = this;
  }

  draw(scene: Scene, camera: Camera, dt: number): void {
    if (this.pace.frame(dt)) {
      this.stats.scale = this.pace.scale;
      this.resize();
    }
    this.renderer.render(scene, camera);
    this.keepShaders();
    const { calls, triangles } = this.renderer.info.render;
    if (calls > this.stats.calls) this.stats.calls = calls;
    if (triangles > this.stats.triangles) this.stats.triangles = triangles;
  }

  /** Gets `root` ready for a scene that it will join, so that its first picture is as quick as the others. */
  *load(root: Object3D, scene: Scene, camera: Camera): Steps<void> {
    const maps = new Set<Texture>();
    root.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
      if (o.material.map instanceof Texture) maps.add(o.material.map);
    });
    yield;
    for (const map of maps) {
      this.renderer.initTexture(map);
      yield;
    }
    this.renderer.compile(root, camera, scene);
    yield;
  }

  dispose(): void {
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  /**
   * three.js throws a shader away with the last material that uses it. A game that builds a new set for
   * every round would then wait for the same shaders again, which takes half a second on a TV.
   */
  private keepShaders(): void {
    for (const program of this.renderer.info.programs ?? []) {
      // Shaders written by a game are never found again, because three.js knows them by their material.
      if ((program as { type?: string }).type === "ShaderMaterial" || this.kept.has(program)) continue;
      this.kept.add(program);
      program.usedTimes++;
    }
  }

  private resize(): void {
    // Never draw more pixels than the TV page can show.
    const shown = Math.min(1, (window.innerWidth * window.devicePixelRatio) / STAGE_WIDTH);
    const scale = this.pace.scale * Math.max(shown, 0.5);
    this.renderer.setSize(Math.round(STAGE_WIDTH * scale), Math.round(STAGE_HEIGHT * scale), false);
  }
}

let last: Stage | null = null;
export const drawStats = (): DrawStats | null => last?.stats ?? null;

/** How the match that ends now was drawn, once. Null for a game without a stage. */
export function takePace(): Pace | null {
  const pace = last?.pace ?? null;
  last = null;
  return pace;
}
