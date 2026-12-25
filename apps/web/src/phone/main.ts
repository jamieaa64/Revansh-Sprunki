import "../shared/base.css";
import "./phone.css";
import {
  CODE_LENGTH,
  cleanCode,
  type DownMessage,
  type FromServer,
  type Lang,
  MAX_NAME,
  MAX_SEATS,
  type MenuCommand,
  type PhoneScreen,
  seatLook,
} from "@gamerr/kit";
import { findApp } from "../shared/app.ts";
import { h } from "../shared/dom.ts";
import { Socket } from "../shared/socket.ts";
import type { Text } from "../shared/text/en.ts";
import wordmark from "../shared/wordmark.svg";
import { clearPicker } from "./avatars.ts";
import { Controls } from "./controls.ts";
import { followRoom, phoneLang, pickedLang, setPhoneLang, text } from "./language.ts";
import { Link } from "./link.ts";
import { languages, matchMenu, menu } from "./menus.ts";
import { barsStay, fillScreen, followKeyboard, leaveFullScreen, turnFor } from "./screen.ts";

const query = new URLSearchParams(location.search);

const store = {
  get name() {
    return localStorage.getItem("gamerr:name") ?? "";
  },
  set name(name: string) {
    localStorage.setItem("gamerr:name", name);
  },
  forget: (code: string) => localStorage.removeItem(`gamerr:seat:${code}`),
  token: (code: string) => localStorage.getItem(`gamerr:seat:${code}`) ?? undefined,
  keep(code: string, token: string) {
    // One room at a time. Old seats are of no use.
    for (const key of Object.keys(localStorage)) if (key.startsWith("gamerr:seat:")) localStorage.removeItem(key);
    localStorage.setItem(`gamerr:seat:${code}`, token);
  },
};

type Problem = keyof Text["problems"];

let code = cleanCode(query.get("room") ?? "");
let seat = -1;
let lostSince = 0;
let current: PhoneScreen | null = null;
let tvThere = true;

const app = h("main", { class: "app" });
const banner = h("div", { class: "banner", hidden: true });
/** Lies over the controls during a match: the menu button of the host, and the pause. */
const cover = h("div", { class: "cover" });
document.body.append(app, cover, banner);

/** The Android TV app that this server hands out. */
const tvApp = query.has("room") ? Promise.resolve(null) : findApp();

const link = new Link();
const controls = new Controls(
  (message) => link.send(message),
  (sample, urgent) => link.pad(sample, urgent),
);

function connect(name: string): void {
  store.name = name;
  link.socket?.close();
  link.socket = new Socket(
    () => {
      const token = store.token(code);
      return { t: "join", code, name: store.name, ...(token ? { token } : {}), ...(seat >= 0 ? { seat } : {}) };
    },
    receive,
    (online) => status(online ? null : "reconnecting"),
  );
}

function receive(message: FromServer): void {
  switch (message.t) {
    case "joined": {
      seat = message.seat;
      lostSince = 0;
      store.keep(code, message.token);
      const look = seatLook(seat);
      document.documentElement.style.setProperty("--c", look.color);
      document.documentElement.style.setProperty("--on-c", look.ink);
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", look.color);
      return;
    }
    case "tv":
      tvThere = message.on;
      status(tvThere ? null : "tvAway");
      if (tvThere && !current) awaitScreen();
      if (tvThere) {
        tellLang();
        // Votes are not urgent, and a TV should not hold a direct line to a whole audience.
        if (seat < MAX_SEATS) void link.connect();
      } else link.disconnect();
      return;
    case "down":
      down(message.d);
      return;
    case "error":
      if (message.error === "full") {
        status("full");
        setTimeout(() => link.socket?.send({ t: "join", code, name: store.name }), 5000);
        return;
      }
      if (message.error === "no-room" && seat >= 0) {
        // The server has restarted. The TV brings the room back, so give it a minute.
        lostSince ||= Date.now();
        if (Date.now() - lostSince < 60_000) {
          status("reconnecting");
          setTimeout(() => link.socket?.reopen(), 4000);
          return;
        }
      }
      goOut(message.error);
      return;
  }
}

/** Back to the first page. The seat is gone. */
function goOut(problem?: Problem): void {
  seat = -1;
  lostSince = 0;
  link.disconnect();
  link.socket?.close();
  link.socket = null;
  status(null);
  turnFor(null);
  leaveFullScreen();
  joinPage(problem);
}

function leave(): void {
  link.socket?.send({ t: "leave" });
  store.forget(code);
  goOut();
}

function down(d: DownMessage): void {
  if (d.k === "p") {
    link.pong(d.t);
    return;
  }
  if (d.k === "r") {
    link.answer(d.sdp);
    return;
  }
  if (d.k === "z") {
    if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(Math.min(d.ms, 200));
    app.classList.remove("buzz");
    void app.offsetWidth;
    app.classList.add("buzz");
    return;
  }
  // The TV has the new page by now, or loads it at this moment. The seat is found again by its token.
  if (d.s.on === "lobby" && link.socket?.outdated) {
    location.reload();
    return;
  }
  current = d.s;
  followRoom(d.lang);
  status(null);
  draw();
}

/** A menu is built again whenever somebody makes a wish or joins. Under a finger that would lose the tap. */
let touching = false;
let late = false;
document.addEventListener("touchstart", () => {
  touching = true;
});
for (const type of ["touchend", "touchcancel"])
  document.addEventListener(type, (event) => {
    touching = (event as TouchEvent).touches.length > 0;
    // The click comes after the touch.
    if (late && !touching) setTimeout(draw, 50);
  });

function draw(): void {
  try {
    drawCurrent();
  } catch (error) {
    // A TV page from before an update sends screens that this page does not know.
    console.error(error);
    status("tvSilent");
  }
}

function drawCurrent(): void {
  if (!current) return;
  late = touching && current.on !== "game";
  if (late) return;
  const send = (m: MenuCommand) => link.send({ k: "m", m });
  if (current.on !== "lobby" || !current.avatar) clearPicker();
  matchMenu(cover, current, send, leave);
  turnFor("layout" in current ? current.layout : null);
  if (current.on === "game") {
    if (current.paused !== undefined) controls.release();
    controls.show(app, current.layout, seat);
    return;
  }
  controls.hide();
  menu(app, current, seat, send, leave, setLang);
}

function status(what: keyof Text["status"] | null): void {
  banner.textContent = what ? text().status[what] : "";
  banner.hidden = what === null;
}

/** The TV writes what this phone shows during a game, so it has to know the language. */
function tellLang(): void {
  const lang = pickedLang();
  if (lang) link.send({ k: "m", m: { do: "lang", lang, from: "before" } });
}

function setLang(lang: Lang): void {
  setPhoneLang(lang);
  link.send({ k: "m", m: { do: "lang", lang, from: "now" } });
  draw();
}

function joinPage(problem?: Problem): void {
  controls.hide();
  matchMenu(cover, null);
  clearPicker();
  current = null;
  const codeField = h("input", {
    class: "field code-field",
    value: code,
    placeholder: text().codeHint,
    maxlength: 8,
    autocapitalize: "characters",
    autocomplete: "off",
    spellcheck: "false",
    "aria-label": text().roomCode,
    input: () => {
      codeField.value = cleanCode(codeField.value);
      if (codeField.value.length === CODE_LENGTH) nameField.focus();
    },
  }) as HTMLInputElement;
  const { names } = text();
  const idea = names[Math.floor(Math.random() * names.length)] as string;
  const nameField = h("input", {
    class: "field",
    value: store.name || idea,
    maxlength: MAX_NAME,
    autocomplete: "off",
    "aria-label": text().yourName,
    focus: () => nameField.select(),
  }) as HTMLInputElement;
  // Only for somebody who came without a code. Whoever scanned one wants to play.
  const appLink = h("a", { class: "app-link", href: `/app?lang=${phoneLang()}`, hidden: true }, text().app.link);
  if (!code) void tvApp.then((found) => appLink.toggleAttribute("hidden", !found));
  const form = h(
    "form",
    {
      class: "join",
      submit: (event: Event) => {
        event.preventDefault();
        code = cleanCode(codeField.value);
        if (code.length < CODE_LENGTH) return codeField.focus();
        history.replaceState(null, "", `/play?room=${code}`);
        keepAwake();
        fillScreen();
        (document.activeElement as HTMLElement | null)?.blur();
        connect(nameField.value.trim() || idea);
        waitPage();
      },
    },
    h("img", { class: "join-logo", src: wordmark, alt: "Sprunki Revansh" }),
    problem && h("p", { class: "problem", role: "alert" }, text().problems[problem]),
    h("label", {}, text().codeOnTv, codeField),
    h("label", {}, text().yourName, nameField),
    h("button", { class: "big", type: "submit" }, text().join),
    barsStay() &&
      h(
        "details",
        { class: "bars" },
        h("summary", {}, text().hideBars),
        h("ol", {}, ...text().hideBarsSteps.map((step) => h("li", {}, step))),
      ),
    languages("", phoneLang(), (lang) => {
      setPhoneLang(lang);
      code = codeField.value;
      joinPage(problem);
    }),
    appLink,
  );
  app.className = "app";
  app.replaceChildren(form);
}

const SCREEN_AFTER_MS = 8000;
let patience: ReturnType<typeof setTimeout> | undefined;

/** Nobody should look at "Joining…" without knowing what to do. */
function awaitScreen(): void {
  clearTimeout(patience);
  patience = setTimeout(() => {
    if (link.socket && !current && banner.hidden) status(link.socket.connected ? "tvSilent" : "reconnecting");
  }, SCREEN_AFTER_MS);
}

function waitPage(): void {
  awaitScreen();
  app.replaceChildren(h("div", { class: "wait" }, h("h1", {}, text().joining)));
}

/** Needs HTTPS. Without it the phone may lock during a long quiet moment, and then returns by itself. */
function keepAwake(): void {
  if (!("wakeLock" in navigator)) return;
  const request = () => document.visibilityState === "visible" && navigator.wakeLock.request("screen").catch(() => {});
  document.addEventListener("visibilitychange", request);
  void request();
}

// iOS ignores the zoom setting of the page, so stop the gesture itself.
document.addEventListener("gesturestart", (event) => event.preventDefault());
document.addEventListener("contextmenu", (event) => event.preventDefault());

followKeyboard();

const known = code.length === CODE_LENGTH && store.token(code) !== undefined;
if (query.has("name")) store.name = (query.get("name") as string).slice(0, MAX_NAME);
if (known || (code.length === CODE_LENGTH && query.has("bot"))) {
  waitPage();
  connect(store.name);
} else {
  joinPage();
}

if ((import.meta.env.DEV || import.meta.env.VITE_TEST_HOOKS) && query.has("bot")) {
  void import("./autopilot.ts").then(({ autopilot }) => autopilot(app));
}
