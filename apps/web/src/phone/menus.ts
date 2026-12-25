import {
  colorName,
  GAME_KINDS,
  type GameCard,
  type GameKind,
  LANGS,
  LANGUAGES,
  type Lang,
  MAX_SEATS,
  type MenuCommand,
  type OptionRow,
  type PhoneScreen,
  type TeamList,
} from "@gamerr/kit";
import { badge, h } from "../shared/dom.ts";
import { howTo } from "../shared/how.ts";
import { padPicture } from "../shared/pad.ts";
import party from "../shared/party.json";
import { phoneLang, text } from "./language.ts";
import { fillScreen } from "./screen.ts";

/** The host has the settings open instead of the list of games. */
let settingsOpen = false;
/** The chosen game shows what its rating is made of. */
let partsOpen = false;
type Order = "best" | "worst" | "name";
let order: Order = "best";
/** Only games of this kind are listed. */
let kind: GameKind | "all" = "all";
/** The game on top of the list, whatever the order: the one that was picked when the list opened. */
let first = "";
/** The games as they are listed. It stays when a vote changes a score, so that no card jumps away. */
let listed: string[] = [];
/** When the present kind of screen appeared. */
let since = 0;
const SETTLE_MS = 700;

type Screen = Exclude<PhoneScreen, { on: "game" }>;
type Lobby = Extract<Screen, { on: "lobby" }>;

type Send = (m: MenuCommand) => void;

let covered = "";

/** What lies over the controls during a match: a menu for the host, and a note for the others while it is open. */
export function matchMenu(
  cover: HTMLElement,
  screen: PhoneScreen | null,
  send: Send = () => {},
  leave = () => {},
): void {
  const game = screen?.on === "game" ? screen : null;
  const now = game ? `${phoneLang()} ${game.host} ${game.paused}` : "";
  // Rebuilding under a finger would lose the tap.
  if (now === covered) return;
  covered = now;
  document.body.classList.toggle("hosting", game?.host === true);
  cover.classList.toggle("open", game?.paused !== undefined);
  if (game?.paused === undefined) {
    cover.replaceChildren(
      ...(game?.host
        ? [h("button", { class: "open-menu", click: () => send({ do: "pause", on: true }) }, text().menu)]
        : []),
    );
    return;
  }
  cover.replaceChildren(
    h("h1", {}, text().paused),
    game.host
      ? h(
          "div",
          { class: "stack" },
          h("button", { class: "big", click: () => send({ do: "pause", on: false }) }, text().keepPlaying),
          h("button", { class: "big", click: () => send({ do: "lobby" }) }, text().otherGame),
          h("button", { class: "small", click: leave }, text().leave),
        )
      : h("p", {}, text().hasMenuOpen(game.paused)),
  );
}

/** Every phone screen outside a match. */
export function menu(
  app: HTMLElement,
  screen: Screen,
  seat: number,
  send: Send,
  leave: () => void,
  setLang: (lang: Lang) => void,
): void {
  if (!app.classList.contains(`on-${screen.on}`)) {
    since = performance.now();
    listed = [];
    if (screen.on === "lobby") first = screen.picked;
  }
  // The settings start at their top, wherever the list of games stood.
  const scroll = [".games:not(.settings)", ".settings", ".kinds"].map((list) => {
    const { scrollTop = 0, scrollLeft = 0 } = app.querySelector(list) ?? {};
    return { list, scrollTop, scrollLeft };
  });
  app.className = `app menu on-${screen.on}`;
  switch (screen.on) {
    case "lobby":
      app.replaceChildren(
        lobby(screen, seat, send, leave, setLang, () => menu(app, screen, seat, send, leave, setLang)),
      );
      for (const { list, scrollLeft, scrollTop } of scroll) app.querySelector(list)?.scrollTo(scrollLeft, scrollTop);
      return;
    case "how":
      settingsOpen = false;
      app.replaceChildren(
        h(
          "div",
          { class: "wait" },
          h("h1", {}, screen.title),
          howTo(screen.how, text().howTo),
          screen.layout.kind === "pad" && h("div", { class: "picture" }, padPicture(screen.layout, text().stick)),
        ),
        ...(screen.teams ? [teams(screen.teams, screen.host, send)] : []),
        h(
          "div",
          { class: "stack" },
          h(
            "button",
            {
              class: "big",
              disabled: screen.ready || screen.teams?.uneven,
              click: () => {
                fillScreen();
                send({ do: "ready" });
              },
            },
            screen.teams?.uneven ? text().twoEach : screen.ready ? text().waitingForOthers : text().ready,
          ),
          screen.host && h("button", { class: "small", click: () => send({ do: "lobby" }) }, text().otherGame),
        ),
      );
      return;
    case "results": {
      // Thumbs still hammer on the buttons of the match when it ends.
      const calm = (act: () => void) => () => performance.now() - since > SETTLE_MS && act();
      app.replaceChildren(
        h(
          "div",
          { class: "wait" },
          screen.place > 0 && h("p", { class: "place" }, text().place(screen.place)),
          h("h1", {}, screen.headline),
          screen.award && h("p", {}, screen.award),
        ),
        rateRow(screen.game, screen.title, send, calm),
        screen.host
          ? h(
              "div",
              { class: "stack" },
              screen.again.length > 0 && h("p", { class: "again" }, text().wantAgain, ...badges(screen.again)),
              h("button", { class: "big", click: calm(() => send({ do: "start" })) }, text().rematch),
              h("button", { class: "small", click: calm(() => send({ do: "lobby" })) }, text().otherGame),
              h("button", { class: "small", click: calm(leave) }, text().leave),
            )
          : h(
              "div",
              { class: "stack" },
              h(
                "button",
                {
                  class: `big${screen.again.includes(seat) ? " on" : ""}`,
                  "aria-pressed": String(screen.again.includes(seat)),
                  click: calm(() => send({ do: "wish", game: screen.game })),
                },
                `${screen.again.includes(seat) ? "✓ " : ""}${text().rematch}`,
              ),
              h("p", { class: "foot" }, text().hostStartsNext),
            ),
      );
      return;
    }
  }
}

/** Both teams. The host moves a player with a tap on the name. */
function teams({ teams, players, mine }: TeamList, host: boolean, send: Send): HTMLElement {
  return h(
    "div",
    { class: "sides" },
    mine !== undefined && h("p", {}, `${text().yourTeam} `, h("strong", {}, teams[mine]?.name)),
    ...teams.map(({ name, color }, side) =>
      h(
        "div",
        { class: "team-side", "--t": color },
        h("h2", {}, name),
        ...players
          .filter((p) => p.team === side)
          .map((p) =>
            h(
              "button",
              { class: "member", disabled: !host, click: () => send({ do: "team", seat: p.seat }) },
              badge(p.seat) as unknown as Node,
              h("span", {}, p.name),
            ),
          ),
      ),
    ),
    host && h("p", {}, text().moveByTap),
  );
}

const badges = (seats: number[]) => seats.map((seat) => badge(seat) as unknown as Node);

function pick<T extends string>(
  label: string,
  now: T,
  options: [T, string][],
  choose: (value: T) => void,
): HTMLElement {
  return h(
    "div",
    { class: "pick", role: "group", "aria-label": label || text().language },
    label && h("span", {}, label),
    ...options.map(([value, text]) =>
      h(
        "button",
        {
          type: "button",
          class: value === now ? "on" : "",
          "aria-pressed": String(value === now),
          click: () => choose(value),
        },
        text,
      ),
    ),
  );
}

/** A choice of language. Every language is written in itself. */
export const languages = (label: string, now: Lang, choose: (lang: Lang) => void) =>
  pick(
    label,
    now,
    LANGS.map((lang) => [lang, LANGUAGES[lang]]),
    choose,
  );

/** The host picks a game here, and everybody else says what they would like to play. */
function lobby(
  s: Lobby,
  seat: number,
  send: Send,
  leave: () => void,
  setLang: (lang: Lang) => void,
  redraw: () => void,
): HTMLElement {
  const picked = s.games.find((g) => g.id === s.picked)?.title ?? "";
  const settings = () => {
    settingsOpen = !settingsOpen;
    redraw();
  };
  const own = seat < MAX_SEATS ? text().youAre(colorName(seat, phoneLang())) : text().youAreAudience;
  return h(
    "div",
    { class: "lobby" },
    h(
      "header",
      { class: "me" },
      seat < MAX_SEATS && !settingsOpen
        ? h(
            "button",
            // At the first touch, or the jump would miss the beat.
            { class: "hop", pointerdown: () => send({ do: "hop" }) },
            badge(seat) as unknown as Node,
            text().jump,
          )
        : (badge(seat) as unknown as Node),
      h("span", {}, settingsOpen ? text().settings : s.host ? text().pickGame : own),
      h("button", { class: "small", click: settings }, settingsOpen ? text().done : text().settings),
    ),
    s.avatar &&
      !settingsOpen &&
      h(
        "label",
        { class: "avatar-choice" },
        text().avatar,
        h(
          "select",
          { change: (event) => send({ do: "avatar", id: (event.currentTarget as HTMLSelectElement).value }) },
          ...[...party.characters, { id: "original", name: text().originalShape }].map(({ id, name }) =>
            h("option", { value: id, selected: s.avatar === id }, name),
          ),
        ),
      ),
    ...(settingsOpen
      ? [
          h(
            "div",
            { class: "games settings" },
            s.host &&
              pick(
                "Sprunki",
                s.pack ? "on" : "off",
                [
                  ["on", "✓"],
                  ["off", "✕"],
                ],
                (value) => send({ do: "pack", on: value === "on" }),
              ),
            ...(s.host ? hostSettings(s, send) : []),
            languages(text().phoneLanguage, phoneLang(), setLang),
            ...(s.host ? hostOnly(s, send) : []),
            h("button", { class: "small", click: leave }, text().leave),
          ),
        ]
      : gameList(s, seat, send, settings, redraw)),
    s.host
      ? h(
          "button",
          { class: "big", disabled: s.blocked !== undefined, click: () => send({ do: "start" }) },
          s.blocked ?? text().start,
          !s.blocked && h("small", {}, picked),
        )
      : h("p", { class: "foot" }, seat < MAX_SEATS ? text().next(picked, s.hostName) : text().whenSeatOpens),
  );
}

function hostSettings(s: Lobby, send: Send): HTMLElement[] {
  return [
    ...((s.options ?? []).length > 0 ? [rules(s, s.options ?? [], send)] : []),
    pick(
      text().match,
      s.length,
      [
        ["quick", text().oneRound],
        ["full", text().full],
      ],
      (length) => send({ do: "length", length }),
    ),
    pick(
      text().bots,
      s.bots ? s.skill : "off",
      [
        ["off", text().botSkill.off],
        ["easy", text().botSkill.easy],
        ["normal", text().botSkill.normal],
        ["hard", text().botSkill.hard],
      ],
      (value) => {
        send({ do: "bots", on: value !== "off" });
        if (value !== "off") send({ do: "skill", skill: value });
      },
    ),
    pick(
      text().sound,
      s.muted ? "off" : "on",
      [
        ["on", text().on],
        ["off", text().off],
      ],
      (value) => send({ do: "mute", on: value === "off" }),
    ),
    pick(
      text().rudeWords,
      s.filter ? "no" : "yes",
      [
        ["no", text().block],
        ["yes", text().allow],
      ],
      (value) => send({ do: "filter", on: value === "no" }),
    ),
  ];
}

function hostOnly(s: Lobby, send: Send): HTMLElement[] {
  const people = h(
    "details",
    { class: "people" },
    h("summary", {}, text().removePlayer),
    ...s.others.map((o) =>
      h(
        "button",
        { class: "person", click: () => send({ do: "kick", seat: o.seat }) },
        badge(o.seat) as unknown as Node,
        o.name,
        h("em", {}, text().remove),
      ),
    ),
  );
  return [
    languages(text().tvLanguage, s.tvLang, (lang) => send({ do: "tv-lang", lang })),
    ...(s.others.length > 0 ? [people] : []),
  ];
}

/** Finding one game among many: what the others want, one kind of game, or a surprise. */
function gameList(s: Lobby, seat: number, send: Send, settings: () => void, redraw: () => void): HTMLElement[] {
  const choose = (game: string) => send({ do: s.host ? "pick" : "wish", game });
  const again = () => {
    listed = [];
    redraw();
    document.querySelector(".games")?.scrollTo(0, 0);
  };
  const seatsFor = (game: string) => s.wishes.filter((w) => w.game === game).map((w) => w.seat);
  const wanted = [...new Set(s.wishes.map((w) => w.game))].sort((a, b) => seatsFor(b).length - seatsFor(a).length);
  const shown = inOrder(s.games).filter((g) => kind === "all" || g.kind === kind);
  const surprise = () => {
    const open = shown.filter((g) => !g.blocked && g.id !== s.picked);
    const fresh = open.filter((g) => !g.played);
    const from = fresh.length > 0 ? fresh : open;
    const game = from[Math.floor(Math.random() * from.length)];
    if (!game) return;
    first = game.id;
    choose(game.id);
    again();
  };
  return [
    ...(s.host ? [] : [h("p", { class: "hint" }, text().tapWish(s.hostName))]),
    ...(wanted.length > 0
      ? [
          h(
            "div",
            { class: "wanted" },
            h("span", {}, text().wanted),
            ...wanted.map((id) =>
              h(
                "button",
                { "aria-pressed": String(s.host && id === s.picked), click: () => choose(id) },
                ...badges(seatsFor(id)),
                s.games.find((g) => g.id === id)?.title,
              ),
            ),
          ),
        ]
      : []),
    h(
      "div",
      { class: "kinds", role: "group", "aria-label": text().pickGame },
      ...(["all", ...GAME_KINDS] as const).map((k) =>
        h(
          "button",
          {
            class: k === kind ? "on" : "",
            "aria-pressed": String(k === kind),
            click: () => {
              kind = k;
              redraw();
              document.querySelector(".games")?.scrollTo(0, 0);
            },
          },
          text().kinds[k],
        ),
      ),
    ),
    h(
      "div",
      { class: "games" },
      h(
        "div",
        { class: "finder" },
        s.host && h("button", { class: "surprise", click: surprise }, text().surprise),
        pick(
          "",
          order,
          (["best", "worst", "name"] as const).map((o) => [o, text().sort[o]]),
          (o) => {
            order = o;
            again();
          },
        ),
      ),
      ...shown.map((g) => {
        const on = s.host ? g.id === s.picked : s.wishes.some((w) => w.seat === seat && w.game === g.id);
        return gameCard(g, on, seatsFor(g.id), () => choose(g.id), send, s.host ? s.options : undefined, settings);
      }),
    ),
  ];
}

/** What the picked game lets the host change. */
const rules = (s: Lobby, options: OptionRow[], send: Send) =>
  h(
    "div",
    { class: "rules" },
    h("strong", {}, s.games.find((g) => g.id === s.picked)?.title ?? ""),
    ...options.map((o) => pick(o.name, o.value, o.values, (value) => send({ do: "option", id: o.id, value }))),
  );

function inOrder(games: GameCard[]): GameCard[] {
  if (listed.length !== games.length) {
    const score = (g: GameCard) => g.rating?.score ?? -1;
    const byName = (a: GameCard, b: GameCard) => a.title.localeCompare(b.title, phoneLang());
    const down = order === "worst" ? -1 : 1;
    listed = [...games]
      .sort(
        (a, b) =>
          Number(b.id === first) - Number(a.id === first) ||
          Number(a.blocked !== undefined) - Number(b.blocked !== undefined) ||
          (order === "name" ? 0 : (score(b) - score(a)) * down) ||
          byName(a, b),
      )
      .map((g) => g.id);
  }
  return listed.flatMap((id) => games.find((g) => g.id === id) ?? []);
}

/** A game with its rating. The chosen one opens and shows more. */
function gameCard(
  g: GameCard,
  on: boolean,
  wishes: number[],
  choose: () => void,
  send: Send,
  options: OptionRow[] | undefined,
  changeRules: () => void,
): HTMLElement {
  const { rating } = g;
  const facts = [
    g.blocked ?? text().gameFacts(g.players, g.minutes),
    g.lang && text().onlyIn(LANGUAGES[g.lang]),
    g.played && `✓ ${text().played}`,
  ];
  return h(
    "div",
    { class: `game${on ? " on" : ""}${g.blocked ? " blocked" : ""}`, "--g": g.color },
    h(
      "button",
      { class: "game-pick", "aria-pressed": String(on), click: choose },
      h("strong", {}, g.title, ...badges(wishes)),
      h("span", {}, g.tagline),
      h("small", {}, facts.filter(Boolean).join(", ")),
      rating &&
        h(
          "span",
          { class: "score", "aria-label": text().outOf100(rating.score) },
          h("b", {}, String(rating.score)),
          h("small", {}, rating.votes > 0 ? text().votes(rating.votes) : text().estimate),
        ),
    ),
    on &&
      options &&
      options.length > 0 &&
      h(
        "button",
        { class: "small", click: changeRules },
        text().changeRules,
        h("small", {}, options.map((o) => `${o.name}: ${o.values.find(([v]) => v === o.value)?.[1]}`).join(" · ")),
      ),
    on &&
      rating?.parts &&
      h(
        "details",
        {
          open: partsOpen,
          toggle: (event: Event) => {
            partsOpen = (event.target as HTMLDetailsElement).open;
          },
        },
        h("summary", {}, text().aboutRating),
        h(
          "ul",
          { class: "parts" },
          ...rating.parts.map((part, i) =>
            h("li", {}, text().ratingParts[i], h("i", { class: "meter", "--share": String(part / 10) })),
          ),
        ),
      ),
    on && g.played && rateRow(g.id, g.title, send),
  );
}

/** One tap says how much fun a game is. The phone remembers it, and another tap changes it. */
function rateRow(game: string, title: string, send: Send, calm = (act: () => void): (() => void) => act): HTMLElement {
  const key = `gamerr:vote:${game}`;
  const buttons = [1, 2, 3, 4, 5].map((value) =>
    h(
      "button",
      {
        type: "button",
        click: calm(() => {
          send({ do: "rate", game, value, phone: phoneId() });
          localStorage.setItem(key, String(value));
          show();
        }),
      },
      String(value),
    ),
  );
  const show = () => {
    const now = Number(localStorage.getItem(key));
    buttons.forEach((button, i) => {
      button.classList.toggle("on", i + 1 === now);
      button.setAttribute("aria-pressed", String(i + 1 === now));
    });
  };
  show();
  return h(
    "div",
    { class: "rate", role: "group", "aria-label": text().howFun(title) },
    h("p", {}, text().howFun(title)),
    ...buttons,
    h("small", {}, text().boring),
    h("small", {}, text().great),
  );
}

/** Tells phones apart when they vote. It says nothing about the person. */
function phoneId(): string {
  const id = localStorage.getItem("gamerr:phone") ?? `p${Math.random().toString(36).slice(2, 12).padEnd(10, "0")}`;
  localStorage.setItem("gamerr:phone", id);
  return id;
}
