import { MAX_SEATS } from "@gamerr/kit";
import { Group } from "three";
import type { Rhythm } from "./rhythm.ts";

/** One instance per lobby. All figures are released before their shared resources. */
export interface CharacterPack {
  readonly id: string;
  create(seat: number): Figure;
  dispose(): void;
}

type Pulse = Pick<Rhythm, "beat" | "hit" | "energy">;

export interface Motion extends Pulse {
  dt: number;
  calm: boolean;
  here: boolean;
  dancing: boolean;
  flying: boolean;
  /** Strength of the landing, fading from 1 to 0. */
  flat: number;
}

export interface Figure {
  readonly group: Group;
  set(here: boolean, away: boolean): void;
  /** Add local movement after the lobby has placed the figure and applied the jump. */
  pose(motion: Motion): void;
  dispose(): void;
}

/** Between two seats, so that every figure stands above its name. */
const GAP = 2.2;
const GRAVITY = 24;

export const seatX = (seat: number): number => (seat - (MAX_SEATS - 1) / 2) * GAP;

/** One seat of the lobby. Its figure sleeps until a player comes, and then dances. */
class Dancer {
  readonly group: Group;
  private readonly seat: number;
  private readonly figure: Figure;
  private here = false;
  private away = false;
  private y = 0;
  private speed = 0;
  private turn = 0;
  private flat = 0;

  constructor(seat: number, figure: Figure) {
    this.seat = seat;
    this.figure = figure;
    this.group = figure.group;
    this.group.position.x = seatX(seat);
  }

  get height(): number {
    return this.y;
  }

  get awake(): boolean {
    return this.here && !this.away;
  }

  /** True when a player has just come. */
  set(here: boolean, away: boolean): boolean {
    if (here !== this.here || away !== this.away) this.figure.set(here, away);
    this.away = away;
    if (here === this.here) return false;
    this.here = here;
    this.y = here ? 7 : 0;
    this.speed = 0;
    this.turn = 0;
    return here;
  }

  hop(high: boolean): void {
    // Whoever is still in the air jumps from there, but not out of the picture.
    if (this.y > 1.2) return;
    this.speed = high ? 6.4 : 4.8;
    if (high) this.turn = Math.PI * 2 * (this.seat % 2 === 0 ? 1 : -1);
  }

  /** Returns true in the moment in which a jump ends. */
  update(dt: number, { beat, hit, energy }: Pulse, calm: boolean): boolean {
    const { group } = this;
    const flying = this.y > 0 || this.speed > 0;
    let landed = false;
    if (flying) {
      this.speed -= GRAVITY * dt;
      this.y += this.speed * dt;
      if (this.y <= 0) {
        this.y = this.speed = 0;
        this.flat = 1;
        landed = true;
      }
    }
    this.flat *= Math.exp(-dt * 9);
    this.turn *= Math.exp(-dt * 6);
    const dancing = this.awake && !calm;
    if (dancing) group.position.x = seatX(this.seat);
    group.position.y = this.y;
    group.rotation.y = dancing ? this.turn : 0;
    this.figure.pose({ dt, beat, hit, energy, calm, here: this.here, dancing, flying, flat: this.flat });
    return landed;
  }

  dispose(): void {
    this.figure.dispose();
  }
}

/** A row of figures, one for every seat. */
export class Dancers {
  readonly group = new Group();
  readonly all: readonly Dancer[];
  private readonly pack: CharacterPack;

  constructor(pack: CharacterPack) {
    this.pack = pack;
    this.all = Array.from({ length: MAX_SEATS }, (_, seat) => new Dancer(seat, pack.create(seat)));
    this.group.add(...this.all.map((d) => d.group));
  }

  dispose(): void {
    for (const d of this.all) d.dispose();
    this.pack.dispose();
  }
}
