import { clamp, damp, type GameEvent, lerp, seatLook, type View, type ViewContext } from "@gamerr/kit";
import { QUALITY, STAGE_HEIGHT, STAGE_WIDTH, Stage } from "@gamerr/kit/stage";
import {
  type BufferGeometry,
  Color,
  DirectionalLight,
  HemisphereLight,
  type Material,
  Mesh,
  type MeshBasicMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  Vector3,
} from "three";
import { bow, find, inRolloff, isLast, result, type State } from "../sim/index.ts";
import { PINS, RULES } from "../sim/rules.ts";
import type { Text } from "../text/en.ts";
import { texts } from "../text/index.ts";
import { Bits } from "./bits.ts";
import { BallModel, PinSet, Trails } from "./bodies.ts";
import { Hud, type Spot } from "./hud.ts";
import { LANE_FROM, LANE_TO, Lane, RAIL } from "./lane.ts";
import { laneTexture, ROOM, softTexture } from "./paint.ts";
import { buildRoom } from "./room.ts";
import { SONG } from "./song.ts";

const GOLD = "#ffc84a";
/** The lanes stay inside this part of the stage, in pixels. The cards are above it. */
const FRAME = { left: 70, right: STAGE_WIDTH - 70, top: 268, bottom: 936 };

export const createView = (ctx: ViewContext): View<State> => new AlleyView(ctx);

class AlleyView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly text: Text;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(26, 16 / 9, 2, 90);
  private readonly home = new Vector3();
  private readonly look = new Vector3();
  /** Middle of each lane. */
  private readonly at: number[];
  private readonly lanes: Lane[];
  private readonly bends: number[];
  private readonly balls: BallModel[];
  private readonly pins: PinSet;
  private readonly trails: Trails;
  private readonly bits: Bits;
  private readonly sun: DirectionalLight;
  private hud: Hud | null = null;
  private time = 0;
  private shake = 0;
  private finale = 0;
  private lastTick = 0;
  private told = false;
  private readonly spot = new Vector3();

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    const { seats, quality } = ctx;
    const low = quality === "low";
    this.stage = new Stage(ctx.root, quality);
    const { shadowMap } = QUALITY[quality];
    this.stage.renderer.shadowMap.type = PCFShadowMap;
    this.scene.background = new Color("#081416");
    const n = seats.length;
    const gap = n <= 4 ? 3.1 : n <= 6 ? 2.8 : 2.6;
    this.at = seats.map((_, i) => (i - (n - 1) / 2) * gap);
    this.frame(gap);

    this.sun = new DirectionalLight("#ffd9a0", 2.7);
    this.sun.position.set(-5, 11, 5);
    this.sun.target.position.set(0, 0, -3.5);
    this.sun.castShadow = shadowMap > 0;
    this.sun.shadow.mapSize.set(shadowMap || 1, shadowMap || 1);
    const half = (n * gap) / 2 + 2.5;
    Object.assign(this.sun.shadow.camera, { left: -half, right: half, top: 7.5, bottom: -7.5, near: 2, far: 26 });
    this.sun.shadow.normalBias = 0.02;
    const soft = softTexture();
    const boards = laneTexture(LANE_FROM, LANE_TO);
    this.scene.add(
      this.sun,
      this.sun.target,
      new HemisphereLight("#a9d3d6", "#7a4632", 1.7),
      buildRoom(this.at, gap, soft),
    );
    this.lanes = seats.map(({ id }, i) => new Lane(id, this.at[i] as number, boards, !low));
    // Keep the ball return and the aim line visible beside each bowler.
    seats.forEach(({ id }, i) => {
      ctx.dress?.(id, this.scene, { x: this.at[i]! + 0.76, z: 1.24, height: 1.45, turn: -0.48 });
    });
    this.bends = seats.map(() => 0);
    for (const lane of this.lanes) this.scene.add(lane.group);
    this.balls = seats.map(({ id }) => new BallModel(this.scene, id, low, soft));
    this.pins = new PinSet(this.scene, n, low);
    this.trails = new Trails(
      this.scene,
      seats.map((s) => s.id),
    );
    this.bits = new Bits(low ? 60 : 180);
    this.scene.add(this.bits.mesh);
    this.stage.renderer.compile(this.scene, this.camera);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, ahead: number, events: readonly GameEvent[]): void {
    this.time += dt;
    this.hud ??= this.makeHud(state.frames);
    const calm = this.ctx.reducedMotion;
    const rolloff =
      state.phase === "rolloff" || (state.phase === "over" && state.players.some((p) => p.distance !== null));
    state.players.forEach((p, i) => {
      this.bends[i] = (this.lanes[i] as Lane).update(p.bend, dt, calm);
    });
    for (const event of events) this.react(state, event);
    state.players.forEach((p, i) => {
      const active = !rolloff || inRolloff(state, p);
      this.balls[i]?.update(p, active, this.at[i] as number, state.phase === "over" ? 0 : ahead, dt, this.time);
    });
    const gold = isLast(state);
    this.pins.update(state.players, this.at, gold, state.phase === "over" ? 0 : ahead, dt);
    this.trails.update(state.players, this.at, dt);
    this.bits.update(dt);
    this.finale += ((gold ? 1 : 0) - this.finale) * damp(2, dt);
    this.sun.color.set("#ffd9a0").lerp(this.tone.set("#ffb45a"), this.finale * 0.7);
    this.shake = Math.max(0, this.shake - dt * 2.4);
    this.camera.position.copy(this.home);
    if (!calm) this.camera.position.y += Math.sin(this.time * 61) * this.shake * 0.07;
    this.camera.lookAt(this.look);
    this.tick(state);
    this.hud.update(state, dt, (i) => this.beside(i));
    if (state.phase === "over" && !this.told) this.celebrate(state);
    this.stage.draw(this.scene, this.camera, dt);
  }
  private readonly tone = new Color();

  dispose(): void {
    this.ctx.audio.play(null);
    this.scene.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      (o.geometry as BufferGeometry).dispose();
      (o.material as MeshBasicMaterial).map?.dispose();
      (o.material as Material).dispose();
    });
    this.pins.dispose();
    this.trails.dispose();
    this.bits.mesh.dispose();
    this.sun.shadow.dispose();
    this.stage.dispose();
    this.hud?.root.remove();
  }

  /** Puts the camera as close as possible, so that every lane is inside `FRAME` from ball to pins. */
  private frame(gap: number): void {
    const n = this.at.length;
    const steep = lerp(0.62, 0.8, clamp((n - 2) / 6, 0, 1));
    const wide = (this.at.at(-1) as number) + Math.min(gap / 2, RAIL + 0.35);
    const ends = [
      [wide, 0, 0.75],
      [-wide, 0, 0.75],
      [wide, 0.5, -PINS.pit + 0.3],
      [0, PINS.tall + 0.1, -PINS.pit + 0.4],
    ] as const;
    let [near, far] = [6, 60];
    for (let i = 0; i < 26; i++) {
      const distance = (near + far) / 2;
      // The aim point moves until the lanes are centred between top and bottom.
      let [front, back] = [-12, 4];
      let box = { left: 0, right: 0, top: 0, bottom: 0 };
      for (let k = 0; k < 22; k++) {
        const z = (front + back) / 2;
        this.look.set(0, 0, z);
        this.home.set(0, Math.sin(steep) * distance, z + Math.cos(steep) * distance);
        this.camera.position.copy(this.home);
        this.camera.lookAt(this.look);
        this.camera.updateMatrixWorld();
        const seen = ends.map(([x, y, w]) => this.pixels(x, y, w));
        box = {
          left: Math.min(...seen.map((p) => p[0])),
          right: Math.max(...seen.map((p) => p[0])),
          top: Math.min(...seen.map((p) => p[1])),
          bottom: Math.max(...seen.map((p) => p[1])),
        };
        // Looking further back moves everything down.
        if ((box.top + box.bottom) / 2 > (FRAME.top + FRAME.bottom) / 2) front = z;
        else back = z;
      }
      const fits =
        box.left >= FRAME.left && box.right <= FRAME.right && box.bottom - box.top <= FRAME.bottom - FRAME.top;
      if (fits) far = distance;
      else near = distance;
    }
  }

  private makeHud(frames: number): Hud {
    this.camera.position.copy(this.home);
    this.camera.lookAt(this.look);
    this.camera.updateMatrixWorld();
    const spots = this.at.map((x): Spot => {
      const [bottom, bottomY] = this.pixels(x, 0, 0.95);
      return { top: this.pixels(x, PINS.tall, -RULES.length - 0.6)[0], bottom, bottomY: Math.min(bottomY, 950) };
    });
    const space = spots.length > 1 ? (spots[1] as Spot).top - (spots[0] as Spot).top : 260;
    // With many lanes the cards spread out a little, because the far end of the picture is narrow.
    const step = Math.max(space, Math.min(218, (STAGE_WIDTH - 192) / spots.length));
    spots.forEach((spot, i) => {
      spot.top = STAGE_WIDTH / 2 + (i - (spots.length - 1) / 2) * step;
    });
    const hud = new Hud(this.ctx.seats, frames, spots, Math.min(250, step - 12), this.text);
    this.ctx.root.append(hud.root);
    return hud;
  }

  private pixels(x: number, y: number, z: number): [number, number] {
    this.spot.set(x, y, z).project(this.camera);
    return [((this.spot.x + 1) / 2) * STAGE_WIDTH, ((1 - this.spot.y) / 2) * STAGE_HEIGHT];
  }

  /** Beside the middle of a bent lane, on the inside of the bend. */
  private beside(i: number): [number, number] {
    const bend = this.bends[i] as number;
    const x = (this.at[i] as number) + bend - Math.sign(bend) * (RAIL + 0.32);
    return this.pixels(x, 0.1, -RULES.length / 2);
  }

  /** The last seconds of every clock can be heard once, however many players are late. */
  private tick(state: Readonly<State>): void {
    const waiting = state.players.filter((p) => p.stage === "aim").map((p) => Math.ceil(p.clock));
    const left = waiting.length > 0 ? Math.min(...waiting) : 9;
    this.ctx.audio.intensity = isLast(state) ? 1 : 0;
    if (left <= 3 && left > 0 && left !== this.lastTick)
      this.ctx.audio.tone({ freq: 620 + (3 - left) * 90, time: 0.09, wave: "square", gain: 0.09 });
    this.lastTick = left;
  }

  private celebrate(state: Readonly<State>): void {
    this.told = true;
    const best = find(state, result(state)?.[0]?.seat ?? -1);
    if (!best) return;
    this.hud?.say(this.text.wins(best.name), 9);
    const i = state.players.indexOf(best);
    this.bits.burst(this.at[i] as number, -4, [seatLook(best.seat).color, GOLD, ROOM.cream], 70, 3.4, 0.16);
    for (const [k, freq] of [523, 659, 784, 1047].entries())
      this.ctx.audio.tone({ freq, time: 0.4, wave: "square", gain: 0.13, delay: 0.1 + k * 0.1 });
  }

  private react(state: Readonly<State>, event: GameEvent): void {
    const { audio } = this.ctx;
    const seat = event.seat ?? 0;
    const i = state.players.findIndex((p) => p.seat === seat);
    const lane = this.at[i] ?? 0;
    const { color } = seatLook(seat);
    const pan = clamp(lane / 13, -0.7, 0.7);
    const some = 0.95 + Math.random() * 0.1;
    const power = event.power ?? 0.5;
    const pop = (text: string, tone: string, big = false) =>
      this.hud?.pop(seat, ...this.pixels(lane, 0.3, -RULES.length + 0.9), text, tone, big);
    switch (event.type) {
      case "roll":
        audio.tone({ freq: 120 * some, to: 80, time: 0.12, gain: 0.3, pan });
        audio.noise({ time: 1.1, from: 260 * some, to: 420 + power * 200, sharpness: 0.8, gain: 0.15, pan });
        break;
      case "gutter":
        audio.tone({ freq: 230 * some, to: 110, time: 0.24, gain: 0.24, pan });
        audio.noise({ time: 0.5, from: 300, to: 180, gain: 0.16, pan });
        pop(this.text.gutter, "#e9d8bd");
        break;
      case "hit": {
        const x = lane + (event.x ?? 0);
        const z = -(event.z ?? RULES.length);
        for (let k = 0; k < 1 + Math.round(power * 2); k++) {
          audio.tone({
            freq: (720 + Math.random() * 520) * some,
            to: 360,
            time: 0.07,
            gain: 0.1 + power * 0.14,
            delay: k * 0.022,
            pan,
          });
        }
        audio.noise({ time: 0.09 + power * 0.1, from: 1900 * some, to: 700, gain: 0.1 + power * 0.2, pan });
        this.bits.burst(x, z, [ROOM.cream, "#e0a45c"], Math.round(power * 9), 1.4 + power * 1.6, 0.07);
        this.shake = Math.max(this.shake, power * 0.35);
        break;
      }
      case "first":
        if (event.text !== "0") pop(event.text ?? "", "#fff3dc");
        break;
      case "open":
        pop(event.text ?? "", "#fff3dc");
        audio.tone({ freq: 330, time: 0.14, gain: 0.12, pan });
        break;
      case "spare":
        pop(`${this.text.spare}\n${event.text}`, color, true);
        for (const [k, freq] of [587, 880].entries())
          audio.tone({ freq, time: 0.2, wave: "square", gain: 0.1, delay: k * 0.09, pan });
        this.bits.burst(lane, -RULES.length, [color, ROOM.cream], 16, 2.4, 0.11);
        break;
      case "strike":
        pop(`${this.text.strike}\n${event.text}`, GOLD, true);
        for (const [k, freq] of [659, 880, 1109, 1319].entries())
          audio.tone({ freq, time: 0.26, wave: "square", gain: 0.11, delay: k * 0.07, pan });
        this.bits.burst(lane, -RULES.length, [GOLD, color, ROOM.cream], 40, 3.2, 0.13);
        this.shake = 0.8;
        break;
      case "late":
        pop(this.text.tooLate, "#e9d8bd");
        audio.tone({ freq: 220, to: 150, time: 0.3, wave: "square", gain: 0.08, pan });
        break;
      case "bend":
        // Wood that creaks, and a spring.
        audio.tone({ freq: 150 * some, to: 420 * some, time: 0.32, wave: "sawtooth", gain: 0.07, pan });
        audio.tone({ freq: 520 * some, to: 260, time: 0.4, wave: "sine", gain: 0.13, delay: 0.2, pan });
        this.bits.burst(
          lane + (state.players[i]?.bend ?? 0) * bow(RULES.length / 2),
          -RULES.length / 2,
          ["#e0a45c", GOLD],
          10,
          1.8,
          0.08,
        );
        break;
      case "frame":
        if (isLast(state)) this.hud?.say(this.text.doublePoints, 1.6);
        break;
      case "rolloff":
        this.hud?.say(this.text.rolloff, 1.8);
        for (const [k, freq] of [440, 440, 660].entries())
          audio.tone({ freq, time: 0.2, wave: "square", gain: 0.13, delay: k * 0.14 });
        break;
      case "measured":
        pop(event.text ? this.text.cm(event.text) : this.text.gutter, color, true);
        audio.tone({ freq: 660, to: 880, time: 0.2, gain: 0.16, pan });
        break;
    }
  }
}
