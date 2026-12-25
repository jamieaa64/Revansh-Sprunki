import type { GameEvent, View, ViewContext } from "@gamerr/kit";
import type { State } from "../sim/index.ts";
import { texts } from "../text/index.ts";
import { Board } from "./board.ts";
import { hall } from "./hall.ts";
import { SONG } from "./song.ts";
import "./station.css";
import { Trains } from "./trains.ts";

export const createView = (ctx: ViewContext): View<State> => new Station(ctx);

/** A station hall at dusk: the words hang on a board of flaps, and each team has a train below it. */
class Station implements View<State> {
  private readonly ctx: ViewContext;
  private readonly root = document.createElement("div");
  private readonly board: Board;
  private readonly trains: Trains;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    const text = texts.in(ctx.lang);
    this.root.className = `sw${ctx.reducedMotion ? " still" : ""}`;
    this.board = new Board(text, ctx.lang);
    this.trains = new Trains(text, ctx.portrait);
    this.root.append(hall(), this.board.root, this.trains.root);
    ctx.root.append(this.root);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, _dt: number, _ahead: number, events: readonly GameEvent[]): void {
    for (const event of events) this.hear(event);
    this.board.update(state);
    this.trains.update(state);
    if (this.board.ticked) this.ctx.audio.tone({ freq: 880, time: 0.06, wave: "square", gain: 0.09 });
  }

  dispose(): void {
    this.ctx.audio.play(null);
    this.root.remove();
  }

  private hear(event: GameEvent): void {
    const { audio } = this.ctx;
    switch (event.type) {
      case "clue":
        audio.intensity = 0;
        // A station gong.
        for (const [i, freq] of [659, 523, 587].entries())
          audio.tone({ freq, time: 0.7, wave: "sine", gain: 0.16, delay: i * 0.22 });
        break;
      case "given":
        audio.intensity = 0.6;
        this.flaps(10);
        this.whistle(0.35);
        break;
      case "vote":
        audio.noise({ time: 0.04, from: 1900, gain: 0.13 });
        break;
      case "push":
        this.whistle(0.16);
        break;
      case "refused":
        audio.tone({ freq: 160, to: 95, time: 0.25, wave: "square", gain: 0.1 });
        break;
      case "right":
        this.flaps(4);
        for (let i = 0; i < 5; i++) audio.noise({ time: 0.13, from: 520, to: 180, gain: 0.26, delay: 0.25 + i * 0.16 });
        for (const [i, freq] of [523, 784].entries()) audio.tone({ freq, time: 0.3, gain: 0.16, delay: 0.2 + i * 0.1 });
        break;
      case "wrong":
        this.flaps(4);
        audio.noise({ time: 0.8, from: 3200, to: 900, sharpness: 6, gain: 0.12, delay: 0.2 });
        audio.tone({ freq: 220, to: 155, time: 0.5, wave: "sawtooth", gain: 0.08, delay: 0.25 });
        break;
      case "bang":
        audio.intensity = 0;
        audio.tone({ freq: 110, to: 34, time: 0.9, gain: 0.5, delay: 0.3 });
        audio.noise({ time: 2.4, from: 2600, to: 220, gain: 0.34, delay: 0.3 });
        break;
      case "turn":
        audio.intensity = 0.2;
        break;
    }
  }

  private flaps(count: number): void {
    for (let i = 0; i < count; i++)
      this.ctx.audio.noise({ time: 0.03, from: 1500 + Math.random() * 900, gain: 0.12, delay: i * 0.035 });
  }

  private whistle(time: number): void {
    for (const freq of [622, 740, 932])
      this.ctx.audio.tone({ freq: freq * 0.97, to: freq, time, wave: "triangle", gain: 0.07 });
  }
}
