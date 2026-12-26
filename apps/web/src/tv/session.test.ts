import { type FromServer, MAX_MESSAGE_BYTES, type MenuCommand, type PhoneScreen, type ToServer } from "@gamerr/kit";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GAMES } from "./games.ts";
import { ESTIMATES } from "./ratings.ts";
import { Session } from "./session.ts";

/** Stands in for the server. */
class FakeSocket {
  static readonly OPEN = 1;
  static last: FakeSocket;
  readyState = 1;
  sent: ToServer[] = [];
  onopen: () => void = () => {};
  onmessage: (event: { data: string }) => void = () => {};
  constructor() {
    FakeSocket.last = this;
  }
  send(text: string): void {
    this.sent.push(JSON.parse(text) as ToServer);
  }
  close(): void {}
  receive(message: FromServer): void {
    this.onmessage({ data: JSON.stringify(message) });
  }
}

const memory = () => {
  const items = new Map<string, string>();
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => items.set(k, v),
    removeItem: (k: string) => items.delete(k),
  };
};

let session: Session;
const reload = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  const page = { addEventListener: () => {} };
  vi.stubGlobal("WebSocket", FakeSocket);
  reload.mockClear();
  vi.stubGlobal("location", { protocol: "http:", host: "tv", reload });
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", page);
  vi.stubGlobal("sessionStorage", memory());
  vi.stubGlobal("localStorage", memory());
  session = new Session();
  FakeSocket.last.receive({ t: "room", code: "BCDF", token: "t" });
  seat(0, "Ana");
  session.tick(0.1);
  seat(1, "Ivo");
  session.tick(0.1);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const NAMES = ["Ana", "Ivo"];
const seat = (id: number, name = NAMES[id] as string, state: "on" | "off" | "gone" = "on") =>
  FakeSocket.last.receive({ t: "seat", seat: id, name, state });
const tap = (id: number, m: MenuCommand) => FakeSocket.last.receive({ t: "from", seat: id, d: { k: "m", m } });
const away = (ms: number) => {
  vi.advanceTimersByTime(ms);
  session.tick(0.1);
};
/** What a phone shows now. */
const phone = (id: number): PhoneScreen | undefined => {
  session.tick(0.1);
  const all = FakeSocket.last.sent.filter((m) => m.t === "to" && m.seat === id && m.d.k === "s");
  const last = all.at(-1);
  return last?.t === "to" && last.d.k === "s" ? last.d.s : undefined;
};
const play = () => {
  tap(0, { do: "start" });
  tap(0, { do: "ready" });
  tap(1, { do: "ready" });
  session.tick(0.1);
  for (let i = 0; i < 40; i++) session.tick(0.1);
  expect(session.phase).toBe("playing");
};

it("holds the match while the host has the menu open", () => {
  play();
  tap(0, { do: "pause", on: true });
  const before = JSON.stringify(session.match?.state);
  for (let i = 0; i < 20; i++) session.tick(0.1);
  expect(JSON.stringify(session.match?.state)).toBe(before);
  expect(phone(0)).toMatchObject({ on: "game", host: true, paused: "Ana" });
  expect(phone(1)).toMatchObject({ on: "game", host: false, paused: "Ana" });
  tap(0, { do: "pause", on: false });
  for (let i = 0; i < 5; i++) session.tick(0.1);
  expect(JSON.stringify(session.match?.state)).not.toBe(before);
  expect(phone(1)).not.toHaveProperty("paused");
});

it("lets only the host pause or change the game", () => {
  play();
  tap(1, { do: "pause", on: true });
  tap(1, { do: "lobby" });
  expect(session.menuOpen).toBe(false);
  expect(session.phase).toBe("playing");
});

it("goes from a running match to the list of games", () => {
  play();
  tap(0, { do: "pause", on: true });
  tap(0, { do: "lobby" });
  expect(session.phase).toBe("lobby");
  expect(session.menuOpen).toBe(false);
  expect(phone(0)).toMatchObject({ on: "lobby", host: true });
});

it("plays on with a new host when the host leaves, and ends when the last one leaves", () => {
  play();
  tap(0, { do: "pause", on: true });
  seat(0, "Ana", "gone");
  session.tick(0.1);
  expect(session.phase).toBe("playing");
  expect(session.menuOpen).toBe(false);
  expect(session.host?.name).toBe("Ivo");
  seat(1, "Ivo", "gone");
  expect(session.phase).toBe("lobby");
});

it("gives the role back to the first host after a long absence", () => {
  seat(0, "Ana", "off");
  away(5000);
  expect(session.host?.name).toBe("Ana");
  away(6000);
  expect(session.host?.name).toBe("Ivo");
  seat(0);
  session.tick(0.1);
  expect(session.host?.name).toBe("Ana");
});

it("does not stay paused when the host with the menu vanishes", () => {
  play();
  tap(0, { do: "pause", on: true });
  seat(0, "Ana", "off");
  away(11_000);
  expect(session.menuOpen).toBe(false);
  expect(session.host?.name).toBe("Ivo");
});

it("gives everyone the stars of a co-operative match, and no places", () => {
  const { texts } = session.game;
  session.game = {
    ...session.game,
    texts: { ...texts, in: (lang) => ({ ...texts.in(lang), outcomes: { out: "Everybody got out" } }) },
    outcome: () => ({ won: true, stars: 2, id: "out" }),
  };
  session.length = "quick";
  play();
  for (let i = 0; i < 20_000 && session.phase === "playing"; i++) session.tick(0.08);
  expect(session.phase).toBe("results");
  expect(session.people.slice(0, 2).map((p) => p?.points)).toEqual([2, 2]);
  expect(phone(0)).toMatchObject({ on: "results", place: 0, headline: "Everybody got out" });
});

it("speaks to every phone in its own language", () => {
  tap(0, { do: "lang", lang: "en", from: "now" });
  tap(1, { do: "lang", lang: "hr", from: "now" });
  const { id, texts } = session.game;
  const title = (seat: number) => {
    const screen = phone(seat);
    return screen?.on === "lobby" ? screen.games.find((g) => g.id === id)?.title : undefined;
  };
  expect([title(0), title(1)]).toEqual([texts.in("en").title, texts.in("hr").title]);
  play();
  expect(session.match?.setup.lang).toBe("en");
});

it("shows the TV in the language of the host, until the host picks another", () => {
  tap(1, { do: "lang", lang: "hr", from: "now" });
  expect(session.lang).toBe("en");
  tap(0, { do: "lang", lang: "hr", from: "now" });
  expect(session.lang).toBe("hr");
  tap(1, { do: "tv-lang", lang: "en" });
  expect(session.lang).toBe("hr");
  tap(0, { do: "tv-lang", lang: "en" });
  tap(0, { do: "lang", lang: "hr", from: "now" });
  expect(session.lang).toBe("en");
  expect(new Session().lang).toBe("en");
});

/** The language in which a phone gets its screens. */
const heard = (id: number) => {
  session.tick(0.1);
  const last = FakeSocket.last.sent.filter((m) => m.t === "to" && m.seat === id && m.d.k === "s").at(-1);
  return last?.t === "to" && last.d.k === "s" ? last.d.lang : undefined;
};

it("gives a phone that joins the language of the room, until its player picks one", () => {
  tap(0, { do: "lang", lang: "hr", from: "before" });
  expect([session.lang, session.roomLang, heard(0), heard(1)]).toEqual(["hr", "hr", "hr", "hr"]);
  tap(1, { do: "lang", lang: "en", from: "now" });
  expect([session.lang, heard(0), heard(1)]).toEqual(["hr", "hr", "en"]);
});

it("starts in English, whatever the browsers speak", () => {
  vi.stubGlobal("navigator", { ...navigator, languages: ["hr-HR"] });
  session = new Session();
  expect([session.lang, session.roomLang]).toEqual(["en", null]);
});

it("keeps the language of the room when the host changes or the TV page loads again", () => {
  tap(0, { do: "lang", lang: "hr", from: "now" });
  tap(1, { do: "lang", lang: "en", from: "before" });
  seat(0, "Ana", "gone");
  session.tick(0.1);
  expect([session.host?.name, session.lang]).toEqual(["Ivo", "hr"]);
  session = new Session();
  FakeSocket.last.receive({ t: "room", code: "BCDF", token: "t" });
  seat(1);
  session.tick(0.1);
  tap(1, { do: "lang", lang: "en", from: "before" });
  expect(session.lang).toBe("hr");
  tap(1, { do: "lang", lang: "en", from: "now" });
  expect(session.lang).toBe("en");
});

it("lets the first player of an empty room bring another language, but only one they picked", () => {
  tap(0, { do: "lang", lang: "hr", from: "now" });
  seat(0, "Ana", "gone");
  seat(1, "Ivo", "gone");
  seat(0, "Eva");
  session.tick(0.1);
  expect(session.lang).toBe("hr");
  tap(0, { do: "lang", lang: "en", from: "before" });
  expect(session.lang).toBe("en");
});

it("lets every phone rate a game once, and moves the estimate towards the votes", () => {
  const card = () => {
    const screen = phone(0);
    return screen?.on === "lobby" ? screen.games.find((g) => g.id === "bowling")?.rating : undefined;
  };
  const rate = (id: number, value: number) => tap(id, { do: "rate", game: "bowling", value, phone: `p1234567${id}` });
  const estimate = card()?.score as number;
  expect(card()).toMatchObject({ votes: 0 });
  rate(0, 1);
  rate(0, 5);
  // Not only the host.
  rate(1, 5);
  expect(card()).toMatchObject({ votes: 2, score: Math.round((estimate * 3 + 200) / 5) });
  // The TV keeps them, and refuses games that it does not have.
  tap(0, { do: "rate", game: "chess", value: 5, phone: "p12345678" });
  expect(new Session().ratings.of("bowling")?.votes).toBe(2);
  expect(session.ratings.of("chess")).toBeUndefined();
});

it("has estimates only for games that exist, and a lobby screen that fits into one message", () => {
  const ids = GAMES.map((g) => g.id);
  expect(Object.keys(ESTIMATES).filter((id) => !ids.includes(id))).toEqual([]);
  expect(new TextEncoder().encode(JSON.stringify(phone(0))).length).toBeLessThan(MAX_MESSAGE_BYTES * 0.8);
});

it("loads the new page after an update of the server, but never during a match", () => {
  const connect = (version: string) => {
    FakeSocket.last.onopen();
    FakeSocket.last.receive({ t: "version", version });
    FakeSocket.last.receive({ t: "room", code: "BCDF", token: "t" });
    seat(0);
    seat(1);
  };
  connect("old");
  connect("old");
  expect(reload).not.toHaveBeenCalled();
  play();
  connect("new");
  expect(reload).not.toHaveBeenCalled();
  tap(0, { do: "lobby" });
  expect(reload).toHaveBeenCalledTimes(1);
  // A TV that waits in the lobby does it at once.
  connect("newer");
  expect(reload).toHaveBeenCalledTimes(2);
});

/** The page loads again: a new session with the same storage. */
const nextPage = () => {
  session = new Session();
  FakeSocket.last.onopen();
  FakeSocket.last.receive({ t: "room", code: "BCDF", token: "t" });
  seat(0);
  seat(1);
};
const wait = (seconds: number) => {
  for (let i = 0; i < seconds * 10; i++) session.tick(0.1);
};

it("starts the picked game on the new page when an update came during a match", () => {
  FakeSocket.last.onopen();
  FakeSocket.last.receive({ t: "version", version: "old" });
  tap(0, { do: "length", length: "quick" });
  play();
  FakeSocket.last.receive({ t: "version", version: "new" });
  expect(reload).not.toHaveBeenCalled();
  session.phase = "results";
  tap(0, { do: "pick", game: "mind-dial" });
  tap(0, { do: "start" });
  expect(reload).toHaveBeenCalledTimes(1);
  nextPage();
  expect(session.game.id).toBe("mind-dial");
  expect(session.length).toBe("quick");
  // The phones load their new page as well.
  wait(1);
  seat(1, "Ivo", "off");
  wait(3);
  expect(session.phase).toBe("lobby");
  seat(1);
  wait(2.2);
  expect(session.phase).toBe("how");
  expect(session.match?.game.id).toBe("mind-dial");
});

it("loads the page again when the files of a game are missing, but only once", () => {
  FakeSocket.last.onopen();
  tap(0, { do: "start" });
  expect(session.loadAgain()).toBe(true);
  expect(reload).toHaveBeenCalledTimes(1);
  nextPage();
  wait(2.2);
  expect(session.phase).toBe("how");
  expect(session.loadAgain()).toBe(false);
});

it("waits for the server before it loads the page again", () => {
  tap(0, { do: "start" });
  session.online = false;
  expect(session.loadAgain()).toBe(true);
  expect(reload).not.toHaveBeenCalled();
  FakeSocket.last.onopen();
  FakeSocket.last.receive({ t: "room", code: "BCDF", token: "t" });
  expect(reload).toHaveBeenCalledTimes(1);
});

it("does not start by itself once the host does something else, or when somebody stays away", () => {
  FakeSocket.last.onopen();
  tap(0, { do: "start" });
  session.loadAgain();
  const kept = sessionStorage.getItem("gamerr:evening") as string;
  nextPage();
  session.tick(0.1);
  tap(0, { do: "pick", game: "mind-dial" });
  wait(5);
  expect(session.phase).toBe("lobby");
  sessionStorage.setItem("gamerr:evening", kept);
  nextPage();
  seat(1, "Ivo", "off");
  wait(21);
  seat(1);
  wait(5);
  expect(session.phase).toBe("lobby");
});

it("keeps the language of the TV during a match", () => {
  play();
  tap(0, { do: "lang", lang: "hr", from: "now" });
  expect(session.lang).toBe("en");
  tap(0, { do: "lobby" });
  expect(session.lang).toBe("hr");
});

/** The audience hears from the TV less often. */
const watcher = (id: number) => {
  for (let i = 0; i < 4; i++) session.tick(0.1);
  return phone(id);
};

it("lets the audience watch, and vote in a game that wants it", () => {
  seat(8, "Eva");
  expect(session.players.map((p) => p.seat)).toEqual([0, 1]);
  expect(watcher(8)).toMatchObject({ on: "lobby", host: false });
  play();
  expect(session.match?.setup.seats.some((s) => s.id === 8)).toBe(false);
  expect(watcher(8)).toMatchObject({ on: "game", layout: { kind: "wait", title: "You are in the audience" } });
  tap(0, { do: "lobby" });

  const heard: unknown[] = [];
  const { step, controls } = session.game;
  session.game = {
    ...session.game,
    audience: true,
    step: (state, inputs, emit) => {
      for (const i of [5, 8]) if (inputs[i]?.actions.length) heard.push([i, inputs[i]?.actions]);
      step(state, inputs, emit);
    },
    controls: (state, id, lang) =>
      session.match?.setup.seats.some((s) => s.id === id)
        ? controls(state, id, lang)
        : { kind: "choices", id: "v", options: ["a", "b"] },
  };
  play();
  // Somebody who arrives during the match takes part as well.
  seat(5, "Late");
  for (const id of [5, 8]) {
    expect(watcher(id)).toMatchObject({ on: "game", layout: { kind: "choices" } });
    FakeSocket.last.receive({ t: "from", seat: id, d: { k: "a", a: { type: "choice", id: "v", value: 1 } } });
  }
  session.tick(0.1);
  expect(heard).toEqual([5, 8].map((id) => [id, [{ type: "choice", id: "v", value: 1 }]]));
});

it("never makes somebody in the audience the host, and stops when no player is left", () => {
  seat(8, "Eva");
  play();
  seat(0, "Ana", "gone");
  seat(1, "Ivo", "gone");
  session.tick(0.1);
  expect(session.phase).toBe("lobby");
  expect(session.host).toBeNull();
});

it("gives the menu to another player when the host leaves", () => {
  seat(8, "Eva");
  play();
  tap(0, { do: "pause", on: true });
  expect(session.menuOpen).toBe(true);
  seat(0, "Ana", "gone");
  expect(session.menuOpen).toBe(false);
  session.tick(0.1);
  expect(session.host?.name).toBe("Ivo");
});

it("lets the audience move up between matches only", () => {
  const asked = () => FakeSocket.last.sent.filter((m) => (m as { t: string }).t === "fill").length;
  seat(8, "Eva");
  play();
  for (let i = 0; i < 30; i++) session.tick(0.1);
  expect(asked()).toBe(0);
  tap(0, { do: "lobby" });
  for (let i = 0; i < 12; i++) session.tick(0.1);
  expect(asked()).toBe(1);
});

it("splits a team game before the match, and lets only the host move players", () => {
  const { texts } = session.game;
  session.game = {
    ...session.game,
    players: { min: 4, max: 8 },
    fillTo: 4,
    teams: [
      { id: "a", color: "#ff0000" },
      { id: "b", color: "#0000ff" },
    ],
    texts: { ...texts, in: (lang) => ({ ...texts.in(lang), teams: { a: "Owls", b: "Foxes" } }) },
  };
  tap(0, { do: "start" });
  const teams = () => session.match?.setup.seats.map((s) => s.team) ?? [];
  const before = teams();
  expect(before.filter((t) => t === 0)).toHaveLength(2);
  expect(before[0], "the two people play against each other").not.toBe(before[1]);
  tap(1, { do: "team", seat: 0 });
  expect(teams()).toEqual(before);

  tap(0, { do: "team", seat: 0 });
  expect(teams()[0]).toBe(before[1]);
  expect(phone(0)).toMatchObject({ on: "how", teams: { mine: before[1], uneven: true } });
  // One player alone in a team would have nobody to talk to, so the match waits.
  tap(0, { do: "ready" });
  tap(1, { do: "ready" });
  for (let i = 0; i < 300; i++) session.tick(0.1);
  expect(session.phase).toBe("how");
  tap(0, { do: "team", seat: before.lastIndexOf(before[1]) });
  session.tick(0.1);
  expect(session.phase).toBe("countdown");
  const now = teams();
  tap(0, { do: "team", seat: 0 });
  expect(teams(), "never during a match").toEqual(now);
});

it("tells the host what the others want to play, and who wants a rematch", () => {
  tap(1, { do: "wish", game: "bowling" });
  expect(phone(0)).toMatchObject({ on: "lobby", wishes: [{ seat: 1, game: "bowling" }] });
  expect(session.game.id, "only the host picks").not.toBe("bowling");
  tap(1, { do: "wish", game: "chess" });
  expect(session.wishes.get(1)).toBe("bowling");
  tap(1, { do: "wish", game: "bowling" });
  expect(session.wishes.size, "the same wish again takes it back").toBe(0);

  tap(1, { do: "wish", game: "bowling" });
  session.length = "quick";
  play();
  expect(session.wishes.size).toBe(0);
  tap(1, { do: "wish", game: "bowling" });
  expect(session.wishes.size, "not during a match").toBe(0);
  for (let i = 0; i < 20_000 && session.phase === "playing"; i++) session.tick(0.08);
  tap(1, { do: "wish", game: session.game.id });
  expect(phone(0)).toMatchObject({ on: "results", again: [1] });
  seat(1, "Ivo", "gone");
  expect(phone(0)).toMatchObject({ on: "results", again: [] });
});

it("says in the list what is played and what cannot start", () => {
  const card = (id: string) => {
    const screen = phone(0);
    return screen?.on === "lobby" ? screen.games.find((g) => g.id === id) : undefined;
  };
  expect(card("three-turns")?.blocked).toBe("Needs 4 people with a phone");
  const { id } = session.game;
  expect(card(id)).not.toHaveProperty("blocked");
  expect(card(id)).not.toHaveProperty("played");
  play();
  tap(0, { do: "lobby" });
  expect(card(id)).toMatchObject({ played: true });
});

it("gives a new game more time to be read than a rematch", () => {
  tap(0, { do: "start" });
  const first = session.timer;
  tap(0, { do: "lobby" });
  play();
  tap(0, { do: "lobby" });
  tap(0, { do: "start" });
  expect(session.timer).toBeLessThan(first);
});

it("does not fill a game with bots that needs people", () => {
  session.game = { ...session.game, people: 3 };
  tap(0, { do: "start" });
  expect(session.phase).toBe("lobby");
  expect(session.blocked("en")).toBe("Needs 3 people with a phone");
  session.game = { ...session.game, people: 2 };
  tap(0, { do: "start" });
  expect(session.phase).toBe("how");
});

it("lets the host change the rules of a game, and keeps them for that game", () => {
  const lobby = (id: number) => {
    session.tick(0.1);
    return phone(id) as Extract<PhoneScreen, { on: "lobby" }>;
  };
  expect(lobby(0).options).toBeUndefined();
  tap(0, { do: "pick", game: "trap-builders" });
  expect(lobby(0).options?.map((o) => [o.id, o.value])).toContainEqual(["gravity", "usual"]);
  expect(lobby(1).options).toBeUndefined();
  expect(session.changedRules).toEqual([]);

  tap(1, { do: "option", id: "gravity", value: "heavy" });
  tap(0, { do: "option", id: "gravity", value: "moon" });
  tap(0, { do: "option", id: "target", value: "nonsense" });
  expect(session.changedRules).toEqual(["Gravity: Moon"]);
  // The target means nothing in a quick match.
  tap(0, { do: "length", length: "quick" });
  expect(lobby(0).options?.some((o) => o.id === "target")).toBe(false);

  tap(0, { do: "pick", game: "bowling" });
  tap(0, { do: "pick", game: "trap-builders" });
  play();
  expect(session.match?.setup.options).toMatchObject({ gravity: "moon", target: "24" });
});

it("lets people jump in the lobby, and tells the phone when that was on the beat", () => {
  const hops: number[] = [];
  let good = false;
  session.onHop = (id) => {
    hops.push(id);
    return good;
  };
  const buzzes = () => FakeSocket.last.sent.filter((m) => m.t === "to" && m.seat === 1 && m.d.k === "z").length;
  tap(1, { do: "hop" });
  // Too soon after the last one.
  tap(1, { do: "hop" });
  expect(hops).toEqual([1]);
  expect(buzzes()).toBe(0);
  good = true;
  away(200);
  tap(1, { do: "hop" });
  expect(hops).toEqual([1, 1]);
  expect(buzzes()).toBe(1);
  play();
  hops.length = 0;
  away(200);
  tap(1, { do: "hop" });
  expect(hops).toEqual([]);
});

it("keeps avatar choices on their own seats and lets only the host switch the pack", () => {
  expect(phone(1)).toMatchObject({ pack: true, avatar: "jevin" });
  tap(1, { do: "avatar", id: "pinki" });
  tap(1, { do: "avatar", id: "../unknown" });
  tap(1, { do: "pack", on: false });
  expect(phone(0)).toMatchObject({ pack: true, avatar: "oren" });
  expect(phone(1)).toMatchObject({ pack: true, avatar: "pinki" });
  seat(1, "Ivo", "off");
  seat(1, "Ivo");
  expect(phone(1)).toMatchObject({ avatar: "pinki" });
  tap(0, { do: "pack", on: false });
  expect(session.avatarFor(1)).toBe("original");
  expect(phone(1)).not.toHaveProperty("avatar");
  tap(0, { do: "pack", on: true });
  expect(session.avatarFor(1)).toBe("pinki");
  seat(1, "Ivo", "gone");
  seat(1, "Ana");
  expect(session.avatarFor(1)).toBe("jevin");
  tap(1, { do: "avatar", id: "original" });
  expect(session.avatarFor(1)).toBe("original");
});

it("gives spare seats different models while preserving explicit choices across a game", () => {
  tap(0, { do: "pick", game: "sketch-off" });
  tap(1, { do: "avatar", id: "pinki" });
  tap(0, { do: "avatar", id: "wenda" });
  const cast = Array.from({ length: 8 }, (_, i) => session.avatarFor(i));
  expect(new Set(cast).size).toBe(8);
  play();
  expect(session.avatarFor(1)).toBe("pinki");
  tap(1, { do: "avatar", id: "simon" });
  expect(session.avatarFor(1)).toBe("pinki");
  expect(session.avatarFor(0)).toBe("wenda");
});

it("tells the host when the TV still needs a local gesture", () => {
  expect(phone(0)).toMatchObject({ muted: false, soundLocked: true });
  expect(phone(1)).not.toHaveProperty("soundLocked");
  tap(0, { do: "mute", on: true });
  expect(phone(0)).not.toHaveProperty("soundLocked");
  tap(0, { do: "mute", on: false });
  session.soundLocked = false;
  expect(phone(0)).not.toHaveProperty("soundLocked");
});
