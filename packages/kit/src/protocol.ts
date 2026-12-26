import type { Action, Layout } from "./controls.ts";
import type { GameKind } from "./game.ts";
import { type How, isLang, type Lang } from "./language.ts";
import { clamp } from "./math.ts";
import { MAX_PHONES } from "./players.ts";
import type { Side } from "./teams.ts";

export const CODE_LENGTH = 4;
/** No vowels, so codes never spell words. No letters that sound or look alike. */
export const CODE_LETTERS = "BCDFGHJKLMNPQRSTVWXZ";
export const MAX_NAME = 12;
export const MAX_TEXT = 120;
export const MAX_SDP = 8000;
export const MAX_STROKE_NUMBERS = 256;
export const MAX_MESSAGE_BYTES = 16 * 1024;

/** x, y, held buttons (1 = A, 2 = B), total A presses, total B presses, sequence number. */
export type PadSample = [x: number, y: number, held: number, a: number, b: number, seq: number];

export type MenuCommand =
  | { do: "pick"; game: string }
  | { do: "bots"; on: boolean }
  | { do: "length"; length: "quick" | "full" }
  | { do: "skill"; skill: "easy" | "normal" | "hard" }
  /** A rule of the picked game, one of its `options`. */
  | { do: "option"; id: string; value: string }
  | { do: "start" }
  | { do: "ready" }
  | { do: "lobby" }
  /** In the lobby, the figure of this player jumps on the TV. */
  | { do: "hop" }
  | { do: "avatar"; id: string }
  | { do: "pack"; on: boolean }
  /** Everybody may ask for a game, also for the same one again. The host sees who wants what, and decides. */
  | { do: "wish"; game: string }
  /** The host opens or closes the menu during a match. The match waits meanwhile. */
  | { do: "pause"; on: boolean }
  /**
   * The language of this phone, once its player has picked one: `before`, which it sends when it arrives, or `now`.
   */
  | { do: "lang"; lang: Lang; from: "before" | "now" }
  /** The language of the TV. */
  | { do: "tv-lang"; lang: Lang }
  | { do: "mute"; on: boolean }
  | { do: "filter"; on: boolean }
  | { do: "kick"; seat: number }
  /** The host moves somebody to the other team. */
  | { do: "team"; seat: number }
  /** How much fun a game is, 1 to 5. `phone` is a random id, so that each phone counts once. */
  | { do: "rate"; game: string; value: number; phone: string };

/**
 * Phone to TV: pad, action, menu, ping, and an offer for a direct connection.
 * A ping also reports the last measured round trip in milliseconds.
 */
export type UpMessage =
  | { k: "i"; v: PadSample }
  | { k: "a"; a: Action }
  | { k: "m"; m: MenuCommand }
  | { k: "p"; t: number; delay?: number; direct: boolean }
  | { k: "r"; sdp: string };

export interface Rating {
  /** 0 to 100. */
  score: number;
  /** How many phones have voted. With none, the score is an estimate. */
  votes: number;
  /** The estimate in parts, 0 to 10: together, easy to learn, controls, variety, close to the end. */
  parts?: [number, number, number, number, number];
}

export interface GameCard {
  id: string;
  title: string;
  tagline: string;
  color: string;
  players: string;
  minutes: number;
  kind: GameKind;
  /** Played on this evening. */
  played?: true;
  /** Why it cannot start with the people who are here. */
  blocked?: string;
  /** Missing while nobody knows anything about the game. */
  rating?: Rating;
  /** Set when the game does not speak the language of this player, and is shown in this one. */
  lang?: Lang;
}

/** The game that somebody would like to play next. */
export interface Wish {
  seat: number;
  game: string;
}

/** The teams of the next match, before it starts. */
export interface TeamList {
  teams: { name: string; color: string }[];
  players: { seat: number; name: string; team: Side }[];
  /** The team of this phone. */
  mine?: Side;
  /** A team is too small to start. */
  uneven: boolean;
}

/** One rule of the picked game that the host can change. */
export interface OptionRow {
  id: string;
  name: string;
  value: string;
  /** Each value with its words. */
  values: [value: string, text: string][];
}

/** Everything one phone should show. Always complete, so a phone that returns needs only the latest. */
export type PhoneScreen =
  | {
      on: "lobby";
      pack: boolean;
      avatar?: string;
      host: boolean;
      hostName: string;
      games: GameCard[];
      picked: string;
      bots: boolean;
      length: "quick" | "full";
      skill: "easy" | "normal" | "hard";
      muted: boolean;
      soundLocked?: boolean;
      filter: boolean;
      tvLang: Lang;
      /** Of the picked game. Only for the host. */
      options?: OptionRow[];
      /** Why the match cannot start yet. */
      blocked?: string;
      others: { seat: number; name: string }[];
      wishes: Wish[];
    }
  | { on: "how"; title: string; how: How; layout: Layout; ready: boolean; host: boolean; teams?: TeamList }
  /** `paused` is the name of the host who has the menu open. */
  | { on: "game"; layout: Layout; host: boolean; paused?: string }
  | {
      on: "results";
      host: boolean;
      game: string;
      title: string;
      place: number;
      of: number;
      award?: string;
      headline: string;
      /** The seats that want this game again. */
      again: number[];
    };

/**
 * TV to phone: screen, buzz, the answer to a ping, and the answer to an offer.
 * `lang` is the language of the screen. A phone whose player never picked one takes it over.
 */
export type DownMessage =
  { k: "s"; s: PhoneScreen; lang: Lang } | { k: "z"; ms: number } | { k: "p"; t: number } | { k: "r"; sdp: string };

export type JoinError = "no-room" | "full" | "slow-down" | "removed";

/** Messages between a page and the server. The server never looks inside `d`. */
export type ToServer =
  | { t: "host"; code?: string; token?: string }
  /** `seat` is where this phone sat before. It counts only when the server has lost the room. */
  | { t: "join"; code: string; name: string; token?: string; seat?: number }
  /** This phone gives up its seat. */
  | { t: "leave" }
  | { t: "to"; seat: number; d: DownMessage }
  | { t: "kick"; seat: number }
  /** From the TV, between two matches: free players' seats go to the audience. */
  | { t: "fill" }
  | { t: "up"; d: unknown };

export type FromServer =
  /** First on every connection: which build of the pages the server has. */
  | { t: "version"; version: string }
  | { t: "room"; code: string; token: string }
  | { t: "seat"; seat: number; name: string; state: "on" | "off" | "gone" }
  | { t: "from"; seat: number; d: unknown }
  | { t: "joined"; seat: number; token: string; name: string }
  | { t: "tv"; on: boolean }
  | { t: "down"; d: DownMessage }
  | { t: "error"; error: JoinError };

export function cleanCode(text: string): string {
  return [...text.toUpperCase()]
    .filter((c) => CODE_LETTERS.includes(c))
    .join("")
    .slice(0, CODE_LENGTH);
}

/** Characters without a picture that count as letters or symbols, so a name made of them looks empty. */
const INVISIBLE = /\u034f|[\u00ad\u061c\u115f\u1160\u17b4\u17b5\u180e\u2800\u3164\uffa0]/g;

/**
 * Drops control, direction and invisible characters, then limits the length by visible characters.
 * Text in which nothing can be seen becomes "".
 */
export function cleanText(text: unknown, max: number): string {
  if (typeof text !== "string") return "";
  const plain = text
    .slice(0, max * 8)
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cs}\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu, " ");
  const seen = plain.replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(seen) ? [...seen].slice(0, max).join("") : "";
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const count = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

/** Checks a message from a phone. Returns null for anything that is not exactly right. */
export function readUp(raw: unknown): UpMessage | null {
  if (!isObject(raw)) return null;
  if (raw.k === "i") {
    const v = raw.v;
    if (!Array.isArray(v) || v.length !== 6) return null;
    const [x, y, held, a, b, seq] = v as unknown[];
    if (!finite(x) || !finite(y) || !count(held) || !count(a) || !count(b) || !count(seq)) return null;
    return { k: "i", v: [clamp(x, -1, 1), clamp(y, -1, 1), held & 3, a, b, seq] };
  }
  if (raw.k === "a") {
    const a = readAction(raw.a);
    return a && { k: "a", a };
  }
  if (raw.k === "m") {
    const m = readMenu(raw.m);
    return m && { k: "m", m };
  }
  if (raw.k === "p") {
    if (!finite(raw.t)) return null;
    const direct = raw.direct === true;
    return finite(raw.delay)
      ? { k: "p", t: raw.t, delay: clamp(raw.delay, 0, 9999), direct }
      : { k: "p", t: raw.t, direct };
  }
  if (raw.k === "r") {
    return typeof raw.sdp === "string" && raw.sdp.length <= MAX_SDP ? { k: "r", sdp: raw.sdp } : null;
  }
  return null;
}

function readAction(raw: unknown): Action | null {
  if (!isObject(raw) || typeof raw.id !== "string" || raw.id.length > 64) return null;
  const id = raw.id;
  switch (raw.type) {
    case "choice":
      return count(raw.value) && raw.value < 64 ? { type: "choice", id, value: raw.value } : null;
    case "slide":
      return finite(raw.value) ? { type: "slide", id, value: Math.round(clamp(raw.value, 0, 100)) } : null;
    case "card":
      return typeof raw.card === "string" && raw.card.length <= 64 ? { type: "card", id, card: raw.card } : null;
    case "flick":
      if (!finite(raw.angle) || !finite(raw.speed) || !finite(raw.curve)) return null;
      return {
        type: "flick",
        id,
        angle: clamp(raw.angle, -Math.PI, Math.PI),
        speed: clamp(raw.speed, 0, 10),
        curve: clamp(raw.curve, -1, 1),
      };
    case "text": {
      const value = cleanText(raw.value, MAX_TEXT);
      // An empty draft means that the player deleted everything.
      if (raw.draft === true) return { type: "text", id, value, draft: true };
      return value ? { type: "text", id, value } : null;
    }
    case "stroke": {
      const p = raw.points;
      if (!Array.isArray(p) || p.length > MAX_STROKE_NUMBERS || p.length % 2 !== 0 || !p.every(finite)) return null;
      const points = p.map((n) => clamp(n, 0, 1));
      if (raw.color === undefined) return { type: "stroke", id, points };
      return count(raw.color) && raw.color < 8 ? { type: "stroke", id, points, color: raw.color } : null;
    }
    default:
      return null;
  }
}

const isKey = (value: unknown): value is string => typeof value === "string" && value.length <= 40;

function readMenu(raw: unknown): MenuCommand | null {
  if (!isObject(raw)) return null;
  switch (raw.do) {
    case "start":
    case "ready":
    case "lobby":
    case "hop":
      return { do: raw.do };
    case "avatar":
      return isKey(raw.id) ? { do: "avatar", id: raw.id } : null;
    case "pack":
    case "bots":
    case "mute":
    case "filter":
    case "pause":
      return typeof raw.on === "boolean" ? { do: raw.do, on: raw.on } : null;
    case "lang":
      return isLang(raw.lang) && (raw.from === "before" || raw.from === "now")
        ? { do: "lang", lang: raw.lang, from: raw.from }
        : null;
    case "tv-lang":
      return isLang(raw.lang) ? { do: "tv-lang", lang: raw.lang } : null;
    case "pick":
    case "wish":
      return isKey(raw.game) ? { do: raw.do, game: raw.game } : null;
    case "option":
      return isKey(raw.id) && isKey(raw.value) ? { do: "option", id: raw.id, value: raw.value } : null;
    case "length":
      return raw.length === "quick" || raw.length === "full" ? { do: "length", length: raw.length } : null;
    case "skill":
      return raw.skill === "easy" || raw.skill === "normal" || raw.skill === "hard"
        ? { do: "skill", skill: raw.skill }
        : null;
    case "rate":
      return typeof raw.game === "string" &&
        raw.game.length <= 40 &&
        count(raw.value) &&
        raw.value >= 1 &&
        raw.value <= 5 &&
        typeof raw.phone === "string" &&
        /^p\w{8,20}$/.test(raw.phone)
        ? { do: "rate", game: raw.game, value: raw.value, phone: raw.phone }
        : null;
    case "kick":
    case "team":
      return count(raw.seat) && raw.seat < MAX_PHONES ? { do: raw.do, seat: raw.seat } : null;
    default:
      return null;
  }
}
