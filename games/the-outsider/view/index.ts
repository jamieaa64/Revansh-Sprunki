import { type Drawing, type GameEvent, paintDrawing, seatIcon, type View, type ViewContext } from "@gamerr/kit";
import { backdrop, el, setText } from "@gamerr/kit/dom";
import { CHALK, categoryName, wordName } from "../phone.ts";
import { drawer, lapOf, nameOf, nextDrawer, outsider, rounds, type State, seenVotes } from "../sim/index.ts";
import type { Text } from "../text/en.ts";
import { texts } from "../text/index.ts";
import { DOOR, paintBarn } from "./barn.ts";
import { sheep } from "./sheep.ts";
import { SONG } from "./song.ts";
import "./barn.css";

/** Pixels of the drawing on the TV, along each side. */
const PAGE = DOOR.size;
/** During the talk the lines of one player after the other light up, each for this many seconds. */
const LOOK = 1.8;
const ROOM = 1760;
/** One note for each seat. */
const NOTES = [330, 370, 392, 440, 494, 523, 587, 659];

export const createView = (ctx: ViewContext): View<State> => new Barn(ctx);

interface Member {
  root: HTMLElement;
  votes: HTMLElement;
  gained: HTMLElement;
  score: HTMLElement;
  x: number;
}

class Barn implements View<State> {
  private readonly ctx: ViewContext;
  private readonly text: Text;
  private readonly root = el("div", "to");
  private readonly canvas = document.createElement("canvas");
  private readonly dust = speckle();
  private readonly notice = el("div", "to-notice");
  private readonly round = el("div", "to-round");
  private readonly topic = el("div", "to-topic");
  private readonly clock = el("div", "to-clock");
  private readonly side = el("div", "to-side");
  private readonly flock = new Map<number, Member>();
  private key = "";
  private painted = "";
  private lastSecond = 0;
  private scratch = 0;
  private shownVotes = 0;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.canvas.width = this.canvas.height = PAGE;
    this.canvas.className = "to-page";
    this.root.append(backdrop(paintBarn), this.canvas, this.notice, this.round, this.topic, this.clock, this.side);
    this.root.classList.toggle("calm", ctx.reducedMotion);
    const n = ctx.seats.length;
    this.root.classList.toggle("many", n > 6);
    const width = Math.min(300, ROOM / n);
    ctx.seats.forEach(({ id, name }, i) => {
      const x = 960 + (i - (n - 1) / 2) * width;
      const root = el("div", "to-member");
      root.style.left = `${x - width / 2}px`;
      root.style.width = `${width}px`;
      root.style.setProperty("--wait", `${-i * 0.41}s`);
      const votes = el("div", "to-votes");
      const gained = el("div", "to-gained");
      const plate = el("div", "to-plate");
      const score = el("strong", "", "0");
      plate.append(el("span", "", name), score);
      const drawing = sheep(id);
      root.append(ctx.portrait?.(id, drawing) ?? drawing, votes, gained, plate);
      this.root.append(root);
      this.flock.set(id, { root, votes, gained, score, x });
    });
    ctx.root.append(this.root);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, _ahead: number, events: readonly GameEvent[]): void {
    const key = `${state.phase}|${state.round}|${state.turn}`;
    if (key !== this.key) {
      this.key = key;
      this.turn(state);
    }
    for (const event of events) this.react(event, state);
    const drawing = state.phase === "draw" && !state.resting;
    const timed = drawing || state.phase === "talk" || state.phase === "vote" || state.phase === "guess";
    const left = Math.max(0, Math.ceil(state.clock));
    setText(this.clock, timed ? `${left}` : "");
    const late = timed && left <= (state.phase === "draw" ? 5 : 10);
    this.clock.classList.toggle("late", late);
    this.tick(timed ? left : 0);

    const before = this.painted;
    this.paint(state);
    if (drawing && this.painted !== before && state.page.strokes.length > state.before) this.scribble(dt);
    const active = drawer(state);
    const known = state.phase === "guess" || state.phase === "reveal" || state.phase === "over";
    for (const p of state.players) {
      const { root, score } = this.flock.get(p.seat) as Member;
      root.classList.toggle("active", p.seat === active);
      root.classList.toggle("done", state.phase === "talk" ? p.ready : state.phase === "vote" && p.vote !== null);
      root.classList.toggle("wolf", known && p.seat === outsider(state));
      setText(score, `${p.score}`);
    }
    if (state.phase === "count") this.count(state);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    this.root.remove();
  }

  /** What changes only when a phase or a turn begins. */
  private turn(state: Readonly<State>): void {
    const { text } = this;
    const { lang } = this.ctx;
    this.root.dataset.phase = state.phase;
    setText(this.round, text.round(state.round + 1, rounds(state)));
    const shown = state.phase === "reveal" || state.phase === "over";
    this.topic.classList.toggle("word", shown);
    this.topic.replaceChildren(
      el("small", "", shown ? text.itWas : text.category),
      words(shown ? wordName(state, lang) : categoryName(state, lang)),
    );
    this.notice.replaceChildren();
    const counted = state.phase === "guess" || state.phase === "reveal";
    if (!counted) for (const { votes } of this.flock.values()) votes.replaceChildren();
    if (state.phase === "count") this.shownVotes = 0;
    if (state.phase !== "reveal") for (const { gained } of this.flock.values()) setText(gained, "");
    switch (state.phase) {
      case "secret":
        this.notice.append(el("p", "", text.readPhone), el("p", "low", text.oneDoesNotKnow));
        this.side.replaceChildren();
        return;
      case "draw": {
        const seat = drawer(state) as number;
        const next = nextDrawer(state);
        const name = person(nameOf(state, seat));
        name.style.color = CHALK[seat % CHALK.length] as string;
        this.side.replaceChildren(name, el("p", "", text.draws));
        if (next !== null) this.side.append(el("small", "", text.next(nameOf(state, next))));
        if (state.laps > 1) this.topic.append(el("small", "lap", text.lap(lapOf(state), state.laps)));
        return;
      }
      case "talk":
        this.side.replaceChildren(el("p", "large", text.talk), el("small", "", text.tapReady));
        return;
      case "vote":
        this.side.replaceChildren(el("p", "large", text.vote));
        return;
      case "count":
        this.side.replaceChildren(el("p", "large", text.outsiderIs));
        return;
      case "guess":
        this.side.replaceChildren(person(nameOf(state, outsider(state))), el("p", "", text.lastGuess));
        return;
      case "reveal":
        this.reveal(state);
        return;
    }
  }

  private reveal(state: Readonly<State>): void {
    const { text } = this;
    const verdict = el("p", "large", !state.caught ? text.escaped : state.guessed ? text.guessedIt : text.found);
    this.side.replaceChildren(el("small", "", text.outsiderWas), person(nameOf(state, outsider(state))), verdict);
    if (state.caught)
      this.side.append(el("small", "", state.guess === null ? text.noGuess : text.guessed(state.guess)));
    for (const p of state.players)
      setText((this.flock.get(p.seat) as Member).gained, p.gained > 0 ? `+${p.gained}` : "");
  }

  /** The votes appear one after the other. */
  private count(state: Readonly<State>): void {
    const votes = seenVotes(state);
    while (this.shownVotes < votes.length) {
      const { from, to } = votes[this.shownVotes++] as { from: number; to: number };
      const { votes: box, x } = this.flock.get(to) as Member;
      box.append(seatIcon(from));
      this.hop(to, 0.35);
      this.ctx.audio.tone({ freq: 196 + this.shownVotes * 22, time: 0.14, wave: "triangle", gain: 0.24, pan: pan(x) });
      this.ctx.audio.noise({ time: 0.05, from: 800, to: 300, gain: 0.16, pan: pan(x) });
    }
  }

  private paint(state: Readonly<State>): void {
    // First everything, then the lines of one after the other, then everything again.
    const turn = Math.floor(state.age / LOOK) - 1;
    const look = state.phase === "talk" ? state.order[turn] : undefined;
    const last = state.phase === "reveal" ? outsider(state) : look;
    const key = `${state.round} ${state.page.ink} ${state.page.strokes.length} ${last}`;
    if (key === this.painted) return;
    if (look !== undefined && !this.painted.endsWith(` ${look}`)) this.hop(look, 0.5);
    this.painted = key;
    const c = this.canvas.getContext("2d") as CanvasRenderingContext2D;
    c.clearRect(0, 0, PAGE, PAGE);
    if (last === undefined) paintDrawing(c, state.page, PAGE, CHALK);
    else {
      c.globalAlpha = 0.22;
      paintDrawing(
        c,
        linesOf(state.page, (seat) => seat !== last),
        PAGE,
        CHALK,
      );
      c.globalAlpha = 1;
      paintDrawing(
        c,
        linesOf(state.page, (seat) => seat === last),
        PAGE,
        CHALK,
      );
    }
    c.globalCompositeOperation = "destination-out";
    c.drawImage(this.dust, 0, 0);
    c.globalCompositeOperation = "source-over";
  }

  private hop(seat: number, power: number): void {
    if (this.ctx.reducedMotion) return;
    this.flock
      .get(seat)
      ?.root.querySelector(".to-body")
      ?.animate(
        [
          { transform: "scale(1, 1)" },
          { transform: "scale(1.07, .88)", offset: 0.2 },
          { transform: `translateY(${-46 * power}px) scale(.96, 1.07)`, offset: 0.5 },
          { transform: "scale(1.05, .92)", offset: 0.82 },
          { transform: "scale(1, 1)" },
        ],
        { duration: 440, easing: "ease-out" },
      );
  }

  /** The last seconds are counted aloud. */
  private tick(second: number): void {
    if (second === this.lastSecond) return;
    this.lastSecond = second;
    if (second > 0 && second <= 5)
      this.ctx.audio.tone({ freq: second === 1 ? 740 : 554, time: 0.09, wave: "triangle", gain: 0.2 });
  }

  /** Chalk on wood. */
  private scribble(dt: number): void {
    this.scratch -= Math.max(dt, 0.016);
    if (this.scratch > 0) return;
    this.scratch = 0.05;
    const from = 2200 + Math.random() * 1400;
    this.ctx.audio.noise({ time: 0.08, from, to: from * 0.8, sharpness: 2.2, gain: 0.07 });
  }

  private baa(note: number, at: number, delay = 0): void {
    for (let i = 0; i < 5; i++)
      this.ctx.audio.tone({
        freq: note * (i % 2 ? 0.94 : 1),
        to: note * 0.9,
        time: 0.08,
        wave: "sawtooth",
        gain: 0.05,
        pan: at,
        delay: delay + i * 0.06,
      });
  }

  private howl(): void {
    this.ctx.audio.tone({ freq: 220, to: 466, time: 0.5, wave: "sine", gain: 0.24 });
    this.ctx.audio.tone({ freq: 466, to: 440, time: 0.8, wave: "sine", gain: 0.24, delay: 0.45 });
    this.ctx.audio.tone({ freq: 440, to: 262, time: 0.5, wave: "sine", gain: 0.18, delay: 1.2 });
  }

  private chord(notes: readonly number[], gain = 0.16): void {
    for (const [i, freq] of notes.entries())
      this.ctx.audio.tone({ freq, time: 0.5, wave: "triangle", gain, delay: i * 0.08 });
  }

  private react(event: GameEvent, state: Readonly<State>): void {
    const { audio } = this.ctx;
    const seat = event.seat ?? -1;
    const member = this.flock.get(seat);
    const at = member ? pan(member.x) : 0;
    const note = NOTES[seat % NOTES.length] as number;
    switch (event.type) {
      case "turn":
        this.hop(seat, 1);
        this.baa(note, at);
        return;
      case "idea":
        audio.tone({ freq: 988, to: 1175, time: 0.07, wave: "sine", gain: 0.05 });
        return;
      case "ready":
        this.hop(seat, 0.6);
        audio.tone({ freq: note, time: 0.16, wave: "triangle", gain: 0.16, pan: at });
        return;
      case "refused":
        audio.tone({ freq: 130, to: 96, time: 0.18, wave: "triangle", gain: 0.14, pan: at });
        return;
      case "talk":
        audio.intensity = 0.5;
        this.chord([330, 392, 494]);
        return;
      case "vote":
        audio.intensity = 1;
        this.chord([330, 415, 494, 659]);
        return;
      case "count":
        audio.intensity = 0;
        return;
      case "caught":
        this.hop(seat, 1.6);
        this.howl();
        return;
      case "escaped":
        this.hop(seat, 1.8);
        this.howl();
        return;
      case "found":
        this.chord([392, 494, 587, 784], 0.18);
        for (const p of state.players) if (p.seat !== seat) this.hop(p.seat, 1.2);
        return;
      case "round":
        audio.intensity = 0;
        audio.noise({ time: 0.5, from: 1800, to: 500, sharpness: 0.6, gain: 0.12 });
        return;
    }
  }
}

const pan = (x: number) => (x - 960) / 1000;

function linesOf(page: Readonly<Drawing>, wanted: (seat: number) => boolean): Drawing {
  const kept = page.strokes.map((_, i) => i).filter((i) => wanted(page.colors[i] ?? 0));
  return {
    ...page,
    strokes: kept.map((i) => page.strokes[i] as number[]),
    colors: kept.map((i) => page.colors[i] ?? 0),
  };
}

/** Small holes that make ink look like chalk. */
function speckle(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = PAGE;
  const c = canvas.getContext("2d") as CanvasRenderingContext2D;
  for (let i = 0; i < 26_000; i++) {
    c.globalAlpha = 0.25 + Math.random() * 0.6;
    const size = 1 + Math.random() * 1.8;
    c.fillRect(Math.random() * PAGE, Math.random() * PAGE, size * 1.6, size);
  }
  return canvas;
}

/** A name on the right. A long one is smaller, so that it fits. */
const person = (name: string): HTMLElement => el("b", name.length > 9 ? "long" : "", name);

/** Large words, smaller when there are many letters. */
function words(text: string): HTMLElement {
  const longest = Math.max(...text.split(/\s+/).map((w) => w.length));
  return el("p", longest > 11 ? "small" : longest > 8 ? "middle" : "", text);
}
