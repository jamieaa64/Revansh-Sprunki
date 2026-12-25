import { type GameEvent, seatIcon, type View, type ViewContext } from "@gamerr/kit";
import { el, setText } from "@gamerr/kit/dom";
import { nameOf } from "../phone.ts";
import { type Clue, cluesBy, guesserOf, heardClues, isDone, leftOf, type State } from "../sim/index.ts";
import { type Text, texts } from "../text/index.ts";
import { bat, cave, crystal } from "./art.ts";
import "./cave.css";
import { SONG } from "./song.ts";

export const createView = (ctx: ViewContext): View<State> => new Cave(ctx);

/** A dark cave: bats on the ceiling send clues, one flies blind, and every found word lights a crystal. */
class Cave implements View<State> {
  private readonly ctx: ViewContext;
  private readonly text: Text;
  private readonly root = document.createElement("div");
  private readonly glow = el("div", "ec-glow");
  private readonly bats = el("div", "ec-bats");
  private readonly lead = el("p", "ec-lead");
  private readonly main = el("p", "ec-main");
  private readonly clues = el("div", "ec-clues");
  private readonly crystals = el("div", "ec-crystals");
  private readonly score = el("b");
  private readonly left = el("span");
  private readonly clock = el("div", "ec-clock");
  private readonly byPlayer = new Map<number, HTMLElement>();
  private shown = "";
  private second = -1;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.root.className = `ec${ctx.reducedMotion ? " still" : ""}`;
    this.root.append(
      cave(),
      this.glow,
      this.bats,
      el("div", "ec-say", this.lead, this.main),
      this.clues,
      el("div", "ec-floor", el("div", "ec-score", this.score, this.left), this.crystals, this.clock),
    );
    ctx.root.append(this.root);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, _dt: number, _ahead: number, events: readonly GameEvent[]): void {
    for (const event of events) this.hear(event);
    if (this.byPlayer.size === 0) this.build(state);
    const key = `${state.phase} ${state.turn} ${state.clues.length}`;
    if (key !== this.shown) {
      this.shown = key;
      this.update(state);
    }
    this.tick(state);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    this.root.remove();
  }

  private build(state: Readonly<State>): void {
    for (const { seat } of state.players) {
      const name = el("p", "", seatIcon(seat), el("span", "", nameOf(state, seat, this.ctx.lang)));
      const drawing = bat(seat);
      const node = el("div", "ec-player", this.ctx.portrait?.(seat, drawing) ?? drawing, name);
      this.byPlayer.set(seat, node);
      this.bats.append(node);
    }
    this.crystals.append(...Array.from({ length: state.total }, crystal));
  }

  private update(state: Readonly<State>): void {
    const { root } = this;
    const guesser = guesserOf(state);
    root.dataset.phase = state.phase;
    root.dataset.ending = state.phase === "reveal" ? (state.ending ?? "") : "";
    this.glow.style.opacity = String(0.12 + (0.88 * state.score) / state.total);
    for (const [seat, node] of this.byPlayer) {
      node.classList.toggle("flies", seat === guesser);
      node.classList.toggle("sent", state.phase === "clue" && seat !== guesser && isDone(state, seat));
      node.classList.toggle("writes", state.phase === "clue" && seat !== guesser && !isDone(state, seat));
    }
    [...this.crystals.children].forEach((node, i) => {
      const past = state.past[i];
      const now = !past && i === state.past.length && ["clue", "meet", "guess"].includes(state.phase);
      node.setAttribute("class", `ec-crystal ${past ? past.ending : now ? "now" : ""}`);
    });
    setText(this.score, String(state.score));
    setText(this.left, leftOf(state) > 0 ? this.text.left(leftOf(state)) : "");
    this.say(state);
    this.showClues(state);
  }

  private say(state: Readonly<State>): void {
    const { text } = this;
    const name = nameOf(state, guesserOf(state), this.ctx.lang);
    let [lead, main] = ["", ""];
    if (state.phase === "intro")
      [lead, main] = [state.best === null ? "" : text.best(state.best), text.closesEyes(name)];
    else if (state.phase === "clue") [lead, main] = [text.closesEyes(name), text.writing];
    else if (state.phase === "meet") {
      const lost = state.clues.length - heardClues(state).length;
      [lead, main] = [
        text.echoes,
        state.clues.length === 0 ? text.endings.silence : lost > 0 ? text.met(lost) : text.allThrough,
      ];
    } else if (state.phase === "guess") main = text.asks(name);
    else if (state.ending) {
      const costs = state.ending === "wrong" ? (state.past.at(-1)?.extra ? text.costs : text.costsPoint) : "";
      lead = [text.endings[state.ending], state.ending === "wrong" ? text.said(state.guess ?? "") : "", costs]
        .filter(Boolean)
        .join(" · ");
      // Only now does the picture read the secret word.
      main = state.word.word.toUpperCase();
      if (state.deck.length === 0 && state.score > (state.best ?? 0)) lead += ` · ${text.newBest}`;
    }
    setText(this.lead, lead);
    setText(this.main, main);
  }

  private showClues(state: Readonly<State>): void {
    const { phase } = state;
    this.clues.classList.toggle("many", state.clues.length > 6);
    if (phase === "clue") {
      // Who has written, but not what.
      this.clues.replaceChildren(
        ...state.players.flatMap((p) =>
          cluesBy(state, p.seat).map(() => el("div", "ec-clue closed", seatIcon(p.seat))),
        ),
      );
      return;
    }
    const card = (clue: Clue) =>
      el("div", `ec-clue${clue.gone ? " gone" : ""}`, seatIcon(clue.seat), el("span", "", clue.text.toUpperCase()));
    if (phase === "meet")
      this.clues.replaceChildren(
        // A cancelled clue stays unread, because the guesser looks at this screen too.
        ...state.clues.map((c) => (c.gone ? el("div", "ec-clue closed gone", seatIcon(c.seat)) : card(c))),
      );
    else if (phase === "guess") this.clues.replaceChildren(...heardClues(state).map(card));
    else if (phase === "reveal") this.clues.replaceChildren(...state.clues.map(card));
    else this.clues.replaceChildren();
  }

  private tick(state: Readonly<State>): void {
    const counts = state.phase === "clue" || state.phase === "guess";
    const second = counts ? Math.max(0, Math.ceil(state.clock)) : -1;
    if (second === this.second) return;
    this.second = second;
    setText(this.clock, second < 0 ? "" : String(second));
    this.clock.classList.toggle("hurry", counts && second <= 5);
    if (counts && second <= 5) this.ctx.audio.tone({ freq: 1040, time: 0.07, wave: "sine", gain: 0.12 });
  }

  private hear(event: GameEvent): void {
    const { audio } = this.ctx;
    /** A sound that comes back from the walls, softer each time. */
    const echo = (freq: number, gain: number, delay = 0) => {
      for (let i = 0; i < 4; i++)
        audio.tone({
          freq,
          time: 0.16,
          wave: "sine",
          gain: gain * 0.5 ** i,
          delay: delay + i * 0.19,
          pan: i % 2 ? 0.7 : -0.7,
        });
    };
    switch (event.type) {
      case "clue":
        audio.intensity = 0;
        this.flap();
        break;
      case "written":
        echo(700 + (event.seat ?? 0) * 60, 0.13);
        break;
      case "refused":
        audio.tone({ freq: 170, to: 110, time: 0.2, wave: "square", gain: 0.07 });
        break;
      case "meet":
        echo(880, 0.12);
        if (event.power)
          for (const delay of [0.95, 1.1]) {
            audio.noise({ time: 0.18, from: 900, to: 200, gain: 0.35, delay });
            audio.tone({ freq: 420, to: 90, time: 0.25, wave: "triangle", gain: 0.2, delay });
          }
        break;
      case "listen":
        audio.intensity = 0.6;
        echo(1175, 0.12);
        break;
      case "found":
        audio.intensity = 0.2;
        for (const [i, freq] of [587, 740, 880, 1175].entries()) echo(freq, 0.14, i * 0.09);
        break;
      case "wrong":
        audio.intensity = 0;
        audio.noise({ time: 0.5, from: 5200, to: 1500, sharpness: 4, gain: 0.2 });
        audio.noise({ time: 0.5, from: 4200, to: 900, sharpness: 4, gain: 0.2, delay: 0.35 });
        audio.tone({ freq: 196, to: 98, time: 0.7, gain: 0.2, delay: 0.1 });
        break;
      case "pass":
      case "silence":
        audio.intensity = 0;
        this.flap();
        audio.tone({ freq: 330, to: 247, time: 0.4, wave: "sine", gain: 0.12 });
        break;
    }
  }

  private flap(): void {
    for (let i = 0; i < 5; i++) this.ctx.audio.noise({ time: 0.09, from: 420, to: 160, gain: 0.2, delay: i * 0.11 });
  }
}
