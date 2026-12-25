import { damp, type GameEvent, type View, type ViewContext } from "@gamerr/kit";
import { QUALITY, Stage } from "@gamerr/kit/stage";
import { Color, DirectionalLight, HemisphereLight, PCFShadowMap, PerspectiveCamera, Scene } from "three";
import { duelNow, type State, taskOf } from "../sim/index.ts";
import { texts } from "../text/index.ts";
import { NAME_AT, PAY_AT, VOTES_AT } from "../timing.ts";
import { Gull, type Mood, Nest } from "./gull.ts";
import { columnsFor, Hud, perchFor } from "./hud.ts";
import { CRATE, CRATE_Z, Pier, pileHeight, RAIL } from "./pier.ts";
import { SONG } from "./song.ts";

const NOTES = [262, 294, 330, 392, 440, 523, 587, 659];
/** Seconds of a flight from the rail to a crate. */
const FLIGHT = 0.75;
/** The writers take off so that they land when their names appear. */
const TAKE_OFF = NAME_AT - FLIGHT + 0.1;
const toX = (px: number) => (px - 960) / 100;

export const createView = (ctx: ViewContext): View<State> => new PierView(ctx);

interface Bird {
  gull: Gull;
  home: number;
  /** 0 on the rail, 1 on a crate. */
  way: number;
  x: number;
  y: number;
}

class PierView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(22, 16 / 9, 5, 80);
  private readonly pier = new Pier(3);
  private readonly nest = new Nest();
  private readonly birds = new Map<number, Bird>();
  private readonly hud: Hud;
  private readonly size: number;
  /** Counts the moments of the show that have been heard in this part. */
  private heard = 0;
  private glance = 0;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.stage = new Stage(ctx.root, ctx.quality);
    const { renderer } = this.stage;
    const { shadowMap } = QUALITY[ctx.quality];
    renderer.shadowMap.type = PCFShadowMap;
    this.scene.background = new Color("#131a33");
    const key = new DirectionalLight("#ffe3bd", 2.6);
    key.position.set(-6, 9, 12);
    key.castShadow = shadowMap > 0;
    key.shadow.mapSize.set(shadowMap || 1, shadowMap || 1);
    Object.assign(key.shadow.camera, { left: -11, right: 11, top: 6, bottom: -6, near: 2, far: 32 });
    key.shadow.normalBias = 0.04;
    const rim = new DirectionalLight("#ff8f6b", 1.6);
    rim.position.set(5, 3, -9);
    this.scene.add(this.pier.group, key, rim, new HemisphereLight("#dfe3ff", "#6b4460", 1.5));
    // At this distance one unit at z = 0 is 100 pixels, so the picture and the text share one measure.
    this.camera.position.set(0, 0, 27.78);

    this.hud = new Hud(ctx.seats, texts.in(ctx.lang), ctx.lang);
    const spacing = Math.min(3.2, 17.28 / ctx.seats.length);
    this.size = Math.min(0.92, spacing / 2.3);
    ctx.seats.forEach(({ id }, i) => {
      const home = (i - (ctx.seats.length - 1) / 2) * spacing;
      const gull = new Gull(id, this.nest, shadowMap > 0);
      this.birds.set(id, { gull, home, way: 0, x: 0, y: 0 });
      this.scene.add(gull.group);
      ctx.dress?.(id, gull.lift, { height: 2, hide: [gull.body, gull.head] });
      this.hud.place(id, 960 + home * 100);
    });
    ctx.root.append(this.hud.root);
    this.pier.place([]);
    renderer.compile(this.scene, this.camera);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, _ahead: number, events: readonly GameEvent[]): void {
    for (const event of events) this.hear(event);
    this.show(state);
    if (this.hud.update(state)) this.ctx.audio.tone({ freq: 880, time: 0.07, wave: "square", gain: 0.1 });

    const { phase, age } = state;
    const still = this.ctx.reducedMotion;
    const duel = duelNow(state);
    const count = duel.entries.length;
    const met = phase === "read" || phase === "vote" || phase === "result";
    const crates = met && count <= 3 ? columnsFor(count).map((x) => toX(x + perchFor(count))) : [];
    const result = phase === "result";
    const full = duel.entries.map((e) => (result ? e.percent / 100 : 0));
    this.pier.place(crates);
    this.pier.pour(crates, full, still ? (age >= VOTES_AT ? 9 : 0) : Math.max(0, (age - VOTES_AT) / 1.1));
    this.pier.update(dt, still, state.audience.length);

    this.glance -= dt;
    const newGlance = this.glance <= 0;
    if (newGlance) this.glance = 0.5 + Math.random() * 0.9;
    const loud = result && age >= NAME_AT;

    for (const [seat, bird] of this.birds) {
      const { gull } = bird;
      const at = result ? duel.entries.findIndex((e) => e.seat === seat) : -1;
      const called = at >= 0 && age >= TAKE_OFF && crates.length > 0;
      bird.way = still ? Number(called) : Math.max(0, Math.min(1, bird.way + (dt / FLIGHT) * (called ? 1 : -1)));
      if (called) {
        bird.x = crates[at] as number;
        bird.y = CRATE + pileHeight(full[at] as number) + (full[at] ? 0.1 : 0);
      }
      const t = bird.way * bird.way * (3 - 2 * bird.way);
      const { group } = gull;
      group.position.x = bird.home + (bird.x - bird.home) * t;
      group.position.y = RAIL + (bird.y - RAIL) * t + Math.sin(t * Math.PI) * 0.7;
      group.position.z = CRATE_Z * t + Math.sin(t * Math.PI) * 1.2;
      group.scale.setScalar(this.size + (0.76 - this.size) * t);
      gull.air = Math.sin(bird.way * Math.PI);
      gull.mood = moodOf(state, seat, loud);
      gull.note.visible = phase === "write" && taskOf(state, seat) === null;
      const away = bird.way > 0 && bird.way < 1 ? Math.sign(bird.x - bird.home) * (called ? 1 : -1) : 0;
      if (away !== 0) gull.lookX = away;
      else if (gull.mood === "busy") {
        gull.lookX = 0;
        gull.lookY = -1;
      } else if (met && !called) {
        // They read along, or look at the writers.
        const target = loud ? (crates[seat % crates.length] ?? 0) : 0;
        gull.lookX = Math.max(-0.8, Math.min(0.8, (target - bird.home) / 6));
        gull.lookY = 0.9;
      } else if (newGlance && Math.random() < 0.5) {
        gull.lookX = Math.random() * 1.6 - 0.8;
        gull.lookY = Math.random() * 0.8 - 0.2;
      }
      gull.update(dt, still);
      group.rotation.y += (away * 0.7 - group.rotation.y) * damp(10, dt);
    }
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    for (const { gull } of this.birds.values()) gull.dispose();
    this.nest.dispose();
    this.pier.dispose();
    this.stage.dispose();
    this.hud.root.remove();
  }

  /** Sounds and jumps that belong to a moment inside the result. */
  private show(state: Readonly<State>): void {
    if (state.phase !== "result") return;
    const { audio } = this.ctx;
    const duel = duelNow(state);
    const now = (step: number, at: number) => {
      if (this.heard !== step || state.age < at) return false;
      this.heard++;
      return true;
    };
    if (now(0, VOTES_AT) && duel.open.length > 0)
      // Chips on wood.
      for (let i = 0; i < 16; i++)
        audio.noise({ time: 0.05, from: 900 + Math.random() * 900, gain: 0.14, delay: i * 0.07 });
    if (now(1, TAKE_OFF))
      for (let i = 0; i < 6; i++) audio.noise({ time: 0.09, from: 420, to: 260, gain: 0.16, delay: i * 0.11 });
    if (now(2, NAME_AT)) {
      const flop = duel.ending === "same" || duel.ending === "nobody";
      if (flop) {
        audio.tone({ freq: 294, to: 277, time: 0.3, wave: "sawtooth", gain: 0.09 });
        audio.tone({ freq: 233, to: 139, time: 0.7, wave: "sawtooth", gain: 0.09, delay: 0.3 });
      } else {
        for (const freq of [392, 494, 587]) audio.tone({ freq, time: 0.5, gain: 0.14 });
        this.squawk(duel.ending === "sweep" ? 5 : 2);
        this.pier.cheer = duel.ending === "sweep" ? 2.4 : 1.2;
      }
      if (duel.ending === "sweep")
        for (const [i, freq] of [523, 659, 784, 1047].entries())
          audio.tone({ freq, time: 0.35, wave: "square", gain: 0.1, delay: 0.1 + i * 0.09 });
    }
    if (now(3, PAY_AT))
      duel.entries.forEach((e, i) => {
        const bird = this.birds.get(e.seat);
        if (e.points === 0 || !bird) return;
        bird.gull.hop = 1.1;
        const freq = (NOTES[e.seat] as number) * 2;
        audio.tone({ freq, to: freq * 1.5, time: 0.16, gain: 0.14, delay: i * 0.08 });
      });
  }

  /** Gulls laugh all the time. */
  private squawk(times: number): void {
    for (let i = 0; i < times; i++) {
      const freq = 980 + Math.random() * 160;
      this.ctx.audio.tone({ freq, to: freq * 0.62, time: 0.17, wave: "sawtooth", gain: 0.045, delay: i * 0.19 });
    }
  }

  private hear(event: GameEvent): void {
    const { audio } = this.ctx;
    const bird = event.seat === undefined ? undefined : this.birds.get(event.seat);
    const pan = (bird?.home ?? 0) / 10;
    const note = NOTES[event.seat ?? 0] as number;
    switch (event.type) {
      case "intro":
      case "write":
      case "scores":
        audio.intensity = event.type === "scores" ? 1 : 0;
        audio.noise({ time: 0.25, from: 500, to: 2200, gain: 0.12 });
        audio.tone({ freq: 294, to: 587, time: 0.2, gain: 0.14 });
        if (event.type !== "write") this.squawk(3);
        break;
      case "read":
        audio.intensity = 0;
        audio.noise({ time: 0.3, from: 700, to: 2600, gain: 0.12 });
        break;
      case "vote":
        audio.intensity = 0.5;
        audio.tone({ freq: 440, time: 0.12, gain: 0.16 });
        audio.tone({ freq: 659, time: 0.2, gain: 0.16, delay: 0.1 });
        break;
      case "line":
      case "done":
        audio.tone({ freq: note, to: note * 0.7, time: 0.09, gain: 0.24, pan });
        if (event.type === "done") audio.tone({ freq: note * 2, time: 0.14, gain: 0.14, pan, delay: 0.08 });
        if (bird) bird.gull.hop = event.type === "done" ? 0.6 : 0.3;
        break;
      case "voted": {
        const pitch = 500 + Math.random() * 120;
        audio.tone({ freq: pitch, to: pitch * 0.6, time: 0.07, gain: 0.2 });
        break;
      }
      case "refused":
        audio.tone({ freq: 160, to: 95, time: 0.25, wave: "square", gain: 0.1, pan });
        break;
      case "result":
        audio.intensity = 0;
        this.heard = 0;
        break;
    }
  }
}

function moodOf(state: Readonly<State>, seat: number, loud: boolean): Mood {
  if (state.phase === "write") return taskOf(state, seat) ? "busy" : "calm";
  if (!loud) return "calm";
  const duel = duelNow(state);
  const mine = duel.entries.find((e) => e.seat === seat);
  if (!mine) return duel.ending === "nobody" ? "calm" : "laugh";
  const most = Math.max(...duel.entries.map((e) => e.percent));
  return mine.percent === 0 ? "sad" : mine.percent === most ? "proud" : "calm";
}
