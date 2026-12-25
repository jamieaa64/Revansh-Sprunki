import { type GameEvent, seatIcon, seatLook, type View, type ViewContext } from "@gamerr/kit";
import { backdrop, el, picture, setText } from "@gamerr/kit/dom";
import {
  inCorridor,
  nameOf,
  type Player,
  placed,
  plan,
  questionNumber,
  questionsMost,
  revealed,
  type State,
} from "../sim/index.ts";
import { RULES } from "../sim/rules.ts";
import { KEYS, SYMBOLS } from "../symbols.ts";
import type { Text } from "../text/en.ts";
import { texts } from "../text/index.ts";
import { guest, key } from "./guest.ts";
import { laneHeight, laneY, paintDanger, paintHall, paintLobby, stepX } from "./rooms.ts";
import { SONG } from "./song.ts";
import "./hotel.css";

const ROOM = 1728;
/** Size of a guest in its own box. */
const BOX = 200;
/** One note for each seat. */
const NOTES = [294, 330, 349, 392, 440, 466, 523, 587];

type Place = "lobby" | "danger" | "hall";

export const createView = (ctx: ViewContext): View<State> => new Hotel(ctx);

interface Member {
  root: HTMLElement;
  bubble: HTMLElement;
  plate: HTMLElement;
  score: HTMLElement;
  label: HTMLElement;
  x: number;
}

class Hotel implements View<State> {
  private readonly ctx: ViewContext;
  private readonly text: Text;
  private readonly root = el("div", "lg");
  private readonly head = el("div", "lg-head");
  private readonly clock = el("div", "lg-clock");
  private readonly board = el("div", "lg-board");
  private readonly stage = el("div", "lg-stage");
  private readonly banner = el("div", "lg-banner");
  private readonly guests = new Map<number, Member>();
  private readonly hall: HTMLCanvasElement;
  private hallDoor = 0;
  private key = "";
  private open = false;
  private lastSecond = 0;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    const lobby = backdrop(paintLobby);
    const danger = backdrop(paintDanger);
    this.hall = backdrop(() => {});
    lobby.className = "lg-lobby";
    danger.className = "lg-cellar";
    this.hall.className = "lg-hall";
    this.root.append(lobby, danger, this.hall, this.head, this.clock, this.board, this.stage);
    this.root.classList.toggle("calm", ctx.reducedMotion);
    const n = ctx.seats.length;
    this.root.classList.toggle("many", n > 6);
    const width = Math.min(320, ROOM / n);
    ctx.seats.forEach(({ id, name }, i) => {
      const x = 960 + (i - (n - 1) / 2) * width;
      const root = el("div", "lg-guest");
      root.style.setProperty("--wait", `${-i * 0.43}s`);
      const bubble = el("div", "lg-bubble");
      const drawing = guest(id);
      root.append(ctx.portrait?.(id, drawing) ?? drawing, bubble);
      const plate = el("div", "lg-plate");
      plate.style.left = `${x - width / 2 + 5}px`;
      plate.style.width = `${width - 10}px`;
      const score = el("strong", "", "0");
      plate.append(el("span", "", name), score);
      const label = el("div", "lg-label", name);
      label.style.top = `${laneY(i, n) - laneHeight(n) / 2 - 24}px`;
      label.style.borderColor = seatLook(id).color;
      this.root.append(plate, label, root);
      this.guests.set(id, { root, bubble, plate, score, label, x });
    });
    this.root.append(this.banner);
    ctx.root.append(this.root);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, _dt: number, _ahead: number, events: readonly GameEvent[]): void {
    const now = `${state.phase}|${state.asked}|${state.visit}`;
    if (now !== this.key) {
      this.key = now;
      this.open = false;
      this.begin(state);
    }
    const ends = state.phase === "right" || state.phase === "fate" || state.phase === "walk";
    if (ends && !this.open && revealed(state)) {
      this.open = true;
      this.reveal(state);
    }
    for (const event of events) this.react(event);
    const timed = state.phase === "answer" || state.phase === "keys" || state.phase === "remember";
    const left = Math.max(0, Math.ceil(state.clock));
    setText(this.clock, timed ? `${left}` : "");
    this.clock.classList.toggle("late", timed && left <= 5);
    this.tick(timed ? left : 0);
    this.place(state, ends);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    this.root.remove();
  }

  /** Where everybody stands and what they look like. */
  private place(state: Readonly<State>, ends: boolean): void {
    const n = state.players.length;
    const where = placeOf(state);
    this.root.dataset.place = where;
    const door = plan(state).door;
    const scale = where === "hall" ? (laneHeight(n) * 1.12) / BOX : n > 6 ? 0.92 : 1;
    const ground = n > 6 ? 936 : 952;
    state.players.forEach((p, i) => {
      const { root, plate, score, label, x } = this.guests.get(p.seat) as Member;
      const inside = where === "danger" && p.inDanger;
      const left = where === "hall" ? stepX(Math.min(p.step, door), door) : x;
      const bottom = where === "hall" ? laneY(i, n) - 4 : ground - (inside ? 40 : 0);
      const gone = state.winner === p.seat && (state.phase === "leave" || state.phase === "over");
      root.style.transform = `translate(${(gone ? 1765 : left) - BOX / 2}px, ${bottom - 220}px) scale(${scale})`;
      root.classList.toggle("out", where === "danger" && !p.inDanger);
      // The TV waits for its moment before it shows who died and who took whose life.
      const early = ends && !this.open;
      const alive =
        early && state.phase === "fate" ? p.alive || p.lost : early && p.swapped !== null ? !p.alive : p.alive;
      root.classList.toggle("ghost", !alive);
      plate.classList.toggle("ghostly", !alive);
      label.classList.toggle("ghostly", !alive);
      const busy =
        (state.phase === "answer" && p.answer !== null) ||
        (state.phase === "keys" && p.key !== null) ||
        (state.phase === "remember" && p.recalled.length === RULES.symbols);
      plate.classList.toggle("done", busy);
      label.classList.toggle("done", busy);
      setText(score, (p.score - (early ? p.gained : 0)).toLocaleString(this.ctx.lang));
    });
  }

  /** What changes only when a phase begins. */
  private begin(state: Readonly<State>): void {
    const { text } = this;
    this.root.dataset.phase = state.phase;
    this.banner.className = "lg-banner";
    this.banner.replaceChildren();
    for (const { bubble } of this.guests.values()) bubble.replaceChildren();
    const asks = state.phase === "read" || state.phase === "answer" || state.phase === "right";
    this.board.classList.toggle("in", asks || state.phase === "walk");
    if (placeOf(state) !== "danger") this.stage.replaceChildren();
    if (inCorridor(state)) this.enterHall(state);
    switch (state.phase) {
      case "read":
      case "answer":
      case "right":
        this.ask(state);
        return;
      case "door":
        setText(this.head, text.dangerTitle);
        this.stage.replaceChildren(
          el("h1", "", state.room === "keys" ? text.keysTitle : text.memoryTitle),
          el("p", "", text.enters(names(state.players.filter((p) => p.inDanger)))),
        );
        return;
      case "keys":
        this.stage.replaceChildren(el("h2", "", text.keysTitle), row("lg-keys", KEYS.map(key)));
        return;
      case "look":
      case "remember": {
        const show = state.phase === "look";
        this.stage.replaceChildren(
          el("h2", "", show ? text.memoryTitle : text.memoryNow),
          row(
            "lg-frames",
            state.symbols.map((s, i) => frame(show ? s : null, i)),
          ),
        );
        return;
      }
      case "fate":
        this.fate(state);
        return;
      case "corridor":
        setText(this.head, text.lastWay);
        this.stage.replaceChildren(el("h1", "", text.corridorTitle), el("p", "", text.corridorRule));
        return;
      case "leave":
        setText(this.head, "");
        this.stage.replaceChildren(
          el("h1", "", text.isOut(nameOf(state, state.winner as number))),
          el("p", "", text.locksUp),
        );
        return;
    }
  }

  /** The question first, then its answers, then who chose what. */
  private ask(state: Readonly<State>): void {
    const { answers, text } = state.question;
    setText(this.head, this.text.question(questionNumber(state), questionsMost(state)));
    const places = answers.map((answer) => {
      const box = el("div", `lg-answer${answer.length > 20 ? " long" : ""}`);
      box.append(el("span", "", answer), el("div", "lg-picks"));
      return box;
    });
    if (state.phase === "right")
      for (const p of state.players)
        if (p.answer !== null) places[p.answer]?.lastElementChild?.append(seatIcon(p.seat));
    const grid = el("div", "lg-answers");
    if (state.phase !== "read") grid.append(...places);
    this.board.replaceChildren(el("h2", text.length > 60 ? "long" : "", text), grid);
  }

  private enterHall(state: Readonly<State>): void {
    if (this.hallDoor === plan(state).door) return;
    this.hallDoor = plan(state).door;
    paintHall(this.hall.getContext("2d") as CanvasRenderingContext2D, state.players.length, this.hallDoor);
  }

  /** Who took which key, or how much everybody remembers. */
  private fate(state: Readonly<State>): void {
    if (state.room === "keys") {
      const keys = this.stage.querySelectorAll(".lg-keys > *");
      for (const p of state.players) {
        if (!p.inDanger || p.key === null) continue;
        const icons = keys[p.key]?.querySelector(".lg-picks");
        icons?.append(seatIcon(p.seat));
      }
      this.stage.classList.add("shiver");
      return;
    }
    this.stage.querySelector(".lg-frames")?.replaceChildren(...state.symbols.map((s, i) => frame(s, i)));
    for (const p of state.players) if (p.inDanger) this.say(p.seat, `${placed(state, p)}/${RULES.symbols}`);
  }

  private reveal(state: Readonly<State>): void {
    const { text } = this;
    if (state.phase === "right") {
      this.board.querySelectorAll(".lg-answer").forEach((box, i) => {
        box.classList.add(i === state.question.right ? "good" : "bad");
      });
      for (const p of state.players) {
        if (p.gained > 0) this.say(p.seat, `+${p.gained}`);
        if (p.gained > 0) this.hop(p.seat, 0.6);
      }
      this.chime(state.players.some((p) => p.gained > 0));
      return;
    }
    if (state.phase === "fate") {
      this.stage.classList.remove("shiver");
      const lost = state.players.filter((p) => p.lost);
      if (state.room === "keys") this.stage.querySelectorAll(".lg-keys > *")[state.trap]?.classList.add("trap");
      for (const p of state.players) if (!p.inDanger && p.gained > 0) this.say(p.seat, `+${p.gained}`);
      this.tell(lost.length > 0 ? text.died(names(lost)) : text.allSaved, lost.length > 0 ? "bad" : "good");
      if (lost.length > 0) this.wail(0.3);
      else this.chord([392, 494, 587, 784]);
      return;
    }
    const thief = state.players.find((p) => p.alive && p.swapped !== null);
    if (!thief) return;
    this.board.classList.remove("in");
    this.tell(text.takesLife(thief.name, nameOf(state, thief.swapped as number)), "bad");
    for (const p of state.players) if (p.swapped !== null) this.hop(p.seat, 1.2);
    this.wail(0.24);
    this.chord([440, 554, 659]);
  }

  private tell(words: string, mood: "good" | "bad"): void {
    this.banner.className = `lg-banner in ${mood}`;
    setText(this.banner, words);
  }

  private say(seat: number, words: string): void {
    this.guests.get(seat)?.bubble.replaceChildren(el("b", "", words));
  }

  private hop(seat: number, power: number): void {
    if (this.ctx.reducedMotion) return;
    this.guests
      .get(seat)
      ?.root.querySelector(".lg-body")
      ?.animate(
        [
          { transform: "scale(1, 1)" },
          { transform: "scale(1.08, .86)", offset: 0.2 },
          { transform: `translateY(${-50 * power}px) scale(.95, 1.07)`, offset: 0.5 },
          { transform: "scale(1.06, .9)", offset: 0.82 },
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
      this.ctx.audio.tone({ freq: second % 2 ? 880 : 660, time: 0.05, wave: "square", gain: 0.05 });
  }

  /** The bell on the desk. */
  private bell(freq: number, gain: number, pan = 0): void {
    this.ctx.audio.tone({ freq, time: 0.5, wave: "sine", gain, pan });
    this.ctx.audio.tone({ freq: freq * 2.76, time: 0.22, wave: "sine", gain: gain * 0.4, pan });
  }

  private chime(good: boolean): void {
    if (good) this.chord([587, 740, 880]);
    else this.ctx.audio.tone({ freq: 147, to: 98, time: 0.5, wave: "triangle", gain: 0.3 });
  }

  private wail(gain: number): void {
    this.ctx.audio.tone({ freq: 392, to: 740, time: 0.5, wave: "sine", gain });
    this.ctx.audio.tone({ freq: 740, to: 262, time: 1, wave: "sine", gain, delay: 0.45 });
    this.ctx.audio.noise({ time: 1.1, from: 500, to: 1600, sharpness: 3, gain: gain * 0.5 });
  }

  private chord(notes: readonly number[], gain = 0.16): void {
    for (const [i, freq] of notes.entries())
      this.ctx.audio.tone({ freq, time: 0.5, wave: "triangle", gain, delay: i * 0.07 });
  }

  private react(event: GameEvent): void {
    const { audio } = this.ctx;
    const seat = event.seat ?? -1;
    const member = this.guests.get(seat);
    switch (event.type) {
      case "question":
        audio.intensity = this.hallDoor > 0 ? 1 : 0;
        audio.noise({ time: 0.25, from: 2200, to: 900, sharpness: 0.7, gain: 0.12 });
        return;
      case "answer":
        this.bell(1175, 0.12);
        return;
      case "locked":
        this.hop(seat, 0.5);
        this.bell((NOTES[seat % NOTES.length] as number) * 2, 0.12, member ? (member.x - 960) / 1000 : 0);
        return;
      case "door":
        audio.intensity = 0.5;
        // A door that wants oil, then the lock.
        audio.tone({ freq: 130, to: 210, time: 0.7, wave: "sawtooth", gain: 0.06 });
        audio.tone({ freq: 210, to: 150, time: 0.5, wave: "sawtooth", gain: 0.06, delay: 0.65 });
        audio.tone({ freq: 70, to: 45, time: 0.35, wave: "sine", gain: 0.6, delay: 1.2 });
        audio.noise({ time: 0.1, from: 700, to: 200, gain: 0.35, delay: 1.2 });
        return;
      case "keys":
        for (let i = 0; i < 5; i++)
          this.ctx.audio.tone({ freq: 2100 + i * 170, time: 0.1, wave: "sine", gain: 0.07, delay: i * 0.06 });
        return;
      case "look":
        this.chord([294, 349, 440, 554, 587], 0.12);
        return;
      case "remember":
        audio.noise({ time: 0.18, from: 900, to: 300, gain: 0.25 });
        return;
      case "corridor":
        audio.intensity = 1;
        this.chord([294, 370, 440, 587]);
        return;
      case "walk":
        for (let i = 0; i < 4; i++) audio.noise({ time: 0.06, from: 420, to: 180, gain: 0.3, delay: 0.1 + i * 0.16 });
        return;
      case "leave":
        audio.intensity = 0.5;
        this.hop(seat, 1.4);
        this.chord([587, 740, 880, 1175, 1480], 0.18);
        return;
    }
  }
}

const placeOf = (state: Readonly<State>): Place =>
  inCorridor(state)
    ? "hall"
    : state.phase === "door" ||
        state.phase === "keys" ||
        state.phase === "look" ||
        state.phase === "remember" ||
        state.phase === "fate"
      ? "danger"
      : "lobby";

const names = (players: readonly Player[]): string => players.map((p) => p.name).join(", ");

function row(className: string, items: readonly Element[]): HTMLElement {
  const box = el("div", className);
  box.append(
    ...items.map((item) => {
      const cell = el("div");
      cell.append(item, el("div", "lg-picks"));
      return cell;
    }),
  );
  return box;
}

/** A picture frame with a symbol, or with the back to the room. */
function frame(symbol: number | null, i: number): HTMLElement {
  const box = el("div", `lg-frame${symbol === null ? " back" : ""}`);
  if (symbol === null) box.append(el("b", "", `${i + 1}`));
  else box.append(picture("", "0 0 24 24", `<path fill-rule="evenodd" d="${SYMBOLS[symbol]}" fill="currentColor"/>`));
  return box;
}
