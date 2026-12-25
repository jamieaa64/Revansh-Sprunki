import { damp, type GameEvent, seatLook, type View, type ViewContext } from "@gamerr/kit";
import { STAGE_HEIGHT, STAGE_WIDTH, Stage } from "@gamerr/kit/stage";
import {
  type Camera,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  InstancedMesh,
  Mesh,
  PerspectiveCamera,
  Points,
  Scene,
  Vector3,
} from "three";
import { mine, openDoors, type State } from "../sim/index.ts";
import { shining } from "../sim/light.ts";
import { PLANS } from "../sim/maps.ts";
import type { Mine } from "../sim/mine.ts";
import { RULES } from "../sim/rules.ts";
import { Cave, MID_X, MID_Z } from "./cave.ts";
import { Effects } from "./effects.ts";
import { BadgerFigure, CrewParts, GoatFigure, MoleFigure, MothFigure, Rescuer, Thing } from "./figures.ts";
import { Glow } from "./glow.ts";
import { Hud } from "./hud.ts";
import { SONG } from "./song.ts";

const SALT = ["#ff9d8a", "#ffd9c4", "#ffc08f"];
const WARM = [1, 0.78, 0.5] as const;
const CANDLE = [0.62, 0.44, 0.26] as const;
const LIFT = [0.72, 0.55, 0.3] as const;

export function createView(ctx: ViewContext): View<State> {
  return new MineView(ctx);
}

class MineView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(17, 16 / 9, 20, 90);
  private readonly glow: Glow;
  private readonly effects: Effects;
  private readonly crew = new Map<number, Rescuer>();
  private readonly crewParts: CrewParts;
  private readonly goat: GoatFigure;
  /** Everything that belongs to one mine. */
  private cave: Cave | null = null;
  private readonly guests = new Group();
  private badgers: BadgerFigure[] = [];
  private moles: MoleFigure[] = [];
  private moths: MothFigure[] = [];
  private things: Thing[] = [];
  private readonly hud: Hud;
  private readonly spot = new Vector3();
  private attempt = 0;
  private time = 0;
  private bright = 0;
  private shake = 0;
  private big = 0;
  private rise = 0;
  private lowSaid = false;
  private hissed = 0;
  private steps = 0;
  private lastHint = -9;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.stage = new Stage(ctx.root, ctx.quality);
    this.glow = new Glow({ best: 22, high: 22, medium: 16, low: 12 }[ctx.quality]);
    const few = ctx.quality === "low";
    this.effects = new Effects(this.glow, few ? 80 : 220, few ? 60 : 240);
    this.scene.background = new Color("#050409");
    const key = new DirectionalLight("#ffffff", 2.1);
    key.position.set(-6, 14, 7);
    this.goat = new GoatFigure(this.glow);
    this.scene.add(
      key,
      new HemisphereLight("#ffffff", "#8a7a90", 1.5),
      this.effects.group,
      this.guests,
      this.goat.group,
    );
    if (!few) this.scene.add(this.glow.haze());
    for (const { id } of ctx.seats) {
      const one = new Rescuer(id, this.glow);
      this.crew.set(id, one);
      this.scene.add(one.group, one.marker);
      ctx.dress?.(id, one.body, { height: 1.13, y: 0.2, turn: Math.PI / 2, hide: [one.figure] });
    }
    this.crewParts = new CrewParts(this.glow, [...this.crew.values()]);
    this.scene.add(this.crewParts.group);
    this.hud = new Hud(ctx.seats, ctx.lang);
    ctx.root.append(this.hud.root);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, ahead: number, events: readonly GameEvent[]): void {
    this.time += dt;
    const { time } = this;
    const m = mine(state);
    if (state.attempt !== this.attempt) this.enter(state, m);
    for (const event of events) this.react(state, event);

    const moving = state.phase === "play" ? ahead : 0;
    const lights = state.phase === "brief" && state.clock < RULES.lightsOn;
    this.bright += ((lights ? 1 : state.phase === "saved" ? 0.35 : 0) - this.bright) * damp(lights ? 3 : 9, dt);
    this.glow.all = this.bright;
    this.big = Math.max(0, this.big - dt / 2.5);
    this.rise = state.phase === "saved" ? Math.max(0, state.clock - 0.8) ** 2 * 0.9 : 0;
    this.light(state, m, moving);
    this.glow.remember(state.seen, dt);

    for (const p of state.players) {
      const one = this.crew.get(p.seat);
      one?.update(p, dt, moving, time, Math.min(1, this.big * 2));
      one?.marker.quaternion.copy(this.camera.quaternion);
      if (one && this.rise > 0 && !state.left.includes(p.seat)) {
        one.group.position.y = this.rise;
        one.marker.position.y += this.rise;
      }
    }
    this.crewParts.update();
    this.goat.update(state.goat, dt, moving, time);
    if (this.rise > 0) this.goat.group.position.y = this.rise;
    state.badgers.forEach((b, n) => {
      this.badgers[n]?.update(b, dt, moving, time);
    });
    state.moles.forEach((o, n) => {
      this.moles[n]?.update(o, moving, time);
    });
    state.moths.forEach((o, n) => {
      this.moths[n]?.update(o, moving, time);
    });
    state.items.forEach((item, n) => {
      this.things[n]?.update(item, this.crew.get(item.holder)?.hand, this.guests, time);
    });
    this.cave?.update(state, time, this.rise);
    this.effects.update(dt, time);
    this.listen(state, dt);
    this.moveCamera(dt);
    const { left, top } = this.onStage(m.home.x, m.home.y - 1.4, 1.5);
    this.hud.update(state, dt, left, top);
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    this.clearMine();
    this.scene.traverse(free);
    this.glow.dispose();
    this.stage.dispose();
    this.hud.root.remove();
  }

  /** Builds the mine for this attempt. A second try in the same mine is built again as well. */
  private enter(state: Readonly<State>, m: Mine): void {
    const again = state.attempt > 1 && state.stars.length < state.attempt - 1;
    this.attempt = state.attempt;
    this.clearMine();
    const at = state.mines[state.depth] as State["mines"][number];
    this.cave = new Cave(m, this.glow, at.plan * 4 + at.flip);
    this.scene.add(this.cave.group);
    this.badgers = state.badgers.map(() => new BadgerFigure(this.glow));
    this.moles = state.moles.map(() => new MoleFigure(this.glow));
    this.moths = state.moths.map(() => new MothFigure(this.glow));
    this.things = state.items.map((i) => new Thing(i.kind, this.glow));
    for (const g of [...this.badgers, ...this.moles, ...this.moths, ...this.things]) this.guests.add(g.group);
    this.big = 1.6;
    this.lowSaid = false;
    this.ctx.audio.intensity = 0;
    this.hud.newMine(state);
    const { text } = this.hud;
    this.hud.say(
      text.mines[m.key as keyof typeof text.mines],
      // Not longer, because the way to the goat is behind it.
      1.3,
      again ? text.secondTry : text.depth(state.depth + 1, state.mines.length),
    );
    this.hud.hint(text.tips[(PLANS[at.plan]?.depth ?? 1) - 1] as string, RULES.briefSeconds + 1.5);
    this.placeCamera();
    // All shaders are made while the mine is still shown, not in the middle of a chase.
    this.stage.renderer.compile(this.scene, this.camera);
  }

  private clearMine(): void {
    this.cave?.dispose();
    this.cave = null;
    // Things may be in a hand, so they are not all in one group.
    for (const g of [...this.badgers, ...this.moles, ...this.moths, ...this.things]) {
      g.group.removeFromParent();
      g.group.traverse(free);
    }
    this.guests.clear();
  }

  private light(state: Readonly<State>, m: Mine, ahead: number): void {
    const { glow, time } = this;
    const open = openDoors(state);
    const weak = state.phase === "lost" ? Math.max(0, 1 - state.clock / 1.5) : 1;
    const color = (c: readonly [number, number, number], k: number) => [c[0] * k, c[1] * k, c[2] * k] as const;
    glow.begin();
    glow.shine(m, open, { ...m.home, radius: RULES.liftGlow + 0.8, face: 0, half: Math.PI, color: LIFT });
    for (const p of state.players) {
      const flicker = 0.93 + 0.07 * Math.sin(time * 9 + p.seat * 2.1) * Math.sin(time * 5.3 + p.seat);
      glow.shine(m, open, {
        x: p.x + p.vx * ahead,
        y: p.y + p.vy * ahead,
        radius: (RULES.glow + 0.7) * flicker,
        face: 0,
        half: Math.PI,
        color: color(CANDLE, weak * (p.down > 0 ? 0.55 : 1)),
      });
    }
    for (const item of state.items) {
      if (!shining(item)) continue;
      const p = state.players.find((q) => q.seat === item.holder);
      // Oil that runs out makes the lamps stutter.
      const low = state.oil < 15 ? 0.75 + 0.25 * Math.sin(time * 13) : 1;
      glow.shine(m, open, {
        x: item.x + (p ? p.vx * ahead : 0),
        y: item.y + (p ? p.vy * ahead : 0),
        radius: RULES.beam + 1,
        face: item.face,
        half: RULES.beamHalf + 0.12,
        color: color(WARM, weak * low * 1.05),
      });
    }
    for (const b of state.badgers) {
      if (b.mode === "rest") continue;
      const angry = b.mode === "chase" || b.notice > 0;
      glow.shine(m, open, {
        x: b.x + b.vx * ahead,
        y: b.y + b.vy * ahead,
        radius: RULES.badger.lit,
        face: b.face,
        half: RULES.badger.half + 0.08,
        color: angry ? [0.75, 0.09, 0.04] : [0.3, 0.075, 0.03],
      });
    }
    if (state.shown > 0) {
      // What the ear trumpet hears.
      const pulse = Math.min(1, state.shown) * (0.35 + 0.1 * Math.sin(time * 8));
      for (const o of [state.goat, ...state.badgers, ...state.moles])
        glow.shine(m, 3, {
          x: o.x,
          y: o.y,
          radius: 1.7,
          face: 0,
          half: Math.PI,
          color: [0.2 * pulse, 0.8 * pulse, pulse],
        });
    }
    glow.draw(this.stage.renderer);
  }

  private react(state: Readonly<State>, event: GameEvent): void {
    const { audio } = this.ctx;
    const { text } = this.hud;
    const x = (event.x ?? MID_X) - MID_X;
    const z = (event.z ?? MID_Z) - MID_Z;
    const pan = Math.max(-0.7, Math.min(0.7, x / 14));
    const wobble = 0.94 + Math.random() * 0.12;
    const own = 1 + (event.seat ?? 0) * 0.045;
    const color = event.seat === undefined ? "#fff3dc" : seatLook(event.seat).color;
    const e = this.effects;
    switch (event.type) {
      case "dark":
        this.hud.say(text.dark, 1.2);
        audio.noise({ time: 0.5, from: 900, to: 120, gain: 0.35 });
        audio.tone({ freq: 240, to: 55, time: 0.9, wave: "sawtooth", gain: 0.13 });
        break;
      case "go":
        audio.tone({ freq: 587, time: 0.25, wave: "square", gain: 0.1 });
        break;
      case "take":
        audio.tone({ freq: 420 * own, to: 700 * own, time: 0.1, gain: 0.2, pan });
        break;
      case "drop":
        audio.tone({ freq: 300 * own, to: 160, time: 0.12, gain: 0.2, pan });
        break;
      case "lampOn":
      case "lampOff":
        audio.noise({ time: 0.04, from: 2600, gain: 0.16, pan });
        audio.tone({ freq: event.type === "lampOn" ? 900 : 500, time: 0.06, gain: 0.1, pan });
        break;
      case "throw":
        audio.noise({ time: 0.2, from: 700, to: 1800, gain: 0.12, pan });
        break;
      case "ring":
        for (const [i, k] of [1, 2.76, 5.4].entries())
          audio.tone({ freq: 820 * k * wobble, time: 0.5 - i * 0.12, wave: "sine", gain: 0.17 / (i + 1), pan });
        e.ring(x, z, event.power === 1 ? RULES.bell.noise * 0.6 : RULES.bell.noise * 0.4, "#ffcf5a", 0.6);
        break;
      case "whistle":
        audio.tone({ freq: 1350 * own, to: 2100 * own, time: 0.13, wave: "sine", gain: 0.2, pan });
        audio.tone({ freq: 2100 * own, to: 1500 * own, time: 0.2, wave: "sine", gain: 0.2, delay: 0.14, pan });
        e.ring(x, z, RULES.whistle.noise * 0.55, color, 0.7);
        break;
      case "listen":
        for (const [i, freq] of [330, 494, 660].entries())
          audio.tone({ freq, time: 0.7, wave: "sine", gain: 0.12, delay: i * 0.12, pan });
        e.ring(x, z, RULES.horn.radius, "#58d8ff", 1.2);
        break;
      case "rope":
        audio.noise({ time: 0.16, from: 900, to: 2800, gain: 0.16, pan });
        e.throwRope(x, z, event.y ?? 0, event.power ?? 1);
        break;
      case "pulled":
        audio.tone({ freq: 240, to: 620, time: 0.3, gain: 0.16, pan });
        break;
      case "plateDown":
      case "plateUp": {
        const down = event.type === "plateDown";
        audio.tone({ freq: down ? 190 : 240, to: down ? 120 : 170, time: 0.12, gain: 0.26, pan });
        audio.noise({ time: 0.06, from: 600, gain: 0.14, pan });
        break;
      }
      case "doorOpens":
      case "doorShuts":
        audio.noise({ time: 0.45, from: 260, to: event.type === "doorOpens" ? 420 : 150, gain: 0.3, pan });
        audio.tone({ freq: 90, to: 70, time: 0.35, gain: 0.25, pan });
        e.burst(x, z, SALT, 8, 1.6, 0.6, 0.1);
        break;
      case "crack":
        audio.noise({ time: 0.12, from: 1500, to: 600, gain: 0.2, pan });
        break;
      case "boardFalls":
        audio.noise({ time: 0.3, from: 700, to: 120, gain: 0.26, pan });
        e.burst(x, z, ["#9a6b41", "#6d4a22"], 8, 2, 0.6, 0);
        break;
      case "free":
        this.hud.say(text.freed, 1.9);
        audio.intensity = 0.5;
        this.goat.cry();
        this.bleat(1, pan);
        for (const [i, freq] of [392, 494, 587, 784].entries())
          audio.tone({ freq, time: 0.22, wave: "square", gain: 0.1, delay: 0.25 + i * 0.08 });
        e.burst(x, z, ["#e5c66a", "#fff6ea"], 22, 3, 0.9);
        break;
      case "bleat":
        this.goat.cry();
        this.bleat(event.power ?? 0.7, pan);
        e.ring(x, z, RULES.goat.noise * 0.5, "#fff6ea", 0.6);
        if (state.goat.scared > 1) this.hintOnce(text.scared);
        break;
      case "bolt":
        this.goat.cry();
        this.bleat(1.3, pan);
        this.hintOnce(text.bolted);
        this.shake = Math.max(this.shake, 0.12);
        break;
      case "goatHome":
        this.hud.hint(text.liftWaits, 5);
        audio.intensity = 0.9;
        for (const [i, freq] of [523, 659, 784].entries())
          audio.tone({ freq, time: 0.25, wave: "square", gain: 0.12, delay: i * 0.09 });
        break;
      case "tick":
        audio.tone({ freq: state.leaves < 4 ? 880 : 587, time: 0.09, wave: "square", gain: 0.12 });
        break;
      case "hm":
        audio.tone({ freq: 210, to: 300, time: 0.22, wave: "sawtooth", gain: 0.1, pan });
        break;
      case "chase":
        audio.tone({ freq: 160, to: 420, time: 0.18, wave: "sawtooth", gain: 0.18, pan });
        audio.tone({ freq: 420, to: 250, time: 0.3, wave: "sawtooth", gain: 0.16, delay: 0.18, pan });
        break;
      case "rumble":
      case "warn":
        audio.noise({ time: 0.6, from: 130, to: event.type === "warn" ? 340 : 160, gain: 0.34, pan });
        e.burst(x, z, SALT, 8, 1.5, 0.6, 0.1);
        break;
      case "mole":
        audio.noise({ time: 0.35, from: 800, to: 160, gain: 0.35, pan });
        audio.tone({ freq: 140, to: 330, time: 0.2, gain: 0.3, pan });
        e.burst(x, z, [...SALT, "#876674"], 34, 5, 0.9, 0.2);
        this.shake = Math.max(this.shake, 0.18);
        break;
      case "mothSits":
        audio.noise({ time: 0.5, from: 3000, to: 1200, gain: 0.12, pan });
        break;
      case "mothFlees":
        audio.noise({ time: 0.4, from: 1500, to: 4000, gain: 0.14, pan });
        break;
      case "down":
        audio.noise({ time: 0.22, from: 1500, to: 300, gain: 0.26, pan });
        audio.tone({ freq: 520 * own, to: 110, time: 0.45, wave: "square", gain: 0.14, pan });
        audio.tone({ freq: 120, to: 50, time: 0.3, gain: 0.35, pan });
        e.burst(x, z, [color, "#fff3dc"], 24, 4, 0.8);
        this.shake = Math.max(this.shake, 0.16);
        break;
      case "up":
        audio.tone({ freq: 440 * own, to: 880 * own, time: 0.2, gain: 0.2, pan });
        e.burst(x, z, [color, "#fff3dc"], 10, 2.4, 0.6);
        break;
      case "saved":
        this.saved(state);
        break;
      case "lost":
        audio.intensity = 0;
        this.hud.say(
          state.loss === "oil" ? text.oilGone : text.allDown,
          3.6,
          state.retries > 0 ? text.again : text.outcomes.lost,
        );
        for (const [i, freq] of [330, 294, 262, 196].entries())
          audio.tone({ freq, time: 0.45, wave: "sawtooth", gain: 0.12, delay: i * 0.22 });
        break;
    }
  }

  private saved(state: Readonly<State>): void {
    const { text } = this.hud;
    const { audio } = this.ctx;
    const left = state.left;
    audio.intensity = 0;
    const under =
      left.length === 0
        ? ""
        : left.length === 1
          ? text.leftBehind(this.hud.name(left[0] as number))
          : text.leftBehindMany(left.length);
    this.hud.say(left.length === 0 ? text.allOut : text.saved, 4.2, under, state.stars.at(-1) ?? 0);
    const { x, y } = state.goat;
    this.effects.burst(x - MID_X, y - MID_Z, ["#ffb52e", "#fff6ea", "#ff9d8a"], 60, 6, 1.4, 1);
    for (const [i, freq] of [523, 659, 784, 1047, 784, 1047].entries())
      audio.tone({ freq, time: 0.32, wave: "square", gain: 0.13, delay: i * 0.12 });
    this.bleat(1, 0, 0.9);
  }

  /** "Meh-eh-eh": a wavering reed. */
  private bleat(strength: number, pan: number, delay = 0): void {
    const base = 430 * (0.92 + Math.random() * 0.16);
    for (let n = 0; n < 6; n++) {
      const freq = base * (1 - n * 0.025) * (n % 2 === 0 ? 1.07 : 0.95);
      this.ctx.audio.tone({
        freq,
        to: freq * 0.93,
        time: 0.1,
        wave: "sawtooth",
        gain: 0.16 * strength,
        delay: delay + n * 0.075,
        pan,
      });
    }
  }

  /** The same warning is not repeated all the time. */
  private hintOnce(words: string): void {
    if (this.time - this.lastHint < 7) return;
    this.lastHint = this.time;
    this.hud.hint(words);
  }

  /** Boots, steam and the last of the oil. */
  private listen(state: Readonly<State>, dt: number): void {
    if (state.phase !== "play") return;
    const { audio } = this.ctx;
    this.steps -= dt;
    const loud = state.players.filter((p) => p.down === 0 && Math.hypot(p.vx, p.vy) > RULES.run * RULES.quiet);
    if (this.steps <= 0 && loud.length > 0) {
      this.steps = 0.17;
      audio.noise({ time: 0.05, from: 380 + Math.random() * 260, gain: 0.05 + loud.length * 0.008 });
    }
    this.hissed -= dt;
    if (this.hissed <= 0 && state.badgers.some((b) => b.mode === "chase")) {
      this.hissed = 0.24;
      audio.tone({ freq: 98, to: 70, time: 0.12, gain: 0.3 });
    }
    if (state.oil < 20 && !this.lowSaid) {
      this.lowSaid = true;
      audio.intensity = 1;
      this.hud.hint(this.hud.text.lowOil, 3);
    }
  }

  private placeCamera(): void {
    this.camera.position.set(0, 50, 20.5);
    this.camera.lookAt(0, 0, -0.95);
    this.camera.updateMatrixWorld();
  }

  private moveCamera(dt: number): void {
    this.shake = Math.max(0, this.shake - dt * 0.5);
    this.placeCamera();
    if (this.ctx.reducedMotion || this.shake === 0) return;
    this.camera.position.x += Math.sin(this.time * 71) * this.shake;
    this.camera.position.z += Math.cos(this.time * 83) * this.shake;
  }

  private onStage(x: number, y: number, high: number): { left: number; top: number } {
    this.spot.set(x - MID_X, high, y - MID_Z).project(this.camera as Camera);
    return { left: (this.spot.x * 0.5 + 0.5) * STAGE_WIDTH, top: (0.5 - this.spot.y * 0.5) * STAGE_HEIGHT };
  }
}

function free(o: { type: string }): void {
  if (!(o instanceof Mesh || o instanceof Points)) return;
  o.geometry.dispose();
  o.material.map?.dispose();
  o.material.dispose();
  if (o instanceof InstancedMesh) o.dispose();
}
