import { clamp, damp, type GameEvent, seatLook, type View, type ViewContext } from "@gamerr/kit";
import { QUALITY, STAGE_HEIGHT, STAGE_WIDTH, Stage } from "@gamerr/kit/stage";
import {
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  SphereGeometry,
  Vector3,
  type WebGLRenderTarget,
} from "three";
import { distance, grid, place } from "../sim/grid.ts";
import { type Gnome, playerOf, type State } from "../sim/index.ts";
import { Bits, Flights } from "./effects.ts";
import { Figure, Wardrobe } from "./gnomes.ts";
import { Hud } from "./hud.ts";
import { Lawn } from "./lawn.ts";
import { free, TOP } from "./shapes.ts";
import { SONG } from "./song.ts";

/** When in a beat a blow or a push lands, as a share of its length. */
const IMPACT = 0.42;
const WATER = ["#dff6ff", "#8fd8f5", "#5cb8e0"];
const EARTH = ["#7fae45", "#6b3f28", "#a5cf5c"];

/** The part of the picture that belongs to the lawn, in pixels. The rest is for the players' cards. */
const FRAME = { left: 420, right: 1500, top: 164, bottom: 1030 };

export const createView = (ctx: ViewContext): View<State> => new GardenView(ctx);

class GardenView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(20, 16 / 9, 4, 90);
  private readonly sun = new DirectionalLight("#ffd9a0", 3.4);
  private readonly hud: Hud;
  private readonly bits: Bits;
  private readonly flights = new Flights();
  private readonly wardrobes = new Map<number, Wardrobe>();
  private readonly shine: WebGLRenderTarget;
  private readonly shadows: boolean;
  /** Made at the first picture, because the garden is part of the match. */
  private lawn: Lawn | null = null;
  private figures: Figure[] = [];
  private readonly home = new Vector3();
  private readonly look = new Vector3();
  private readonly point = new Vector3();
  private readonly point2 = new Vector3();
  private readonly later: { in: number; run: () => void }[] = [];
  private clock = 0;
  private shake = 0;
  private scoreHidden = 0;
  private winner = -1;
  private wonFor = 0;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.stage = new Stage(ctx.root, ctx.quality);
    const { shadowMap } = QUALITY[ctx.quality];
    this.shadows = shadowMap > 0;
    this.stage.renderer.shadowMap.type = PCFShadowMap;
    this.scene.background = new Color("#3a1d18");
    this.scene.fog = new Fog("#3a1d18", 34, 62);
    this.sun.position.set(-9, 12, 5);
    this.sun.castShadow = this.shadows;
    this.sun.shadow.mapSize.set(shadowMap || 1, shadowMap || 1);
    this.sun.shadow.normalBias = 0.03;
    this.bits = new Bits(ctx.quality === "low" ? 80 : 220);
    this.shine = skyPicture(this.stage);
    this.scene.environment = this.shine.texture;
    this.scene.environmentIntensity = 0.45;
    this.scene.add(new HemisphereLight("#c9dcff", "#7a4a30", 1.1), this.sun, this.bits.mesh, this.flights.group);
    for (const { id } of ctx.seats) this.wardrobes.set(id, new Wardrobe(id));
    this.hud = new Hud(ctx.seats, ctx.lang);
    ctx.root.append(this.hud.root);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, ahead: number, events: readonly GameEvent[]): void {
    if (!this.lawn) this.build(state);
    this.clock += dt;
    this.runLater(dt);
    for (const event of events) this.react(event, state);
    const share = state.phase === "act" ? clamp(1 - (state.clock - ahead) / state.span, 0, 1) : 1;
    for (const gnome of state.gnomes) this.place(state, gnome, share, dt);
    this.lawn?.update(dt, this.clock, this.ctx.reducedMotion);
    this.flights.update(dt);
    this.bits.update(dt);
    this.aim(dt);
    this.scoreHidden -= dt;
    if (this.hud.update(state, dt, this.scoreHidden))
      this.ctx.audio.tone({ freq: state.clock <= 3 ? 990 : 740, time: 0.09, wave: "square", gain: 0.07 });
    this.ctx.audio.intensity = state.round >= state.rounds && state.phase !== "over" ? 1 : 0;
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    free(this.scene);
    this.lawn?.dispose();
    for (const w of this.wardrobes.values()) w.dispose();
    this.shine.dispose();
    this.stage.dispose();
    this.hud.dispose();
  }

  private build(state: Readonly<State>): void {
    const detailed = this.ctx.quality !== "low";
    this.lawn = new Lawn(state.garden, state.players, this.shadows, detailed);
    this.scene.add(this.lawn.group);
    for (const bed of state.garden.beds) if (bed.owner >= 0) this.lawn.own(bed.cell, bed.owner);
    this.figures = state.gnomes.map((g) => {
      const figure = new Figure(this.wardrobes.get(g.seat) as Wardrobe, g.seat, g.kind, this.shadows);
      figure.health = g.health;
      this.spot(state, g.at < 0 ? 0 : g.at, figure.at);
      figure.face(-figure.at.x, -figure.at.z + 2);
      figure.turnNow();
      this.scene.add(figure.root);
      this.ctx.dress?.(g.seat, figure.rider, { height: 0.77 });
      return figure;
    });
    const wide = state.garden.radius + 2.2;
    Object.assign(this.sun.shadow.camera, { left: -wide, right: wide, top: wide, bottom: -wide, near: 2, far: 34 });
    this.frame(state);
    // Everything is shown once, so that nothing has to be compiled during play.
    this.flights.show(true);
    this.stage.renderer.compile(this.scene, this.camera);
    this.flights.show(false);
  }

  /** Moves the camera back until the whole garden with its homes fits between the cards. */
  private frame(state: Readonly<State>): void {
    const { radius } = state.garden;
    const edge = grid(radius)
      .cells.map((_, c) => c)
      .filter((c) => distance(grid(radius), c, (grid(radius).cells.length - 1) / 2) === radius)
      .map((c) => {
        const { x, y } = place(grid(radius), c);
        // The toadstools behind the homes need more room than the wooden edge.
        const isHome = state.players.some((p) => state.garden.homes[p.home]?.[0] === c);
        return new Vector3(x, 0, y).multiplyScalar(1 + (isHome ? 1.45 : 0.62) / radius);
      });
    const slope = new Vector3(0, Math.sin(0.98), Math.cos(0.98));
    let away = 12;
    for (let i = 0; i < 60; i++) {
      this.camera.position.copy(this.look).addScaledVector(slope, away);
      this.camera.lookAt(this.look);
      this.camera.updateMatrixWorld();
      const seen = edge.map((e) => this.pixel(this.point2.copy(e)).clone());
      const box = {
        left: Math.min(...seen.map((p) => p.x)),
        right: Math.max(...seen.map((p) => p.x)),
        top: Math.min(...seen.map((p) => p.y)) - 40,
        bottom: Math.max(...seen.map((p) => p.y)),
      };
      const scale = Math.max(
        (box.right - box.left) / (FRAME.right - FRAME.left),
        (box.bottom - box.top) / (FRAME.bottom - FRAME.top),
      );
      away *= scale ** 0.8;
      this.look.z += ((box.top + box.bottom) / 2 - (FRAME.top + FRAME.bottom) / 2) * 0.004;
    }
    this.home.copy(this.camera.position);
  }

  /** From the garden to the picture. */
  private pixel(v: Vector3): Vector3 {
    v.project(this.camera);
    return v.set((v.x * 0.5 + 0.5) * STAGE_WIDTH, (0.5 - v.y * 0.5) * STAGE_HEIGHT, v.z);
  }

  private spot(state: Readonly<State>, cell: number, to: Vector3): Vector3 {
    const { x, y } = place(grid(state.garden.radius), cell);
    return to.set(x, TOP, y);
  }

  private place(state: Readonly<State>, gnome: Readonly<Gnome>, share: number, dt: number): void {
    const figure = this.figures[gnome.id] as Figure;
    const still = this.ctx.reducedMotion;
    let lift = 0;
    // The match takes a gnome off the lawn before the picture has shown the blow.
    const at = gnome.at >= 0 ? gnome.at : figure.doomed;
    if (at >= 0 && figure.gone < 0) {
      const to = this.spot(state, at, this.point);
      const from = this.spot(state, gnome.from < 0 ? at : gnome.from, this.point2);
      if (state.phase !== "act" || state.beat === "hit" || state.beat === "score") figure.at.copy(to);
      else if (state.beat === "walk") {
        if (at !== gnome.from) {
          const t = share * share * (3 - 2 * share);
          figure.face(to.x - from.x, to.z - from.z);
          const far = distance(grid(state.garden.radius), gnome.from, at);
          lift = Math.sin(share * Math.PI) * (gnome.kind === "frog" ? 0.5 + far * 0.4 : 0.2);
          figure.at.lerpVectors(from, to, t);
        } else if (gnome.bumped >= 0) {
          const wall = this.spot(state, gnome.bumped, this.point2);
          figure.face(wall.x - to.x, wall.z - to.z);
          figure.at.lerpVectors(to, wall, Math.sin(Math.min(1, share * 1.3) * Math.PI) * 0.36);
          lift = Math.sin(share * Math.PI) * 0.12;
        } else figure.at.copy(to);
      } else {
        // Water needs a moment to arrive.
        const t = clamp((share - IMPACT * 0.7) / 0.4, 0, 1);
        figure.at.lerpVectors(from, to, 1 - (1 - t) ** 2);
      }
      if (state.phase === "over" && gnome.seat === this.winner && !still)
        lift = Math.abs(Math.sin(this.clock * 5 + gnome.slot)) * 0.45;
    }
    figure.root.visible = figure.gone >= 0 ? figure.gone < 1 : at >= 0;
    if (figure.gone < 0) figure.wear(gnome.kind);
    // Outside a fight the picture has caught up with the match.
    if (state.phase !== "act") figure.health = gnome.health;
    figure.update(dt, this.clock, lift, still);
    if (figure.gone > 1.2 && gnome.at >= 0) figure.gone = -1;

    const shown = figure.root.visible && figure.gone < 0;
    const big =
      state.phase === "intro" || (state.round === 1 && state.phase === "plan" && state.span - state.clock < 2.5);
    const p = this.pixel(this.point.copy(figure.at).setY(figure.at.y + 1.2 + lift));
    this.hud.tag(gnome, figure.health, p.x, p.y, big ? 1.25 : 1, shown);
  }

  private wait(seconds: number, run: () => void): void {
    this.later.push({ in: seconds, run });
  }

  private runLater(dt: number): void {
    for (const l of this.later) l.in -= dt;
    const due = this.later.filter((l) => l.in <= 0);
    if (due.length === 0) return;
    this.later.splice(0, this.later.length, ...this.later.filter((l) => l.in > 0));
    for (const l of due) l.run();
  }

  private pop(at: Vector3, text: string, color: string): void {
    const p = this.pixel(this.point.copy(at).setY(at.y + 1.1));
    this.hud.pop(text, p.x, p.y, color);
  }

  private react(e: GameEvent, state: Readonly<State>): void {
    const { audio } = this.ctx;
    const { text } = this.hud;
    const color = e.seat === undefined ? "#fff6e2" : seatLook(e.seat).color;
    // Violets and blues are too dark for letters on the lawn's dark plates.
    const at = this.spot(state, e.x ?? 0, new Vector3());
    const pan = clamp(at.x / 8, -0.7, 0.7);
    const pitch = (0.94 + Math.random() * 0.12) * (1 + (e.seat ?? 0) * 0.035);
    const impact = state.span * IMPACT;
    const figure = this.figures[e.z ?? -1];
    switch (e.type) {
      case "plan":
        this.hud.say(text.plan, 2.4);
        audio.tone({ freq: 523, time: 0.16, gain: 0.2 });
        audio.tone({ freq: 784, time: 0.3, gain: 0.2, delay: 0.12 });
        return;
      case "last":
      case "extra":
        this.hud.say(e.type === "last" ? text.lastRound : text.extraRound, 3.6, text.doubleBeds, "#ff7a4a");
        for (const [i, freq] of [392, 523, 659, 784].entries())
          audio.tone({ freq, time: 0.35, gain: 0.2, delay: i * 0.11 });
        return;
      case "ready":
        audio.tone({ freq: 660 * pitch, to: 990 * pitch, time: 0.1, gain: 0.16 });
        return;
      case "march":
        for (let i = 0; i < 6; i++)
          audio.noise({ time: 0.06, from: 1800, to: 900, sharpness: 3, gain: 0.2, delay: i * 0.08 });
        return;
      case "step":
        audio.noise({ time: 0.09, from: 900 * pitch, to: 420, sharpness: 1.5, gain: 0.16, delay: 0.3, pan });
        return;
      case "leap":
        audio.tone({ freq: 190 * pitch, to: 420 * pitch, time: 0.18, wave: "square", gain: 0.09, pan });
        this.wait(state.span * 0.92, () => {
          if (figure) figure.squash = 1;
          this.bits.burst(at, EARTH, 6, 1.4, 0.5);
          audio.noise({ time: 0.12, from: 500, to: 200, gain: 0.3, pan });
        });
        return;
      case "bump": {
        const wall = this.spot(state, e.y ?? 0, new Vector3());
        this.wait(state.span * 0.36, () => {
          if (figure) figure.squash = 0.8;
          this.flights.ring(this.point2.lerpVectors(at, wall, 0.5).setY(TOP + 0.4), "#fff0c8", 0.35);
          audio.tone({ freq: 330 * pitch, to: 180, time: 0.12, wave: "square", gain: 0.12, pan });
          audio.noise({ time: 0.08, from: 2200, to: 900, gain: 0.2, pan });
        });
        return;
      }
      case "spray": {
        const to = this.spot(state, e.y ?? 0, new Vector3());
        figure?.face(to.x - at.x, to.z - at.z);
        at.y += 0.3;
        to.y += 0.35;
        this.flights.jet(at, to, state.span * 0.85);
        audio.noise({ time: 0.55, from: 2600, to: 1300, sharpness: 0.7, gain: 0.3, pan });
        this.wait(impact * 0.7, () => {
          for (let i = 0; i < 3; i++) this.wait(i * 0.1, () => this.bits.burst(to, WATER, 7, 2.2, 0.5, 0.9));
        });
        return;
      }
      case "slam":
        this.wait(impact, () => this.hurt(figure, at, 1, pan));
        return;
      case "splash": {
        this.wait(impact + 0.35, () => {
          at.y = 0.2;
          this.bits.burst(at, WATER, 34, 3.6, 0.9, 1.5);
          this.flights.ring(at, "#dff6ff", 0.7);
          this.pop(at, text.splash, "#a9e6ff");
          audio.noise({ time: 0.5, from: 1500, to: 300, sharpness: 0.6, gain: 0.55, pan });
          audio.tone({ freq: 300, to: 90, time: 0.3, gain: 0.35, pan });
        });
        return;
      }
      case "hit": {
        const to = this.spot(state, e.y ?? 0, new Vector3());
        figure?.face(to.x - at.x, to.z - at.z);
        const victim = this.figures.find((_, i) => state.gnomes[i]?.from === e.y);
        const pain = Math.round((e.power ?? 0) * 3);
        if (distance(grid(state.garden.radius), e.x ?? 0, e.y ?? 0) > 1) {
          audio.tone({ freq: 520 * pitch, to: 260, time: 0.12, wave: "sawtooth", gain: 0.1, pan });
          this.flights.nut(at.setY(TOP + 0.7), to.clone().setY(TOP + 0.45), impact);
        } else if (figure) this.lunge(figure, at, to, impact);
        this.wait(impact, () => this.hurt(victim, to, pain, pan));
        return;
      }
      case "pincer":
        this.wait(impact + 0.12, () => {
          this.pop(at, text.pincer, "#ffd75e");
          const victim = this.figures.find((_, i) => state.gnomes[i]?.from === e.x);
          if (victim) victim.health--;
          audio.tone({ freq: 880, to: 440, time: 0.2, wave: "square", gain: 0.12, pan });
        });
        return;
      case "knockout": {
        if (!figure) return;
        figure.doomed = e.x ?? -1;
        this.wait(e.text === "pond" ? impact + 0.35 : impact + 0.05, () => {
          figure.sinks = e.text === "pond";
          figure.at.copy(at);
          figure.gone = 0;
          figure.doomed = -1;
          if (figure.sinks) return;
          this.shake = 1;
          this.bits.burst(at.setY(TOP + 0.5), [color, "#fff6e2", "#c8683e"], 26, 3, 0.8, 1.3);
          this.flights.ring(at, color, 0.6);
          audio.tone({ freq: 240, to: 60, time: 0.3, gain: 0.5, pan });
          audio.noise({ time: 0.25, from: 3200, to: 700, gain: 0.4, pan });
          audio.tone({ freq: 700 * pitch, to: 1400 * pitch, time: 0.35, gain: 0.12, delay: 0.05, pan });
        });
        return;
      }
      case "points": {
        const fight = state.beat !== "score";
        this.wait(fight ? impact + 0.35 : 0.5 + Math.random() * 0.25, () => {
          this.pop(at, `+${e.power}`, color === "#8b4fe0" ? "#b892ff" : color === "#2f6fed" ? "#7ea8ff" : color);
          audio.tone({ freq: 620 * pitch, to: 930 * pitch, time: 0.12, gain: 0.13, pan });
        });
        this.scoreHidden = fight ? impact + 0.35 : 0.6;
        return;
      }
      case "bed":
        this.wait(0.1, () => {
          this.lawn?.own(e.x ?? 0, e.seat ?? 0);
          this.bits.burst(at.setY(TOP + 0.3), [color, "#fff6e2"], 10, 1.6, 0.7);
          audio.tone({ freq: 440 * pitch, to: 880 * pitch, time: 0.25, gain: 0.16, pan });
        });
        return;
      case "raid":
        this.wait(0.3, () => {
          this.pop(at.setY(TOP + 0.6), text.raid, "#ffd75e");
          for (let i = 0; i < 4; i++)
            audio.tone({ freq: 1200 + i * 180, time: 0.08, gain: 0.12, delay: i * 0.06, pan });
        });
        return;
      case "back": {
        const back = this.figures.find((_, i) => state.gnomes[i]?.at === e.x);
        if (back) {
          back.gone = -1;
          back.squash = 1;
          back.face(-at.x, -at.z + 2);
        }
        this.bits.burst(at, ["#fff6e2", color], 10, 1.5, 0.5);
        audio.tone({ freq: 300 * pitch, to: 600 * pitch, time: 0.18, gain: 0.18, pan });
        return;
      }
      case "reveal":
        for (const [i, freq] of [330, 415, 494].entries()) audio.tone({ freq, time: 0.5, gain: 0.18, delay: i * 0.09 });
        return;
      case "win": {
        this.winner = e.seat ?? -1;
        this.hud.say(text.wins(playerOf(state, this.winner)?.name ?? ""), 9, "", color);
        for (const [i, freq] of [523, 659, 784, 1047, 784, 1047].entries())
          audio.tone({ freq, time: 0.4, gain: 0.24, delay: 0.3 + i * 0.13 });
        return;
      }
    }
  }

  private hurt(victim: Figure | undefined, at: Vector3, pain: number, pan: number): void {
    if (victim) {
      victim.health -= pain;
      victim.flash = 1;
      victim.squash = 1;
    }
    this.pop(at, `−${pain}`, "#fff6e2");
    this.bits.burst(this.point2.copy(at).setY(TOP + 0.5), ["#fff6e2", "#d9794c"], 6 + pain * 3, 2, 0.45);
    this.ctx.audio.noise({ time: 0.12, from: 1500, to: 350, gain: 0.35, pan });
    this.ctx.audio.tone({ freq: 210 - pain * 25, to: 80, time: 0.14, gain: 0.35, pan });
  }

  /** Jumps at a rival next door and back. */
  private lunge(figure: Figure, from: Vector3, to: Vector3, impact: number): void {
    const way = to.clone().sub(from);
    this.lunges.push({ figure, way, t: 0, time: impact * 1.8 });
  }
  private readonly lunges: { figure: Figure; way: Vector3; t: number; time: number }[] = [];

  private aim(dt: number): void {
    for (const l of this.lunges) {
      l.t += dt / l.time;
      if (l.t < 1 && l.figure.gone < 0) {
        // Slowly back, then quickly forward.
        const s =
          l.t < 0.3 ? -0.5 * Math.sin((l.t / 0.3) * Math.PI) * 0.3 : Math.sin(((l.t - 0.3) / 0.7) * Math.PI) * 0.42;
        l.figure.root.position.addScaledVector(l.way, s);
      }
    }
    if (this.lunges.some((l) => l.t >= 1))
      this.lunges.splice(0, this.lunges.length, ...this.lunges.filter((l) => l.t < 1));
    const still = this.ctx.reducedMotion;
    this.shake *= 1 - damp(9, dt);
    this.wonFor += this.winner >= 0 ? dt : 0;
    const near = still ? 0 : Math.min(1, this.wonFor / 1.5) * 0.12;
    this.camera.position.lerpVectors(this.home, this.look, near);
    if (!still && this.shake > 0.01) {
      this.camera.position.x += Math.sin(this.clock * 70) * this.shake * 0.07;
      this.camera.position.y += Math.cos(this.clock * 83) * this.shake * 0.05;
    }
    this.camera.lookAt(this.look);
    this.camera.updateMatrixWorld();
    if (this.winner >= 0 && !still && Math.random() < dt * 14)
      this.bits.burst(
        this.point.set((Math.random() - 0.5) * 9, 5, (Math.random() - 0.5) * 7),
        [seatLook(this.winner).color, "#ffd75e", "#fff6e2"],
        5,
        1.5,
        1.8,
        1.6,
      );
  }
}

/** A small evening sky, only to be mirrored in the glaze. */
function skyPicture(stage: Stage): WebGLRenderTarget {
  const sky = new Scene();
  sky.background = new Color("#5a6f96");
  const glow = (color: string, x: number, y: number, z: number, size: number) => {
    const ball = new Mesh(new SphereGeometry(size, 12, 8), new MeshBasicMaterial({ color }));
    ball.position.set(x, y, z);
    sky.add(ball);
  };
  glow("#fff2d0", -6, 7, 3, 2.6);
  glow("#ffb070", -9, 1, -4, 3);
  glow("#8a5638", 0, -12, 0, 9);
  const maker = new PMREMGenerator(stage.renderer);
  const picture = maker.fromScene(sky, 0.03);
  maker.dispose();
  free(sky);
  return picture;
}
