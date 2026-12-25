import type { GameEvent, View, ViewContext } from "@gamerr/kit";
import { Stage } from "@gamerr/kit/stage";
import { OrthographicCamera } from "three";
import { active, questionNow, type State } from "../sim/index.ts";
import { texts } from "../text/index.ts";
import { STOP_AT } from "../timing.ts";
import { Hall } from "./hall.ts";
import { Hud } from "./hud.ts";
import { SONG } from "./song.ts";

const NOTES = [262, 294, 330, 392, 440, 523, 587, 659];
/** The needle falls back to 0 first. */
const FALL = 0.7;

export const createView = (ctx: ViewContext): View<State> => new HallView(ctx);

class HallView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly stage: Stage;
  private readonly camera = new OrthographicCamera(-960, 960, 540, -540, 1, 2000);
  private readonly hall = new Hall();
  private readonly hud: Hud;
  private heard = 0;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.stage = new Stage(ctx.root, ctx.quality);
    this.camera.position.z = 1000;
    this.hud = new Hud(ctx, texts.in(ctx.lang));
    ctx.root.append(this.hud.root);
    this.stage.renderer.compile(this.hall.scene, this.camera);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, _ahead: number, events: readonly GameEvent[]): void {
    for (const event of events) this.hear(event, state);
    const { hall } = this;
    const { phase } = state;
    const { percent } = questionNow(state);
    const guess = active(state).value;
    const known = phase === "scores" || phase === "duelEnd" || phase === "over";
    hall.meter.visible = phase === "guess" || phase === "challenge" || phase === "reveal";
    hall.sides(phase === "challenge" || phase === "reveal" ? guess : null);
    hall.exact = known || phase === "reveal";
    hall.target = phase === "reveal" ? climb(state.age, guess, percent) : known ? percent : 50;
    if (phase === "guess" || phase === "challenge") hall.target = guess;
    if (phase === "noGuess" || phase === "duel") hall.target = 0;
    hall.count = hall.exact && (phase !== "reveal" || state.age > FALL) ? Math.round(hall.target) : 0;
    if (phase === "reveal" && hall.count > this.heard && !state.stopped) {
      this.ctx.audio.tone({ freq: 240 + hall.count * 6, time: 0.05, wave: "square", gain: 0.05 });
      this.ctx.audio.noise({ time: 0.03, from: 2600, gain: 0.06 });
    }
    this.heard = hall.count;
    hall.update(dt, this.ctx.reducedMotion);
    if (this.hud.update(state, hall.value)) this.ctx.audio.tone({ freq: 880, time: 0.07, wave: "square", gain: 0.08 });
    this.stage.draw(hall.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    this.hall.dispose();
    this.stage.dispose();
    this.hud.root.remove();
  }

  private hear(event: GameEvent, state: Readonly<State>): void {
    const { audio } = this.ctx;
    switch (event.type) {
      case "question":
      case "guess":
      case "challenge":
      case "scores":
      case "duel":
        audio.intensity = event.type === "challenge" || event.type === "duel" ? 0.6 : 0;
        audio.tone({ freq: 392, time: 0.1, wave: "triangle", gain: 0.18 });
        audio.tone({ freq: 587, time: 0.16, wave: "triangle", gain: 0.18, delay: 0.09 });
        break;
      case "answered": {
        const note = NOTES[event.seat ?? 0] as number;
        audio.tone({ freq: note * 2, to: note * 2.2, time: 0.1, gain: 0.2 });
        break;
      }
      case "reveal":
        audio.intensity = 1;
        audio.tone({ freq: 420, to: 110, time: FALL, wave: "sawtooth", gain: 0.07 });
        break;
      case "stopped":
        // A bell, and the hall murmurs.
        audio.intensity = 0;
        audio.tone({ freq: 1175, time: 1.1, gain: 0.26 });
        audio.tone({ freq: 1760, time: 0.8, gain: 0.1, delay: 0.02 });
        audio.noise({ time: 1.4, from: 500, to: 900, gain: 0.12 });
        break;
      case "paid":
        for (const p of state.players) {
          if (p.gain <= 0) continue;
          const freq = (NOTES[p.seat] as number) * 2;
          audio.tone({ freq, to: freq * 1.5, time: 0.16, gain: 0.12, delay: p.seat * 0.05 });
        }
        break;
      case "noGuess":
        audio.tone({ freq: 220, to: 150, time: 0.5, wave: "sawtooth", gain: 0.08 });
        break;
      case "duelEnd":
        audio.intensity = 0;
        for (const [i, freq] of [523, 659, 784, 1047].entries())
          audio.tone({ freq, time: 0.4, wave: "square", gain: 0.1, delay: i * 0.09 });
        break;
    }
  }
}

/** Down to 0 at once, then up, slower and slower, to the truth. */
function climb(age: number, guess: number, real: number): number {
  if (age < FALL) return guess * (1 - age / FALL) ** 2;
  const t = Math.min(1, (age - FALL) / (STOP_AT - FALL));
  return real * (1 - (1 - t) ** 2.2);
}
