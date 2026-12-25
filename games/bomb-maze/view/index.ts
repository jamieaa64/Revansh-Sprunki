import { damp, type GameEvent, seatLook, type View, type ViewContext } from "@gamerr/kit";
import { QUALITY, STAGE_HEIGHT, STAGE_WIDTH, Stage } from "@gamerr/kit/stage";
import {
  Color,
  DirectionalLight,
  HemisphereLight,
  InstancedMesh,
  Mesh,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  Vector3,
} from "three";
import { isDouble, leader, type State, tableOf } from "../sim/index.ts";
import type { Text } from "../text/en.ts";
import { texts } from "../text/index.ts";
import { Fire } from "./fire.ts";
import { Hud } from "./hud.ts";
import { buildCrown, Person } from "./people.ts";
import { SONG } from "./song.ts";
import { Sparks } from "./sparks.ts";
import { Table } from "./table.ts";

const CREAM = "#fff4cf";
/** One note per seat, so that everyone's fire sounds a little different. */
const NOTES = [523, 587, 659, 784, 880, 1047, 1175, 1319];

export function createView(ctx: ViewContext): View<State> {
  return new FuseView(ctx);
}

class FuseView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(14.4, 16 / 9, 20, 90);
  private readonly home = new Vector3(0, 48.5, 21);
  private readonly look = new Vector3(0, 0, -0.78);
  private readonly aim = new Vector3();
  private readonly spot = new Vector3();
  private readonly lamp = new DirectionalLight("#ffe2b0", 2.6);
  private readonly sky = new HemisphereLight("#dfe6ff", "#6a4a38", 1.25);
  private readonly table = new Table();
  private readonly fire: Fire;
  private readonly sparks: Sparks;
  private readonly crown = buildCrown();
  private readonly people = new Map<number, Person>();
  private readonly text: Text;
  private readonly hud: Hud;
  private round = -1;
  private time = 0;
  private shake = 0;
  private spotlight = 0;
  private hiss = 0;
  private push = 0;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.stage = new Stage(ctx.root, ctx.quality);
    const { shadowMap } = QUALITY[ctx.quality];
    this.stage.renderer.shadowMap.type = PCFShadowMap;
    this.lamp.castShadow = shadowMap > 0;
    this.lamp.shadow.mapSize.set(shadowMap || 1, shadowMap || 1);
    Object.assign(this.lamp.shadow.camera, { left: -13, right: 13, top: 9, bottom: -9, near: 5, far: 40 });
    this.lamp.shadow.normalBias = 0.03;
    this.lamp.shadow.intensity = 0.75;
    this.lamp.position.set(-8, 17, -7);
    this.fire = new Fire({ best: 3, high: 3, medium: 1, low: 0 }[ctx.quality]);
    this.sparks = new Sparks(ctx.quality === "low" ? 90 : 260);
    this.scene.background = new Color("#1c1716");
    this.scene.add(this.lamp, this.sky, this.table.group, this.fire.group, this.sparks.mesh, this.crown);
    for (const { id } of ctx.seats) {
      const person = new Person(id);
      this.people.set(id, person);
      this.scene.add(person.group, person.marker);
      ctx.dress?.(id, person.body, { height: 1.06, y: 0.18, turn: Math.PI / 2, hide: [person.figure] });
    }
    this.camera.position.copy(this.home);
    this.camera.lookAt(this.look);
    this.hud = new Hud(ctx.seats, this.text);
    ctx.root.append(this.hud.root);
    this.stage.renderer.compile(this.scene, this.camera);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, ahead: number, events: readonly GameEvent[]): void {
    this.time += dt;
    if (state.round !== this.round) this.newRound(state);
    for (const event of events) this.react(state, event);
    this.spotlight = Math.max(0, this.spotlight - dt / 2);
    const playing = (state.phase === "play" || state.phase === "lights") && state.freeze <= 0;
    const best = leader(state);
    for (const p of state.players) {
      const person = this.people.get(p.seat);
      const close = state.players.filter((q) => q.alive && Math.abs(q.x - p.x) + Math.abs(q.y - p.y) < 0.6);
      const aside = p.alive ? close.indexOf(p) - (close.length - 1) / 2 : 0;
      person?.update(p, dt, ahead, Math.min(1, this.spotlight * 2), playing, aside);
      if (p === best && person) person.marker.position.z -= 0.42;
      person?.marker.quaternion.copy(this.camera.quaternion);
    }
    const head = best?.alive ? this.people.get(best.seat)?.group : null;
    this.crown.visible = Boolean(head);
    if (head) this.crown.position.set(head.position.x, head.position.y + 1.54, head.position.z);
    this.table.update(state, tableOf(state).id, this.time);
    this.fire.update(state, this.time, this.camera);
    this.sparks.update(dt);
    this.light(state, dt);
    this.crackle(state, dt);
    this.moveCamera(state, dt);
    this.hud.update(state, dt);
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    this.scene.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.geometry.dispose();
      o.material.map?.dispose();
      o.material.dispose();
      if (o instanceof InstancedMesh) o.dispose();
    });
    this.lamp.shadow.dispose();
    this.stage.dispose();
    this.hud.root.remove();
  }

  private newRound(state: Readonly<State>): void {
    this.round = state.round;
    this.spotlight = 1.6;
    this.ctx.audio.intensity = 0;
    if (state.decider) this.hud.say(this.text.decider, 1.7, this.text.deciderRule);
    else this.hud.say(this.text.tables[tableOf(state).id], 1.7, isDouble(state) ? this.text.double : "");
  }

  /** When the lamp goes out, the embers and the fireworks light the table. */
  private light(state: Readonly<State>, dt: number): void {
    const dark = state.phase === "lights" || state.phase === "won";
    const pace = damp(3, dt);
    this.lamp.intensity += ((dark ? 1.15 : 2.6) - this.lamp.intensity) * pace;
    this.sky.intensity += ((dark ? 0.95 : 1.25) - this.sky.intensity) * pace;
  }

  /** The hiss of burning cords. */
  private crackle(state: Readonly<State>, dt: number): void {
    this.hiss -= dt;
    if (this.hiss > 0 || state.charges.length === 0) return;
    const soonest = Math.min(...state.charges.map((b) => b.fuse));
    this.hiss = soonest < 0.6 ? 0.07 : 0.14;
    this.ctx.audio.noise({ time: 0.05, from: 3200 + Math.random() * 1600, sharpness: 3, gain: 0.05 });
  }

  private react(state: Readonly<State>, event: GameEvent): void {
    const { audio } = this.ctx;
    const x = event.x ?? 0;
    const z = event.z ?? 0;
    const pan = Math.max(-0.7, Math.min(0.7, x / 12));
    const power = event.power ?? 0;
    const color = event.seat === undefined ? CREAM : seatLook(event.seat).color;
    const wobble = 0.94 + Math.random() * 0.12;
    switch (event.type) {
      case "go":
        this.hud.say(this.text.go, 0.7);
        audio.tone({ freq: 784, time: 0.3, wave: "square", gain: 0.12 });
        break;
      case "drop":
        audio.tone({ freq: 210 * wobble, to: 120, time: 0.11, gain: 0.28, pan });
        audio.noise({ time: 0.05, from: 1800, gain: 0.1, pan });
        break;
      case "boom":
        audio.noise({ time: 0.4, from: 1100 * wobble, to: 160, sharpness: 0.6, gain: 0.32 + power * 0.15, pan });
        audio.tone({ freq: 230 * wobble, to: 60, time: 0.3, gain: 0.3, pan });
        audio.tone({
          freq: (NOTES[event.seat ?? 0] as number) * 1.5,
          to: 500,
          time: 0.22,
          gain: 0.06,
          delay: 0.05,
          pan,
        });
        this.sparks.burst(x, z, [color, CREAM, color], 14, 5, 0.6);
        this.shake = Math.max(this.shake, 0.05 + power * 0.06);
        break;
      case "break":
        audio.noise({ time: 0.12, from: 700 * wobble, to: 300, gain: 0.12, pan });
        this.sparks.burst(x, z, ["#b98a52", "#e6d3ac", "#7c3f2c"], 6, 3.2, 0.6, 1.3);
        break;
      case "steal":
        audio.tone({ freq: 500, to: 1400, time: 0.12, wave: "square", gain: 0.09, pan });
        this.sparks.burst(x, z, [color], 8, 3, 0.4, 1.2);
        break;
      case "parcel":
        for (const [i, freq] of [660, 990].entries())
          audio.tone({ freq: freq * wobble, time: 0.12, gain: 0.18, delay: i * 0.06, pan });
        this.sparks.burst(x, z, ["#ffd34d", "#fff3da"], 6, 2.4, 0.5);
        break;
      case "hop":
        audio.tone({ freq: 280, to: 820, time: 0.24, gain: 0.2, pan });
        break;
      case "snuff":
        audio.noise({ time: 0.5, from: 2600, to: 300, sharpness: 0.8, gain: 0.25, pan });
        this.sparks.burst(x, z, ["#aeb6ba", "#dfe6ea"], 20, 6, 0.7, 1.8);
        break;
      case "spark":
        audio.tone({ freq: 1200, to: 2400, time: 0.1, wave: "square", gain: 0.1, pan });
        break;
      case "nope":
        audio.tone({ freq: 160, to: 130, time: 0.12, wave: "square", gain: 0.08, pan });
        break;
      case "return":
        audio.tone({ freq: 440, to: 880, time: 0.18, gain: 0.14, pan });
        this.sparks.burst(x, z, [color, CREAM], 8, 2.6, 0.5);
        break;
      case "knockout":
        this.knockout(event, x, z, pan, color);
        break;
      case "fell":
        audio.tone({ freq: 700 * wobble, to: 110, time: 0.6, gain: 0.22, pan });
        break;
      case "lights":
        audio.intensity = 0.5;
        this.hud.say(this.text.lightsOutCall, 1.6, this.text.lightsOutRule);
        audio.tone({ freq: 330, to: 82, time: 0.9, wave: "sawtooth", gain: 0.16 });
        audio.noise({ time: 0.7, from: 500, to: 90, gain: 0.3 });
        break;
      case "won":
        this.won(state, event, x, z, color);
        break;
    }
    if (state.phase === "lights" && state.players.filter((p) => !p.out).length === 2) audio.intensity = 1;
  }

  private knockout(event: GameEvent, x: number, z: number, pan: number, color: string): void {
    const { audio } = this.ctx;
    audio.noise({ time: 0.25, from: 2400, to: 500, gain: 0.25, pan });
    audio.tone({ freq: 620, to: 90, time: 0.4, wave: "square", gain: 0.16, pan });
    audio.tone({ freq: 110, to: 45, time: 0.35, gain: 0.4, pan });
    this.sparks.burst(x, z, [color, CREAM, color, "#2a2220"], 30, 7, 0.9, 1.5);
    this.shake = Math.max(this.shake, 0.22);
    const { left, top } = this.onStage(x, z);
    const scorers = event.text ? event.text.split(",").map(Number) : [];
    if (scorers.length === 0) this.hud.pop(this.text.oops, event.seat ?? 0, left, top);
    scorers.forEach((seat, i) => {
      this.hud.pop(`+${event.power}`, seat, left + (i - (scorers.length - 1) / 2) * 96, top);
    });
  }

  private won(state: Readonly<State>, event: GameEvent, x: number, z: number, color: string): void {
    const { audio } = this.ctx;
    audio.intensity = 0;
    if (event.seat === undefined) {
      this.hud.say(this.text.nobody, 1.9);
      return;
    }
    this.aim.set(x, 0, z);
    this.hud.say(this.hud.name(event.seat), 2, state.decider ? this.text.winsDecider : this.text.lastStanding, color);
    this.sparks.burst(x, z, [color, CREAM, "#ffd34d"], 60, 8, 1.5, 1.6);
    for (const [i, freq] of [523, 659, 784, 1047].entries())
      audio.tone({ freq, time: 0.4, wave: "square", gain: 0.14, delay: i * 0.09 });
  }

  /** Where a place on the table is on the stage, in pixels. */
  private onStage(x: number, z: number): { left: number; top: number } {
    this.spot.set(x, 1, z).project(this.camera);
    return { left: (this.spot.x * 0.5 + 0.5) * STAGE_WIDTH, top: (0.5 - this.spot.y * 0.5) * STAGE_HEIGHT };
  }

  /** Stands still, except for a short shake and a push towards the last one standing. */
  private moveCamera(state: Readonly<State>, dt: number): void {
    const still = this.ctx.reducedMotion;
    this.shake = Math.max(0, this.shake - dt * 0.6);
    const s = still ? 0 : this.shake;
    const wanted = !still && state.phase === "won" && state.standing !== null ? 0.22 : 0;
    this.push += (wanted - this.push) * damp(3, dt);
    this.camera.position.set(
      this.home.x + this.aim.x * this.push + Math.sin(this.time * 71) * s,
      this.home.y * (1 - this.push * 0.6),
      this.home.z * (1 - this.push * 0.6) + this.aim.z * this.push + Math.cos(this.time * 83) * s,
    );
    this.camera.lookAt(this.look.x + this.aim.x * this.push, 0, this.look.z + this.aim.z * this.push);
  }
}
