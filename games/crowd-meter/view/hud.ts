import { grouped, type Lang, seatIcon, seatLook, type ViewContext } from "@gamerr/kit";
import { nameOf } from "../phone.ts";
import { active, hasAnswered, inDuel, type Player, questionNow, type State, sidePoints } from "../sim/index.ts";
import { type Question, wording } from "../sim/questions.ts";
import { RULES } from "../sim/rules.ts";
import type { Text } from "../text/en.ts";
import { angleOf, DIAL, SIDE_COLORS } from "./hall.ts";
import "./hud.css";

/** All text on the TV. It is rebuilt only when a part begins; in between, classes and numbers change. */
export class Hud {
  readonly root = el("div", "cm-hud");
  private readonly top = el("div", "cm-top");
  private readonly board = el("div", "cm-board");
  private readonly number = el("div", "cm-number");
  private readonly mark = el("div", "cm-mark");
  private readonly sides: HTMLElement[];
  private readonly middle = el("div", "cm-middle");
  private readonly clock = el("div", "cm-clock");
  private readonly bar = el("div", "cm-bar");
  private readonly source = el("div", "cm-source");
  private readonly plates = new Map<number, { root: HTMLElement; score: HTMLElement; plus: HTMLElement }>();
  private readonly text: Text;
  private readonly lang: Lang;
  private shown = "";
  private tick = -1;

  constructor({ seats, lang, illustration }: ViewContext, text: Text) {
    this.text = text;
    this.lang = lang;
    this.sides = text.sides.map((side, i) => {
      const box = el("div", "cm-side", el("strong", "", side), el("div", "cm-who"));
      box.dataset.side = String(i);
      box.style.setProperty("--c", SIDE_COLORS[i] as string);
      return box;
    });
    const scale = [0, 25, 50, 75, 100].map((n) => {
      const label = el("span", "cm-scale", String(n));
      place(label, n, DIAL.r + 60);
      return label;
    });
    const plates = el("div", "cm-plates");
    for (const { id, name } of seats) {
      const score = el("strong", "", "0");
      const plus = el("em", "");
      const root = el("div", "cm-plate", seatIcon(id), el("span", "cm-name", name), score, plus);
      const player = illustration?.(id);
      if (player) root.prepend(player);
      root.style.setProperty("--c", seatLook(id).color);
      this.plates.set(id, { root, score, plus });
      plates.append(root);
    }
    if (seats.length > 4) this.root.classList.add("many");
    this.root.append(
      ...scale,
      this.mark,
      this.top,
      this.board,
      this.number,
      ...this.sides,
      this.middle,
      this.source,
      plates,
      this.bar,
      this.clock,
    );
  }

  /** `needle` is where the needle stands now. Returns true once for each of the last five seconds. */
  update(state: Readonly<State>, needle: number): boolean {
    const { phase } = state;
    const me = active(state);
    // First the classes, so that new text never appears with old ones.
    this.root.classList.toggle("stopped", state.stopped);
    this.root.classList.toggle("paid", state.paid);
    const open = phase !== "duel" || state.age >= RULES.duelRead;
    const key = `${phase}${state.turn}${open}`;
    if (key !== this.shown) {
      this.shown = key;
      this.root.dataset.phase = phase;
      this.build(state, me);
    }
    const reading = phase === "guess" ? me.moved : phase !== "question" && phase !== "noGuess" && phase !== "duel";
    setText(this.number, reading ? `${Math.round(phase === "guess" ? me.value : needle)}%` : "?");
    for (const p of state.players) {
      const plate = this.plates.get(p.seat);
      if (!plate) continue;
      setText(plate.score, grouped(this.lang, p.score));
      plate.root.classList.toggle("done", hasAnswered(state, p));
      plate.root.classList.toggle("turn", !inDuel(state) && phase !== "scores" && phase !== "over" && p === me);
      const plus = phase === "reveal" && state.paid && p.gain > 0;
      if (plus) setText(plate.plus, `+${grouped(this.lang, p.gain)}`);
      plate.plus.classList.toggle("show", plus);
    }
    return this.time(state);
  }

  private time(state: Readonly<State>): boolean {
    const total = { guess: RULES.guess, challenge: RULES.challenge, duel: RULES.duel }[state.phase as "guess"];
    const running = total !== undefined && !(state.phase === "duel" && state.age < RULES.duelRead);
    const left = Math.max(0, state.clock);
    this.bar.style.transform = `scaleX(${running ? (left / (total * state.slow)).toFixed(4) : 0})`;
    const seconds = running && left <= 10 && left > 0 ? Math.ceil(left) : -1;
    if (seconds === this.tick) return false;
    this.tick = seconds;
    this.clock.classList.toggle("show", seconds > 0);
    if (seconds > 0) setText(this.clock, String(seconds));
    return seconds > 0 && seconds <= 5;
  }

  private build(state: Readonly<State>, me: Readonly<Player>): void {
    const { phase } = state;
    const { text, lang } = this;
    const q = questionNow(state);
    const who = el("strong", "", seatIcon(me.seat), `${nameOf(state, me.seat, lang)} ${text.isGuessing}`);
    who.style.setProperty("--c", seatLook(me.seat).color);
    this.top.replaceChildren(
      el("span", "", inDuel(state) ? text.tieAtTheTop : text.turnOf(state.turn + 1, state.order.length)),
      ...(phase === "question" || phase === "guess" ? [who] : []),
      ...(phase === "challenge" ? [el("b", "", text.higherOrLower)] : []),
    );
    const words = wording(q, lang);
    this.board.replaceChildren(words);
    this.board.classList.toggle("long", words.length > 62);
    const judged = phase === "challenge" || phase === "reveal";
    this.sides.forEach((box, i) => {
      box.classList.toggle("show", judged);
      const chosen = phase === "reveal" ? state.players.filter((p) => p.side === i) : [];
      const list = box.lastElementChild as HTMLElement;
      list.replaceChildren(...chosen.map((p) => seatIcon(p.seat)));
      box.classList.toggle("won", phase === "reveal" && pays(i, me.value, q));
    });
    this.mark.classList.toggle("show", judged);
    if (judged) {
      this.mark.replaceChildren(seatIcon(me.seat), `${me.value}`);
      this.mark.style.setProperty("--c", seatLook(me.seat).color);
      place(this.mark, me.value, DIAL.r + 58);
    }
    const known = phase === "scores" || phase === "duelEnd" || phase === "over";
    this.source.replaceChildren(
      known || phase === "reveal" ? text.asked(q.by, q.sampleSize, dateText(q.surveyDate, lang)) : "",
    );
    this.middle.replaceChildren(...this.content(state));
  }

  private content(state: Readonly<State>): Node[] {
    switch (state.phase) {
      case "noGuess":
        return [el("h2", "", this.text.tooSlow)];
      case "scores":
        return [this.ranking(state)];
      case "duelEnd":
        return [this.nearest(state)];
      default:
        return [];
    }
  }

  private ranking(state: Readonly<State>): Node {
    const best = [...state.players].sort((a, b) => b.score - a.score);
    const top = Math.max(1, best[0]?.score ?? 0);
    return el(
      "div",
      "cm-ranking",
      ...best.map((p) => {
        // Equal scores share a place.
        const rank = 1 + best.filter((o) => o.score > p.score).length;
        const bar = el("div", "cm-score", grouped(this.lang, p.score));
        bar.style.setProperty("--c", seatLook(p.seat).color);
        bar.style.setProperty("--ink", seatLook(p.seat).ink);
        bar.style.setProperty("--w", (p.score / top).toFixed(3));
        return el("div", "cm-place", el("b", "", `${rank}.`), seatIcon(p.seat), el("span", "", p.name), bar);
      }),
    );
  }

  private nearest(state: Readonly<State>): Node {
    return el(
      "div",
      "cm-ranking",
      ...state.duel.tied.map((seat) => {
        const p = state.players.find((o) => o.seat === seat) as Player;
        const row = el(
          "div",
          "cm-place near",
          seatIcon(seat),
          el("span", "", nameOf(state, seat, this.lang)),
          el("strong", "", p.moved ? `${p.value}%` : "–"),
        );
        if (seat === state.duel.winner) row.classList.add("won");
        return row;
      }),
    );
  }
}

/** Whether this answer brings points. */
const pays = (side: number, guess: number, { percent }: Question) =>
  sidePoints(side as 0 | 1 | 2 | 3, guess, percent) > 0;

/** "2022-10" as a month and a year in words. */
function dateText(date: string, lang: Lang): string {
  const [year, month] = date.split("-");
  if (!month) return lang === "hr" ? `${year}.` : (year as string);
  return new Date(Date.UTC(Number(year), Number(month) - 1, 15)).toLocaleDateString(lang, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Puts something at a value of the scale, `r` pixels from the middle of the dial. */
function place(node: HTMLElement, value: number, r: number): void {
  const angle = angleOf(value);
  node.style.left = `${Math.round(DIAL.x + Math.cos(angle) * r)}px`;
  node.style.top = `${Math.round(DIAL.y - Math.sin(angle) * r)}px`;
}

/** Text always goes in as text, never as HTML. */
function el(tag: string, className: string, ...children: (Node | string)[]): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}
