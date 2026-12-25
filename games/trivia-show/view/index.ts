import { type GameEvent, mix, type View, type ViewContext } from "@gamerr/kit";
import { Stage } from "@gamerr/kit/stage";
import {
  CanvasTexture,
  CircleGeometry,
  Color,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Scene,
  Sprite,
} from "three";
import { beats, clock, inDuel, isRight, playerOf, type State, UNDECIDED } from "../sim/index.ts";
import { Board } from "./board.ts";
import { Bulb, type Eyes } from "./bulb.ts";
import { SONG } from "./song.ts";
import { FAR, FOV, places } from "./space.ts";
import { Sparks } from "./sparks.ts";
import { Theatre } from "./theatre.ts";
import { type Wire, Wires } from "./wires.ts";

const SMOKE = new Color("#5a4a44");
const GOLD = new Color("#ffd27a");
/** One note for each seat, so that everyone hears their own answer. */
const NOTES = [523, 587, 659, 698, 784, 880, 988, 1047];

export const createView = (ctx: ViewContext): View<State> => new ShowView(ctx);

class ShowView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(FOV, 16 / 9, 5, 60);
  private readonly soft = softDot();
  private readonly theatre = new Theatre();
  private readonly wires = new Wires();
  private readonly sparks: Sparks;
  private readonly whites: InstancedMesh;
  private readonly pupils: InstancedMesh;
  private readonly bulbs: Bulb[];
  private readonly bySeat = new Map<number, Bulb>();
  private readonly matrix = new Matrix4();
  private board: Board | null = null;
  private time = 0;
  private party = 0;
  private second = 99;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.stage = new Stage(ctx.root, ctx.quality);
    this.camera.position.z = FAR;
    const { x, size } = places(ctx.seats.length);
    this.bulbs = ctx.seats.map(({ id }, i) => {
      const bulb = new Bulb(id, x[i] as number, size, this.soft);
      this.bySeat.set(id, bulb);
      this.scene.add(bulb.group);
      ctx.dress?.(id, bulb.head, { height: 2.05, y: -0.86, hide: [bulb.costume] });
      return bulb;
    });
    const round = new CircleGeometry(1, 24);
    this.whites = new InstancedMesh(round, new MeshBasicMaterial({ color: "#fffaf0" }), 16);
    this.pupils = new InstancedMesh(round.clone(), new MeshBasicMaterial({ color: "#1d1512" }), 16);
    for (const mesh of [this.whites, this.pupils]) {
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      mesh.count = this.bulbs.length * 2;
    }
    this.sparks = new Sparks(this.soft, ctx.quality === "low" ? 90 : 220);
    this.scene.add(this.theatre.group, this.whites, this.pupils, this.wires.mesh, this.sparks.mesh);
    this.stage.renderer.compile(this.scene, this.camera);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, _ahead: number, events: readonly GameEvent[]): void {
    this.time += dt;
    if (!this.board) {
      this.board = new Board(state, this.ctx.lang);
      this.ctx.root.append(this.board.root);
    }
    for (const event of events) this.react(state, event);
    this.act(state);
    const still = this.ctx.reducedMotion;
    for (const bulb of this.bulbs) bulb.update(dt, this.time, still);
    this.drawEyes();
    this.wires.update(this.calls(state), state.t - beats(state).calls);
    this.sparks.update(dt);
    this.party = Math.max(state.phase === "end" ? 0.8 : 0, this.party - dt * 0.6);
    const time = clock(state);
    const left = time && time.left / time.of;
    this.theatre.update(this.time, left, this.party, this.bulbs, still);
    this.tick(state);
    this.board.update(state);
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    this.scene.traverse((o) => {
      if (!(o instanceof Mesh || o instanceof Sprite)) return;
      if (o instanceof InstancedMesh) o.dispose();
      o.geometry.dispose();
      (o.material as Material).dispose();
    });
    this.soft.dispose();
    this.stage.dispose();
    this.board?.root.remove();
  }

  /** The wires of the reveal. In a duel the others only cheer, so there are none. */
  private calls(state: Readonly<State>): Wire[] {
    if (state.phase !== "reveal" || inDuel(state) || state.t < beats(state).calls) return [];
    return state.players.flatMap((p) => {
      const target = playerOf(state, p.call);
      const from = this.bySeat.get(p.seat);
      const to = this.bySeat.get(p.call);
      return target && from && to ? [{ from, to, good: !isRight(state, target) }] : [];
    });
  }

  /** Sets the glow and the eyes of every bulb for this moment. */
  private act(state: Readonly<State>): void {
    const at = beats(state);
    this.theatre.light = state.phase === "end" ? 0.35 : state.phase === "reveal" && state.t < at.right ? 0.45 : 1;
    for (const p of state.players) {
      const bulb = this.bySeat.get(p.seat);
      if (!bulb) continue;
      const { look } = bulb;
      // Looks around, at another spot every second or so, and blinks now and then.
      const beat = Math.floor(this.time * 0.8 + p.seat * 0.37);
      look.x = (mix(beat, p.seat, 1) - 0.5) * 1.3;
      look.y = (mix(beat, p.seat, 2) - 0.5) * 0.7;
      look.open = mix(Math.floor(this.time * 6), p.seat, 3) < 0.035 ? 0.05 : 1;
      switch (state.phase) {
        case "answer":
        case "read":
        case "call":
          bulb.wanted = p.answer === null ? 0.28 : 0.62;
          if (p.answer === null) Object.assign(look, { x: -bulb.x * 0.07, y: 0.9 });
          if (p.call !== UNDECIDED && p.answer !== null) look.open = Math.min(look.open, 0.62);
          break;
        case "reveal":
          this.actReveal(state, p, bulb, look);
          break;
        case "end":
        case "over":
          bulb.wanted = p.seat === state.winner ? 1.35 : 0.1;
          if (p.seat !== state.winner) this.lookAt(look, bulb, this.bySeat.get(state.winner ?? 0));
          break;
        default:
          bulb.wanted = state.phase === "pick" && p.seat === state.picker ? 0.95 : 0.35;
      }
    }
  }

  private actReveal(state: Readonly<State>, p: Readonly<State["players"][number]>, bulb: Bulb, look: Eyes): void {
    const at = beats(state);
    if (inDuel(state) && !state.duel.includes(p.seat)) {
      bulb.wanted = 0.3;
      return;
    }
    if (state.t < at.right) {
      bulb.wanted = 0.24 + 0.12 * Math.sin(this.time * 9);
      Object.assign(look, { x: -bulb.x * 0.05, y: 0.9 });
      return;
    }
    const good = inDuel(state) ? p.seat === state.winner : isRight(state, p);
    bulb.wanted = good ? 1.05 : 0.02;
    look.open = good ? Math.min(1.12, look.open * 1.12) : 0.42;
    if (!good) look.y = -0.7;
    if (state.t >= at.calls && p.call >= 0) this.lookAt(look, bulb, this.bySeat.get(p.call));
  }

  private lookAt(look: Eyes, from: Bulb, to: Bulb | undefined): void {
    if (!to || to === from) return;
    look.x = Math.sign(to.x - from.x);
    look.y = 0.1;
    look.open = Math.max(look.open, 0.6);
  }

  private drawEyes(): void {
    this.bulbs.forEach((bulb, i) => {
      const { x, y, open } = bulb.eyes;
      for (const side of [0, 1]) {
        const at = i * 2 + side;
        const ex = bulb.x + (side === 0 ? -0.25 : 0.25) * bulb.size;
        const ey = bulb.y - 0.12 * bulb.size;
        const s = bulb.costume.visible ? bulb.size : 0;
        this.whites.setMatrixAt(at, this.matrix.makeScale(0.2 * s, 0.235 * s * open, 1).setPosition(ex, ey, 0.95));
        const px = ex + x * 0.085 * s;
        const py = ey + y * 0.1 * s * open;
        this.pupils.setMatrixAt(
          at,
          this.matrix.makeScale(0.098 * s, 0.115 * s * Math.min(1, open), 1).setPosition(px, py, 0.97),
        );
      }
    });
    this.whites.instanceMatrix.needsUpdate = true;
    this.pupils.instanceMatrix.needsUpdate = true;
  }

  /** The last five seconds can be heard. */
  private tick(state: Readonly<State>): void {
    const { audio } = this.ctx;
    const left = Math.ceil(clock(state)?.left ?? 99);
    audio.intensity = left <= 5 || (state.phase === "answer" && inDuel(state)) ? 1 : 0;
    if (left < this.second && left <= 5)
      audio.tone({ freq: left === 1 ? 1180 : 880, time: 0.09, wave: "square", gain: 0.1 });
    this.second = left;
  }

  private react(state: Readonly<State>, event: GameEvent): void {
    const { audio } = this.ctx;
    const bulb = event.seat === undefined ? undefined : this.bySeat.get(event.seat);
    const pan = (bulb?.x ?? 0) / 14;
    switch (event.type) {
      case "title":
      case "pick":
        for (const [i, freq] of [440, 554, 659].entries())
          audio.tone({ freq, time: 0.3, wave: "square", gain: 0.09, delay: i * 0.08 });
        break;
      case "picked":
        audio.tone({ freq: 660, to: 990, time: 0.22, gain: 0.2 });
        break;
      case "read":
        audio.noise({ time: 0.16, from: 1800, to: 500, gain: 0.16 });
        break;
      case "locked": {
        if (bulb) bulb.hop = 1;
        const freq = (NOTES[event.seat ?? 0] as number) * (0.99 + Math.random() * 0.02);
        audio.tone({ freq, time: 0.2, gain: 0.2, pan });
        audio.noise({ time: 0.04, from: 3200, gain: 0.12, pan });
        break;
      }
      case "called":
        audio.tone({ freq: 240 + Math.random() * 30, to: 330, time: 0.12, wave: "sawtooth", gain: 0.05, pan });
        break;
      case "call":
        audio.tone({ freq: 330, time: 0.18, wave: "square", gain: 0.08 });
        audio.tone({ freq: 311, time: 0.3, wave: "square", gain: 0.08, delay: 0.16 });
        break;
      case "reveal":
        // A roll on the drum until the answer lights up.
        for (let i = 0; i < 13; i++) audio.noise({ time: 0.07, from: 260, gain: 0.05 + i * 0.012, delay: i * 0.11 });
        break;
      case "right":
        this.light(state);
        break;
      case "calls":
        this.zap(state);
        break;
      case "points":
        for (const p of state.players) {
          if (p.won.answer + p.won.call + p.won.doubts > 0)
            audio.tone({ freq: NOTES[p.seat] as number, time: 0.35, gain: 0.09, delay: 0.05 * p.seat });
        }
        break;
      case "end":
        this.party = 1;
        if (bulb) {
          bulb.hop = 1;
          this.sparks.burst(bulb.x, bulb.y + 0.6, GOLD, this.ctx.quality === "low" ? 30 : 60, 7);
        }
        for (const [i, freq] of [523, 659, 784, 1047, 1319].entries())
          audio.tone({ freq, time: 0.5, wave: "square", gain: 0.13, delay: i * 0.1 });
        break;
    }
  }

  private light(state: Readonly<State>): void {
    const { audio } = this.ctx;
    let anyone = false;
    for (const p of state.players) {
      const bulb = this.bySeat.get(p.seat);
      if (!bulb || (inDuel(state) && !state.duel.includes(p.seat))) continue;
      if (isRight(state, p)) {
        anyone = true;
        bulb.hop = 1;
        this.sparks.burst(bulb.x, bulb.y + 0.3, bulb.color, 14);
      } else {
        this.sparks.smoke(bulb.x, bulb.y + 0.7, SMOKE);
        audio.noise({ time: 0.3, from: 2400, to: 300, sharpness: 3, gain: 0.07, pan: bulb.x / 14 });
      }
    }
    if (anyone)
      for (const [i, freq] of [523, 659, 784].entries()) audio.tone({ freq, time: 0.45, gain: 0.16, delay: i * 0.05 });
    else audio.tone({ freq: 196, to: 98, time: 0.7, wave: "sawtooth", gain: 0.12 });
  }

  private zap(state: Readonly<State>): void {
    const { audio } = this.ctx;
    this.calls(state).forEach(({ from, good }, i) => {
      const delay = i * 0.06;
      audio.noise({ time: 0.25, from: 700, to: 3400, sharpness: 4, gain: 0.08, delay, pan: from.x / 14 });
      if (good) audio.tone({ freq: 700, to: 1400, time: 0.25, gain: 0.08, delay: 0.9 + delay });
      else audio.tone({ freq: 220, to: 90, time: 0.35, wave: "sawtooth", gain: 0.08, delay: 0.9 + delay });
    });
  }
}

/** A round spot that fades out, for halos, sparks and smoke. */
function softDot(): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const pen = canvas.getContext("2d") as CanvasRenderingContext2D;
  const fade = pen.createRadialGradient(64, 64, 0, 64, 64, 64);
  fade.addColorStop(0, "rgba(255,255,255,1)");
  fade.addColorStop(0.35, "rgba(255,255,255,0.42)");
  fade.addColorStop(0.7, "rgba(255,255,255,0.1)");
  fade.addColorStop(1, "rgba(255,255,255,0)");
  pen.fillStyle = fade;
  pen.fillRect(0, 0, 128, 128);
  return new CanvasTexture(canvas);
}
