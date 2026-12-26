import { MAX_SEATS, seatLook } from "@gamerr/kit";
import type { Audio, Recording } from "@gamerr/kit/audio";
import { rememberPace, savedQuality } from "@gamerr/kit/stage";
import { Band } from "../../shared/band.ts";
import { h } from "../../shared/dom.ts";
import type { Session } from "../session.ts";
import { Rhythm } from "./rhythm.ts";
import type { Show } from "./show.ts";

/** Open with Vanilla drums, bass and bells. Players bring their own parts as they join. */
export function lobbyMix(players: readonly string[]) {
  const picks = players.filter((id) => id !== "original");
  const mix = new Set(["oren", "raddy", "gray", ...picks]);
  if (mix.size === 3) mix.add("sky");
  return [...mix];
}

const ID = "lobby";
/** When this TV was too slow for the lobby in 3D. */
const SLOW = "gamerr:lobby-slow";
/** Then it may try again: TVs get updates, and so does the lobby. */
const FORGET_MS = 30 * 24 * 60 * 60 * 1000;

const wasSlow = () => Date.now() - Number(localStorage.getItem(SLOW) ?? 0) < FORGET_MS;

/**
 * What moves behind the lobby. In 3D where the TV can do that. Elsewhere the page keeps its flat shapes, and those and
 * the players' badges move to the music.
 */
export class Lobby {
  readonly root = h("div", { class: "dance-floor", "aria-hidden": "true" });
  readonly rhythm: Rhythm;
  private readonly session: Session;
  private readonly audio: Audio;
  private readonly calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  private show: Show | null = null;
  private band?: Band;
  private loading = false;
  private flat = wasSlow();
  private lastBeat = 0;

  constructor(session: Session, audio: Audio, unknown: () => boolean) {
    this.session = session;
    this.audio = audio;
    this.rhythm = new Rhythm(audio, unknown);
    session.onHop = (seat) => this.hop(seat);
  }

  get shown(): boolean {
    return this.show !== null;
  }

  prepare(music: Recording): Promise<void> {
    return this.rhythm.prepare(music);
  }

  /** Call after every change of the session. */
  update(): void {
    if (this.session.phase === "lobby" && this.session.pack && this.audio.musicOutput) {
      this.band ??= new Band(this.audio.musicOutput);
      const band = this.band;
      const players = this.session.players.map((p) => this.session.avatarFor(p.seat));
      void band.play(lobbyMix(players)).catch(() => band.stop());
    } else {
      this.band?.stop();
      this.band = undefined;
    }
    if (!this.open) {
      this.close();
      return;
    }
    if (!this.show && !this.flat) void this.build();
    this.fill();
  }

  tick(dt: number): void {
    if (!this.open) return;
    this.rhythm.seconds = this.band?.seconds ?? null;
    this.rhythm.update(dt);
    const { show } = this;
    if (!show) {
      this.pulse();
      return;
    }
    try {
      show.draw(dt);
    } catch (error) {
      this.giveUp(error);
      return;
    }
    if (show.stage.pace.lost) {
      localStorage.setItem(SLOW, String(Date.now()));
      this.giveUp("This TV is too slow for the lobby in 3D");
    }
  }

  /** Somebody pressed a key on the remote, or clicked. */
  cheer(): void {
    this.show?.cheer();
  }

  private get open(): boolean {
    return this.session.phase === "lobby" || this.session.phase === "connecting";
  }

  private hop(seat: number): boolean {
    if (this.show) return this.show.hop(seat, seatLook(seat).color);
    if (!this.calm) this.badge(seat)?.animate({ translate: ["0 0", "0 -34px", "0 0"] }, { duration: 380 });
    return this.rhythm.energy > 0.1 && this.rhythm.off < 0.17;
  }

  private async build(): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    try {
      const { Show } = await import("./show.ts");
      if (this.open) {
        this.show = new Show(this.root, savedQuality(ID), this.rhythm, this.audio, this.calm);
        // Some TVs take the drawing away when they are short of memory.
        this.show.stage.renderer.domElement.addEventListener("webglcontextlost", () => {
          if (this.show) this.giveUp("The TV took the 3D drawing away");
        });
        document.body.classList.add("in-3d");
        this.fill();
      }
    } catch (error) {
      this.giveUp(error);
    }
    this.loading = false;
  }

  private lineup() {
    const picks = this.session.players.map((p) => this.session.avatarFor(p.seat)).filter((id) => id !== "original");
    const hosts = ["e", "little-rex", "j"];
    return [...picks, ...hosts.filter((id) => !picks.includes(id))].slice(0, 3);
  }

  private fill(): void {
    const { show, session } = this;
    if (!show) return;
    const avatars = Array.from({ length: MAX_SEATS }, (_, seat) => session.avatarFor(seat));
    show.pick(session.game.id, session.game.color, session.pack ? this.lineup() : []);
    show.seat(
      session.people.slice(0, MAX_SEATS).map((p, seat) => p && { color: seatLook(seat).color, connected: p.connected }),
      avatars,
    );
  }

  /** Every TV page has the flat lobby, so nothing is lost. */
  private giveUp(why: unknown): void {
    console.warn(why);
    this.flat = true;
    this.close();
  }

  /** A match needs the memory, and the only fast drawing that some TVs have. */
  private close(): void {
    const { show } = this;
    if (!show) return;
    this.show = null;
    document.body.classList.remove("in-3d");
    if (!this.flat) rememberPace(ID, show.stage.pace, false);
    show.dispose();
    this.root.replaceChildren();
  }

  private badge(seat: number): Element | null {
    return document.querySelector(`.seat:nth-child(${seat + 1}) .badge`);
  }

  private pulse(): void {
    const { rhythm } = this;
    const whole = Math.floor(rhythm.beat);
    if (whole === this.lastBeat) return;
    this.lastBeat = whole;
    if (this.calm || rhythm.energy < 0.1) return;
    // Old browsers do not know these properties, and simply stay calm.
    const timing = { duration: 420, easing: "ease-out" };
    for (const shape of document.querySelectorAll(".backdrop svg"))
      shape.animate({ scale: [String(1 + rhythm.energy * 0.07), "1"] }, timing);
    for (const [i, badge] of document.querySelectorAll(".seat .badge").entries())
      badge.animate({ rotate: [`${(whole + i) % 2 === 0 ? 12 : -12}deg`, "0deg"] }, timing);
  }
}
