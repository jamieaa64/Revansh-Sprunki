import { type GameEvent, seatIcon, seatLook, type View, type ViewContext } from "@gamerr/kit";
import { backdrop, el, setText } from "@gamerr/kit/dom";
import { nameOf } from "../phone.ts";
import {
  activeSeat,
  categoryNow,
  duelOpen,
  isDark,
  isDouble,
  type Player,
  type State,
  type Trap,
  trapOf,
} from "../sim/index.ts";
import { type Text, texts } from "../text/index.ts";
import "./office.css";
import { SONG } from "./song.ts";

export const createView = (ctx: ViewContext): View<State> => new Office(ctx);

/** How long a line about an accusation stays. */
const NEWS = 3.6;
/** The most caught words on one card of the reveal. */
const MOST_WORDS = 6;

interface Plate {
  root: HTMLElement;
  score: HTMLElement;
  plus: HTMLElement;
  trap: HTMLElement;
}

/** A desk in an office at night: the form with the word, the log beside it, and a sealed envelope for each player. */
class Office implements View<State> {
  private readonly ctx: ViewContext;
  private readonly text: Text;
  private readonly root = el("div", "wt");
  private readonly head = el("p", "wt-head");
  private readonly category = el("h2", "wt-category");
  private readonly middle = el("div", "wt-middle");
  private readonly slip = el("div", "wt-slip");
  private readonly clock = el("div", "wt-clock");
  private readonly log = el("div", "wt-rows");
  private readonly logPage = el("section", "wt-log");
  private readonly reveal = el("div", "wt-reveal");
  private readonly plates = new Map<number, Plate>();
  private shown = "";
  private logged = "";
  private slipped = "";
  private second = -1;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    if (ctx.reducedMotion) this.root.classList.add("still");
    if (ctx.seats.length > 5) this.root.classList.add("many");
    const plates = el("div", "wt-plates");
    for (const { id } of ctx.seats) {
      const plate = {
        root: el("div", "wt-plate"),
        score: el("strong", "", "0"),
        plus: el("em"),
        trap: el("div", "wt-trap"),
      };
      plate.root.style.setProperty("--c", seatLook(id).color);
      this.plates.set(id, plate);
      plates.append(plate.root);
    }
    this.logPage.append(el("h3", "", this.text.log), this.log);
    this.root.append(
      backdrop(desk),
      el("section", "wt-form", this.head, this.category, this.middle),
      this.clock,
      this.logPage,
      this.reveal,
      this.slip,
      plates,
    );
    ctx.root.append(this.root);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, _dt: number, _ahead: number, events: readonly GameEvent[]): void {
    for (const event of events) this.hear(event);
    const key = [state.phase, state.round, state.turn, state.again, state.word, duelOpen(state)].join();
    if (key !== this.shown) {
      this.shown = key;
      this.root.dataset.phase = state.phase;
      this.build(state);
    }
    this.showLog(state);
    this.showSlip(state);
    for (const p of state.players) this.showPlate(state, p);
    this.tick(state);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    this.root.remove();
  }

  private name(state: Readonly<State>, seat: number): string {
    return nameOf(state, seat, this.ctx.lang);
  }

  private build(state: Readonly<State>): void {
    const { text } = this;
    const racing = state.phase === "duel" || state.phase === "duelEnd" || state.phase === "over";
    setText(this.head, isDouble(state) ? text.double : text.round(state.round + 1, state.rounds));
    setText(this.category, racing && state.duel.winner !== null ? "" : categoryNow(state)[this.ctx.lang]);
    if (racing) setText(this.category, state.duel.tied.length > 1 ? text.duel : text.scores);
    if (state.phase === "scores") setText(this.category, text.scores);
    this.category.classList.toggle("long", (this.category.textContent ?? "").length > 22);
    this.middle.replaceChildren(...this.content(state));
    this.reveal.replaceChildren(
      ...(state.phase === "reveal"
        ? [el("h2", "", text.allTraps), el("div", "wt-cards", ...state.traps.map((t, i) => this.card(state, t, i)))]
        : []),
    );
  }

  private content(state: Readonly<State>): Node[] {
    const { text } = this;
    const active = activeSeat(state);
    const lead = (seat: number, words: string) => el("p", "wt-lead", seatIcon(seat), el("span", "", words));
    switch (state.phase) {
      case "setup":
        return [el("p", "wt-lead", text.choosing), el("div", "wt-seal big")];
      case "again":
        return [
          el("p", "wt-lead", text.choosingAgain),
          el(
            "div",
            "wt-names",
            ...state.choosing.map((s) => el("p", "", seatIcon(s), el("span", "", this.name(state, s)))),
          ),
        ];
      case "ready": {
        const first = state.order[0] as number;
        return [lead(first, text.begins(this.name(state, first)))];
      }
      case "turn":
        return [lead(active as number, text.isTyping(this.name(state, active as number))), el("div", "wt-caret")];
      case "bet":
        return [lead(active as number, text.isItClean), this.word(state.word as string)];
      case "verdict": {
        const ending = state.ending ?? "timeout";
        const next = state.order[state.turn + 1];
        const stamp = el("div", `wt-stamp ${ending}`, text.stamps[ending]);
        const extra =
          ending === "trapped" ? text.broke(state.count) : ending === "clean" ? "" : text.explains[ending as "void"];
        return [
          lead(active as number, this.name(state, active as number)),
          ...(state.word ? [this.word(state.word)] : []),
          stamp,
          el(
            "p",
            "wt-foot",
            [extra, next === undefined ? "" : text.next(this.name(state, next))].filter(Boolean).join(" · "),
          ),
        ];
      }
      case "scores":
        return [this.ranking(state)];
      case "duel":
      case "duelEnd":
      case "over":
        return state.duel.tied.length > 1 ? this.race(state) : [this.ranking(state)];
      default:
        return [];
    }
  }

  private word(word: string): Node {
    const node = el("div", "wt-word", word.toUpperCase());
    node.style.setProperty("--letters", String(Math.max(6, word.length)));
    return node;
  }

  private race(state: Readonly<State>): Node[] {
    const { text } = this;
    const { winner, word, rules, tied } = state.duel;
    if (winner !== null)
      return [
        el("p", "wt-lead", seatIcon(winner), el("span", "", text.wasFirst(this.name(state, winner)))),
        word ? this.word(word) : el("p", "wt-foot", text.noWord),
      ];
    return [
      el("div", "wt-names", ...tied.map((s) => el("p", "", seatIcon(s), el("span", "", this.name(state, s))))),
      el("ul", "wt-rules", ...rules.map((rule) => el("li", "", text.rules[rule]))),
    ];
  }

  private ranking(state: Readonly<State>): Node {
    const best = [...state.players].sort((a, b) => b.score - a.score);
    const top = Math.max(1, best[0]?.score ?? 0);
    return el(
      "div",
      "wt-ranking",
      ...best.map((p) => {
        // Equal scores share a place.
        const place = 1 + best.filter((o) => o.score > p.score).length;
        const bar = el("i");
        bar.style.setProperty("--c", seatLook(p.seat).color);
        bar.style.setProperty("--w", (p.score / top).toFixed(3));
        const name = el("span", "", this.name(state, p.seat));
        return el("div", "", el("b", "", `${place}.`), seatIcon(p.seat), name, bar, el("strong", "", String(p.score)));
      }),
    );
  }

  private card(state: Readonly<State>, trap: Trap, i: number): Node {
    const { text } = this;
    const words = trap.caught.slice(0, MOST_WORDS).map((w) => w.toUpperCase());
    const more = trap.caught.length - words.length;
    const card = el(
      "div",
      "wt-card",
      el(
        "p",
        "wt-owner",
        seatIcon(trap.owner),
        el("span", "", this.name(state, trap.owner)),
        el("b", "", `+${trap.points}`),
      ),
      el("h3", "", text.rules[trap.rule]),
      el("p", "wt-caught", words.length > 0 ? words.join(", ") + (more > 0 ? ` +${more}` : "") : text.caughtNothing),
      ...(trap.cracked
        ? [el("p", "wt-by", text.crackedNote(this.name(state, trap.cracked.by)))]
        : trap.caught.length > 0
          ? [el("p", "wt-by safe", text.neverCracked)]
          : []),
    );
    card.style.setProperty("--c", seatLook(trap.owner).color);
    card.style.setProperty("--i", String(i));
    return card;
  }

  private showLog(state: Readonly<State>): void {
    const dark = isDark(state);
    const key = `${state.round} ${state.log.length} ${dark}`;
    if (key === this.logged) return;
    this.logged = key;
    const { text } = this;
    this.logPage.classList.toggle("dark", dark);
    this.log.classList.toggle("long", state.log.length > 8);
    if (dark) {
      this.log.replaceChildren(
        el("p", "wt-dark", text.dark),
        el("p", "wt-none", text.darkBy(this.name(state, state.sabotage?.seat as number))),
      );
      return;
    }
    if (state.log.length === 0) {
      this.log.replaceChildren(el("p", "wt-none", text.logEmpty));
      return;
    }
    this.log.replaceChildren(
      ...state.log.map(({ seat, word, count }) =>
        el(
          "div",
          count === null ? "void" : count > 0 ? "trapped" : "clean",
          seatIcon(seat),
          el("span", "", word.toUpperCase()),
          el("b", "", count === null ? text.stamps.void : count > 0 ? text.broke(count) : text.stamps.clean),
        ),
      ),
    );
  }

  /** One line at a time: an accusation, or else the sabotage of this turn. */
  private showSlip(state: Readonly<State>): void {
    const { text } = this;
    const { news } = state;
    const played = state.planned ?? (state.phase === "turn" || state.phase === "bet" ? state.sabotage : null);
    let [kind, seat, line] = ["", -1, ""];
    if (news && news.age < NEWS) {
      const by = this.name(state, news.seat);
      [kind, seat] = [news.kind, news.seat];
      line =
        news.kind === "crack" && news.rule
          ? `${text.crackedBy(by, this.name(state, news.owner as number))} · ${text.rules[news.rule]}`
          : text.wrongBy(by);
    } else if (played) {
      [kind, seat] = ["sabotage", played.seat];
      line = text.played[played.card](this.name(state, seat), (played.letter ?? "").toUpperCase());
    }
    const key = `${kind}${line}`;
    if (key === this.slipped) return;
    this.slipped = key;
    this.slip.className = `wt-slip ${kind}`;
    this.slip.replaceChildren(...(line ? [seatIcon(seat), el("span", "", line)] : []));
  }

  private showPlate(state: Readonly<State>, p: Readonly<Player>): void {
    const plate = this.plates.get(p.seat);
    if (!plate) return;
    if (!plate.root.firstChild) {
      const signer = this.ctx.illustration?.(p.seat);
      if (signer) plate.root.append(signer);
      plate.root.append(
        el("p", "", seatIcon(p.seat), el("span", "", this.name(state, p.seat))),
        el("div", "wt-points", plate.score, plate.plus),
        plate.trap,
      );
    }
    setText(plate.score, String(p.score));
    const plus = state.phase === "verdict" && p.won !== 0;
    if (plus) setText(plate.plus, p.won > 0 ? `+${p.won}` : `−${-p.won}`);
    plate.plus.className = plus ? (p.won > 0 ? "show" : "show loss") : "";
    plate.root.classList.toggle("changed", plus);
    const active = activeSeat(state);
    plate.root.classList.toggle("active", p.seat === active);
    const done =
      state.phase === "bet"
        ? p.seat !== active && p.bet !== null
        : (state.phase === "setup" || state.phase === "again") && !state.choosing.includes(p.seat);
    plate.root.classList.toggle("done", done);
    this.showTrap(state, p.seat, plate.trap);
  }

  /** The rule stands on the TV only once it is cracked or the round is over. */
  private showTrap(state: Readonly<State>, seat: number, node: HTMLElement): void {
    const trap = trapOf(state, seat);
    const over = ["reveal", "scores", "duel", "duelEnd", "over"].includes(state.phase);
    const look = !trap || state.choosing.includes(seat) ? "none" : trap.cracked ? "cracked" : over ? "open" : "sealed";
    const open = trap && (look === "cracked" || look === "open");
    const key = open ? `${look} ${trap.rule}` : look;
    if (node.dataset.key === key) return;
    node.dataset.key = key;
    node.dataset.look = look;
    node.replaceChildren(
      ...(open
        ? [el("span", "", this.text.rules[trap.rule])]
        : look === "sealed"
          ? [el("div", "wt-seal", seatIcon(seat))]
          : []),
    );
  }

  private tick(state: Readonly<State>): void {
    const counts = ["setup", "again", "turn", "bet"].includes(state.phase) || duelOpen(state);
    const second = counts ? Math.max(0, Math.ceil(state.clock)) : -1;
    if (second === this.second) return;
    this.second = second;
    setText(this.clock, second < 0 ? "" : String(second));
    this.clock.classList.toggle("hurry", counts && second <= 5);
    if (counts && second <= 5 && second > 0)
      this.ctx.audio.tone({ freq: 1240, time: 0.05, wave: "square", gain: 0.05 });
  }

  private hear(event: GameEvent): void {
    const { audio } = this.ctx;
    const key = (delay: number) => {
      audio.noise({ time: 0.03, from: 3600, gain: 0.2, delay });
      audio.tone({ freq: 210, to: 150, time: 0.03, wave: "square", gain: 0.05, delay });
    };
    const thud = (delay = 0) => {
      audio.tone({ freq: 150, to: 48, time: 0.22, wave: "sine", gain: 0.5, delay });
      audio.noise({ time: 0.09, from: 900, to: 200, gain: 0.35, delay });
    };
    const paper = () => audio.noise({ time: 0.28, from: 2400, to: 5200, gain: 0.1 });
    switch (event.type) {
      case "chosen":
        audio.tone({ freq: 120, to: 70, time: 0.12, wave: "sine", gain: 0.3 });
        break;
      case "round":
      case "ready":
      case "scores":
      case "reveal":
      case "again":
        audio.intensity = 0;
        paper();
        break;
      case "turn":
        audio.intensity = 0;
        // The bell at the end of a line.
        audio.tone({ freq: 2093, time: 0.5, wave: "sine", gain: 0.1 });
        break;
      case "word":
        audio.intensity = 0.7;
        for (let i = 0; i < 6; i++) key(i * 0.07);
        break;
      case "placed":
        key(0);
        break;
      case "object":
      case "refused":
        audio.tone({ freq: 180, to: 120, time: 0.18, wave: "square", gain: 0.06 });
        break;
      case "clean":
        audio.intensity = 0;
        thud();
        for (const [i, freq] of [523, 659, 784].entries())
          audio.tone({ freq, time: 0.18, gain: 0.14, delay: 0.16 + i * 0.07 });
        break;
      case "trapped":
        audio.intensity = 0;
        thud();
        thud(0.16);
        audio.tone({ freq: 233, to: 110, time: 0.5, wave: "sawtooth", gain: 0.09, delay: 0.2 });
        break;
      case "void":
      case "timeout":
        audio.intensity = 0;
        thud();
        break;
      case "sabotage":
        paper();
        for (const [i, freq] of [330, 311, 294, 277].entries())
          audio.tone({ freq, time: 0.12, wave: "square", gain: 0.06, delay: i * 0.08 });
        break;
      case "crack":
        audio.noise({ time: 0.25, from: 5200, to: 700, gain: 0.35 });
        for (const [i, freq] of [587, 740, 880, 1175].entries())
          audio.tone({ freq, time: 0.25, wave: "square", gain: 0.08, delay: 0.1 + i * 0.08 });
        break;
      case "wrong":
        for (const [i, freq] of [220, 208].entries())
          audio.tone({ freq, time: 0.25, wave: "sawtooth", gain: 0.09, delay: i * 0.2 });
        break;
      case "duel":
        audio.intensity = 1;
        audio.tone({ freq: 2093, time: 0.5, wave: "sine", gain: 0.12 });
        break;
      case "duelEnd":
        audio.intensity = 0;
        for (const [i, freq] of [523, 659, 784, 1047].entries())
          audio.tone({ freq, time: 0.4, wave: "square", gain: 0.09, delay: i * 0.09 });
        break;
    }
  }
}

/** A green desk under a lamp, with a leather edge. */
function desk(c: CanvasRenderingContext2D): void {
  c.fillStyle = "#123a35";
  c.fillRect(0, 0, 1920, 1080);
  const light = c.createRadialGradient(700, 330, 80, 760, 420, 1250);
  light.addColorStop(0, "#2f7a69");
  light.addColorStop(0.45, "#1c554b");
  light.addColorStop(1, "#0b2624");
  c.fillStyle = light;
  c.fillRect(0, 0, 1920, 1080);
  // The weave of the cloth.
  c.strokeStyle = "#ffffff08";
  c.lineWidth = 2;
  for (let x = -1080; x < 1920; x += 14) {
    c.beginPath();
    c.moveTo(x, 0);
    c.lineTo(x + 1080, 1080);
    c.stroke();
  }
  c.strokeStyle = "#7a3b22";
  c.lineWidth = 36;
  c.strokeRect(0, 0, 1920, 1080);
  c.strokeStyle = "#d9a45a66";
  c.lineWidth = 3;
  c.setLineDash([16, 12]);
  c.strokeRect(26, 26, 1868, 1028);
}
