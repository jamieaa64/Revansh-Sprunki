import { clamp, damp, type GameEvent, seatLook, TAU, type View, type ViewContext } from "@gamerr/kit";
import { QUALITY, Stage } from "@gamerr/kit/stage";
import {
  Color,
  DirectionalLight,
  Euler,
  type Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Scene,
  Vector3,
} from "three";
import { crown, isFinale, onWall, type State, targetNumber, targetOf } from "../sim/index.ts";
import { RULES } from "../sim/rules.ts";
import type { Disc } from "../sim/targets.ts";
import type { Text } from "../text/en.ts";
import { texts } from "../text/index.ts";
import { AxeSet, lean } from "./axes.ts";
import { Chips } from "./chips.ts";
import { Hud, toStage } from "./hud.ts";
import { badgeFace } from "./paint.ts";
import { SONG } from "./song.ts";
import { buildYard, free, PILE, TargetModel } from "./yard.ts";

const WOOD = ["#f0d5a0", "#d9ae6e", "#a8693d"];
const SPARKS = ["#fff0c0", "#ffcf4d"];
const COIN = 0.62;
const HAND_Z = 7;
const Z = new Vector3(0, 0, 1);

interface Falling {
  seat: number;
  at: Vector3;
  speed: Vector3;
  turn: Quaternion;
  spin: Quaternion;
}

/** An axe in the wood as last drawn. When the simulation drops it, it falls from here. */
interface Stuck {
  seat: number;
  at: Vector3;
  turn: Quaternion;
  lean: Quaternion;
  /** The turn of the slice when the axe arrived. */
  from: number;
  /** 1 at the moment of impact, then 0. */
  shiver: number;
}

export function createView(ctx: ViewContext): View<State> {
  return new YardView(ctx);
}

class YardView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly text: Text;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(30, 16 / 9, 4, 60);
  private readonly hud: Hud;
  private readonly chips: Chips;
  private readonly sets = new Map<number, AxeSet>();
  private readonly marks = new Map<number, Mesh>();
  private readonly bell: Group;
  private target: TargetModel | null = null;
  private shown = "";
  private stuck = new Map<number, Stuck>();
  private falling: Falling[] = [];
  private time = 0;
  private bellSwing = 0;
  private nudge = 0;
  private lastTick = 0;
  private readonly at = new Vector3();
  private readonly turn = new Quaternion();
  private readonly spin = new Quaternion();
  private readonly euler = new Euler();
  private readonly coin = new Quaternion();

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.stage = new Stage(ctx.root, ctx.quality);
    const { shadowMap } = QUALITY[ctx.quality];
    this.stage.renderer.shadowMap.type = PCFShadowMap;
    this.scene.background = new Color("#0f1f25");
    const sun = new DirectionalLight("#ffdca6", 3.1);
    sun.position.set(-7, 10, 13);
    sun.castShadow = shadowMap > 0;
    sun.shadow.mapSize.set(shadowMap || 1, shadowMap || 1);
    Object.assign(sun.shadow.camera, { left: -11, right: 11, top: 8, bottom: -8, near: 2, far: 34 });
    sun.shadow.normalBias = 0.03;
    const yard = buildYard(ctx.quality === "low");
    this.bell = yard.bell;
    this.chips = new Chips(ctx.quality === "low" ? 80 : 200);
    this.scene.add(sun, new HemisphereLight("#bcd9e6", "#5b4636", 1.25), yard.group, this.chips.mesh);
    // Spectators stand on the timber rail, clear of the moving targets.
    for (const [i, { id }] of ctx.seats.entries()) {
      const side = i % 2 ? 1 : -1;
      const count = Math.ceil(ctx.seats.length / 2);
      const gap = Math.min(2.1, 4.6 / count);
      ctx.dress?.(id, yard.group, {
        x: side * (6.9 + (Math.floor(i / 2) - (count - 1) / 2) * gap),
        y: -4.6,
        z: 1.9,
        height: gap * 1.35,
        turn: -side * 0.55,
      });
      this.sets.set(id, new AxeSet(this.scene, id, shadowMap > 0));
      const mark = new Mesh(
        new PlaneGeometry(0.8, 0.8),
        new MeshBasicMaterial({ map: badgeFace(id, false), transparent: true, opacity: 0.75, depthWrite: false }),
      );
      mark.visible = false;
      this.marks.set(id, mark);
      this.scene.add(mark);
    }
    this.hud = new Hud(ctx.seats, this.text);
    ctx.root.append(this.hud.root);
    this.placeCamera(0);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, ahead: number, events: readonly GameEvent[]): void {
    this.time += dt;
    const key = `${state.round}-${state.playoff}`;
    if (key !== this.shown) this.build(state, key);
    const target = this.target as TargetModel;
    const moving = state.phase === "over" ? 0 : ahead;
    const discs = targetOf(state).at(state.time + moving);
    target.update(discs, state.phase === "throw" ? state.knot : null, this.time);
    // A new target drops in, and an old one is pulled up.
    const leaving = state.phase === "table" ? clamp(1 - state.clock / 0.4, 0, 1) : 0;
    const more = state.round + 1 < state.order.length;
    const lift = (1 - clamp((state.time + moving) / 0.4, 0, 1)) ** 2 * 11 + (more ? leaving ** 2 * 11 : 0);
    target.group.position.y = lift;

    for (const event of events) this.react(state, event);
    const leader = crown(state);
    for (const set of this.sets.values()) set.begin();
    this.drawStuck(state, discs, lift, leader, dt);
    this.drawFlights(state, moving, leader);
    this.drawFalling(dt);
    for (const set of this.sets.values()) set.finish();
    this.chips.update(dt);
    this.tick(state);
    this.bellSwing *= 1 - damp(0.9, dt);
    this.bell.rotation.z = Math.sin(this.time * 9) * this.bellSwing * 0.6;
    this.nudge *= 1 - damp(9, dt);
    this.placeCamera(this.ctx.reducedMotion ? 0 : this.nudge);
    this.hud.update(state, dt);
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    free(this.scene);
    this.stage.dispose();
    this.hud.root.remove();
  }

  private build(state: Readonly<State>, key: string): void {
    const first = this.shown === "";
    this.shown = key;
    if (this.target) {
      this.scene.remove(this.target.group);
      free(this.target.group);
    }
    const finale = isFinale(state) && !state.playoff;
    this.target = new TargetModel(targetNumber(state), finale ? RULES.lastTimes : 1);
    this.scene.add(this.target.group);
    this.stuck.clear();
    this.falling = [];
    for (const mark of this.marks.values()) mark.visible = false;
    this.stage.renderer.compile(this.scene, this.camera);
    this.hud.say(state.playoff ? this.text.playoff : this.text.targets[targetOf(state).id].name, first ? 1.2 : 1.6);
  }

  private placeCamera(nudge: number): void {
    this.camera.position.set(0, 0.5 + nudge * 0.12, 21.6 - nudge * 0.35);
    this.camera.lookAt(0, -0.64, 0);
  }

  private drawStuck(state: Readonly<State>, discs: Disc[], lift: number, leader: number, dt: number): void {
    const here = new Set<number>();
    for (const axe of state.axes) {
      here.add(axe.id);
      const disc = discs[axe.disc] as Disc;
      let s = this.stuck.get(axe.id);
      if (!s) {
        s = {
          seat: axe.seat,
          at: new Vector3(),
          turn: new Quaternion(),
          lean: lean(axe.id, new Quaternion()),
          from: disc.angle,
          shiver: 1,
        };
        this.stuck.set(axe.id, s);
      }
      s.shiver = Math.max(0, s.shiver - dt * 3);
      const { x, y } = onWall(disc, axe.u, axe.v);
      s.at.set(x, y + lift, -0.1);
      const shake = Math.sin(s.shiver * 26) * s.shiver ** 2 * 0.22;
      s.turn
        .setFromAxisAngle(Z, disc.angle - s.from)
        .multiply(s.lean)
        .multiply(this.spin.setFromEuler(this.euler.set(shake, 0, 0)));
      this.sets.get(axe.seat)?.add(s.at, s.turn, COIN, axe.seat === leader, this.coin);
    }
    for (const [id, s] of this.stuck) {
      if (here.has(id)) continue;
      this.stuck.delete(id);
      this.drop(s.seat, s.at, s.turn, 2.6);
    }
  }

  private drop(seat: number, at: Vector3, turn: Quaternion, force: number): void {
    const wild = () => Math.random() - 0.5;
    this.falling.push({
      seat,
      at: at.clone(),
      turn: turn.clone(),
      speed: new Vector3(wild() * 4, force, 3 + Math.random() * 2),
      spin: new Quaternion().setFromEuler(new Euler(0.16 + wild() * 0.1, wild() * 0.1, wild() * 0.3)),
    });
  }

  private drawFalling(dt: number): void {
    for (const f of this.falling) {
      f.speed.y -= 20 * dt;
      f.at.addScaledVector(f.speed, dt);
      f.turn.multiply(f.spin);
      this.sets.get(f.seat)?.add(f.at, f.turn, 0, false, this.coin);
    }
    this.falling = this.falling.filter((f) => f.at.y > -8);
  }

  private drawFlights(state: Readonly<State>, ahead: number, leader: number): void {
    state.players.forEach((p, index) => {
      if (!p.flight) return;
      const t = clamp((p.flight.t + ahead) / RULES.flightSeconds, 0, 1);
      const [x, y, z] = this.path(state, index, p.flight, t);
      this.at.set(x, y, z);
      // Two whole turns, so the edge always arrives first.
      lean(state.nextAxe, this.turn).multiply(this.spin.setFromEuler(this.euler.set((1 - t) * 2 * TAU, 0, 0)));
      this.sets.get(p.seat)?.add(this.at, this.turn, COIN, p.seat === leader, this.coin);
    });
  }

  private path(
    state: Readonly<State>,
    index: number,
    flight: { x: number; y: number; curve: number },
    t: number,
  ): [number, number, number] {
    const [half, tall] = [10.3 * 0.68, 5.8 * 0.68];
    const fromX = ((this.hud.plateX(index) - 960) / 960) * half;
    const discs = targetOf(state).at(state.time + (1 - t) * RULES.flightSeconds);
    const hits = discs.some((d) => Math.hypot(d.x - flight.x, d.y - flight.y) <= d.r + RULES.rimForgive);
    const arc = Math.sin(Math.PI * t);
    return [
      fromX + (flight.x - fromX) * t + flight.curve * arc * 1.4,
      -tall + (flight.y + tall) * t + arc * 1.5,
      HAND_Z + ((hits ? -0.1 : PILE) - HAND_Z) * t,
    ];
  }

  private pixels(event: GameEvent): [number, number] {
    this.at.set(event.x ?? 0, event.y ?? 0, 0.6).project(this.camera);
    return toStage(this.at.x, this.at.y);
  }

  /** After the last bell of a target. */
  private announce(state: Readonly<State>): void {
    const leader = crown(state);
    const last = state.round + 1 >= state.order.length;
    const name = this.ctx.seats.find((s) => s.id === leader)?.name;
    if (!name) {
      this.hud.say(last && state.players.length > 1 ? this.text.tie : this.text.allLevel, 2.4);
      return;
    }
    this.hud.say(last ? this.text.wins(name) : this.text.leads(name), last ? 9 : 2.4);
    if (!last) return;
    const colors = [seatLook(leader).color, "#ffcf4d", "#f0d5a0"];
    for (const x of [-5, 0, 5]) this.chips.burst(x, 1, 3, 20, 5, colors);
    for (const [i, freq] of [523, 659, 784, 1047].entries())
      this.ctx.audio.tone({ freq, time: 0.4, wave: "square", gain: 0.14, delay: 0.3 + i * 0.1 });
  }

  private tick(state: Readonly<State>): void {
    const left = state.phase === "throw" || state.phase === "playoff" ? Math.ceil(state.clock) : 9;
    this.ctx.audio.intensity = left <= 4 || (isFinale(state) && state.bell === RULES.bells - 1) ? 1 : 0;
    if (left <= 3 && left > 0 && left !== this.lastTick)
      this.ctx.audio.tone({ freq: 620 + (3 - left) * 90, time: 0.1, wave: "square", gain: 0.13 });
    this.lastTick = left;
  }

  private react(state: Readonly<State>, event: GameEvent): void {
    const { audio } = this.ctx;
    const seat = event.seat ?? 0;
    const { color } = seatLook(seat);
    const x = event.x ?? 0;
    const y = event.y ?? 0;
    const pan = clamp(x / 10, -0.7, 0.7);
    const some = 0.94 + Math.random() * 0.12;
    const power = event.power ?? 0.5;
    switch (event.type) {
      case "throw": {
        const mark = this.marks.get(seat);
        if (mark) mark.visible = false;
        audio.noise({ time: 0.24, from: 420 * some, to: 1500 * some, sharpness: 1.6, gain: 0.1 });
        break;
      }
      case "stick":
        audio.noise({ time: 0.09, from: 1300 * some, to: 260, gain: 0.34, pan });
        audio.tone({ freq: (190 + seat * 9) * some, to: 74, time: 0.16, gain: 0.34, pan });
        if (power >= 0.6) {
          audio.tone({ freq: 784, time: 0.16, gain: 0.13, delay: 0.06, pan });
          audio.tone({ freq: power === 1 ? 1568 : 1175, time: 0.26, gain: 0.13, delay: 0.13, pan });
        }
        this.chips.burst(x, y, 0.1, Math.round(5 + power * 12), 2.6 + power * 1.6, WOOD);
        this.nudge = Math.max(this.nudge, 0.25 + power * 0.5);
        break;
      case "miss": {
        audio.tone({ freq: 1750 * some, to: 1300, time: 0.12, wave: "square", gain: 0.05, pan });
        audio.noise({ time: 0.12, from: 520 * some, to: 200, gain: 0.2, pan });
        this.at.set(x, y, PILE + 0.2);
        this.drop(seat, this.at, lean(state.nextAxe, this.turn), 1);
        const mark = this.marks.get(seat);
        if (mark) {
          mark.position.set(x, y, PILE + 0.35);
          mark.visible = true;
        }
        break;
      }
      case "clash":
        for (const freq of [1380, 2090, 2940])
          audio.tone({ freq: freq * some, time: 0.22, wave: "square", gain: 0.05, pan });
        this.chips.burst(x, y, 0.5, 10, 4.5, SPARKS);
        this.nudge = 1;
        break;
      case "bounty":
        this.hud.pop(...this.pixels(event), event.text ?? "", "#ffcf4d");
        this.hud.paid(seat);
        audio.tone({ freq: 1320, to: 1760, time: 0.2, gain: 0.14, delay: 0.08, pan });
        break;
      case "pay":
        this.hud.pop(...this.pixels(event), event.text ?? "", color);
        this.hud.paid(seat);
        break;
      case "bell":
        this.bellSwing = 1;
        if (state.phase === "table") this.announce(state);
        for (const [freq, gain, time] of [
          [523, 0.26, 1.9],
          [1244, 0.16, 1.3],
          [1568, 0.1, 0.9],
          [2637, 0.05, 0.5],
        ] as const)
          audio.tone({ freq, time, gain, wave: "sine", pan: 0.3 });
        break;
      case "playoff":
        for (const [i, freq] of [440, 440, 660].entries())
          audio.tone({ freq, time: 0.2, wave: "square", gain: 0.14, delay: i * 0.14 });
        break;
    }
  }
}
