import { type Side, seatIcon, type ViewContext } from "@gamerr/kit";
import { el, picture, setText } from "@gamerr/kit/dom";
import { giverOf, guessersOf, leftOf, playerAt, type State, totalOf } from "../sim/index.ts";
import { TEAMS } from "../sim/rules.ts";
import type { Text } from "../text/en.ts";
import { sign } from "./dom.ts";

/** Where a train stands with no word, and with all of them, in pixels. */
const START = 420;
const TERMINUS = 1800;
const ENGINE = 250;
const CARRIAGE = 224;

interface Row {
  root: HTMLElement;
  train: HTMLElement;
  count: HTMLElement;
  seats: string;
  at: number;
}

/** Two tracks. A team's train rolls towards the terminus with every word, and its players look out of the windows. */
export class Trains {
  readonly root = el("div", "sw-trains");
  private readonly text: Text;
  private readonly rows: [Row, Row];

  private readonly portrait: ViewContext["portrait"];

  constructor(text: Text, portrait: ViewContext["portrait"]) {
    this.portrait = portrait;
    this.text = text;
    this.rows = [this.row(0), this.row(1)];
    this.root.append(...this.rows.map((r) => r.root));
  }

  update(state: Readonly<State>): void {
    for (const side of [0, 1] as const) {
      const row = this.rows[side];
      const seats = [giverOf(state, side).seat, ...guessersOf(state, side)];
      if (row.seats !== String(seats)) {
        row.seats = String(seats);
        this.fill(row, state, seats);
        row.at = -1;
      }
      const [left, total] = [leftOf(state, side), totalOf(state, side)];
      setText(row.count, this.text.toGo(left));
      const length = ENGINE + CARRIAGE * (row.train.childElementCount - 2);
      const at = TERMINUS - length - (left / total) * (TERMINUS - START - length);
      if (at !== row.at) {
        row.at = at;
        row.train.style.transform = `translateX(${at.toFixed(0)}px)`;
      }
      row.root.classList.toggle("on", state.how ? state.winner === side : state.side === side);
      row.root.classList.toggle("bang", state.how === "boiler" && state.winner !== side);
    }
  }

  private row(side: Side): Row {
    const { id, color } = TEAMS[side];
    const train = el("div", "sw-train");
    const count = el("p", "sw-count");
    const name = this.text.teams[id as keyof Text["teams"]];
    const root = el(
      "div",
      "sw-row",
      el("div", "sw-plate", sign(side), el("div", "", el("h3", "", name), count)),
      train,
      el("div", "sw-end"),
    );
    root.style.setProperty("--team", color);
    return { root, train, count, seats: "", at: -1 };
  }

  /** The clue giver drives, players sit behind, and helpers without a seat share the last carriage. */
  private fill(row: Row, state: Readonly<State>, seats: readonly number[]): void {
    const players = seats.filter((seat) => playerAt(state, seat));
    const helpers = seats.length - players.length;
    const person = (seat: number) => {
      const badge = seatIcon(seat);
      return [this.portrait?.(seat, badge) ?? badge, el("span", "", playerAt(state, seat)?.name ?? "")];
    };
    const [driver, ...rest] = players as [number, ...number[]];
    row.train.replaceChildren(
      el("div", "sw-steam", el("i"), el("i"), el("i"), el("i")),
      ...(helpers > 0 ? [el("div", "sw-carriage", el("span", "", `+${helpers}`))] : []),
      ...rest.map((seat) => el("div", "sw-carriage", ...person(seat))),
      el("div", "sw-engine", picture("", "0 0 250 92", ENGINE_PICTURE), el("div", "sw-cab", ...person(driver))),
    );
  }
}

const ENGINE_PICTURE = `
  <path fill="var(--team)" d="M4 8h168v14h60l6 12v34H4Z"/>
  <path fill="#9aa4b8" d="M198 22V2h26v20zM238 66l12 16h-24l-6-16z"/>
  <path stroke="#0004" stroke-width="5" d="M186 22v46"/>
  <circle cx="236" cy="38" r="7" fill="#fff4dc"/>
  ${[34, 84, 134, 200].map((x) => `<circle cx="${x}" cy="74" r="16" fill="#10162a"/><circle cx="${x}" cy="74" r="7" fill="#9aa4b8"/>`).join("")}
  <path stroke="#9aa4b8" stroke-width="5" d="M34 80h166"/>`;
