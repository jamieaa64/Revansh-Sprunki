import { seatIcon, seatLook, type ViewContext } from "@gamerr/kit";
import type { Offer, State } from "../sim/index.ts";
import { roomOf } from "../sim/index.ts";
import type { Text } from "../text/en.ts";
import "./hud.css";

const POPS = 6;

interface Pop {
  el: HTMLElement;
  left: number;
  words: string;
  times: number;
  y: number;
}

/** One label with the round and the clock, one patch for each player, and one message at a time. */
export class Hud {
  readonly root = element("div", "sock-hud");
  private readonly text: Text;
  private readonly name = element("span", "");
  private readonly goal = element("span", "");
  private readonly clock = element("b", "sock-clock");
  private readonly call = element("div", "sock-call");
  private readonly big = element("b", "");
  private readonly small = element("span", "");
  private readonly patches = new Map<number, { root: HTMLElement; score: HTMLElement; gains: HTMLElement }>();
  private readonly offers: HTMLElement[];
  private readonly pops: Pop[];
  private callFor = 0;
  private nextPop = 0;
  private countedFor = -1;

  constructor({ seats, illustration }: ViewContext, text: Text) {
    this.text = text;
    const top = element("div", "sock-top");
    top.append(this.name, this.clock, this.goal);
    const row = element("div", "sock-row");
    for (const { id, name } of seats) {
      const look = seatLook(id);
      const root = element("div", "sock-patch");
      root.style.setProperty("--c", look.color);
      root.style.setProperty("--ink", look.ink);
      const score = element("b", "");
      const label = element("span", "");
      label.textContent = name;
      const gains = element("div", "sock-gains");
      root.append(gains, seatIcon(id), score, label);
      const builder = illustration?.(id);
      if (builder) root.append(builder);
      row.append(root);
      this.patches.set(id, { root, score, gains });
    }
    this.offers = Array.from({ length: 10 }, () => element("div", "sock-offer"));
    this.pops = Array.from({ length: POPS }, () => ({
      el: element("div", "sock-pop"),
      left: 0,
      words: "",
      times: 0,
      y: 0,
    }));
    this.call.append(this.big, this.small);
    this.root.append(top, row, ...this.offers, ...this.pops.map((p) => p.el), this.call);
  }

  say(big: string, small = "", seconds = 1.5, seat = -1): void {
    this.big.textContent = big;
    this.small.textContent = small;
    this.call.style.setProperty("--c", seat >= 0 ? seatLook(seat).color : "#fbf1da");
    this.call.style.setProperty("--ink", seat >= 0 ? seatLook(seat).ink : "#3b3040");
    replay(this.call, "show");
    this.callFor = seconds;
  }

  /** A short word next to a sock, in pixels of the stage. */
  pop(x: number, y: number, words: string, seat: number): void {
    // A trap that catches several at once gets one label that counts them.
    let pop = this.pops.find((p) => p.left > 0.3 && p.words === words);
    if (pop) pop.times += 1;
    else {
      pop = this.pops[this.nextPop] as Pop;
      this.nextPop = (this.nextPop + 1) % POPS;
      pop.words = words;
      pop.times = 1;
      // Labels next to each other go one above the other.
      for (const p of this.pops) if (p !== pop && p.left > 0 && Math.abs(p.y - y) < 64) y = p.y - 64;
      pop.y = y;
      pop.el.style.left = `${Math.round(Math.min(1600, Math.max(320, x)))}px`;
      pop.el.style.top = `${Math.round(Math.max(210, y))}px`;
    }
    pop.el.textContent = pop.times > 1 ? `${words} ×${pop.times}` : words;
    pop.el.style.setProperty("--c", seatLook(seat).color);
    pop.el.style.setProperty("--ink", seatLook(seat).ink);
    replay(pop.el, "show");
    pop.left = 1.3;
  }

  /** The name under a thing that can be taken, or nothing. */
  offer(index: number, offer: Offer | undefined, x: number, y: number): void {
    const el = this.offers[index] as HTMLElement;
    const seen = offer !== undefined && offer.by < 0;
    if (el.classList.contains("show") !== seen) el.classList.toggle("show", seen);
    if (!seen) return;
    const name = this.text.things[offer.kind];
    if (el.textContent !== name) el.textContent = name;
    el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
  }

  update(state: Readonly<State>, dt: number): void {
    if (this.callFor > 0) {
      this.callFor -= dt;
      if (this.callFor <= 0) this.call.classList.remove("show");
    }
    for (const pop of this.pops) {
      if (pop.left <= 0) continue;
      pop.left -= dt;
      if (pop.left <= 0) pop.el.classList.remove("show");
    }
    const { text } = this;
    set(this.name, state.duel ? text.duel : text.rooms[roomOf(state).id]);
    set(
      this.goal,
      state.duel
        ? text.duelShort
        : state.target === null
          ? text.round(state.round + 1, state.rounds)
          : `${text.round(state.round + 1, state.rounds)} · ${text.target(state.target)}`,
    );
    const counts = state.phase === "pick" || state.phase === "place" || state.phase === "race";
    const left = Math.max(0, Math.ceil(state.clock));
    set(this.clock, counts ? String(left) : "");
    this.clock.classList.toggle("late", counts && left <= 5);
    this.clock.classList.toggle("rest", !counts);

    this.root.classList.toggle("building", state.phase === "pick" || state.phase === "place");
    const tally = state.phase === "tally";
    for (const p of state.players) {
      const patch = this.patches.get(p.seat);
      if (!patch) continue;
      set(patch.score, String(p.score));
      const waits = (state.phase === "pick" && p.holds !== null) || (state.phase === "place" && p.done);
      patch.root.classList.toggle("done", waits);
      patch.root.classList.toggle("limp", state.phase === "race" && p.status === "limp");
      patch.root.classList.toggle("home", state.phase === "race" && p.status === "home");
    }
    const key = tally ? state.round : -1;
    if (key === this.countedFor) return;
    this.countedFor = key;
    for (const p of state.players) {
      const patch = this.patches.get(p.seat);
      patch?.gains.replaceChildren(
        ...(tally ? p.gains : []).map((g, i) => {
          const line = element("div", "");
          line.style.animationDelay = `${0.25 + i * 0.35}s`;
          const word = element("span", "");
          const count = p.caught.length;
          word.textContent = text.reasons[g.reason] + (g.reason === "caught" && count > 1 ? ` ×${count}` : "");
          const points = element("b", "");
          points.textContent = `+${g.points}`;
          line.append(word, points);
          return line;
        }),
      );
    }
  }
}

function set(el: HTMLElement, words: string): void {
  if (el.textContent !== words) el.textContent = words;
}

function replay(el: HTMLElement, name: string): void {
  el.classList.remove(name);
  void el.offsetWidth;
  el.classList.add(name);
}

function element(tag: string, className: string): HTMLElement {
  const el = document.createElement(tag);
  if (className) el.className = className;
  return el;
}
