import { DirectionalLight, Group, HemisphereLight, OrthographicCamera, Scene, WebGLRenderer } from "three";
import { Cast } from "../shared/avatars.ts";
import { Gesture } from "../shared/gesture.ts";
import { performer } from "../shared/performance.ts";
import { OriginalPack } from "../tv/lobby/packs/original.ts";

/** One WebGL context for the entire picker. The tiles are snapshots taken once
 * from the same models, never sixteen separate live renderers. */
export class Portrait {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1.2, 1.2, 2.29, -0.11, 0.1, 20);
  private readonly pivot = new Group();
  private readonly cast = new Cast();
  private readonly originals = new OriginalPack();
  private readonly original;
  private readonly calm = matchMedia("(prefers-reduced-motion: reduce)");
  private gesture?: Gesture;
  private dance?: (t: number) => void;
  private readonly clock: () => number | null;
  private time = 0;
  private last = 0;
  private frame = 0;
  private request = 0;
  private closed = false;
  private tileRequest = 0;
  private readonly drawn = new Set<string>();
  private id = "";

  constructor(canvas: HTMLCanvasElement, seat: number, clock: () => number | null) {
    this.clock = clock;
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
    this.renderer.setSize(384, 384, false);
    this.camera.position.z = 6;
    const key = new DirectionalLight("#fff1de", 2.6);
    key.position.set(-3, 5, 4);
    this.scene.add(key, new HemisphereLight("#e2d6ff", "#966090", 1.85), this.pivot);
    this.original = this.originals.create(seat);
    this.original.set(true, false);
  }

  async show(id: string) {
    const request = ++this.request;
    const model = id === "original" ? null : await this.cast.get(id);
    if (this.closed || request !== this.request) return;
    this.gesture?.dispose();
    this.gesture = model ? new Gesture(model) : undefined;
    this.dance = model ? performer(model) : undefined;
    this.id = id;
    this.pivot.clear();
    if (this.gesture) this.pivot.add(this.gesture.group);
    else if (id === "original") this.pivot.add(this.original.group);
    this.time = 0;
    this.last = 0;
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(this.draw);
  }

  private draw = (now: number) => {
    if (this.closed) return;
    this.frame = requestAnimationFrame(this.draw);
    const canvas = this.renderer.domElement;
    if (!canvas.isConnected || document.hidden) return;
    const small = canvas.clientWidth <= 80;
    const size = small ? 144 : 384;
    const resized = canvas.width !== size;
    if (resized) this.renderer.setSize(size, size, false);
    if (!resized && this.last && now - this.last < (small ? 66 : 32)) return;
    const calm = this.calm.matches;
    const dt = this.last ? Math.min(0.08, (now - this.last) / 1000) : 0;
    this.last = now;
    this.time += dt;
    this.gesture?.pose(dt, calm);
    const song = this.clock();
    if (!calm && song !== null) this.dance?.(song);
    const t = calm ? 0 : this.time;
    this.pivot.rotation.set(0, Math.sin(t * 1.55) * 0.21, Math.sin(t * 2.55) * 0.055);
    if (this.id === "original") {
      this.original.group.position.set(0, 0, 0);
      this.original.group.rotation.y = 0;
      this.original.pose({
        dt,
        beat: t * 1.6,
        calm,
        hit: 0,
        here: true,
        dancing: !calm,
        energy: 0.85,
        flying: false,
        flat: 0,
      });
    }
    this.renderer.render(this.scene, this.camera);
  };

  /** Draw only the visible category, reusing the static tiles when revisiting it. */
  async tiles(tiles: Map<string, HTMLCanvasElement>) {
    const request = ++this.tileRequest;
    const camera = new OrthographicCamera(-0.88, 0.88, 1.94, 0.18, 0.1, 20);
    camera.position.z = 6;
    for (const [id, tile] of tiles) {
      if (this.closed || request !== this.tileRequest) break;
      if (this.drawn.has(id)) continue;
      const model = await this.cast.get(id);
      if (this.closed || request !== this.tileRequest) break;
      if (!model) continue;
      this.pivot.visible = false;
      this.scene.add(model);
      this.renderer.render(this.scene, camera);
      tile.getContext("2d")?.drawImage(this.renderer.domElement, 0, 0, tile.width, tile.height);
      this.drawn.add(id);
      this.scene.remove(model);
      this.pivot.visible = true;
      this.renderer.render(this.scene, this.camera);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
  }

  dispose() {
    this.closed = true;
    cancelAnimationFrame(this.frame);
    this.gesture?.dispose();
    this.original.dispose();
    this.originals.dispose();
    this.cast.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
