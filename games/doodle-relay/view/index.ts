import { type Drawing, type GameEvent, paintDrawing, seatIcon, type View, type ViewContext } from "@gamerr/kit";
import { backdrop, el, picture, setText } from "@gamerr/kit/dom";
import { LABELS, titleOf } from "../phone.ts";
import {
  type Ballot,
  beatsOf,
  entryAt,
  isDrawStep,
  type Letter,
  NOTHING,
  nameOf,
  type State,
  scoreOf,
  seenOf,
  voteNow,
  votesFor,
  winnerOf,
} from "../sim/index.ts";
import { PENS, RULES } from "../sim/rules.ts";
import type { Text } from "../text/en.ts";
import { texts } from "../text/index.ts";
import { paintOffice } from "./office.ts";
import { envelope, snail } from "./snail.ts";
import { SONG } from "./song.ts";
import "./office.css";

/** Pixels of a drawing on the TV, along each side. */
const PAGE = 600;
/** Seconds in which a drawing draws itself. */
const REPLAY = 2.3;
/** Width of the strip that the TV can show, and the space between two cards. */
const ROOM = 1728;
const GAP = 36;
const WIDTH = { text: 470, page: 620 };
/** One melody note for each seat. */
const NOTES = [349, 392, 440, 466, 523, 587, 659, 698];

const HEART =
  '<path d="M12 21C5 15 2 11.500 2 7.800C2 4.800 4.300 3 6.800 3C9 3 11 4.300 12 6.300C13 4.300 15 3 17.200 3C19.700 3 22 4.800 22 7.800C22 11.500 19 15 12 21Z" fill="#e2382b"/>';
const PEN = '<path d="M4 20L6 13L17 2L22 7L11 18Z" fill="currentColor"/>';
const EYE =
  '<path fill-rule="evenodd" d="M1 12C6 3 18 3 23 12C18 21 6 21 1 12ZM12 7A5 5 0 1 0 12 17A5 5 0 1 0 12 7Z" fill="currentColor"/>';
const POST = '<path d="M2 5H22L12 13ZM2 8V19H22V8L12 16Z" fill="currentColor"/>';

export const createView = (ctx: ViewContext): View<State> => new Office(ctx);

interface Clerk {
  root: HTMLElement;
  letter: HTMLElement;
  score: HTMLElement;
  x: number;
  busy: number;
}

interface Card {
  root: HTMLElement;
  /** Middle of the card on the strip. */
  x: number;
  page: Page | null;
  hearts: HTMLElement | null;
}

/** A drawing that can draw itself. */
class Page {
  readonly canvas = document.createElement("canvas");
  private readonly drawing: Readonly<Drawing>;
  private readonly total: number;
  private shown = -1;

  constructor(drawing: Readonly<Drawing>, size: number) {
    this.canvas.width = this.canvas.height = size;
    this.drawing = drawing;
    this.total = drawing.strokes.reduce((sum, line) => sum + line.length / 2, 0);
  }

  /** `part` goes from 0 to 1. */
  draw(part: number): void {
    const points = Math.ceil(this.total * part);
    if (points === this.shown) return;
    this.shown = points;
    const c = this.canvas.getContext("2d") as CanvasRenderingContext2D;
    c.clearRect(0, 0, this.canvas.width, this.canvas.width);
    paintDrawing(c, this.drawing, this.canvas.width, PENS, points);
  }

  get moving(): boolean {
    return this.shown > 0 && this.shown < this.total;
  }
}

class Office implements View<State> {
  private readonly ctx: ViewContext;
  private readonly text: Text;
  private readonly root = el("div", "dr");
  private readonly head = el("div", "dr-head-line");
  private readonly clock = el("div", "dr-clock");
  private readonly desk = el("div", "dr-desk");
  private readonly task = el("div", "dr-task");
  private readonly route = el("div", "dr-route");
  private readonly strip = el("div", "dr-strip");
  private readonly verdict = el("div", "dr-verdict");
  private readonly grid = el("div", "dr-grid");
  private readonly clerks = new Map<number, Clerk>();
  private cards: Card[] = [];
  private width = 0;
  private key = "";
  private seen = -1;
  private lastSecond = 0;
  private scratch = 0;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.root.append(backdrop(paintOffice), this.head, this.clock, this.desk, this.strip, this.verdict, this.grid);
    this.root.classList.toggle("calm", ctx.reducedMotion);
    this.desk.append(this.task, this.route);
    const n = ctx.seats.length;
    const width = Math.min(290, ROOM / n);
    ctx.seats.forEach(({ id, name }, i) => {
      const x = 960 + (i - (n - 1) / 2) * width;
      const root = el("div", "dr-clerk");
      root.style.left = `${x - width / 2}px`;
      root.style.width = `${width}px`;
      root.style.setProperty("--wait", `${-i * 0.37}s`);
      const letter = el("div", "dr-letter");
      letter.append(envelope(id));
      const plate = el("div", "dr-plate");
      const score = el("strong", "", "0");
      plate.append(el("span", "", name), score);
      const drawing = snail(id);
      root.append(ctx.portrait?.(id, drawing) ?? drawing, letter, plate);
      this.root.append(root);
      this.clerks.set(id, { root, letter, score, x, busy: 0 });
    });
    ctx.root.append(this.root);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, _ahead: number, events: readonly GameEvent[]): void {
    const key = `${state.phase}|${state.step}|${state.showing}`;
    if (key !== this.key) {
      this.key = key;
      this.turn(state);
    }
    for (const event of events) this.react(event, state);
    const working = state.phase === "draw" || state.phase === "guess";
    const timed = working || voteNow(state) !== null;
    const left = Math.max(0, Math.ceil(state.clock));
    setText(this.clock, timed ? `${left}` : "");
    this.clock.classList.toggle("late", timed && left <= 10);
    this.tick(timed ? left : 0);
    const vote = voteNow(state);
    for (const p of state.players) {
      const clerk = this.clerks.get(p.seat) as Clerk;
      clerk.busy -= dt;
      clerk.root.classList.toggle("busy", working && !p.done && clerk.busy > 0);
      clerk.root.classList.toggle("done", working ? p.done : vote !== null && p.votes[vote] !== null);
      clerk.root.classList.toggle("works", working);
      setText(clerk.score, scoreOf(state, p).toLocaleString(this.ctx.lang));
    }
    if (state.phase === "show") this.show(state, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    this.root.remove();
  }

  /** What changes only when a phase, a step or a letter begins. */
  private turn(state: Readonly<State>): void {
    const { text } = this;
    this.root.dataset.phase = state.phase;
    this.verdict.className = "dr-verdict";
    this.verdict.replaceChildren();
    if (state.phase !== "show") {
      this.strip.replaceChildren();
      this.cards = [];
    }
    const vote = voteNow(state);
    if (vote === null) this.grid.replaceChildren();
    switch (state.phase) {
      case "draw":
      case "guess":
        setText(this.head, text.step(state.step + 1, state.steps));
        setText(this.task, state.phase === "draw" ? text.drawNow : text.guessNow);
        this.drawRoute(state);
        return;
      case "show":
        setText(this.head, text.letter(state.showing + 1, state.letters.length));
        this.open(state);
        return;
      case "voteDrawing":
      case "voteMistake":
        setText(this.head, vote === 0 ? text.voteDrawing : text.voteMistake);
        this.grid.replaceChildren(
          ...state.ballots[vote as 0 | 1].map((b, i) => this.entry(state, b, 264, LABELS[i] as string)),
        );
        return;
      case "results":
        setText(this.head, "");
        this.grid.replaceChildren(this.winner(state, 0), this.winner(state, 1));
        return;
    }
  }

  private drawRoute(state: Readonly<State>): void {
    const stops = Array.from({ length: state.steps + 1 }, (_, i) => {
      const last = i === state.steps;
      const stop = el("div", `dr-stop${i < state.step ? " past" : i === state.step ? " now" : ""}`);
      const drawing = isDrawStep(i);
      stop.append(
        picture("", "0 0 24 24", last ? POST : drawing ? PEN : EYE),
        el("span", "", last ? this.text.stepShow : drawing ? this.text.stepDraw : this.text.stepGuess),
      );
      return stop;
    });
    this.route.replaceChildren(...stops);
  }

  /** Lays out all cards of a letter. They appear one by one. */
  private open(state: Readonly<State>): void {
    const { text } = this;
    const letter = state.letters[state.showing] as Letter;
    let x = 0;
    const add = (root: HTMLElement, width: number, page: Page | null, hearts: HTMLElement | null) => {
      root.style.left = `${x}px`;
      root.style.width = `${width}px`;
      this.cards.push({ root, x: x + width / 2, page, hearts });
      x += width + GAP;
    };
    this.cards = [];
    this.seen = -1;
    const word = el("div", "dr-card text first");
    word.append(el("small", "", text.theWord), words(letter.text));
    add(word, WIDTH.text, null, null);
    for (const entry of letter.entries) {
      const by = el("div", "dr-by");
      const name = nameOf(state, entry.seat);
      by.append(seatIcon(entry.seat), el("span", "", name));
      const hearts = el("div", "dr-hearts");
      hearts.append(picture("", "0 0 24 24", HEART), el("b", "", "0"));
      const card = el("div", `dr-card ${entry.page ? "page" : "text"}`);
      const page = entry.page ? new Page(entry.page, PAGE) : null;
      card.append(page ? page.canvas : words(entry.text === NOTHING ? NOTHING : text.quote(entry.text)), by, hearts);
      add(card, page ? WIDTH.page : WIDTH.text, page, hearts);
    }
    this.width = x - GAP;
    this.strip.replaceChildren(...this.cards.map((c) => c.root));
    this.strip.classList.add("jump");
    this.follow(0);
    void this.strip.offsetWidth;
    this.strip.classList.remove("jump");
  }

  /** Moves the strip so that this card stands in the middle, or so that all of them can be seen. */
  private follow(card: number): void {
    const all = card >= this.cards.length;
    const scale = all ? Math.min(1, ROOM / this.width) : 1;
    const middle = all ? this.width / 2 : (this.cards[card] as Card).x;
    this.strip.style.transform = `translate(${960 - middle * scale}px, ${all ? (1 - scale) * 130 : 0}px) scale(${scale})`;
  }

  private show(state: Readonly<State>, dt: number): void {
    const letter = state.letters[state.showing] as Letter;
    const seen = seenOf(state);
    if (seen !== this.seen) {
      this.seen = seen;
      this.cards.forEach((card, i) => {
        card.root.classList.toggle("in", i <= seen);
      });
      this.follow(seen);
      if (seen > state.steps) this.stamp(letter);
    }
    const beats = beatsOf(state.steps);
    letter.entries.forEach((entry, i) => {
      const card = this.cards[i + 1];
      if (!card || i >= seen) return;
      card.page?.draw(Math.min(1, Math.max(0, (state.age - (beats[i] as number) - 0.25) / REPLAY)));
      if (card.page?.moving) this.scribble(dt);
      if (!card.hearts) return;
      card.hearts.classList.toggle("some", entry.hearts.length > 0);
      setText(card.hearts.lastElementChild as HTMLElement, `${entry.hearts.length}`);
    });
  }

  private stamp(letter: Readonly<Letter>): void {
    const { text } = this;
    const last = letter.entries.at(-1)?.text ?? NOTHING;
    this.verdict.classList.add("in", letter.delivered ? "good" : "bad");
    this.verdict.replaceChildren(
      el("b", "", letter.delivered ? text.delivered : text.lost),
      el(
        "span",
        "",
        letter.delivered
          ? text.deliveredEach(RULES.delivered.toLocaleString(this.ctx.lang))
          : text.became(letter.text, last),
      ),
    );
  }

  /** One entry of a vote, or a winner. A mistake shows the drawing that led to it. */
  private entry(state: Readonly<State>, ballot: Ballot, size: number, label: string): HTMLElement {
    const { text } = this;
    const entry = entryAt(state, ballot);
    const entries = state.letters[ballot.letter]?.entries ?? [];
    const source = entry.page ?? entries[ballot.entry - 1]?.page;
    const root = el("div", "dr-entry");
    if (source) {
      const page = new Page(source, size);
      page.draw(1);
      root.append(page.canvas);
    }
    const side = el("div", "dr-side");
    const by = el("div", "dr-by");
    by.append(seatIcon(entry.seat), el("span", "", nameOf(state, entry.seat)));
    if (label) side.append(el("b", "", label));
    side.append(words(titleOf(state, ballot, text)));
    if (!entry.page)
      side.append(
        el("small", "", text.wasMeant(titleOf(state, { letter: ballot.letter, entry: ballot.entry - 1 }, text))),
      );
    side.append(by);
    root.append(side);
    return root;
  }

  private winner(state: Readonly<State>, vote: 0 | 1): HTMLElement {
    const { text } = this;
    const root = el("div", "dr-winner");
    root.append(el("h2", "", vote === 0 ? text.winnerDrawing : text.winnerMistake));
    const best = winnerOf(state, vote);
    if (best === null) {
      root.append(el("p", "", text.noVotes));
      return root;
    }
    root.append(this.entry(state, state.ballots[vote][best] as Ballot, 400, ""));
    const votes = el("div", "dr-votes");
    votes.append(...votesFor(state, vote, best).map(seatIcon));
    root.append(votes);
    return root;
  }

  /** Every letter flies to the next clerk. */
  private fly(state: Readonly<State>): void {
    const n = state.players.length;
    state.players.forEach((p, i) => {
      const from = this.clerks.get(p.seat);
      const to = this.clerks.get(state.players[(i + 1) % n]?.seat ?? -1);
      if (!from || !to || this.ctx.reducedMotion) return;
      const across = to.x - from.x;
      const high = -260 - Math.abs(across) * 0.22;
      from.letter.animate(
        [
          { transform: "translate(0, 0) rotate(0)" },
          { transform: `translate(${across / 2}px, ${high}px) rotate(${across > 0 ? 200 : -200}deg)`, offset: 0.5 },
          { transform: `translate(${across}px, 0) rotate(${across > 0 ? 360 : -360}deg)` },
        ],
        { duration: RULES.post * 900, delay: i * 40, easing: "cubic-bezier(.45,.05,.55,.95)", fill: "backwards" },
      );
    });
  }

  private hop(seat: number, power: number): void {
    const body = this.clerks.get(seat)?.root.querySelector(".dr-body");
    if (this.ctx.reducedMotion) return;
    body?.animate(
      [
        { transform: "scale(1, 1)" },
        { transform: "scale(1.08, .86)", offset: 0.2 },
        { transform: `translateY(${-26 * power}px) scale(.96, 1.08)`, offset: 0.5 },
        { transform: "scale(1.05, .92)", offset: 0.82 },
        { transform: "scale(1, 1)" },
      ],
      { duration: 460, easing: "ease-out" },
    );
  }

  /** The last seconds are counted aloud. */
  private tick(second: number): void {
    if (second === this.lastSecond) return;
    this.lastSecond = second;
    if (second > 0 && second <= 5)
      this.ctx.audio.tone({ freq: second === 1 ? 784 : 587, time: 0.09, wave: "triangle", gain: 0.2 });
  }

  private scribble(dt: number): void {
    this.scratch -= dt;
    if (this.scratch > 0) return;
    this.scratch = 0.1;
    const from = 1500 + Math.random() * 1300;
    this.ctx.audio.noise({ time: 0.09, from, to: from * 1.25, sharpness: 1.5, gain: 0.05 });
  }

  private thump(gain: number, delay = 0): void {
    this.ctx.audio.tone({ freq: 120, to: 52, time: 0.18, wave: "sine", gain, delay });
    this.ctx.audio.noise({ time: 0.06, from: 900, to: 300, gain: gain * 0.7, delay });
  }

  private chord(notes: readonly number[], gain = 0.16): void {
    for (const [i, freq] of notes.entries())
      this.ctx.audio.tone({ freq, time: 0.5, wave: "triangle", gain, delay: i * 0.07 });
  }

  private react(event: GameEvent, state: Readonly<State>): void {
    const { audio } = this.ctx;
    const seat = event.seat ?? -1;
    const clerk = this.clerks.get(seat);
    const pan = clerk ? (clerk.x - 960) / 1000 : 0;
    const note = NOTES[seat % NOTES.length] as number;
    switch (event.type) {
      case "scribble":
        if (clerk) clerk.busy = 0.5;
        return;
      case "done":
        this.hop(seat, 0.6);
        this.thump(0.3);
        audio.tone({ freq: note, time: 0.16, wave: "triangle", gain: 0.16, pan, delay: 0.05 });
        return;
      case "refused":
        audio.tone({ freq: 130, to: 96, time: 0.18, wave: "triangle", gain: 0.14, pan });
        return;
      case "post":
        this.fly(state);
        for (let i = 0; i < state.players.length; i++)
          audio.noise({ time: 0.5, from: 500, to: 1800, sharpness: 0.8, gain: 0.05, delay: i * 0.05 });
        return;
      case "arrive":
        this.thump(0.25);
        this.chord([349, 440, 523]);
        return;
      case "letter":
        audio.intensity = 0.5;
        audio.noise({ time: 0.3, from: 2400, to: 900, sharpness: 0.6, gain: 0.14 });
        return;
      case "drawing":
        this.hop(seat, 0.8);
        audio.tone({ freq: note, time: 0.2, wave: "triangle", gain: 0.14, pan });
        return;
      case "guess":
        this.hop(seat, 1);
        this.chord([note, note * 1.25], 0.14);
        return;
      case "heart":
        audio.tone({ freq: 880, to: 1320, time: 0.12, wave: "sine", gain: 0.1, pan });
        return;
      case "delivered":
        this.thump(0.55);
        this.chord([523, 659, 784, 1047], 0.18);
        for (const { seat: s } of state.letters[state.showing]?.entries ?? []) this.hop(s, 1.2);
        return;
      case "lost":
        this.thump(0.55);
        for (const [i, freq] of [392, 370, 349, 311].entries())
          audio.tone({ freq, to: freq * 0.97, time: 0.26, wave: "sawtooth", gain: 0.05, delay: 0.1 + i * 0.2 });
        return;
      case "vote":
        audio.intensity = 1;
        this.chord([440, 523, 659]);
        return;
      case "results":
        audio.intensity = 0.5;
        this.chord([349, 440, 523, 698, 880], 0.18);
        return;
    }
  }
}

/** Large words, smaller when there are many letters. */
function words(text: string): HTMLElement {
  const longest = Math.max(...text.split(/\s+/).map((w) => w.length));
  const size = longest > 11 || text.length > 26 ? "small" : longest > 8 || text.length > 16 ? "middle" : "large";
  return el("p", `dr-words ${size}`, text);
}
