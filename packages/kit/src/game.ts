import type { Action, Input, Layout } from "./controls.ts";
import type { GameText, Lang, Texts } from "./language.ts";
import type { Rng } from "./random.ts";
import type { Side, TeamLook } from "./teams.ts";

/** Seconds in one simulation step. */
export const STEP = 1 / 60;

export type Skill = "easy" | "normal" | "hard";

export interface Seat {
  /** 0 to 7. Colour and shape follow from it. Seats in one match may have gaps, such as 0, 2, 5. */
  id: number;
  name: string;
  bot: boolean;
  /** Only in games with `teams`. Tests leave it out, so call `splitTeams` in `create`: it keeps what is there. */
  team?: Side;
}

export interface MatchSetup {
  seats: readonly Seat[];
  seed: number;
  /** "quick" is for one short round, "full" for a proper match. */
  length: "quick" | "full";
  /** What this TV has shown in earlier matches of this game, oldest first. See `shown`. */
  seen?: readonly string[];
  /** False when the host allows rude words. Matters only to games in which people write. */
  filter?: boolean;
  /**
   * The language of the TV, English when missing. It matters only to games in which players see each other's
   * writing or share one text. What a single phone or the picture shows is translated later, from the state.
   */
  lang?: Lang;
  /** What the host chose for the game's `options`. Read it with `chosen`, which fills in what is missing. */
  options?: Readonly<Record<string, string>>;
}

/** A rule that the host can change. Names and values are translated under `options` in the game's texts. */
export interface GameOption {
  id: string;
  /** Two to twelve presets. Four fit in a row on a phone, and more take several rows. */
  values: readonly string[];
  usual: string;
  /** Has no meaning in a quick match, so the menu leaves it out there. */
  onlyFull?: true;
}

/** The value of every option in this match: the host's choice, or the usual one. */
export function chosen<const T extends readonly GameOption[]>(
  options: T,
  picked: Readonly<Record<string, string>> | undefined,
): { [O in T[number] as O["id"]]: O["values"][number] } {
  const value = (o: GameOption) => o.values.find((v) => v === picked?.[o.id]) ?? o.usual;
  return Object.fromEntries(options.map((o) => [o.id, value(o)])) as ReturnType<typeof chosen<T>>;
}

/**
 * Something that happened in a step. The view turns it into sound and effects.
 * Players listed in `buzz` also feel it on their phone, where the phone can vibrate.
 */
export interface GameEvent {
  type: string;
  seat?: number;
  x?: number;
  y?: number;
  z?: number;
  /** Strength, 0 to 1. */
  power?: number;
  /** Never a finished sentence, because the simulation knows no language: a key, a name or a number. */
  text?: string;
  buzz?: number[];
}

export type Emit = (event: GameEvent) => void;

export interface Standing {
  seat: number;
  score: number;
  /** 1 is the winner. Exactly one player has place 1. */
  place: number;
  /** A small, kind or funny award for this player, as a key in the game's `awards` texts. */
  award?: string;
  /** For games with teams, on every player. Place 1 is then the best player of the winning team. */
  team?: Team;
}

export interface Team {
  /** A key in the game's `teams` texts. */
  id: string;
  won: boolean;
}

/** Best first. */
export type Result = Standing[];

/** How a co-operative match ended. Everyone wins or loses together. */
export interface Outcome {
  won: boolean;
  /** How well it went. Everyone gets the stars as points for the evening. */
  stars: 0 | 1 | 2 | 3;
  /** The headline of the results, as a key in the game's `outcomes` texts. */
  id: string;
}

export interface ViewContext {
  /** Fill this element. It covers the whole 16:9 stage. */
  root: HTMLElement;
  seats: readonly Seat[];
  /** The language of the TV. It never changes while the view exists. */
  lang: Lang;
  audio: import("./audio.ts").Audio;
  quality: import("./stage.ts").Quality;
  reducedMotion: boolean;
  /** Optional visual for a seat, with feet at y=0, facing +z and fitting a 1.82 unit square.
   * The view owns the returned meshes. Keep the game's own figure if unavailable. */
  avatar?(seat: number): Promise<import("three").Group | null>;
  /** Attach a pack performer to a stable scene object, hiding the fallback only after load. */
  dress?(
    seat: number,
    parent: import("three").Object3D,
    options: {
      height: number;
      x?: number;
      y?: number;
      z?: number;
      turn?: number;
      perform?: boolean;
      hide?: readonly import("three").Object3D[];
    },
  ): void;
  /** One reusable animated canvas per seat, or null when playing with the original art. */
  illustration?(seat: number): HTMLCanvasElement | null;
  /** Draw an animated portrait in place of an illustrated player. */
  portrait?(seat: number, placeholder: SVGSVGElement): SVGSVGElement;
  /** Carry the podium performance through to the results screen. */
  celebrate?(seats: readonly number[]): void;
}

export interface View<State> {
  /**
   * Draws one frame. `ahead` is the time in seconds since the last simulation step, to smooth
   * movement between steps. `events` holds everything emitted since the last frame.
   */
  render(state: Readonly<State>, dt: number, ahead: number, events: readonly GameEvent[]): void;
  dispose(): void;
}

/** The groups of the picker, in its order. */
export const GAME_KINDS = ["action", "talk", "quiz", "aim", "coop", "table"] as const;
/**
 * `action`: a pad and quick thumbs. `talk`: draw, write, act or give clues. `quiz`: know, guess or bluff.
 * `aim`: throw, putt or kick. `coop`: everybody wins or loses together. `table`: cards, dice and tactics.
 */
export type GameKind = (typeof GAME_KINDS)[number];

/**
 * The whole contract between a game and the platform. A game folder's `index.ts` exports one of
 * these as its default export.
 *
 * `create`, `step`, `controls`, `bot`, `result` and `outcome` must be pure: no DOM, no clock, no
 * `Math.random()`. The same setup and inputs must always give the same match.
 */
export interface Game<State = unknown> {
  /** Same as the folder name. */
  id: string;
  /** Everything that people read, in each language the game has. */
  texts: Texts<GameText>;
  players: { min: number; max: number };
  /** For games that bots cannot play, such as one in which people talk: the match needs this many people. */
  people?: number;
  /** Total seats to fill with bots when bots are on. */
  fillTo: number;
  /**
   * Phones that do not play take part, for example in a vote: everybody beyond the eighth, and whoever arrives
   * during a match. `controls` is then also asked for seats that are not in the match, and `inputs` has an entry
   * for each of them while they are connected. They come and go at any moment, so never wait for one of them.
   */
  audience?: true;
  /**
   * For games of two teams. The TV splits the seats by lot, and the host can move players on the screen that
   * explains the game. The match starts once each team has two.
   */
  teams?: readonly [TeamLook, TeamLook];
  /** What people do in it, so that a group finds it among many. */
  kind: GameKind;
  /** Length of a full match in minutes, for the picker. */
  minutes: number;
  /** Accent colour of the picker card. */
  color: string;
  /** Rules that the host can change, at most four. */
  options?: readonly GameOption[];

  create(setup: MatchSetup): State;
  /** Advances the match by `STEP` seconds. `inputs` is indexed by seat id. */
  step(state: State, inputs: readonly Input[], emit: Emit): void;
  /** What this seat's phone shows now, in the language of its player. Called often, so keep it cheap. */
  controls(state: Readonly<State>, seat: number, lang: Lang): Layout;
  /** Plays for a seat, using only what a person in that seat could know. `rng` is private to the bot. */
  bot(state: Readonly<State>, seat: number, skill: Skill, rng: Rng): Input;
  /** Null while the match runs, then the final standings. */
  result(state: Readonly<State>): Result | null;
  /**
   * Only for co-operative games. Null while the match runs. The screens then show no places or scores from
   * `result`, only each player's award.
   */
  outcome?(state: Readonly<State>): Outcome | null;

  /**
   * Ids of content that this match has used, such as questions or words. The TV remembers them and hands
   * them to the next match as `seen`. When everything has been seen, start again with the oldest.
   */
  shown?(state: Readonly<State>): string[];
  loadView(): Promise<{ createView(ctx: ViewContext): View<State> | Promise<View<State>> }>;
}

export const defineGame = <State>(game: Game<State>): Game<State> => game;

/** A game whose state type is not known, as the platform sees it. */
// biome-ignore lint/suspicious/noExplicitAny: `unknown` would reject every concrete game.
export type AnyGame = Game<any>;

export type { Action, Input, Layout };

/**
 * Turns scores into standings. `tiebreak` is compared when scores are equal, higher first.
 * A tie that remains goes to the lower seat, so a game should make its tie-break decisive.
 */
export function rank(
  entries: readonly { seat: number; score: number; tiebreak?: number; award?: string; team?: Team }[],
): Result {
  return [...entries]
    .sort((a, b) => b.score - a.score || (b.tiebreak ?? 0) - (a.tiebreak ?? 0) || a.seat - b.seat)
    .map(({ seat, score, award, team }, i) => ({
      seat,
      score,
      place: i + 1,
      ...(award ? { award } : {}),
      ...(team ? { team } : {}),
    }));
}
