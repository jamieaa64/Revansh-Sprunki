import { damp, type GameEvent, type View, type ViewContext } from "@gamerr/kit";
import { QUALITY, Stage } from "@gamerr/kit/stage";
import {
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  type Texture,
  Vector3,
} from "three";
import type { State } from "../sim/index.ts";
import { texts } from "../text/index.ts";
import { Hud } from "./hud.ts";
import { free } from "./model.ts";
import { Bits } from "./particles.ts";
import { HammerSet } from "./sets/hammer.ts";
import { PodiumSet } from "./sets/podium.ts";
import { RunSet } from "./sets/run.ts";
import type { Crew, EventSet, Shot } from "./sets/set.ts";
import { StonesSet } from "./sets/stones.ts";
import { TowerSet } from "./sets/tower.ts";
import { MARCH } from "./song.ts";
import { TALL, Toy } from "./toy.ts";
import { enamel, reflections } from "./world.ts";

const DUSK = "#16252c";

export function createView(ctx: ViewContext): View<State> {
  return new MedalView(ctx);
}

class MedalView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(34, 16 / 9, 1, 260);
  private readonly lamp = new DirectionalLight("#ffe2b4", 3.1);
  private readonly shine: Texture;
  private readonly hud: Hud;
  private readonly crew: Crew;
  private readonly shot: Shot = { eye: new Vector3(), look: new Vector3(), fov: 34 };
  private readonly eye = new Vector3();
  private readonly look = new Vector3();
  private readonly spot = new Vector3();
  private set: EventSet | null = null;
  private setKey = "";
  private power = 0;
  private time = 0;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    const text = texts.in(ctx.lang);
    this.stage = new Stage(ctx.root, ctx.quality);
    const { shadowMap } = QUALITY[ctx.quality];
    this.stage.renderer.shadowMap.type = PCFShadowMap;
    this.lamp.castShadow = shadowMap > 0;
    this.lamp.shadow.mapSize.set(shadowMap || 1, shadowMap || 1);
    this.lamp.shadow.normalBias = 0.05;
    this.lamp.shadow.bias = -0.0004;
    this.scene.background = new Color(DUSK);
    this.scene.fog = new Fog(DUSK, 60, 150);
    this.shine = reflections(this.stage.renderer);
    this.scene.environment = this.shine;
    this.scene.environmentIntensity = 0.75;
    this.scene.add(this.lamp, this.lamp.target, new HemisphereLight("#bcd6e0", "#5a3a28", 0.95));
    this.hud = new Hud(ctx.seats, text);
    ctx.root.append(this.hud.root);

    const metal = enamel();
    const sparks = new Bits(new PlaneGeometry(1, 1), ctx.quality === "low" ? 90 : 260);
    this.scene.add(sparks.mesh);
    const toys = new Map(ctx.seats.map(({ id }) => [id, new Toy(id, metal)]));
    for (const toy of toys.values()) {
      this.scene.add(toy.root, toy.marker);
      ctx.dress?.(toy.seat, toy.frame, { height: TALL - 0.24, y: 0.24, perform: true, hide: [toy.body] });
    }
    this.crew = {
      toys,
      celebrate: ctx.celebrate,
      metal,
      sparks,
      audio: ctx.audio,
      quality: ctx.quality,
      text,
      say: (words, seconds) => this.hud.say(words, seconds),
      pop: (words, at, seat) => {
        this.spot.copy(at).project(this.camera);
        this.hud.pop(words, (this.spot.x * 0.5 + 0.5) * 1920, (0.5 - this.spot.y * 0.5) * 1080, seat);
      },
      shake: (power) => {
        if (!ctx.reducedMotion) this.power = Math.max(this.power, power);
      },
      name: (seat) => ctx.seats.find((s) => s.id === seat)?.name ?? "",
    };
  }

  render(state: Readonly<State>, dt: number, ahead: number, events: readonly GameEvent[]): void {
    this.time += dt;
    const key = `${state.at}${state.phase === "podium" || state.phase === "over" ? "p" : ""}`;
    const fresh = key !== this.setKey;
    if (fresh) this.build(state, key);
    const set = this.set as EventSet;
    for (const event of events) {
      this.hear(event);
      set.react(event, state);
    }
    set.update(state, dt, ahead, this.time);
    this.crew.sparks.update(dt);
    set.frame(state, this.shot);
    this.move(fresh, dt);
    for (const toy of this.crew.toys.values()) toy.marker.quaternion.copy(this.camera.quaternion);
    this.excite(state);
    this.hud.update(state, dt);
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    free(this.scene);
    this.shine.dispose();
    this.stage.dispose();
    this.hud.root.remove();
  }

  private build(state: Readonly<State>, key: string): void {
    if (this.set) {
      this.scene.remove(this.set.group);
      free(this.set.group);
    } else this.ctx.audio.play(MARCH);
    this.setKey = key;
    this.set = this.open(state, key.endsWith("p"));
    this.scene.add(this.set.group);
    const r = this.set.reach;
    Object.assign(this.lamp.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 5, far: 110 });
    this.lamp.shadow.camera.updateProjectionMatrix();
    this.set.update(state, 0, 0, this.time);
    this.stage.renderer.compile(this.scene, this.camera);
  }

  private open(state: Readonly<State>, podium: boolean): EventSet {
    const c = state.contest;
    if (podium) return new PodiumSet(this.crew);
    switch (c.kind) {
      case "dash":
      case "chase":
        return new RunSet(this.crew, c);
      case "hammer":
        return new HammerSet(this.crew, c);
      case "stones":
        return new StonesSet(this.crew, c);
      case "tower":
        return new TowerSet(this.crew, c);
    }
  }

  private move(jump: boolean, dt: number): void {
    const { eye, look, shot, camera, lamp } = this;
    const k = jump ? 1 : damp(9, dt);
    eye.lerp(shot.eye, k);
    look.lerp(shot.look, k);
    if (jump || camera.fov !== shot.fov) {
      camera.fov = shot.fov;
      camera.updateProjectionMatrix();
    }
    this.power = Math.max(0, this.power - dt * 1.5);
    camera.position.set(
      eye.x + Math.sin(this.time * 71) * this.power,
      eye.y + Math.cos(this.time * 83) * this.power,
      eye.z,
    );
    camera.lookAt(look);
    // Moves in steps, so that the edges of shadows do not crawl.
    lamp.target.position.set(Math.round(look.x / 2) * 2, 0, Math.round(look.z / 2) * 2);
    lamp.position.set(-24, 46, 26).add(lamp.target.position);
  }

  /** The music follows the tension. */
  private excite(state: Readonly<State>): void {
    const c = state.contest;
    const late = "clock" in c && (c.kind === "hammer" || c.kind === "tower") && c.clock < 10;
    const end = c.kind === "chase" && c.chasers.some((q) => q.x > c.length * 0.6);
    this.ctx.audio.intensity = state.phase !== "play" ? 0 : end ? 1 : late || c.kind === "chase" ? 0.6 : 0.2;
  }

  private hear(event: GameEvent): void {
    const { audio } = this.ctx;
    const chord = (notes: number[], gap: number) => {
      for (const [i, freq] of notes.entries())
        audio.tone({ freq, time: 0.26, wave: "square", gain: 0.1, delay: i * gap });
    };
    switch (event.type) {
      case "hop":
        audio.tone({ freq: 420 + (event.seat ?? 0) * 40, to: 760, time: 0.12, gain: 0.07 });
        break;
      case "begin":
        chord([784, 1047], 0.09);
        break;
      case "table":
        chord([659, 587, 784], 0.12);
        break;
      case "podium":
        chord([523, 523, 659, 784, 1047], 0.13);
        break;
    }
  }
}
