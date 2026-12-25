import { grouped, type Lang, seatIcon, seatLook, type ViewContext } from "@gamerr/kit";
import { fieldText, nameOf, numberText } from "../phone.ts";
import { hasAnswered, isLast, questionNow, type State } from "../sim/index.ts";
import { type Question, wording } from "../sim/questions.ts";
import { RULES } from "../sim/rules.ts";
import type { Text } from "../text/en.ts";
import "./hud.css";

/** The fields from the surface down: the middle of each, and its height, in pixels. */
export function rowsOf(count: number): { y: number; height: number }[] {
  const gap = Math.min(118, 648 / count);
  return Array.from({ length: count }, (_, i) => ({ y: 252 + gap / 2 + i * gap, height: Math.min(92, gap - 8) }));
}

/** All text on the TV. It is rebuilt only when a part begins; in between, classes and numbers change. */
export class Hud {
  readonly root = el("div", "nb-hud");
  private readonly top = el("div", "nb-top");
  private readonly board = el("div", "nb-board");
  private readonly middle = el("div", "nb-middle");
  private readonly rows = el("div", "nb-rows");
  private readonly counter = el("div", "nb-counter");
  private readonly clock = el("div", "nb-clock");
  private readonly bar = el("div", "nb-bar");
  private readonly plates = new Map<number, { root: HTMLElement; bank: HTMLElement; plus: HTMLElement }>();
  private readonly text: Text;
  private readonly lang: Lang;
  private shown = "";
  private tick = -1;

  constructor({ seats, lang, illustration }: ViewContext, text: Text) {
    this.text = text;
    this.lang = lang;
    const plates = el("div", "nb-plates");
    for (const { id, name } of seats) {
      const bank = el("strong", "", "0");
      const plus = el("em", "");
      const root = el("div", "nb-plate", seatIcon(id), el("span", "nb-name", name), bank, plus);
      const player = illustration?.(id);
      if (player) root.prepend(player);
      root.style.setProperty("--c", seatLook(id).color);
      this.plates.set(id, { root, bank, plus });
      plates.append(root);
    }
    if (seats.length > 5) this.root.classList.add("many");
    this.root.append(this.top, this.board, this.rows, this.middle, this.counter, plates, this.bar, this.clock);
  }

  /** `counted` is what the depth gauge shows, and `depth` where. Returns true once for each of the last five seconds. */
  update(state: Readonly<State>, counted: number | null, depth: number): boolean {
    // First the classes, so that new text never appears with old ones.
    this.root.classList.toggle("stopped", state.phase === "dive" && state.stopped);
    const open = state.phase !== "duel" || state.age >= RULES.duelRead;
    const key = `${state.phase}${state.round}${open}`;
    if (key !== this.shown) {
      this.shown = key;
      this.root.dataset.phase = state.phase;
      this.build(state);
    }
    this.counter.classList.toggle("show", counted !== null);
    if (counted !== null) {
      setText(this.counter, numberText(state, counted, this.lang));
      this.counter.style.transform = `translateY(${Math.round(depth)}px)`;
    }
    for (const p of state.players) {
      const plate = this.plates.get(p.seat);
      if (!plate) continue;
      setText(plate.bank, grouped(this.lang, p.bank));
      plate.root.classList.toggle("done", hasAnswered(state, p));
      const plus = state.phase === "dive" && state.paid && p.change !== 0;
      if (plus) setText(plate.plus, `${p.change > 0 ? "+" : "−"}${grouped(this.lang, Math.abs(p.change))}`);
      plate.plus.classList.toggle("show", plus);
      plate.plus.classList.toggle("loss", p.change < 0);
    }
    return this.time(state);
  }

  private time(state: Readonly<State>): boolean {
    const total = { guess: RULES.guess, bet: RULES.bet, duel: RULES.duel }[state.phase as "guess"];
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

  private build(state: Readonly<State>): void {
    const { phase } = state;
    const { text, lang } = this;
    const q = questionNow(state);
    const inDuel = phase.startsWith("duel");
    this.top.replaceChildren(
      el("span", "", inDuel ? text.tieAtTheTop : text.questionOf(state.round + 1, state.rounds)),
      ...(phase === "guess" ? [el("strong", "", text.guessNow)] : []),
      ...(phase === "bet" ? [el("strong", "", text.betNow)] : []),
      ...(isLast(state) && (phase === "bet" || phase === "intro") ? [el("b", "", text.everything)] : []),
    );
    const words = wording(q, lang);
    this.board.replaceChildren(words);
    this.board.classList.toggle("long", words.length > 70);
    const answer = phase === "scores" || phase === "duelEnd" || phase === "over";
    if (answer) this.board.append(el("b", "nb-answer", numberText(state, q.answer, lang), unit(q)));
    this.rows.replaceChildren(...(phase === "bet" || phase === "chips" || phase === "dive" ? this.fields(state) : []));
    this.middle.replaceChildren(...this.content(state));
  }

  private fields(state: Readonly<State>): Node[] {
    const rows = rowsOf(state.fields.length);
    return state.fields.map((f, i) => {
      const { y, height } = rows[i] as { y: number; height: number };
      const row = el(
        "div",
        `nb-row${f.value === null ? " none" : ""}`,
        el("strong", "", fieldText(state, f, this.lang)),
        el("div", "nb-by", ...f.authors.map(seatIcon)),
        el("div", "nb-chips", ...(state.phase === "bet" ? [] : this.chips(state, i))),
        el("b", "", this.text.pays(f.odds)),
      );
      row.style.top = `${Math.round(y - height / 2)}px`;
      row.style.height = `${Math.round(height)}px`;
      row.style.setProperty("--i", String(i));
      if (state.phase === "dive") row.classList.add(i === state.won ? "won" : "lost");
      return row;
    });
  }

  private chips(state: Readonly<State>, field: number): Node[] {
    const bets = state.players.flatMap((p) =>
      p.bets.filter((b) => b.field === field).map((b) => ({ seat: p.seat, sum: b.free * RULES.chip + b.own })),
    );
    const total = bets.reduce((sum, b) => sum + b.sum, 0);
    // With many players only the shapes fit, and the sum.
    const wide = bets.length <= 4;
    const nodes = bets.map(({ seat, sum }, i) => {
      const chip = el("span", "nb-chip", seatIcon(seat), ...(wide ? [grouped(this.lang, sum)] : []));
      chip.style.setProperty("--c", seatLook(seat).color);
      chip.style.setProperty("--i", String(i));
      return chip;
    });
    return wide ? nodes : [...nodes, el("span", "nb-total", grouped(this.lang, total))];
  }

  private content(state: Readonly<State>): Node[] {
    const { text } = this;
    switch (state.phase) {
      case "intro":
        return [el("h2", "", isLast(state) ? text.lastQuestion : text.question(state.round + 1))];
      case "skipped":
        return [el("h2", "small", text.nobodyGuessed)];
      case "scores":
        return [this.ranking(state)];
      case "duelEnd":
        return [this.nearest(state)];
      default:
        return [];
    }
  }

  private ranking(state: Readonly<State>): Node {
    const best = [...state.players].sort((a, b) => b.bank - a.bank);
    const top = Math.max(1, best[0]?.bank ?? 0);
    return el(
      "div",
      "nb-ranking",
      ...best.map((p) => {
        // Equal banks share a place.
        const place = 1 + best.filter((o) => o.bank > p.bank).length;
        const bar = el("div", "nb-bank", grouped(this.lang, p.bank));
        bar.style.setProperty("--c", seatLook(p.seat).color);
        bar.style.setProperty("--ink", seatLook(p.seat).ink);
        bar.style.setProperty("--w", (p.bank / top).toFixed(3));
        return el("div", "nb-place", el("b", "", `${place}.`), seatIcon(p.seat), el("span", "", p.name), bar);
      }),
    );
  }

  private nearest(state: Readonly<State>): Node {
    return el(
      "div",
      "nb-ranking",
      ...state.duel.tied.map((seat) => {
        const guess = state.players.find((p) => p.seat === seat)?.guess ?? null;
        const number = el("strong", "", guess === null ? "–" : numberText(state, guess, this.lang));
        const row = el("div", "nb-place near", seatIcon(seat), el("span", "", nameOf(state, seat, this.lang)), number);
        if (seat === state.duel.winner) row.classList.add("won");
        return row;
      }),
    );
  }
}

const unit = (q: Question) => (q.unit ? ` ${q.unit}` : "");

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
