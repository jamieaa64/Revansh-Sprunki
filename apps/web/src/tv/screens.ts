import { type GameText, MAX_SEATS, type Outcome, type Result, SEAT_LOOKS, seatLook, shapePath } from "@gamerr/kit";
import type { Audio } from "@gamerr/kit/audio";
import { type AppInfo, appOffer, findApp, isApp } from "../shared/app.ts";
import { badge, h } from "../shared/dom.ts";
import { howTo } from "../shared/how.ts";
import { padPicture } from "../shared/pad.ts";
import { qr } from "../shared/qr.ts";
import type { Text } from "../shared/text/en.ts";
import { pages } from "../shared/text/index.ts";
import wordmark from "../shared/wordmark.svg";
import { GAMES } from "./games.ts";
import { askServer, homeInReach, maySwitch, type Server, STAY } from "./home.ts";
import { isSlow, type Phase, type Session } from "./session.ts";

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Everything the TV shows around a game: lobby, how to play, countdown and results. */
export class ScreenLayer {
  readonly root = h("div", { class: "screens" });
  private readonly session: Session;
  private readonly audio: Audio;
  private readonly page = h("div", { class: "page" });
  readonly soundButton = h("button", { class: "tv-sound", type: "button" });
  private readonly corner = h("div", { class: "corner" });
  /** Outside of `page`, which is made anew with every change. A remote would lose the link that it is on. */
  private readonly spot = h("div", { class: "spot" });
  private readonly place = h("p", { class: "place" });
  private readonly toast = h("div", { class: "toast", hidden: true });
  private shown: Phase | "" = "";
  private seated = new Set<number>();
  private address = location.origin;
  /** This page is open on localhost, and nobody knows an address that a phone could open. */
  private unreachable = false;
  /** The Android TV app that this server hands out. */
  private app: AppInfo | null = null;
  private server: Server | null = null;
  private lastCount = 0;
  private toastFor = 0;
  /** The game whose rating is on the screen. */
  private rated = "";

  constructor(session: Session, audio: Audio) {
    this.session = session;
    this.audio = audio;
    this.root.append(backdrop(), this.page, this.spot, this.place, this.corner, this.soundButton, this.toast);
    void document.fonts.load("900 40px 'Archivo Variable'").then(() => this.fitTitle());
    if (location.hostname === "localhost" || location.hostname === "127.0.0.1") void this.findAddress();
    void this.findServer();
    void findApp().then((app) => {
      this.app = app;
      if (app) this.update();
    });
    this.update();
  }

  private get text(): Text {
    return pages.in(this.session.lang);
  }

  /** The texts of the picked game. */
  private get game(): GameText {
    return this.session.game.texts.in(this.session.lang);
  }

  /** Keep a stable button for keyboard focus, even when phones rebuild the lobby. */
  private syncSound(): void {
    const { session, audio, soundButton } = this;
    if (document.hidden || session.menuOpen) return;
    session.soundLocked = !audio.running;
    const state = session.muted ? "muted" : session.soundLocked ? "locked" : "on";
    const previous = soundButton.dataset.state;
    if (state === previous && soundButton.lang === session.lang) return;
    soundButton.lang = session.lang;
    soundButton.dataset.state = state;
    soundButton.setAttribute("aria-pressed", String(state === "on"));
    const label =
      state === "locked" ? this.text.startSound : state === "muted" ? this.text.soundMuted : this.text.soundPlaying;
    soundButton.replaceChildren(
      h("span", { "aria-hidden": "true" }, state === "muted" ? "×" : "♫"),
      label,
      ...(state === "locked" ? [h("kbd", {}, "Enter")] : []),
    );
    // Give immediate confirmation even while the music files are downloading.
    if (previous && previous !== "on" && state === "on" && audio.running) {
      audio.tone({ freq: 523.25, time: 0.13, gain: 0.22 });
      audio.tone({ freq: 783.99, time: 0.22, delay: 0.1, gain: 0.2 });
    }
  }

  gameStopped(): void {
    this.toast.textContent = this.text.gameStopped;
    this.toast.hidden = false;
    this.toastFor = 6;
  }

  update(): void {
    const { session } = this;
    document.documentElement.lang = session.lang;
    this.root.dataset.phase = session.phase;
    this.root.style.setProperty("--game", session.game.color);
    this.greet();
    if (session.phase === "countdown" || session.phase === "playing")
      this.page.replaceChildren(...(session.menuOpen ? [this.paused()] : []));
    else if (session.phase === "how") this.page.replaceChildren(this.how());
    else if (session.phase === "results") {
      // The places come in one by one. A vote or a wish in between must not start that again.
      const line = this.shown === "results" && this.page.querySelector(".again");
      if (line) line.replaceWith(this.again());
      else this.page.replaceChildren(this.results());
    } else {
      this.page.replaceChildren(this.lobby());
      this.fitTitle();
    }
    // Entrance animations belong to a change of screen, not to every small update.
    this.page.classList.toggle("enter", this.shown !== session.phase);
    this.shown = session.phase;
    this.corner.replaceChildren(
      ...(session.phase === "lobby" || session.phase === "connecting"
        ? []
        : [h("span", { class: "corner-code" }, session.code)]),
      ...(session.phase === "lobby" && session.pack
        ? [
            h(
              "a",
              { class: "art-credits", href: "/licenses.txt", target: "_blank", rel: "noopener" },
              `Sprunki · ${this.text.artCredits}`,
            ),
          ]
        : []),
    );
    this.syncSound();
    this.showPlace();
    const offer = session.phase === "lobby" && !session.people.some(Boolean) ? this.offer() : null;
    // The same line stays in place, and with it the focus of a remote.
    if (offer?.outerHTML !== this.spot.firstElementChild?.outerHTML)
      this.spot.replaceChildren(...(offer ? [offer] : []));
  }

  tick(dt: number): void {
    this.syncSound();
    const { session } = this;
    if (session.phase === "countdown") {
      const count = Math.ceil(session.timer);
      if (count !== this.lastCount && count > 0) {
        this.page.replaceChildren(h("div", { class: "count" }, String(count)));
        this.audio.tone({ freq: 330, time: 0.18, gain: 0.35, wave: "square" });
      }
      this.lastCount = count;
    } else if (this.lastCount !== 0) {
      this.lastCount = 0;
      if (session.phase === "playing") this.audio.tone({ freq: 660, time: 0.5, gain: 0.35, wave: "square" });
    }
    if (session.phase === "how") {
      const bar = this.page.querySelector<HTMLElement>(".how-time");
      if (bar) bar.style.transform = `scaleX(${Math.max(0, session.timer / session.howSeconds)})`;
    }
    if (this.toastFor > 0) {
      this.toastFor -= dt;
      if (this.toastFor <= 0) this.toast.hidden = true;
    }
  }

  private async findAddress(): Promise<void> {
    try {
      const { local } = (await (await fetch("/address")).json()) as { local: string | null };
      if (local) this.address = `${location.protocol}//${local}:${location.port}`;
      this.unreachable = !local;
      this.update();
    } catch {
      // The page still works on this computer.
    }
  }

  private async findServer(): Promise<void> {
    this.server = await askServer();
    this.update();
    if (!this.server?.public || !maySwitch(location.search)) return;
    const home = await homeInReach(this.server.homes);
    if (!home) return;
    // The home server can answer before this page has its room. Whoever sits in that room is known just after it.
    while (this.session.phase === "connecting") await sleep(100);
    await sleep(300);
    // Whoever has joined here by now stays here.
    if (this.session.phase === "lobby" && !this.session.people.some(Boolean)) location.assign(`http://${home}/`);
  }

  /** The next step for whoever could play in a better way: the app for this TV, or its newer version. */
  private offer(): HTMLElement | null {
    const what = appOffer(navigator.userAgent, this.app);
    const page = `${this.address.replace(/^https?:\/\//, "")}/app`;
    // The app opens no other page.
    if (what === "update") return h("p", { class: "offer" }, this.text.app.update(page));
    if (!what || this.unreachable) return null;
    const href = `${this.address}/app?lang=${this.session.lang}`;
    // A new tab, so that the room stays open.
    return h("p", { class: "offer" }, h("a", { href, target: "_blank", rel: "noopener" }, this.text.app.link), page);
  }

  /** Says in the lobby which server this is. */
  private showPlace(): void {
    const { server, text } = this;
    this.place.hidden = !server || this.session.phase !== "lobby";
    if (!server) return;
    const line = server.public ? text.publicServer : text.homeServer;
    if (this.place.dataset.line === line) return;
    this.place.dataset.line = line;
    const name = h("b", { class: server.public ? "" : "home" }, line);
    // The Android TV app opens no other page.
    const links = !isApp(navigator.userAgent);
    if (server.public) {
      const guide = `/host?lang=${this.session.lang}`;
      this.place.replaceChildren(
        name,
        links
          ? h("a", { href: guide, target: "_blank", rel: "noopener" }, text.host.link)
          : `${text.host.link} ${location.host}/host`,
      );
    } else if (links && server.other) {
      this.place.replaceChildren(name, h("a", { href: `${server.other}/?${STAY}` }, text.toPublicServer));
    } else this.place.replaceChildren(name);
  }

  /** Plays each arriving player their own note. */
  private greet(): void {
    const now = new Set(this.session.players.map((p) => p.seat));
    for (const seat of now) {
      if (this.seated.has(seat)) continue;
      const note = 392 * 2 ** ([0, 2, 4, 7, 9, 12, 14, 16][seat]! / 12);
      this.audio.tone({ freq: note, time: 0.16, gain: 0.3 });
      this.audio.tone({ freq: note * 1.5, time: 0.3, gain: 0.3, delay: 0.09 });
    }
    this.seated = now;
  }

  /** As large as it can be in two lines, beside the turntable. */
  private fitTitle(): void {
    const title = this.page.querySelector<HTMLElement>(".poster-title");
    if (!title) return;
    for (let size = 148; size >= 60; size -= 8) {
      title.style.fontSize = `${size}px`;
      if (title.scrollWidth <= title.clientWidth && title.clientHeight <= 264) return;
    }
  }

  private lobby(): HTMLElement {
    const { session } = this;
    const { game } = session;
    const { text } = this;
    const host = session.host;
    const link = `${this.address}/play?room=${session.code}${session.roomLang ? `&lang=${session.roomLang}` : ""}`;
    const { min, max } = game.players;
    return h(
      "div",
      { class: "lobby" },
      h(
        "section",
        { class: "ticket" },
        h("p", { class: "ticket-lead" }, text.scan),
        this.unreachable
          ? h("p", { class: "qr unreachable" }, text.unreachable(location.port))
          : session.code
            ? qr(link, text.joinCode(link))
            : h("div", { class: "qr" }),
        h("p", { class: "code" }, session.code || "····"),
        !this.unreachable && h("p", { class: "address" }, text.orOpen(this.address.replace(/^https?:\/\//, ""))),
      ),
      h(
        "section",
        { class: "poster" },
        h("img", { class: "brand", src: wordmark, alt: "Sprunki Revansh" }),
        this.rating(),
        h("h1", { class: "poster-title" }, this.game.title),
        h("p", { class: "poster-line" }, this.game.tagline),
        h(
          "p",
          { class: "poster-facts" },
          text.playerRange(min, max),
          h("i"),
          session.length === "quick" ? text.roundCount : text.minutes(game.minutes),
          h("i"),
          session.bots && !game.people ? text.botsFillIn : text.noBots,
        ),
        h(
          "div",
          { class: "poster-foot" },
          h(
            "p",
            { class: "poster-do" },
            !session.online
              ? text.connecting
              : !host
                ? text.firstPhonePicks
                : (session.blocked(session.lang) ?? text.hostPicks(host.name)),
          ),
        ),
        h(
          "div",
          { class: "poster-side" },
          this.wishes(),
          session.audience.length > 0 && h("p", { class: "crowd" }, text.audience(session.audience.length)),
        ),
      ),
      h(
        "ol",
        { class: "seats" },
        ...Array.from({ length: MAX_SEATS }, (_, seat) => {
          const person = session.people[seat];
          if (!person) return h("li", { class: "seat empty" }, outline(seat));
          return h(
            "li",
            { class: `seat${person.connected ? "" : " away"}`, "--c": seatLook(seat).color },
            badge(seat) as unknown as Node,
            h("span", { class: "seat-name" }, person.name),
            isSlow(person)
              ? h("span", { class: "seat-points" }, text.slowWifi)
              : person.points > 0 && h("span", { class: "seat-points" }, text.points(person.points)),
          );
        }),
      ),
    );
  }

  /** How good the picked game is. The bar grows when another game is picked. */
  private rating(): HTMLElement | null {
    const { game, ratings } = this.session;
    const rating = ratings.of(game.id);
    if (!rating) return null;
    const fresh = this.rated !== game.id;
    this.rated = game.id;
    return h(
      "div",
      { class: `rating${fresh ? " fresh" : ""}`, "--share": String(rating.score / 100) },
      h("b", {}, String(rating.score)),
      h("span", {}, "/100"),
      h("small", {}, rating.votes > 0 ? this.text.votes(rating.votes) : this.text.estimate),
      h("i"),
    );
  }

  private how(): HTMLElement {
    const { session } = this;
    const list = session.teamList(session.lang);
    const layout =
      session.match && session.host && session.game.controls(session.match.state, session.host.seat, session.lang);
    const pad = !list && layout?.kind === "pad" && layout;
    const slow = session.players.filter((p) => !p.ready);
    const isReady = (seat: number) => (session.people[seat]?.ready ? "ready" : "");
    return h(
      "div",
      { class: `how${list ? " with-teams" : pad ? " with-pad" : ""}` },
      h("h1", {}, this.game.title),
      howTo(this.game.how, this.text.howTo),
      session.changedRules.length > 0 && h("p", { class: "how-rules" }, session.changedRules.join(" · ")),
      list
        ? h(
            "div",
            { class: "how-teams" },
            ...list.teams.map(({ name, color }, side) =>
              h(
                "section",
                { "--t": color },
                h("h2", {}, name),
                ...list.players
                  .filter((p) => p.team === side)
                  .map((p) =>
                    h("p", { class: isReady(p.seat) }, badge(p.seat) as unknown as Node, h("span", {}, p.name)),
                  ),
              ),
            ),
          )
        : h(
            "div",
            { class: "how-seats" },
            ...session.players.map((p) => h("span", { class: isReady(p.seat) }, badge(p.seat) as unknown as Node)),
          ),
      pad && padPicture(pad, this.text.stick),
      h(
        "p",
        { class: "how-ready" },
        list?.uneven
          ? this.text.twoEach
          : slow.length < session.players.length && slow.length > 0 && slow.length < 3
            ? this.text.waitingFor(slow.map((p) => p.name).join(", "))
            : this.text.tapReady,
      ),
      h("div", { class: "how-time" }),
    );
  }

  private again(): HTMLElement {
    const { host, again } = this.session;
    return h(
      "p",
      { class: "again" },
      host && h("span", {}, this.text.canRematch(host.name)),
      again.length > 0 && h("strong", {}, this.text.wantAgain, ...again.map((seat) => badge(seat) as unknown as Node)),
    );
  }

  /** What the others would like to play, the most wanted first. */
  private wishes(): HTMLElement | null {
    const { wishes, lang } = this.session;
    if (wishes.size === 0) return null;
    const lines = GAMES.map((game) => ({ game, seats: [...wishes].filter(([, id]) => id === game.id).map(([s]) => s) }))
      .filter(({ seats }) => seats.length > 0)
      .sort((a, b) => b.seats.length - a.seats.length)
      .slice(0, 3);
    return h(
      "div",
      { class: "wishes" },
      h("small", {}, this.text.wanted),
      ...lines.map(({ game, seats }) =>
        h("p", {}, ...seats.map((seat) => badge(seat) as unknown as Node), game.texts.in(lang).title),
      ),
    );
  }

  private paused(): HTMLElement {
    return h(
      "div",
      { class: "paused" },
      h("h1", {}, this.text.paused),
      h("p", {}, this.text.hasMenuOpen(this.session.host?.name ?? "")),
      howTo(this.game.how, this.text.howTo),
    );
  }

  /** The end of a co-operative match. Nobody is first or last. */
  private together({ stars, id }: Outcome, result: Result): HTMLElement {
    const { session } = this;
    return h(
      "div",
      { class: "results together" },
      h(
        "p",
        { class: "stars", role: "img", "aria-label": this.text.stars(stars) },
        ...[1, 2, 3].map((n) => h("span", { class: n <= stars ? "on" : "", "--delay": `${n * 0.3}s` }, "★")),
      ),
      h("h1", {}, this.game.outcomes?.[id] ?? ""),
      h(
        "ol",
        { class: "team" },
        ...[...result]
          .sort((a, b) => a.seat - b.seat)
          .map((r) =>
            h(
              "li",
              { "--c": seatLook(r.seat).color },
              badge(r.seat) as unknown as Node,
              h("span", { class: "row-name" }, session.seatName(r.seat)),
              h("span", { class: "row-award" }, (r.award && this.game.awards[r.award]) ?? ""),
            ),
          ),
      ),
      this.again(),
    );
  }

  private results(): HTMLElement {
    const { session } = this;
    const result = session.result ?? [];
    if (session.outcome) return this.together(session.outcome, result);
    const best = Math.max(1, ...result.map((r) => r.score));
    const winner = result[0];
    const steps = result.length;
    return h(
      "div",
      { class: "results", "--c": winner ? seatLook(winner.seat).color : "" },
      h(
        "header",
        { class: "winner", "--delay": `${steps * 0.35 + 0.3}s` },
        winner && (badge(winner.seat, "badge winner-badge") as unknown as Node),
        h(
          "div",
          {},
          h("p", {}, winner?.team ? this.text.bestPlayer(session.headline(session.lang)) : this.text.winner),
          h("h1", {}, winner ? session.seatName(winner.seat) : ""),
        ),
      ),
      h(
        "ol",
        { class: "table" },
        ...result.map((r, i) =>
          h(
            "li",
            {
              class: "row",
              "--c": seatLook(r.seat).color,
              "--delay": `${(steps - 1 - i) * 0.35}s`,
              "--share": String(Math.max(0.04, r.score / best)),
            },
            h("span", { class: "row-place" }, String(r.place)),
            badge(r.seat) as unknown as Node,
            h("span", { class: "row-name" }, session.seatName(r.seat)),
            h("span", { class: "row-award" }, (r.award && this.game.awards[r.award]) ?? ""),
            h("span", { class: "row-bar" }),
            h("span", { class: "row-score" }, String(r.score)),
          ),
        ),
      ),
      this.again(),
    );
  }
}

function outline(seat: number): Node {
  const el = badge(seat, "badge outline");
  el.querySelector("path")?.setAttribute("fill", "none");
  el.querySelector("path")?.setAttribute("stroke", "currentColor");
  return el;
}

/** Large, slow shapes behind the menus. They keep moving, which protects OLED screens. */
function backdrop(): HTMLElement {
  const spots = [
    [120, -160, 620, 90],
    [1380, 380, 900, 140],
    [760, 640, 520, 110],
    [1050, -260, 560, 160],
    [-260, 560, 700, 125],
  ] as const;
  const el = h("div", { class: "backdrop", "aria-hidden": "true" });
  spots.forEach(([x, y, size, time], i) => {
    const shape = SEAT_LOOKS[(i * 3 + 2) % MAX_SEATS]!.shape;
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.style.cssText = `left:${x}px;top:${y}px;width:${size}px;height:${size}px;animation-duration:${time}s`;
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", shapePath(shape));
    svg.append(path);
    el.append(svg);
  });
  return el;
}
