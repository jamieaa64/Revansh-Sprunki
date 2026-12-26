import "../shared/base.css";
import "./tv.css";
import { type GameEvent, isLang, type Lang, type View } from "@gamerr/kit";
import { Audio, type Music, type Recording } from "@gamerr/kit/audio";
import { drawStats, Pace, QUALITY, rememberPace, savedQuality, takePace } from "@gamerr/kit/stage";
import { h } from "../shared/dom.ts";
import { GAMES } from "./games.ts";
import { keepRoom, takeKeptRoom } from "./kept-room.ts";
import { Lobby } from "./lobby/lobby.ts";
import type { MatchCast } from "./match-cast.ts";
import { ScreenLayer } from "./screens.ts";
import { type Phase, Session } from "./session.ts";

const query = new URLSearchParams(location.search);

// Someone typed the short address on a phone.
if (matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 600) location.replace("/play");

const LOBBY_SONG: Music = {
  tempo: 400,
  tracks: [
    {
      wave: "triangle",
      gain: 0.3,
      hold: 1.6,
      notes: [38, null, null, 38, null, null, 41, null, 43, null, null, 43, null, 41, null, null],
    },
    {
      wave: "sine",
      gain: 0.1,
      hold: 3,
      notes: [
        [62, 65, 69],
        null,
        null,
        null,
        null,
        null,
        [60, 65, 69],
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
      ],
    },
    { wave: "noise", gain: 0.035, hold: 0.4, notes: [110, null, 118, null] },
  ],
};

const intro = (window as { revanshIntro?: { take(): number } }).revanshIntro;
let introPlays = intro !== undefined;
/** The Android TV app plays the same file from the moment it opens. This stops it there and says how far it was. */
const takeOver = (): number => {
  introPlays = false;
  return intro?.take() ?? 0;
};

/** Full volume belongs to the results. In the lobby people talk. */
const LOBBY_MUSIC: Recording = { url: "/music", gain: 0.6, startAt: takeOver };
const RESULTS_MUSIC: Recording = { url: "/music", gain: 1 };

await takeKeptRoom();
keepRoom();
const session = new Session();
const audio = new Audio();
const stage = h("main", { class: "stage" });
const gameRoot = h("div", { class: "game" });
const lobby = new Lobby(session, audio, () => introPlays);
const screens = new ScreenLayer(session, audio);
stage.append(gameRoot, lobby.root, screens.root);
document.body.append(stage);

/** The stage is always 1920 by 1080 and is scaled to fit, so sizes in games are fixed numbers. */
function fit(): void {
  // Not innerWidth: browsers on Android TV count what sticks out of the screen as well.
  const { clientWidth: width, clientHeight: height } = document.documentElement;
  const scale = Math.min(width / 1920, height / 1080);
  stage.style.transform = `translate(${(width - 1920 * scale) / 2}px, ${(height - 1080 * scale) / 2}px) scale(${scale})`;
}
addEventListener("resize", fit);
fit();

// A phone can set the volume preference, but the TV browser needs its own gesture.
function unlockSound() {
  if (session.menuOpen) return;
  void audio.unlock().catch(() => {
    // The button remains available if the browser declined playback.
  });
}
screens.soundButton.addEventListener("click", () => {
  const mute = screens.soundButton.dataset.state === "on";
  if (!mute) unlockSound();
  session.muted = mute;
  session.onChange();
  if (!mute) lobby.cheer();
});
for (const type of ["keydown", "pointerdown"]) {
  addEventListener(type, (event) => {
    if (event.target instanceof Node && screens.soundButton.contains(event.target)) return;
    if (!audio.running) unlockSound();
    lobby.cheer();
  });
}
// Android TV can start without a key press.
unlockSound();

const hush = () => audio.pause(document.hidden || session.menuOpen);
if (document.hidden) hush();
document.addEventListener("visibilitychange", hush);

// biome-ignore lint/suspicious/noExplicitAny: the state belongs to whichever game is running.
let view: View<any> | null = null;
let viewOf: Session["match"] = null;
let loading = 0;
let cast: MatchCast | null = null;

async function openView(): Promise<void> {
  const match = session.match;
  if (viewOf === match) return;
  const pace = takePace();
  if (viewOf && pace) rememberPace(viewOf.game.id, pace);
  viewOf = match;
  const ticket = ++loading;
  view?.dispose();
  view = null;
  cast?.dispose();
  cast = null;
  gameRoot.replaceChildren();
  if (!match) return;
  try {
    // Pictures with writing are drawn once, so every letter has to be here before.
    await document.fonts.load("900 40px 'Archivo Variable'", "Aačćđšž").catch(() => {});
    const files = await match.game.loadView().catch((error: unknown) => {
      console.error(error);
      return null;
    });
    if (ticket !== loading) return;
    if (!files) {
      if (!session.loadAgain()) stopGame();
      return;
    }
    if (match.setup.seats.some((s) => session.avatarFor(s.id) !== "original")) {
      const { MatchCast } = await import("./match-cast.ts");
      if (ticket !== loading) return;
      cast = new MatchCast(stage, session, audio);
      cast.sync();
    }
    const players = cast;
    const made = await files.createView({
      dress: players?.dress,
      portrait: players?.portrait,
      illustration: players?.illustration,
      celebrate: (seats) => players?.celebrate(seats),
      root: gameRoot,
      seats: match.setup.seats,
      avatar: async (seat) => {
        const id = session.avatarFor(seat);
        if (id === "original") return null;
        const { loadAvatar } = await import("../shared/avatars.ts");
        return loadAvatar(id);
      },
      lang: match.setup.lang ?? "en",
      audio,
      quality: savedQuality(match.game.id),
      reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
    });
    if (ticket === loading) view = made;
    else made.dispose();
  } catch (error) {
    crash(error);
  }
}

/** A broken game must not end the evening. */
function crash(error: unknown): void {
  console.error(error);
  stopGame();
}

function stopGame(): void {
  screens.gameStopped();
  session.toLobby();
}

let heard: Phase | null = null;
let heardPack = false;
/** Whether this server has music between the games. Null until it has answered. */
let hasMusic: boolean | null = null;

/** Only when the phase changes: a player who gets ready must not stop the music that the game has started. */
function changeMusic(): void {
  const { phase } = session;
  if ((phase === heard && heardPack === session.pack) || hasMusic === null) return;
  heardPack = session.pack;
  heard = phase;
  if (phase === "lobby") {
    if (session.pack && introPlays) takeOver();
    audio.play(session.pack ? null : hasMusic ? LOBBY_MUSIC : LOBBY_SONG);
  } else if (phase === "results") {
    // Without it, the music of the game goes on.
    if (hasMusic && !cast?.singing) audio.play(RESULTS_MUSIC);
  } else if (phase === "how") audio.play(null);
}

session.onChange = () => {
  audio.muted = session.muted;
  hush();
  screens.update();
  void openView();
  // After the game has handed over what it learned about this TV.
  lobby.update();
  cast?.sync();
  // After the last game is gone, because it stops its own music.
  changeMusic();
};

void fetch("/music", { method: "HEAD" })
  .then(
    ({ status }) => status === 200,
    () => false,
  )
  .then((has) => {
    hasMusic = has;
    if (has) void lobby.prepare(LOBBY_MUSIC);
    else takeOver();
    changeMusic();
  });

let last = performance.now();
const NOTHING: GameEvent[] = [];

function frame(now: number): void {
  requestAnimationFrame(frame);
  const dt = Math.min((now - last) / 1000, 1);
  last = now;
  try {
    // Do not start the clock before there is a picture to look at.
    const waiting = session.match !== null && view === null && session.phase !== "results";
    session.tick(dt, waiting);
    screens.tick(dt);
    lobby.tick(dt);
    if (view && session.match) {
      const events = session.events.length > 0 ? session.events : NOTHING;
      session.events = [];
      view.render(session.match.state, dt, session.phase === "playing" ? session.ahead : 0, events);
      cast?.tick(events, dt);
    }
  } catch (error) {
    crash(error);
  }
}
requestAnimationFrame(frame);

if ("wakeLock" in navigator) {
  const keepAwake = () =>
    document.visibilityState === "visible" && navigator.wakeLock.request("screen").catch(() => {});
  document.addEventListener("visibilitychange", keepAwake);
  void keepAwake();
}

/** Used by the playtest and by developers. Left out of public builds. */
if (import.meta.env.DEV || import.meta.env.VITE_TEST_HOOKS) {
  const game = GAMES.find((g) => g.id === query.get("game"));
  if (game) session.game = game;
  if (isLang(query.get("lang"))) session.lang = query.get("lang") as Lang;
  if (query.get("length") === "quick") session.length = "quick";
  if (query.has("catchup")) session.catchUp = Number(query.get("catchup"));
  if (query.has("autostart")) session.autostart = Number(query.get("autostart"));
  Object.defineProperty(window, "__gamerr", {
    value: {
      get roomCode() {
        return session.code;
      },
      get phase() {
        return session.phase;
      },
      get players() {
        return session.players.length;
      },
      get audience() {
        return session.audience.length;
      },
      get result() {
        return session.result;
      },
      /** For measurements on a TV: change a level, or stop it from adapting. */
      QUALITY,
      Pace,
      get draw() {
        return drawStats();
      },
      /** Whether the lobby is in 3D, and which beat it is on. */
      get lobby() {
        return {
          shown: lobby.shown,
          beat: lobby.rhythm.beat,
          energy: lobby.rhythm.energy,
          place: audio.place?.seconds,
        };
      },
      /** True when the running game has its picture. */
      get ready() {
        return view !== null;
      },
      get links() {
        return session.players.map((p) => ({ seat: p.seat, delay: p.delay, direct: p.direct?.open === true }));
      },
      session,
    },
  });
}
