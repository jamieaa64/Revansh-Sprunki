import { type GameEvent, seatLook, type ViewContext } from "@gamerr/kit";
import type { Audio } from "@gamerr/kit/audio";
import { mountAvatar } from "@gamerr/kit/stage";
import { DirectionalLight, Group, HemisphereLight, OrthographicCamera, Scene, WebGLRenderer } from "three";
import { Cast } from "../shared/avatars.ts";
import { Band, BEAT } from "../shared/band.ts";
import { badge, h } from "../shared/dom.ts";
import { performer } from "../shared/performance.ts";
import { type Move, medals, reaction } from "./reactions.ts";
import type { Session } from "./session.ts";

class Player {
  readonly pivot = new Group();
  readonly bot = h("small", {}, "BOT");
  readonly cell: HTMLElement;
  readonly seat: number;
  readonly id: string;
  move: Move = "nod";
  since = -2;
  x = 0;
  y = 0;
  size = 38;
  dance?: ReturnType<typeof performer>;
  guests: Group[] = [];
  guest?: ReturnType<typeof performer>;
  illustration?: { placeholder?: SVGSVGElement; canvas: HTMLCanvasElement };

  constructor(seat: number, id: string, name: string) {
    this.seat = seat;
    this.id = id;
    this.cell = h("div", { "--seat": seatLook(seat).color }, badge(seat), h("strong", {}, name), this.bot);
  }

  pose(t: number, song: number | null, calm: boolean) {
    const elapsed = t - this.since;
    const progress = Math.min(1, elapsed / 0.58);
    const action = calm || song !== null ? 0 : Math.sin(progress * Math.PI);
    const amount = (move: Move) => (this.move === move ? action : 0);
    const sway = calm ? 0 : Math.sin(t * 2.7 + this.seat) * 0.055;
    const lift = amount("spring") * 0.34 + amount("cheer") * 0.21;
    const bend = amount("duck") * 0.42;
    const shake = amount("shake") * Math.sin(progress * 22);
    this.pivot.rotation.set(
      amount("nod") * 0.55,
      amount("spin") ? progress * Math.PI * 2 : 0,
      sway - amount("lean") * 0.38 + shake * 0.28 + amount("cheer") * 0.3,
    );
    this.pivot.position.set(this.x, this.y + lift * this.size, 0);
    this.pivot.scale.set(this.size * (1 + bend * 0.4), this.size * (1 - bend), this.size);
    if (!calm && song === null)
      for (const model of this.guests) {
        model.rotation.z = sway + this.pivot.rotation.z * 0.32;
        model.rotation.x = this.pivot.rotation.x * 0.38;
      }
    if (!calm && song !== null) {
      this.dance?.(song);
      this.guest?.(song);
      this.pivot.position.y += this.size * 0.1 * Math.abs(Math.sin((Math.PI * song) / BEAT));
    }
  }
}

/** One small canvas for the entire cast. Native scenes may also dress their own players. */
export class MatchCast {
  private readonly stage: HTMLElement;
  private readonly session: Session;
  private readonly audio: Audio;
  private readonly models = new Cast();
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(0, 1, 1, 0, 1, 600);
  private readonly calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  private readonly strip = h("aside", { class: "players-strip" });
  private readonly players: Player[];
  private renderer?: WebGLRenderer;
  private band?: Band;
  private time = 0;
  private drawn = -1;
  private phase = "";
  private disposed = false;

  constructor(stage: HTMLElement, session: Session, audio: Audio) {
    this.stage = stage;
    this.session = session;
    this.audio = audio;
    this.players = session.match!.setup.seats.map(({ id, name }) => new Player(id, session.avatarFor(id), name));
    const key = new DirectionalLight("#fff1de", 2.6);
    key.position.set(-3, 5, 4);
    this.camera.position.z = 300;
    this.scene.add(key, new HemisphereLight("#e2d6ff", "#966090", 1.85));
    try {
      this.renderer = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: "low-power" });
    } catch {
      /* Keep the seat badges and music on TVs without WebGL. */
    }
    for (const p of this.players) {
      this.scene.add(p.pivot);
      if (this.renderer)
        void this.models.get(p.id).then((model) => {
          if (!model || this.disposed) return;
          p.pivot.add(model);
          p.dance = performer(model);
          p.cell.classList.add("has-model");
        });
    }
  }

  private illustrationFor(seat: number) {
    const p = this.players.find((player) => player.seat === seat);
    if (!p || p.id === "original" || !this.renderer) return null;
    if (!p.illustration) {
      const canvas = document.createElement("canvas");
      canvas.width = 210;
      canvas.height = 240;
      canvas.setAttribute("aria-hidden", "true");
      canvas.style.display = "none";
      p.illustration = { canvas };
      if (this.renderer.getPixelRatio() !== 2.5) this.renderer.setPixelRatio(2.5);
    }
    return p.illustration;
  }

  readonly illustration = (seat: number) => this.illustrationFor(seat)?.canvas ?? null;

  readonly portrait: NonNullable<ViewContext["portrait"]> = (seat, placeholder) => {
    const art = this.illustrationFor(seat);
    if (art) {
      art.placeholder = placeholder;
      art.canvas.className = placeholder.getAttribute("class") ?? "";
    }
    return placeholder;
  };

  readonly dress: NonNullable<ViewContext["dress"]> = (seat, parent, options) => {
    const p = this.players.find((player) => player.seat === seat);
    if (!p) return;
    void this.models.get(p.id).then((model) => {
      if (!model || this.disposed) return;
      mountAvatar(parent, model, options);
      p.guests.push(model);
      if (options.perform) p.guest = performer(model);
    });
  };

  get singing() {
    return !!this.band;
  }

  celebrate(seats: readonly number[]) {
    if (this.band || !this.audio.musicOutput || this.disposed) return;
    const ids = this.players.filter((p) => seats.includes(p.seat) && p.id !== "original").map((p) => p.id);
    if (!ids.length) return;
    this.audio.play(null);
    this.band = new Band(this.audio.musicOutput);
    void this.band.play(ids).catch(() => this.band?.stop());
  }

  sync() {
    const { phase, result, outcome } = this.session;
    if (this.phase === phase) return;
    this.phase = phase;
    this.strip.remove();
    this.stage.classList.toggle("with-players", phase === "playing");
    if (phase === "playing") {
      this.stage.querySelector(".screens")!.before(this.strip);
      this.layout(this.players, false, false);
    }
    if (phase === "results" && result) {
      const seats = medals(result, outcome);
      if (!seats.length) return;
      this.celebrate(seats);
      const together = !!outcome;
      const order = seats.map((id) => this.players.find((p) => p.seat === id)!).filter(Boolean);
      if (!together && !result[0]?.team && order.length >= 3) [order[0], order[1]] = [order[1]!, order[0]!];
      const parent = this.stage.querySelector(together ? ".results.together" : ".results .winner");
      if (!parent) return;
      parent.classList.add("with-podium");
      parent.append(this.strip);
      this.layout(order, true, together);
    }
  }

  private layout(order: Player[], podium: boolean, together: boolean) {
    const width = Math.min(order.length * (podium ? 192 : 242), podium ? (together ? 960 : 680) : 1640);
    const height = podium ? (together ? 186 : 250) : 96;
    const step = width / order.length;
    this.strip.classList.toggle("medallists", podium);
    this.strip.style.width = `${width}px`;
    this.strip.style.height = `${height}px`;
    this.strip.replaceChildren();
    for (const p of this.players) p.pivot.visible = false;
    for (const [i, p] of order.entries()) {
      const row = this.session.result?.find((r) => r.seat === p.seat);
      const rank = row && !row.team && !together ? row.place : 0;
      p.pivot.visible = true;
      p.size = podium ? Math.min((height - 78) / 2.1, step * 0.47) : 37;
      p.x = step * i + (podium ? step / 2 : 42);
      p.y = podium ? (rank ? 80 - 13 * rank : 44) : 8;
      if (podium) {
        p.cell.style.height = `${p.y}px`;
        p.cell.querySelector("strong")!.textContent = rank ? String(rank) : "";
      }
      this.strip.append(p.cell);
    }
    this.camera.right = width;
    this.camera.top = height;
    this.camera.updateProjectionMatrix();
    this.renderer?.setSize(width, height);
    if (this.renderer) this.strip.append(this.renderer.domElement);
  }

  tick(events: readonly GameEvent[], dt: number) {
    if (!this.strip.isConnected || this.session.menuOpen) return;
    this.time += dt;
    if (this.phase === "playing") {
      for (const event of events) {
        const cue = reaction(this.session.game.id, event);
        if (!cue) continue;
        for (const p of this.players) {
          if (cue.seat !== null && p.seat !== cue.seat) continue;
          if (cue.move === p.move && this.time - p.since < 0.42) continue;
          p.move = cue.move;
          p.since = this.time;
        }
      }
    }
    if (this.time - this.drawn < 1 / 25) return;
    this.drawn = this.time;
    const song = this.band?.seconds ?? null;
    for (const p of this.players) {
      const bot = !!this.session.match?.botSeats.has(p.seat);
      if (p.bot.hidden === bot) p.bot.hidden = !bot;
      p.pose(this.time, song, this.calm);
    }
    this.renderer?.render(this.scene, this.camera);
    if (this.phase !== "playing" || !this.renderer) return;
    // Illustrated games reuse the rendered strip. No extra WebGL contexts per player.
    const scale = this.renderer.getPixelRatio();
    for (const { illustration, pivot, x } of this.players) {
      if (!illustration || !pivot.children.length) continue;
      const { placeholder, canvas } = illustration;
      if (!placeholder?.isConnected && !canvas.isConnected) continue;
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(
        this.renderer.domElement,
        (x - 42) * scale,
        0,
        84 * scale,
        96 * scale,
        0,
        0,
        canvas.width,
        canvas.height,
      );
      if (canvas.style.display) canvas.style.removeProperty("display");
      if (placeholder?.isConnected) placeholder.replaceWith(canvas);
    }
  }

  dispose() {
    this.disposed = true;
    this.band?.stop();
    this.stage.classList.remove("with-players");
    this.strip.remove();
    this.models.dispose();
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
  }
}
