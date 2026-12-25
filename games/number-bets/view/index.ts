import type { GameEvent, View, ViewContext } from "@gamerr/kit";
import { Stage } from "@gamerr/kit/stage";
import { OrthographicCamera } from "three";
import { questionNow, type State } from "../sim/index.ts";
import { texts } from "../text/index.ts";
import { STOP_AT } from "../timing.ts";
import { Hud, rowsOf } from "./hud.ts";
import { Sea, SURFACE } from "./sea.ts";
import { SONG } from "./song.ts";

const NOTES = [262, 294, 330, 392, 440, 523, 587, 659];

export const createView = (ctx: ViewContext): View<State> => new SeaView(ctx);

class SeaView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly stage: Stage;
  private readonly camera = new OrthographicCamera(-960, 960, 540, -540, 1, 2000);
  private readonly sea = new Sea();
  private readonly hud: Hud;
  private shelves = "";
  /** How many fields the submarine has passed, for one sound each. */
  private passed = 0;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.stage = new Stage(ctx.root, ctx.quality);
    this.camera.position.z = 1000;
    this.hud = new Hud(ctx, texts.in(ctx.lang));
    ctx.root.append(this.hud.root);
    this.stage.renderer.compile(this.sea.scene, this.camera);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, _ahead: number, events: readonly GameEvent[]): void {
    for (const event of events) this.hear(event, state);
    const { phase, fields } = state;
    const open = phase === "bet" || phase === "chips" || phase === "dive";
    const rows = open ? rowsOf(fields.length) : [];
    const key = rows.join();
    if (key !== this.shelves) {
      this.shelves = key;
      this.sea.shelves(rows.map((r) => r.y + r.height / 2));
    }
    let counted: number | null = null;
    if (phase === "dive") {
      const way = place(state);
      const eased = ease(Math.min(1, state.age / STOP_AT));
      const at = way * eased;
      this.sea.target = depthOf(at, rows);
      counted = state.stopped ? questionNow(state).answer : numberAt(state, at, way);
      const now = Math.floor(at + 1e-6);
      if (now > this.passed && !state.stopped) {
        this.ctx.audio.tone({ freq: 700 - now * 40, time: 0.12, gain: 0.16 });
        this.ctx.audio.noise({ time: 0.12, from: 900, gain: 0.08 });
      }
      this.passed = now;
    } else {
      this.passed = 0;
      this.sea.surface();
    }
    this.sea.lamp = phase === "dive" ? 1 : 0;
    this.sea.update(dt, this.ctx.reducedMotion);
    if (this.hud.update(state, counted, this.sea.depth))
      this.ctx.audio.tone({ freq: 880, time: 0.07, wave: "square", gain: 0.08 });
    this.stage.draw(this.sea.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    this.sea.dispose();
    this.stage.dispose();
    this.hud.root.remove();
  }

  private hear(event: GameEvent, state: Readonly<State>): void {
    const { audio } = this.ctx;
    const note = NOTES[event.seat ?? 0] as number;
    switch (event.type) {
      case "intro":
      case "guess":
      case "bet":
      case "scores":
      case "duel":
        audio.intensity = event.type === "bet" ? 0.5 : event.type === "duel" ? 1 : 0;
        audio.noise({ time: 0.5, from: 300, to: 1400, gain: 0.12 });
        audio.tone({ freq: 330, to: 494, time: 0.2, gain: 0.12 });
        break;
      case "answered":
      case "chip":
        // Clay on clay.
        audio.tone({ freq: note * 2, to: note * 1.8, time: 0.07, gain: 0.2 });
        audio.noise({ time: 0.04, from: 3200, gain: 0.12 });
        break;
      case "chips":
        for (let i = 0; i < 9; i++)
          audio.noise({ time: 0.05, from: 2400 + (i % 3) * 700, gain: 0.12, delay: i * 0.07 });
        break;
      case "dive":
        audio.intensity = 1;
        audio.noise({ time: 1.2, from: 900, to: 200, gain: 0.2 });
        audio.tone({ freq: 220, to: 90, time: STOP_AT, gain: 0.12 });
        break;
      case "stopped":
        audio.intensity = 0;
        audio.tone({ freq: 1046, time: 1, wave: "sine", gain: 0.26 });
        audio.tone({ freq: 1046, time: 1, wave: "sine", gain: 0.1, delay: 0.28 });
        break;
      case "paid":
        for (const p of state.players) {
          if (p.change <= 0) continue;
          const freq = (NOTES[p.seat] as number) * 2;
          audio.tone({ freq, to: freq * 1.5, time: 0.16, gain: 0.12, delay: p.seat * 0.05 });
        }
        break;
      case "duelEnd":
        audio.intensity = 0;
        for (const [i, freq] of [523, 659, 784, 1047].entries())
          audio.tone({ freq, time: 0.4, wave: "square", gain: 0.1, delay: i * 0.09 });
        break;
    }
  }
}

/** Fast at first, then slower and slower. */
const ease = (t: number) => 1 - (1 - t) ** 2.4;

/** Where the answer lies between the fields: 2.5 is half way from the second guess to the third. */
function place(state: Readonly<State>): number {
  const { fields, won } = state;
  const { answer } = questionNow(state);
  const from = fields[won]?.value ?? 0;
  const next = fields[won + 1]?.value;
  // Below the last guess there is no end. Twice as deep looks like half a field more.
  const part = next == null ? 1 - from / Math.max(1, answer) : (answer - from) / Math.max(1, next - from);
  return won + Math.min(0.62, Math.max(0, part) * 0.62);
}

/** The number at this depth while the submarine dives. */
function numberAt(state: Readonly<State>, at: number, end: number): number {
  const { answer } = questionNow(state);
  const row = Math.floor(at);
  const from = state.fields[row]?.value ?? 0;
  if (row >= state.won) {
    const whole = end - state.won;
    return Math.round(from + (whole > 0 ? (at - row) / whole : 1) * (answer - from));
  }
  return Math.round(from + (at - row) * ((state.fields[row + 1]?.value ?? 0) - from));
}

function depthOf(at: number, rows: readonly { y: number }[]): number {
  const row = Math.min(rows.length - 1, Math.floor(at));
  const from = rows[row]?.y ?? SURFACE;
  const gap = rows.length > 1 ? (rows[1] as { y: number }).y - (rows[0] as { y: number }).y : 90;
  return from + (at - row) * gap;
}
