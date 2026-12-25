import { damp, type GameEvent, type View, type ViewContext } from "@gamerr/kit";
import { Ink } from "@gamerr/kit/ink";
import { Stage } from "@gamerr/kit/stage";
import {
  DirectionalLight,
  HemisphereLight,
  InstancedMesh,
  type Material,
  Mesh,
  PerspectiveCamera,
  Scene,
  Texture,
} from "three";
import { type State, sideOf } from "../sim/index.ts";
import type { Text } from "../text/en.ts";
import { texts } from "../text/index.ts";
import { buildBrush } from "./brush.ts";
import { buildBench, Critic } from "./critics.ts";
import { buildWall, CANVAS, DISTANCE, Frame } from "./gallery.ts";
import { Hud } from "./hud.ts";
import { clay, gold } from "./paint.ts";
import { SONG } from "./song.ts";

export function createView(ctx: ViewContext): View<State> {
  return new GalleryView(ctx);
}

/** An opening night. Two gilded frames, two terrible drawings, and the critics on their bench. */
class GalleryView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly text: Text;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera((2 * Math.atan(5.4 / DISTANCE) * 180) / Math.PI, 16 / 9, 5, 40);
  private readonly frames: [Frame, Frame];
  private readonly inks: [Ink, Ink];
  private readonly critics = new Map<number, Critic>();
  private readonly hud: Hud;
  private readonly textures: Texture[];
  private disposed = false;
  private round = -1;
  private time = 0;
  private push = 0;
  private scratch = 0;
  private lastSecond = 0;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.stage = new Stage(ctx.root, ctx.quality);
    const shine = gold();
    const matte = clay();
    this.textures = [shine, matte];
    const fancy = ctx.quality !== "low";
    this.frames = [new Frame(0, shine, matte, fancy), new Frame(1, shine, matte, fancy)];
    this.inks = [
      new Ink(CANVAS, "#1c2748", buildBrush("#1c2748", shine, matte)),
      new Ink(CANVAS, "#5a1b1c", buildBrush("#5a1b1c", shine, matte)),
    ];
    this.scene.add(buildWall(), buildBench(matte), ...this.frames.map((f) => f.group));
    this.inks.forEach((ink, i) => {
      ink.group.position.z = 0.04;
      this.frames[i as 0 | 1].group.add(ink.group);
    });
    // Original critics use matcaps. Optional models have lit materials.
    const key = new DirectionalLight("#fff1de", 2.6);
    key.position.set(-4, 6, 12);
    this.scene.add(key, new HemisphereLight("#ffe5ff", "#9d5573", 1.8));
    const width = Math.min(270, 1728 / ctx.seats.length);
    const spots = new Map(ctx.seats.map(({ id }, i) => [id, 960 + (i - (ctx.seats.length - 1) / 2) * width]));
    for (const [seat, x] of spots) {
      const critic = new Critic(seat, x, matte);
      this.critics.set(seat, critic);
      this.scene.add(critic.group);
      // Start the match immediately. Slow or missing artwork leaves the critic in place.
      void ctx
        .avatar?.(seat)
        .then((model) => {
          if (!model) return;
          if (this.disposed) {
            model.traverse(disposeMesh);
            return;
          }
          critic.wear(model, ctx.reducedMotion);
        })
        .catch(() => {});
    }
    this.hud = new Hud(ctx.seats, spots, width, this.text);
    ctx.root.append(this.hud.root);
    this.camera.position.z = DISTANCE;
    this.stage.renderer.compile(this.scene, this.camera);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, _ahead: number, events: readonly GameEvent[]): void {
    this.time += dt;
    if (state.round !== this.round) {
      this.round = state.round;
      this.ctx.audio.intensity = 0;
      for (const ink of this.inks) ink.reset();
    }
    for (const event of events) this.react(event);
    const reveal = state.phase === "reveal" || state.phase === "done";
    const [a, b] = state.pages;
    const most = Math.max(a.fans.length, b.fans.length);
    const covered = state.phase === "ready";
    state.pages.forEach((page, i) => {
      const side = i as 0 | 1;
      this.frames[side].update(covered, reveal && page.fans.length < most ? 0 : 1, dt);
      this.scribble(this.inks[side].update(page, dt), side, dt);
    });
    for (const p of state.players) {
      const draws = state.phase === "draw" && sideOf(state, p.seat) !== null;
      this.critics.get(p.seat)?.update(draws ? "drawing" : p.solvedAt !== null ? "done" : "watching", this.time, dt);
    }
    this.tick(state);
    this.moveCamera(reveal, dt);
    this.hud.update(state, dt);
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    this.disposed = true;
    this.scene.traverse(disposeMesh);
    for (const texture of this.textures) texture.dispose();
    this.stage.dispose();
    this.hud.root.remove();
  }

  /** The scratch of a brush, from the side where it draws. */
  private scribble(points: number, side: 0 | 1, dt: number): void {
    this.scratch -= dt / 2;
    if (points === 0 || this.scratch > 0) return;
    this.scratch = 0.07;
    const from = 1500 + Math.random() * 900 + side * 500;
    this.ctx.audio.noise({ time: 0.08, from, to: from * 1.2, sharpness: 2.5, gain: 0.035, pan: side ? 0.5 : -0.5 });
  }

  /** The last seconds are counted aloud. */
  private tick(state: Readonly<State>): void {
    const second = Math.ceil(state.left);
    if (second === this.lastSecond) return;
    this.lastSecond = second;
    if (state.phase === "draw" && second <= 5 && second > 0)
      this.ctx.audio.tone({ freq: second === 1 ? 1180 : 880, time: 0.09, wave: "square", gain: 0.09 });
  }

  private react(event: GameEvent): void {
    const { audio } = this.ctx;
    const seat = event.seat ?? 0;
    const critic = this.critics.get(seat);
    switch (event.type) {
      case "draw":
        this.hud.say(this.text.draw, 0.9);
        audio.noise({ time: 0.5, from: 900, to: 240, gain: 0.22 });
        for (const [i, freq] of [392, 523, 659].entries())
          audio.tone({ freq, time: 0.25, gain: 0.16, delay: i * 0.07 });
        return;
      case "round":
        audio.noise({ time: 0.45, from: 260, to: 900, gain: 0.16 });
        return;
      case "clear":
        audio.noise({ time: 0.22, from: 2400, to: 700, sharpness: 0.7, gain: 0.16 });
        return;
      case "letter":
        audio.tone({ freq: 1046, to: 1318, time: 0.22, wave: "sine", gain: 0.2 });
        return;
      case "wrong": {
        critic?.no();
        // Each seat grumbles at its own pitch.
        const freq = 210 + seat * 22 + Math.random() * 14;
        audio.tone({ freq, to: freq * 0.72, time: 0.17, wave: "sawtooth", gain: 0.07 });
        return;
      }
      case "solved": {
        critic?.cheer();
        const root = 587 * 2 ** (seat / 24);
        for (const [i, step] of [1, 1.25, 1.5, 2].entries())
          audio.tone({ freq: root * step, time: 0.26, gain: 0.17 + (event.power ?? 0) * 0.06, delay: i * 0.055 });
        return;
      }
      case "hurry":
        audio.intensity = 1;
        this.hud.say(this.text.lastCall, 1.2);
        return;
      case "vote":
        audio.tone({ freq: 720, to: 540, time: 0.08, gain: 0.12 });
        return;
      case "pens":
        audio.tone({ freq: 330, to: 196, time: 0.5, wave: "square", gain: 0.1 });
        return;
      case "reveal":
        audio.intensity = 0;
        for (const c of this.critics.values()) if ((event.power ?? 0) > 0.3) c.cheer();
        for (const [i, freq] of [349, 440, 523, 698].entries())
          audio.tone({ freq, time: 0.6, wave: "triangle", gain: 0.16, delay: 0.1 + i * 0.05 });
        // Polite applause.
        for (let i = 0; i < 14 * (event.power ?? 0); i++)
          audio.noise({
            time: 0.05,
            from: 1100 + Math.random() * 1300,
            gain: 0.1,
            delay: 0.3 + Math.random() * 1.3,
            pan: Math.random() * 1.6 - 0.8,
          });
        return;
    }
  }

  private moveCamera(reveal: boolean, dt: number): void {
    const still = this.ctx.reducedMotion;
    this.push += ((reveal && !still ? 1 : 0) - this.push) * damp(2.5, dt);
    const sway = still ? 0 : 1;
    this.camera.position.set(
      Math.sin(this.time * 0.23) * 0.16 * sway,
      Math.sin(this.time * 0.31) * 0.06 * sway,
      DISTANCE - this.push * 0.5,
    );
    this.camera.lookAt(0, 0, 0);
  }
}

function disposeMesh(o: import("three").Object3D) {
  if (!(o instanceof Mesh)) return;
  if (o instanceof InstancedMesh) o.dispose();
  o.geometry.dispose();
  for (const material of [o.material as Material | Material[]].flat()) {
    for (const value of Object.values(material)) if (value instanceof Texture) value.dispose();
    material.dispose();
  }
}
