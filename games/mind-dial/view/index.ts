import { type GameEvent, otherSide, type Side, seatIcon, type View, type ViewContext } from "@gamerr/kit";
import { el, setText } from "@gamerr/kit/dom";
import { nameOf, teamName } from "../phone.ts";
import { giverOf, LEFT, RIGHT, type State } from "../sim/index.ts";
import { RULES, TEAMS } from "../sim/rules.ts";
import { type Text, texts } from "../text/index.ts";
import { arrow, GLASS, knob, placeOf, radio, wave } from "./radio.ts";
import "./radio.css";
import { SONG } from "./song.ts";

export const createView = (ctx: ViewContext): View<State> => new Radio(ctx);

interface TeamPanel {
  root: HTMLElement;
  lamps: HTMLElement;
  people: HTMLElement;
}

/** An old radio on a kitchen shelf. Its scale runs between two opposites, and the needle is the guess. */
class Radio implements View<State> {
  private readonly ctx: ViewContext;
  private readonly text: Text;
  private readonly root = document.createElement("div");
  private readonly lead = el("p", "md-lead");
  private readonly main = el("p", "md-main");
  private readonly low = el("p", "md-end low");
  private readonly high = el("p", "md-end high");
  private readonly zones = el("div", "md-zones");
  private readonly needle = el("div", "md-needle");
  private readonly bets = [el("div", "md-bet left"), el("div", "md-bet right")];
  private readonly clock = el("div", "md-clock");
  private readonly knob = knob();
  private readonly panels: TeamPanel[] = [];
  private shown = "";
  private second = -1;
  private at = 50;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.root.className = `md${ctx.reducedMotion ? " still" : ""}`;
    this.root.append(
      radio(),
      el("div", "md-say", this.lead, this.main),
      this.zones,
      this.low,
      this.high,
      this.needle,
      ...this.bets,
      el("div", "md-middle", this.knob, this.clock),
    );
    ctx.root.append(this.root);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, _ahead: number, events: readonly GameEvent[]): void {
    for (const event of events) this.hear(event);
    if (this.panels.length === 0) this.build(state);
    const key = `${state.phase} ${state.turn} ${state.bets.length} ${state.locks} ${state.guests.length}`;
    if (key !== this.shown) {
      this.shown = key;
      this.update(state);
    }
    // The needle glides, and is there within a tenth of a second.
    const before = this.at;
    this.at += (state.needle - this.at) * Math.min(1, dt * 24);
    if (Math.abs(state.needle - this.at) < 0.05) this.at = state.needle;
    if (this.at !== before) this.move(state);
    this.tick(state);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    this.root.remove();
  }

  private move(state: Readonly<State>): void {
    const x = placeOf(this.at);
    this.needle.style.transform = `translateX(${x}px)`;
    this.bets.forEach((bet) => {
      bet.style.setProperty("--x", `${x}px`);
    });
    this.knob.querySelector<SVGElement>(".turn")?.setAttribute("transform", `rotate(${(this.at - 50) * 2.8})`);
    // A station hisses by when the needle crosses it.
    if (state.phase === "dial" && Math.random() < 0.3)
      this.ctx.audio.noise({ time: 0.06, from: 900 + this.at * 30, sharpness: 5, gain: 0.05 });
  }

  private build(state: Readonly<State>): void {
    for (const side of [0, 1] as const) {
      const lamps = el("div", "md-lamps", ...Array.from({ length: state.goal }, () => el("i")));
      const people = el("div", "md-people");
      const name = el("h2", "", wave(side), el("span", "", teamName(side, this.ctx.lang)));
      const root = el("section", `md-team side${side}`, name, lamps, people);
      root.style.setProperty("--team", TEAMS[side].color);
      this.panels.push({ root, lamps, people });
      this.root.append(root);
    }
    this.move(state);
  }

  private update(state: Readonly<State>): void {
    const { root } = this;
    root.dataset.phase = state.phase;
    root.style.setProperty("--team", TEAMS[state.winner ?? state.side].color);
    const giver = giverOf(state);
    this.panels.forEach(({ root: panel, lamps, people }, side) => {
      panel.classList.toggle("on", side === state.side && state.phase !== "over");
      [...lamps.children].forEach((lamp, i) => {
        lamp.classList.toggle("lit", i < (state.score[side as Side] as number));
      });
      people.replaceChildren(
        ...state.players
          .filter((p) => p.side === side)
          .map((p, i) => {
            const listener = this.ctx.illustration?.(p.seat);
            const person = el(
              "p",
              `${p.seat === giver ? "giver" : ""} ${state.locks.includes(p.seat) && state.phase === "dial" ? "locked" : ""}`,
              seatIcon(p.seat),
              el("span", "", nameOf(state, p.seat, this.ctx.lang)),
            );
            if (listener) {
              listener.style.setProperty("--slot", String(i));
              person.append(listener);
            }
            return person;
          }),
      );
    });
    setText(this.low, state.pair.ends[0] as string);
    setText(this.high, state.pair.ends[1] as string);
    this.say(state);
    this.showBets(state);
    this.showTarget(state);
  }

  private say(state: Readonly<State>): void {
    const { text } = this;
    const { lang } = this.ctx;
    const team = teamName(state.side, lang);
    const others = teamName(otherSide(state.side), lang);
    const clue = state.clue ?? "";
    let [lead, main] = ["", ""];
    if (state.winner !== null) main = text.wins(teamName(state.winner, lang));
    else if (state.phase === "intro") [lead, main] = [text.goal(state.goal), text.begins(team)];
    else if (state.phase === "clue") [lead, main] = [team, text.searching(nameOf(state, giverOf(state), lang))];
    else if (state.phase === "dial") [lead, main] = [text.turning(team), clue];
    else if (state.phase === "bet") [lead, main] = [text.betting(others), clue];
    else if (!state.shot) main = text.noClue;
    else {
      const { points, won } = state.shot;
      const how = points === 4 ? text.perfect : points === 3 ? text.near : points === 2 ? text.far : text.static;
      lead = won ? text.bonus(others) : clue;
      main = points > 0 ? `${how} +${points}` : how;
    }
    setText(this.lead, lead);
    setText(this.main, main);
    this.main.classList.toggle("long", main.length > 26);
  }

  private showBets(state: Readonly<State>): void {
    const on = state.phase === "bet" || (state.phase === "reveal" && state.shot !== null);
    for (const value of [LEFT, RIGHT]) {
      const node = this.bets[value] as HTMLElement;
      const voters = state.bets.filter((b) => b.value === value).map((b) => seatIcon(b.seat));
      node.classList.toggle("show", on);
      node.classList.toggle("won", state.shot?.won === true && state.shot.bet === (value === LEFT ? "left" : "right"));
      node.replaceChildren(...(value === LEFT ? [...voters, arrow(false)] : [arrow(true), ...voters]));
    }
    this.root.style.setProperty("--other", TEAMS[otherSide(state.side)].color);
  }

  private showTarget(state: Readonly<State>): void {
    // Only here does the picture learn where the target is.
    if (state.phase !== "reveal" || !state.shot) {
      this.zones.replaceChildren();
      return;
    }
    const nodes = [...RULES.zones].reverse().map(({ within, points }) => {
      const node = el("div", `md-zone p${points}`, el("b", "", String(points)), el("b", "", String(points)));
      const from = Math.max(-5, state.target - within - 0.5);
      const to = Math.min(105, state.target + within + 0.5);
      node.style.left = `${((from + 5.7) / 100) * GLASS.width}px`;
      node.style.width = `${((to - from) / 100) * GLASS.width}px`;
      return node;
    });
    this.zones.replaceChildren(...nodes);
  }

  private tick(state: Readonly<State>): void {
    const counts = state.phase === "clue" || state.phase === "dial" || state.phase === "bet";
    const second = counts ? Math.max(0, Math.ceil(state.clock)) : -1;
    if (second === this.second) return;
    this.second = second;
    setText(this.clock, second < 0 ? "" : String(second));
    this.clock.classList.toggle("hurry", counts && second <= 5);
    if (counts && second <= 5) this.ctx.audio.tone({ freq: 920, time: 0.05, wave: "square", gain: 0.06 });
  }

  private hear(event: GameEvent): void {
    const { audio } = this.ctx;
    const chord = (notes: number[], gain = 0.13) => {
      for (const [i, freq] of notes.entries()) audio.tone({ freq, time: 0.5, gain, delay: 0.5 + i * 0.09 });
    };
    switch (event.type) {
      case "clue":
        audio.intensity = 0;
        audio.noise({ time: 0.5, from: 600, to: 3000, sharpness: 3, gain: 0.12 });
        break;
      case "given":
        audio.intensity = 0.4;
        // The time signal.
        for (let i = 0; i < 3; i++)
          audio.tone({ freq: 1000, time: i === 2 ? 0.4 : 0.1, wave: "sine", gain: 0.14, delay: i * 0.25 });
        break;
      case "refused":
        audio.tone({ freq: 180, to: 120, time: 0.2, wave: "square", gain: 0.07 });
        break;
      case "vote":
        audio.noise({ time: 0.03, from: 2400, gain: 0.2 });
        audio.tone({ freq: 240, time: 0.05, gain: 0.14 });
        break;
      case "locked":
        audio.intensity = 0.7;
        audio.tone({ freq: 392, to: 587, time: 0.25, gain: 0.16 });
        break;
      case "reveal": {
        audio.intensity = 0.2;
        const power = event.power ?? 0;
        audio.noise({ time: power > 0 ? 0.5 : 1.4, from: 400, to: 3400, sharpness: 2, gain: 0.2 });
        if (power === 1) chord([523, 659, 784, 1047, 1319]);
        else if (power > 0) chord([523, 659, 784]);
        else audio.tone({ freq: 220, to: 130, time: 0.8, wave: "sawtooth", gain: 0.07, delay: 0.4 });
        break;
      }
      case "win":
        chord([392, 523, 659, 784, 1047]);
        break;
    }
  }
}
