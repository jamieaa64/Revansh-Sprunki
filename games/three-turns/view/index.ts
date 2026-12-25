import { type GameEvent, type Side, seatIcon, type View, type ViewContext } from "@gamerr/kit";
import { el, setText } from "@gamerr/kit/dom";
import { nameOf, teamName } from "../phone.ts";
import { hardest, leftOf, membersOf, type State, starOf } from "../sim/index.ts";
import { TEAMS } from "../sim/rules.ts";
import { type Text, texts } from "../text/index.ts";
import { hat, mask, stage } from "./art.ts";
import { SONG } from "./song.ts";
import "./stage.css";

export const createView = (ctx: ViewContext): View<State> => new Stage(ctx);

interface Box {
  root: HTMLElement;
  score: HTMLElement;
  people: HTMLElement;
}

/** A village theatre. The cards wait in a hat, and the player in the light has one that the picture never shows. */
class Stage implements View<State> {
  private readonly ctx: ViewContext;
  private readonly text: Text;
  private readonly root = document.createElement("div");
  private readonly lead = el("p", "tt-lead");
  private readonly main = el("p", "tt-main");
  private readonly clock = el("div", "tt-clock");
  private readonly hat = el("div", "tt-pool", hat());
  private readonly left = el("b");
  private readonly leftText = el("span");
  private readonly last = el("div", "tt-last");
  private readonly list = el("ol", "tt-list");
  private readonly boxes: Box[] = [];
  private shown = "";
  private second = -1;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.root.className = `tt${ctx.reducedMotion ? " still" : ""}`;
    this.hat.append(el("p", "", this.left, this.leftText));
    this.root.append(stage(), el("div", "tt-say", this.lead, this.main), this.clock, this.hat, this.last, this.list);
    ctx.root.append(this.root);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, _dt: number, _ahead: number, events: readonly GameEvent[]): void {
    for (const event of events) this.hear(event);
    if (this.boxes.length === 0) this.build(state);
    const key = `${state.phase} ${state.act} ${state.turn} ${state.held} ${state.score} ${state.whistles.length} ${state.written.length} ${state.guests.length}`;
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
    for (const side of [0, 1] as const) {
      const score = el("b", "", "0");
      const people = el("div", "tt-people");
      const root = el(
        "section",
        `tt-box side${side}`,
        el("h2", "", mask(side), el("span", "", teamName(side, this.ctx.lang)), score),
        people,
      );
      root.style.setProperty("--team", TEAMS[side].color);
      this.boxes.push({ root, score, people });
      this.root.append(root);
      people.append(
        ...state.players
          .filter((p) => p.side === side)
          .map((p, i) => {
            const node = el("p", "", seatIcon(p.seat), el("span", "", nameOf(state, p.seat, this.ctx.lang)));
            const actor = this.ctx.illustration?.(p.seat);
            if (actor) {
              actor.style.setProperty("--slot", String(i));
              node.append(actor);
            }
            node.dataset.seat = String(p.seat);
            return node;
          }),
      );
    }
  }

  private update(state: Readonly<State>): void {
    const { root } = this;
    const turn = state.phase === "ready" || state.phase === "play" || state.phase === "bow";
    root.dataset.phase = state.phase;
    root.style.setProperty("--team", TEAMS[state.winner ?? state.side].color);
    const star = String(starOf(state));
    this.boxes.forEach(({ root: box, score, people }, side) => {
      box.classList.toggle("on", turn && side === state.side);
      setText(score, String(state.score[side as Side]));
      for (const node of people.children as Iterable<HTMLElement> & HTMLCollection)
        node.classList.toggle("star", turn && node.dataset.seat === star);
    });
    const pool = state.phase !== "intro" && state.phase !== "write" && state.phase !== "curtain";
    this.hat.classList.toggle("show", pool || state.phase === "write");
    setText(this.left, pool ? String(leftOf(state)) : String(state.written.length));
    setText(this.leftText, pool ? this.text.left(leftOf(state)) : "");
    this.say(state);
    this.showLast(state);
    this.showList(state);
  }

  private say(state: Readonly<State>): void {
    const { text } = this;
    const { lang } = this.ctx;
    const name = nameOf(state, starOf(state), lang);
    const rule = text.rules[state.act as 0 | 1 | 2];
    let [lead, main] = ["", ""];
    if (state.phase === "intro") main = text.title;
    else if (state.phase === "write") [lead, main] = [text.written(state.written.length), text.writing];
    else if (state.phase === "act") [lead, main] = [text.act(state.act + 1), rule];
    else if (state.phase === "ready") [lead, main] = [`${text.act(state.act + 1)} · ${rule}`, text.getReady(name)];
    else if (state.phase === "play") [lead, main] = [`${text.act(state.act + 1)} · ${rule}`, text.onStage(name)];
    else if (state.phase === "bow")
      [lead, main] = [state.pool.length === 0 ? text.allGuessed : rule, text.turnOver(name, state.won.length)];
    else if (state.winner !== null) [lead, main] = [text.hardest, text.wins(teamName(state.winner, lang))];
    setText(this.lead, lead);
    setText(this.main, main);
    this.main.classList.toggle("long", main.length > 28);
  }

  /** The card that was guessed last, which everybody has heard. It is what a foul is about. */
  private showLast(state: Readonly<State>): void {
    const on = state.won.at(-1);
    const show = (state.phase === "play" || state.phase === "bow") && on !== undefined;
    this.last.classList.toggle("show", show);
    if (!show) return;
    const votes = state.whistles.map((seat) => seatIcon(seat));
    const need = membersOf(state, state.side === 0 ? 1 : 0).length;
    this.last.replaceChildren(
      el("span", "", (state.papers[on] as { text: string }).text),
      ...(votes.length > 0 ? [el("small", "", `${this.text.foul} ${votes.length}/${need}`, ...votes)] : []),
    );
  }

  private showList(state: Readonly<State>): void {
    const on = state.phase === "curtain";
    this.list.classList.toggle("show", on);
    if (on)
      this.list.replaceChildren(
        ...hardest(state).map((p) =>
          el("li", "", el("span", "", p.text), el("b", "", this.text.seconds(Math.round(p.time)))),
        ),
      );
  }

  private tick(state: Readonly<State>): void {
    const counts = state.phase === "write" || state.phase === "play";
    const second = counts ? Math.max(0, Math.ceil(state.clock)) : -1;
    if (second === this.second) return;
    this.second = second;
    setText(this.clock, second < 0 ? "" : String(second));
    this.clock.classList.toggle("hurry", counts && second <= 10);
    if (counts && second <= 10)
      this.ctx.audio.tone({ freq: second % 2 ? 660 : 784, time: 0.05, wave: "square", gain: 0.05 });
  }

  private hear(event: GameEvent): void {
    const { audio } = this.ctx;
    const clap = (count: number, gain: number) => {
      for (let i = 0; i < count; i++)
        audio.noise({
          time: 0.05,
          from: 1100 + Math.random() * 900,
          gain,
          delay: Math.random() * 1.4,
          pan: Math.random() * 2 - 1,
        });
    };
    switch (event.type) {
      case "act":
        audio.intensity = 0;
        // Three knocks on the boards, and the curtain goes up.
        for (let i = 0; i < 3; i++) {
          audio.tone({ freq: 120, to: 60, time: 0.18, gain: 0.4, delay: i * 0.4 });
          audio.noise({ time: 0.05, from: 500, gain: 0.2, delay: i * 0.4 });
        }
        break;
      case "written":
        audio.noise({ time: 0.12, from: 3200, to: 1400, gain: 0.12 });
        break;
      case "refused":
        audio.tone({ freq: 180, to: 120, time: 0.2, wave: "square", gain: 0.06 });
        break;
      case "ready":
        audio.intensity = 0;
        audio.tone({ freq: 440, to: 660, time: 0.3, gain: 0.15 });
        break;
      case "start":
        audio.intensity = 0.7;
        audio.tone({ freq: 880, time: 0.25, wave: "sine", gain: 0.18 });
        break;
      case "got":
        for (const [i, freq] of [698, 880, 1047].entries())
          audio.tone({ freq, time: 0.18, gain: 0.15, delay: i * 0.06 });
        clap(6, 0.14);
        break;
      case "skip":
        audio.noise({ time: 0.16, from: 1400, to: 3000, gain: 0.14 });
        break;
      case "whistle":
        audio.tone({ freq: 2100, to: 2300, time: 0.16, wave: "sine", gain: 0.09 });
        break;
      case "foul":
        for (const delay of [0, 0.3]) audio.tone({ freq: 2200, to: 2350, time: 0.24, wave: "sine", gain: 0.16, delay });
        audio.tone({ freq: 220, to: 140, time: 0.5, wave: "sawtooth", gain: 0.07, delay: 0.6 });
        break;
      case "bow":
        audio.intensity = 0;
        audio.tone({ freq: 392, time: 0.5, gain: 0.16 });
        clap(8 + Math.round((event.power ?? 0) * 40), 0.16);
        break;
      case "win":
        clap(120, 0.18);
        for (const [i, freq] of [523, 659, 784, 1047].entries())
          audio.tone({ freq, time: 0.5, gain: 0.15, delay: i * 0.12 });
        break;
    }
  }
}
