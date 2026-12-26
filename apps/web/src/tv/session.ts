import {
  type AnyGame,
  chosen,
  colorName,
  createRng,
  type DownMessage,
  type FromServer,
  type GameCard,
  type GameEvent,
  InputBuffer,
  isLang,
  isRude,
  type Lang,
  type Layout,
  MAX_PHONES,
  MAX_SEATS,
  Match,
  type MenuCommand,
  type OptionRow,
  type Outcome,
  otherSide,
  type PhoneScreen,
  type Result,
  readUp,
  type Seat,
  type Skill,
  STEP,
  splitTeams,
  type TeamList,
  teamsReady,
  type UpMessage,
} from "@gamerr/kit";
import { Direct } from "../shared/direct.ts";
import party from "../shared/party.json";
import { Socket } from "../shared/socket.ts";
import { pages } from "../shared/text/index.ts";
import { GAMES } from "./games.ts";
import { ROOM, ROOM_LANG } from "./kept-room.ts";
import { Ratings } from "./ratings.ts";

export interface Person {
  seat: number;
  /** What the player typed. */
  typed: string;
  /** What everyone sees. The word filter may replace it. */
  name: string;
  /** The language that the player picked. Without one the phone follows the TV. */
  lang: Lang | null;
  connected: boolean;
  /** When the phone dropped, in milliseconds. */
  since: number;
  input: InputBuffer;
  ready: boolean;
  /** When the figure in the lobby jumped last, in milliseconds. */
  hopped: number;
  avatar?: string;
  /** Points over the whole evening. */
  points: number;
  sent: string;
  /** Round trip between phone and TV in milliseconds, or null before the first measurement. */
  delay: number | null;
  /** The shortcut past the server, when the network allows it. */
  direct: Direct | null;
}

export type Phase = "connecting" | "lobby" | "how" | "countdown" | "playing" | "results";

/** Easy to understand, and good with two people as well as with eight. */
const FIRST_GAME = "bumper-arena";
const HOW_SECONDS = 10;
/** For a game that is new to this evening, and for finding your team. Nobody has to wait: all ready means go. */
const NEW_HOW_SECONDS = 20;
const COUNTDOWN_SECONDS = 3;
const BOT_AFTER = 5000;
const HOST_AFTER = 10_000;
const LANG = "gamerr:tv-lang";
const EVENING = "gamerr:evening";
/** Before a match starts by itself, so that phones with an old page have dropped out by then. */
const SETTLE_SECONDS = 2;
const GIVE_UP_SECONDS = 20;
const SEEN = "gamerr:seen:";
/** More than the longest list of questions. */
const MAX_SEEN = 15_000;
const OPTIONS = "gamerr:options:";

const optionsOf = (game: AnyGame): Record<string, string> =>
  chosen(game.options ?? [], JSON.parse(localStorage.getItem(OPTIONS + game.id) ?? "{}") as Record<string, string>);

const seenIn = (game: string): string[] => JSON.parse(localStorage.getItem(SEEN + game) ?? "[]") as string[];

/** Thumbs that hammer make no more jumps than anybody can see. */
const HOP_MS = 150;

/** A round trip that players notice in an action game. */
const SLOW_MS = 120;

export const isSlow = (p: Person): boolean => p.connected && p.delay !== null && p.delay > SLOW_MS;

/** What the host had chosen when the page had to load again. */
interface Evening {
  game: string;
  bots: boolean;
  length: "quick" | "full";
  skill: Skill;
  muted: boolean;
  filter: boolean;
  /** The match that was about to start waits for this many players. 0 when none was. */
  start: number;
}

const inMatch = (match: Match<unknown>, seat: number) => match.setup.seats.some((s) => s.id === seat);

/** The evening on this TV: who is here, what is being played, and what each phone shows. */
export class Session {
  phase: Phase = "connecting";
  code = "";
  online = false;
  /** By seat: first the players, then the audience. */
  people: (Person | null)[] = Array.from({ length: MAX_PHONES }, () => null);
  game: AnyGame = GAMES.find((g) => g.id === FIRST_GAME) as AnyGame;
  /** By seat, the game that somebody would like to play next. */
  readonly wishes = new Map<number, string>();
  /** The games of this evening. */
  private readonly played = new Set<string>();
  bots = true;
  length: "quick" | "full" = "full";
  skill: Skill = "normal";
  muted = false;
  /** Browser playback permission is separate from the host’s mute preference. */
  soundLocked = true;
  /** Rude words are refused in games in which people write. */
  filter = true;
  /** The language of the TV: English, until somebody picks another. It stays the same from the start of a match to its end. */
  lang: Lang = "en";
  // biome-ignore lint/suspicious/noExplicitAny: the state belongs to whichever game is running.
  match: Match<any> | null = null;
  result: Result | null = null;
  readonly ratings = new Ratings();
  /** Seconds left in the how-to and countdown phases. */
  timer = 0;
  /** True when no person is connected, so the match waits. */
  paused = false;
  /** True while the host has the menu open during a match. */
  menuOpen = false;
  events: GameEvent[] = [];
  /** Time since the last simulation step, for smooth drawing. */
  ahead = 0;
  autostart = 0;
  /** Most simulation steps in one picture. Tests raise it, because they draw very slowly. */
  catchUp = 5;
  onChange: () => void = () => {};
  /** A player did something in the lobby. True when it hit the beat, which the phone then feels. */
  onHop: (seat: number) => boolean = () => false;

  /** The language that somebody chose for this TV. Without one the language of the room counts. */
  private chosenLang: Lang | null = null;
  /** Set by the first host. Later only a host who picks a language changes it, not one who just arrives. */
  private room: { lang: Lang; picked: boolean } | null = null;
  private hostSeat = -1;
  /** Whoever opened the evening. They are the host again as soon as they return. */
  private ownerSeat = -1;
  private seed = (Math.random() * 2 ** 31) | 0;
  private phoneClock = 0;
  private fillClock = 0;
  private beat = 0;
  /** A file of this page is gone from the server. */
  private incomplete = false;
  /** Players that the next page waits for before it starts the match. */
  private startAfter = 0;
  /** The match that the last page wanted to start. */
  private resume: { players: number; together: number; left: number } | null = null;
  /** The running match was started that way. */
  private resumed = false;
  private readonly socket: Socket;

  constructor() {
    const saved = localStorage.getItem(LANG);
    if (isLang(saved)) this.lang = this.chosenLang = saved;
    // The TV page loads again after an update, in the middle of an evening.
    this.room = JSON.parse(sessionStorage.getItem(ROOM_LANG) ?? "null") as Session["room"];
    if (this.room && !this.chosenLang) this.lang = this.room.lang;
    this.restoreEvening();
    this.socket = new Socket(
      () => {
        const saved = JSON.parse(sessionStorage.getItem(ROOM) ?? "{}") as { code?: string; token?: string };
        return { t: "host", ...saved };
      },
      (message) => this.receive(message),
      (online) => {
        this.online = online;
        this.onChange();
      },
    );
  }

  /** The language for phones that join, or null while nobody has brought one. */
  get roomLang(): Lang | null {
    return this.chosenLang ?? this.room?.lang ?? null;
  }

  get connected(): Person[] {
    return this.people.filter((p): p is Person => p?.connected === true);
  }

  /** Without the audience. */
  get players(): Person[] {
    return this.connected.filter((p) => p.seat < MAX_SEATS);
  }

  get audience(): Person[] {
    return this.connected.filter((p) => p.seat >= MAX_SEATS);
  }

  get host(): Person | null {
    return this.people[this.hostSeat] ?? null;
  }

  seatName(seat: number): string {
    return this.match?.setup.seats.find((s) => s.id === seat)?.name ?? this.people[seat]?.name ?? "";
  }

  /** How a co-operative match ended, or null. */
  get outcome(): Outcome | null {
    return (this.result && this.match?.game.outcome?.(this.match.state)) ?? null;
  }

  /** Who won, for every screen. */
  headline(lang: Lang): string {
    const { outcome } = this;
    const { outcomes, teams } = this.game.texts.in(lang);
    if (outcome) return outcomes?.[outcome.id] ?? "";
    const first = this.result?.[0];
    if (!first) return "";
    const text = pages.in(lang);
    return first.team ? text.teamWins(teams?.[first.team.id] ?? "") : text.wins(this.seatName(first.seat));
  }

  /** Why a game cannot start, or null. */
  blocked(lang: Lang, game = this.game): string | null {
    const text = pages.in(lang);
    const count = this.players.length;
    const { min, max } = game.players;
    if (count > max) return text.tooMany(game.texts.in(lang).title, max);
    const { people = 1 } = game;
    if (count < people) return text.needsPeople(people);
    if (!this.bots && count < min) return text.tooFew(min);
    return null;
  }

  /** A team is too small, so the match waits for the host. */
  get uneven(): boolean {
    return this.game.teams !== undefined && this.match !== null && !teamsReady(this.match.setup.seats);
  }

  get howSeconds(): number {
    return this.game.teams || !this.played.has(this.game.id) ? NEW_HOW_SECONDS : HOW_SECONDS;
  }

  /** Runs once per picture. `hold` stops the clocks while a game is still loading. */
  tick(dt: number, hold = false): void {
    this.chooseHost();
    if (this.phase === "lobby" && this.autostart > 0 && this.players.length >= this.autostart) {
      this.autostart = 0;
      this.start();
    }
    this.resumeMatch(dt);
    if (this.menuOpen || (this.phase === "how" && this.uneven)) hold = true;
    if (!hold && (this.phase === "how" || this.phase === "countdown")) {
      this.timer -= dt;
      const everyoneReady = this.phase === "how" && this.players.length > 0 && this.players.every((p) => p.ready);
      if (this.timer <= 0 || everyoneReady) {
        if (this.phase === "how") this.enter("countdown", COUNTDOWN_SECONDS);
        else {
          this.played.add(this.game.id);
          this.enter("playing");
        }
      }
    }
    if (!hold && this.phase === "playing") this.advance(dt);
    this.fillSeats(dt);
    this.phoneClock += dt;
    if (this.phoneClock > 0.05) {
      this.phoneClock = 0;
      this.updatePhones();
    }
  }

  pack = true;

  avatarFor(seat: number): string {
    if (!this.pack) return "original";
    const chosen = this.people[seat]?.avatar;
    if (chosen) return chosen;
    // Keep bots and unclaimed seats distinct from the players' deliberate choices.
    const taken = new Set(this.people.slice(0, MAX_SEATS).map((p) => p?.avatar));
    const usual = party.characters[seat]!.id;
    if (!taken.has(usual)) return usual;
    const earlier = party.characters
      .slice(0, seat)
      .filter(({ id }, i) => !this.people[i]?.avatar && taken.has(id)).length;
    return party.characters.slice(MAX_SEATS).filter(({ id }) => !taken.has(id))[earlier]?.id ?? usual;
  }

  command(person: Person, m: MenuCommand): void {
    if (m.do === "avatar" || m.do === "pack") {
      if (this.phase !== "lobby" || !person.connected || person.seat >= MAX_SEATS) return;
      if (m.do === "pack") {
        if (person !== this.host || this.pack === m.on) return;
        this.pack = m.on;
      } else {
        if (!this.pack || this.avatarFor(person.seat) === m.id) return;
        if (m.id !== "original" && !party.characters.some((c) => c.id === m.id)) return;
        person.avatar = m.id;
      }
      this.onChange();
      return;
    }
    if (m.do === "ready") {
      person.ready = true;
      this.onChange();
      return;
    }
    if (m.do === "lang") {
      person.lang = m.lang;
      if (m.from === "now" && person === this.host) this.setRoom({ lang: m.lang, picked: true });
      this.chooseLang();
      return;
    }
    if (m.do === "hop") {
      this.hop(person);
      return;
    }
    if (m.do === "rate") {
      if (GAMES.some((g) => g.id === m.game)) this.ratings.vote(m.game, m.phone, m.value);
      this.onChange();
      return;
    }
    if (m.do === "wish") {
      this.wish(person.seat, m.game);
      return;
    }
    if (person !== this.host) return;
    this.resume = null;
    switch (m.do) {
      case "pick":
        this.game = GAMES.find((g) => g.id === m.game) ?? this.game;
        this.hop(person);
        break;
      case "bots":
        this.bots = m.on;
        break;
      case "length":
        this.length = m.length;
        break;
      case "option":
        // Kept on the TV, so a group finds its own rules again. `chosen` ignores what the game does not have.
        localStorage.setItem(OPTIONS + this.game.id, JSON.stringify({ ...optionsOf(this.game), [m.id]: m.value }));
        break;
      case "skill":
        this.skill = m.skill;
        break;
      case "mute":
        this.muted = m.on;
        break;
      case "filter":
        this.filter = m.on;
        this.rename();
        break;
      case "tv-lang":
        localStorage.setItem(LANG, m.lang);
        this.chosenLang = m.lang;
        this.chooseLang();
        break;
      case "kick":
        if (m.seat !== person.seat) this.socket.send({ t: "kick", seat: m.seat });
        break;
      case "start":
        if (this.phase === "lobby" || this.phase === "results") this.start();
        return;
      case "lobby":
        this.toLobby();
        return;
      case "team":
        this.changeTeam(m.seat);
        break;
      case "pause":
        this.menuOpen = m.on && (this.phase === "countdown" || this.phase === "playing");
        break;
    }
    this.onChange();
  }

  private hop(person: Person): void {
    const now = Date.now();
    if (this.phase !== "lobby" || person.seat >= MAX_SEATS || now - person.hopped < HOP_MS) return;
    person.hopped = now;
    if (this.onHop(person.seat)) this.toPhone(person.seat, { k: "z", ms: 30 });
  }

  /** The same wish again takes it back. */
  private wish(seat: number, game: string): void {
    if ((this.phase !== "lobby" && this.phase !== "results") || !GAMES.some((g) => g.id === game)) return;
    if (this.wishes.get(seat) === game) this.wishes.delete(seat);
    else this.wishes.set(seat, game);
    const person = this.people[seat];
    if (person) this.hop(person);
    this.onChange();
  }

  /** The seats that want the game of the last match again. */
  get again(): number[] {
    return [...this.wishes].flatMap(([seat, game]) => (game === this.game.id ? [seat] : []));
  }

  start(): void {
    this.chooseLang(true);
    if (this.blocked(this.lang) || this.players.length === 0) return;
    if (this.socket.outdated) {
      this.startOnNewPage();
      return;
    }
    this.resumed = false;
    this.wishes.clear();
    const seats: Seat[] = this.players.map((p) => ({ id: p.seat, name: p.name, bot: false }));
    if (this.bots) {
      const wanted = Math.min(this.game.players.max, Math.max(this.game.fillTo, this.game.players.min));
      const names = pages.in(this.lang).botNames.filter((n) => !seats.some((s) => s.name === n));
      for (let id = 0; id < MAX_SEATS && seats.length < wanted; id++) {
        if (!seats.some((s) => s.id === id)) seats.push({ id, name: names[id] as string, bot: true });
      }
      seats.sort((a, b) => a.id - b.id);
    }
    this.seed = (this.seed * 48271 + 11) % 2147483647;
    this.remember();
    this.deal(this.game.teams ? splitTeams(createRng(this.seed), seats) : seats);
    for (const p of this.connected) {
      p.ready = false;
      p.input.release();
    }
    this.enter("how", this.howSeconds);
  }

  private deal(seats: readonly Seat[]): void {
    this.match = new Match(
      this.game,
      {
        seats,
        seed: this.seed,
        length: this.length,
        seen: seenIn(this.game.id),
        filter: this.filter,
        lang: this.lang,
        options: optionsOf(this.game),
      },
      this.skill,
    );
    this.result = null;
    this.events = [];
    this.ahead = 0;
  }

  /** The match has not begun, so it is simply dealt again. */
  private changeTeam(seat: number): void {
    if (this.phase !== "how" || !this.match || !this.game.teams) return;
    this.deal(
      this.match.setup.seats.map((s) =>
        s.id === seat && s.team !== undefined ? { ...s, team: otherSide(s.team) } : s,
      ),
    );
    this.timer = Math.max(this.timer, HOW_SECONDS);
  }

  /** The teams that the next match will have, or null. */
  teamList(lang: Lang, seat?: number): TeamList | null {
    const { teams, texts } = this.game;
    if (!teams || !this.match) return null;
    const names = texts.in(lang).teams;
    const players = this.match.setup.seats.map(({ id, name, team }) => ({ seat: id, name, team: team ?? 0 }));
    const mine = players.find((p) => p.seat === seat)?.team;
    return {
      teams: teams.map(({ id, color }) => ({ name: names?.[id] ?? "", color })),
      players,
      uneven: this.uneven,
      ...(mine === undefined ? {} : { mine }),
    };
  }

  /** The options that count in a match of the picked length, in words. */
  private optionRows(lang: Lang): OptionRow[] {
    const now = optionsOf(this.game);
    const texts = this.game.texts.in(lang).options ?? {};
    return (this.game.options ?? [])
      .filter((o) => this.length === "full" || !o.onlyFull)
      .map(({ id, values }) => ({
        id,
        name: texts[id]?.name ?? id,
        value: now[id] as string,
        values: values.map((v) => [v, texts[id]?.values[v] ?? v]),
      }));
  }

  /** The rules that differ from the usual ones, for everybody to read before the match. */
  get changedRules(): string[] {
    const usual = new Map(this.game.options?.map((o) => [o.id, o.usual]));
    return this.optionRows(this.lang)
      .filter((o) => o.value !== usual.get(o.id))
      .map((o) => `${o.name}: ${o.values.find(([v]) => v === o.value)?.[1]}`);
  }

  toLobby(): void {
    this.remember();
    this.match = null;
    this.result = null;
    this.menuOpen = false;
    this.phase = "lobby";
    this.chooseLang();
    this.enter("lobby");
  }

  private setRoom(room: Session["room"]): void {
    this.room = room;
    sessionStorage.setItem(ROOM_LANG, JSON.stringify(room));
  }

  /** The TV never changes during a match: its words are already in the picture. */
  private chooseLang(starting = false): void {
    const { host } = this;
    if (host?.lang && !this.room?.picked) this.setRoom({ lang: host.lang, picked: true });
    const lang = this.roomLang ?? this.lang;
    if (lang === this.lang || (this.phase !== "lobby" && this.phase !== "connecting" && !starting)) return;
    this.lang = lang;
    this.rename();
    this.onChange();
  }

  private rename(): void {
    for (const p of this.people) if (p) p.name = this.shownName(p);
  }

  /** Keeps what the match has shown, so the next one brings something new. Also after a match that was left. */
  private remember(): void {
    const { match } = this;
    const shown = match?.game.shown?.(match.state);
    if (!match || !shown?.length) return;
    const all = new Set(seenIn(match.game.id));
    for (const id of shown) {
      // Seen again means most recent again.
      all.delete(id);
      all.add(id);
    }
    localStorage.setItem(SEEN + match.game.id, JSON.stringify([...all].slice(-MAX_SEEN)));
  }

  private enter(phase: Phase, seconds = 0): void {
    this.phase = phase;
    this.timer = seconds;
    this.onChange();
    this.renew();
  }

  /**
   * After an update of the server, new phones load pages that an old TV page cannot talk to, and the files of
   * games that this page has not opened yet are gone. So load the new TV page, but never during a match and only
   * while the server answers. The room and its seats stay.
   */
  private renew(): void {
    if (this.phase !== "lobby" || !this.online || !(this.socket.outdated || this.incomplete)) return;
    const { bots, length, skill, muted, filter } = this;
    const evening: Evening = { game: this.game.id, bots, length, skill, muted, filter, start: this.startAfter };
    sessionStorage.setItem(EVENING, JSON.stringify(evening));
    location.reload();
  }

  private startOnNewPage(): void {
    this.startAfter = this.players.length;
    this.toLobby();
  }

  /**
   * The files of the picked game did not load. A new page has them, and starts the match by itself.
   * False when a new page has just tried that.
   */
  loadAgain(): boolean {
    if (this.resumed) return false;
    this.incomplete = true;
    this.startOnNewPage();
    return true;
  }

  private restoreEvening(): void {
    const saved = sessionStorage.getItem(EVENING);
    if (!saved) return;
    sessionStorage.removeItem(EVENING);
    const { game, start, ...settings } = JSON.parse(saved) as Evening;
    Object.assign(this, settings);
    const found = GAMES.find((g) => g.id === game);
    if (!found) return;
    this.game = found;
    if (start > 0) this.resume = { players: start, together: 0, left: GIVE_UP_SECONDS };
  }

  private resumeMatch(dt: number): void {
    const { resume } = this;
    if (!resume || this.phase !== "lobby") return;
    resume.left -= dt;
    resume.together = this.players.length >= resume.players ? resume.together + dt : 0;
    if (resume.together >= SETTLE_SECONDS) {
      this.resume = null;
      this.start();
      this.resumed = true;
    } else if (resume.left <= 0) this.resume = null;
  }

  private advance(dt: number): void {
    const match = this.match;
    if (!match) return;
    const now = Date.now();
    this.paused = this.players.length === 0;
    if (this.paused) return;
    for (const { id, bot } of match.setup.seats) {
      const person = this.people[id];
      const gone = !person || (!person.connected && now - person.since > BOT_AFTER);
      if (bot) continue;
      if (gone) match.botSeats.add(id);
      else match.botSeats.delete(id);
    }
    match.audience.clear();
    for (const { seat } of this.connected) if (!inMatch(match, seat)) match.audience.add(seat);
    // After a long stall, drop the lost time. Catching up would only stall again.
    this.ahead = Math.min(this.ahead + dt, STEP * this.catchUp);
    while (this.ahead >= STEP && !match.result) {
      this.ahead -= STEP;
      match.step(
        (seat) => (this.people[seat] as Person).input.take(),
        (event) => {
          this.events.push(event);
          for (const seat of event.buzz ?? [])
            this.toPhone(seat, { k: "z", ms: 15 + Math.round((event.power ?? 0.5) * 60) });
        },
      );
    }
    if (match.result) {
      this.result = match.result;
      for (const { seat, place } of match.result) {
        const person = this.people[seat];
        if (person) person.points += this.outcome?.stars ?? Math.max(0, match.result.length - place);
      }
      this.enter("results");
    }
  }

  /** Lets the audience move up. Never during a match, because a seat and its score belong to one person until the end. */
  private fillSeats(dt: number): void {
    this.fillClock += dt;
    if (this.fillClock < 1) return;
    this.fillClock = 0;
    if (this.phase !== "lobby" && this.phase !== "results") return;
    if (this.audience.length > 0 && this.players.length < MAX_SEATS) this.socket.send({ t: "fill" });
  }

  private chooseHost(): void {
    const first = this.players[0];
    if (!this.people[this.ownerSeat]) this.ownerSeat = first?.seat ?? -1;
    const here = (p: Person | null | undefined) => p && (p.connected || Date.now() - p.since < HOST_AFTER);
    const next = ([this.people[this.ownerSeat], this.host].find(here) ?? first)?.seat ?? -1;
    if (next === this.hostSeat) return;
    this.hostSeat = next;
    // The new host did not open it.
    this.menuOpen = false;
    this.chooseLang();
    this.onChange();
  }

  private receive(message: FromServer): void {
    switch (message.t) {
      case "room":
        this.code = message.code;
        sessionStorage.setItem(ROOM, JSON.stringify({ code: message.code, token: message.token }));
        // The server now says who is here. After a restart that is nobody at first.
        for (const person of this.connected) {
          person.connected = false;
          person.since = Date.now();
        }
        if (this.phase === "connecting") this.enter("lobby");
        else this.renew();
        return;
      case "seat":
        this.seat(message.seat, message.name, message.state);
        return;
      case "from": {
        const person = this.people[message.seat];
        const up = readUp(message.d);
        if (person && up) this.fromPhone(person, up);
        return;
      }
      case "error":
        // Too many rooms from this address. Try again shortly.
        setTimeout(() => location.reload(), 15_000);
        return;
    }
  }

  private shownName({ typed, seat }: Person): string {
    return this.filter && isRude(typed) ? colorName(seat, this.lang) : typed;
  }

  private fromPhone(person: Person, up: UpMessage): void {
    switch (up.k) {
      case "i":
        person.input.sample(up.v);
        return;
      case "a":
        person.input.action(up.a);
        return;
      case "m":
        this.command(person, up.m);
        return;
      case "p": {
        this.toPhone(person.seat, { k: "p", t: up.t });
        if (up.delay === undefined) return;
        const wasSlow = isSlow(person);
        person.delay = up.delay;
        if (isSlow(person) !== wasSlow) this.onChange();
        return;
      }
      case "r":
        void this.shortcut(person, up.sdp);
        return;
    }
  }

  /** Answers a phone that offers a direct connection. Only the pad and pings use it. */
  private async shortcut(person: Person, offer: string): Promise<void> {
    person.direct?.close();
    person.direct = null;
    const visit = person.since;
    const direct = await Direct.answer(
      offer,
      (sdp) => this.toPhone(person.seat, { k: "r", sdp }),
      (raw) => {
        const up = readUp(raw);
        if (up?.k === "i") person.input.sample(up.v);
        else if (up?.k === "p") person.direct?.send({ k: "p", t: up.t });
      },
    );
    if (this.people[person.seat] === person && person.connected && person.since === visit) person.direct = direct;
    else direct?.close();
  }

  private seat(seat: number, name: string, state: "on" | "off" | "gone"): void {
    this.people[seat]?.direct?.close();
    if (state === "gone") {
      this.people[seat] = null;
      this.wishes.delete(seat);
      if (seat === this.ownerSeat) this.ownerSeat = -1;
      // Everybody has left, so the next one to come may bring another language.
      if (this.room && this.people.every((p) => p === null)) this.setRoom({ ...this.room, picked: false });
      if (seat === this.hostSeat) {
        // Whoever sits here next is somebody else, and did not open the menu.
        this.hostSeat = -1;
        this.menuOpen = false;
      }
      // The last one has left on purpose, so nobody is coming back to this match.
      if (this.match && this.players.length === 0) {
        this.toLobby();
        return;
      }
    } else {
      const person = this.people[seat] ?? {
        seat,
        typed: name,
        name,
        lang: null,
        connected: false,
        since: 0,
        input: new InputBuffer(),
        ready: false,
        hopped: 0,
        points: 0,
        sent: "",
        delay: null,
        direct: null,
      };
      person.typed = name;
      person.name = this.shownName(person);
      person.connected = state === "on";
      person.since = Date.now();
      person.sent = "";
      person.delay = null;
      person.direct = null;
      person.input.release();
      this.people[seat] = person;
    }
    this.onChange();
  }

  private updatePhones(): void {
    this.beat++;
    for (const person of this.connected) {
      // A full audience is three times as many phones as players, and nothing on them is urgent.
      if (person.seat >= MAX_SEATS && this.beat % 4 !== 0) continue;
      const text = JSON.stringify({ k: "s", s: this.screenFor(person), lang: person.lang ?? this.lang });
      if (text === person.sent) continue;
      person.sent = text;
      this.toPhone(person.seat, JSON.parse(text) as DownMessage);
    }
  }

  private toPhone(seat: number, d: DownMessage): void {
    if (this.people[seat]?.connected) this.socket.send({ t: "to", seat, d });
  }

  private screenFor(person: Person): PhoneScreen {
    const host = person === this.host;
    const match = this.match;
    const lang = person.lang ?? this.lang;
    const text = pages.in(lang);
    const game = this.game.texts.in(lang);
    const during = (layout: Layout): PhoneScreen => ({
      on: "game",
      layout,
      host,
      ...(this.menuOpen ? { paused: this.host?.name ?? "" } : {}),
    });
    // With an audience, whoever does not play still votes and sees the result.
    if (
      match &&
      this.phase !== "lobby" &&
      !inMatch(match, person.seat) &&
      (!match.game.audience || this.phase === "how")
    ) {
      return during({
        kind: "wait",
        title: person.seat < MAX_SEATS ? text.youAreIn : text.youAreAudience,
        text: match.game.audience ? text.youVote : person.seat < MAX_SEATS ? text.fromNextMatch : text.whenSeatOpens,
      });
    }
    if (match && this.phase === "how") {
      const teams = this.teamList(lang, person.seat);
      return {
        on: "how",
        title: game.title,
        how: game.how,
        layout: this.game.controls(match.state, person.seat, lang),
        ready: person.ready,
        host,
        ...(teams ? { teams } : {}),
      };
    }
    if (match && (this.phase === "countdown" || this.phase === "playing")) {
      return during(this.game.controls(match.state, person.seat, lang));
    }
    if (this.phase === "results" && this.result) {
      const mine = this.result.find((r) => r.seat === person.seat);
      return {
        on: "results",
        host,
        game: this.game.id,
        title: game.title,
        // In a team the result of the team is what counts.
        place: mine?.team || this.outcome ? 0 : (mine?.place ?? 0),
        of: this.result.length,
        again: this.again,
        headline: mine?.team?.won
          ? text.yourTeamWins(game.teams?.[mine.team.id] ?? "")
          : mine?.place === 1 && !mine.team && !this.outcome
            ? text.youWin
            : this.headline(lang),
        ...(mine?.award ? { award: game.awards[mine.award] ?? "" } : {}),
      };
    }
    const blocked = this.blocked(lang);
    return {
      on: "lobby",
      pack: this.pack,
      ...(this.pack && person.seat < MAX_SEATS ? { avatar: this.avatarFor(person.seat) } : {}),
      host,
      hostName: this.host?.name ?? "",
      games: GAMES.map((game) => this.card(game, lang)),
      picked: this.game.id,
      bots: this.bots,
      length: this.length,
      skill: this.skill,
      muted: this.muted,
      ...(host && this.soundLocked && !this.muted ? { soundLocked: true } : {}),
      filter: this.filter,
      tvLang: this.chosenLang ?? this.lang,
      ...(host && this.game.options ? { options: this.optionRows(lang) } : {}),
      others: this.people
        .filter((p): p is Person => p !== null && p !== person)
        .map(({ seat, name }) => ({ seat, name })),
      wishes: [...this.wishes].map(([seat, game]) => ({ seat, game })),
      ...(blocked ? { blocked } : {}),
    };
  }

  private card(game: AnyGame, lang: Lang): GameCard {
    const { id, texts, color, kind, players, minutes } = game;
    const { title, tagline } = texts.in(lang);
    const rating = this.ratings.of(id);
    const blocked = this.blocked(lang, game);
    return {
      id,
      title,
      tagline,
      color,
      kind,
      minutes,
      players: `${players.min}–${players.max}`,
      ...(rating ? { rating } : {}),
      ...(this.played.has(id) ? { played: true } : {}),
      ...(blocked ? { blocked } : {}),
      ...(texts.languages.includes(lang) ? {} : { lang: "en" }),
    };
  }
}
