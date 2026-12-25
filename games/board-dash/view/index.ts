import { clamp, damp, type GameEvent, lerp, seatLook, type View, type ViewContext } from "@gamerr/kit";
import { QUALITY, STAGE_HEIGHT, STAGE_WIDTH, Stage } from "@gamerr/kit/stage";
import {
  Color,
  DirectionalLight,
  HemisphereLight,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  Points,
  Scene,
  SphereGeometry,
  Vector3,
} from "three";
import { best, isHome, onLily, type Player, playerAt, type State } from "../sim/index.ts";
import { RULES } from "../sim/rules.ts";
import type { Text } from "../text/en.ts";
import { texts } from "../text/index.ts";
import { Dice } from "./dice.ts";
import { Frog, type Pose } from "./frog.ts";
import { Garden } from "./garden.ts";
import { Hud } from "./hud.ts";
import { SONG } from "./song.ts";
import { Sparks } from "./sparks.ts";
import { between, LILY, stoneAt } from "./track.ts";

/** One pitch per seat, so that every frog has its own voice. */
const NOTES = [262, 294, 330, 349, 392, 440, 494, 523];
/** Height of a stone. */
const TOP = 0.1;
const NIGHT = { key: new Color("#a9cdf5"), sky: new Color("#7fb0c8"), low: new Color("#20382f") };
const DAWN = { key: new Color("#ffd2a0"), sky: new Color("#ffdccb"), low: new Color("#4d5a3a") };

export function createView(ctx: ViewContext): View<State> {
  return new PondView(ctx);
}

class PondView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(20, 16 / 9, 8, 70);
  private readonly key = new DirectionalLight("#ffffff", 2);
  private readonly sky = new HemisphereLight("#ffffff", "#ffffff", 1);
  private readonly frogs = new Map<number, Frog>();
  private readonly dice = new Dice();
  private readonly sparks: Sparks;
  private readonly firefly: Mesh;
  private readonly hud: Hud;
  private readonly text: Text;
  private garden: Garden | null = null;
  private readonly aside = new Map<number, { x: number; z: number }>();
  private readonly hops = new Map<number, number>();
  private readonly spot = new Vector3();
  private time = 0;
  private dawn = 0;
  private close = 0;
  private hello = 1;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.stage = new Stage(ctx.root, ctx.quality);
    const { shadowMap } = QUALITY[ctx.quality];
    this.stage.renderer.shadowMap.type = PCFShadowMap;
    this.key.castShadow = shadowMap > 0;
    this.key.shadow.mapSize.set(shadowMap || 1, shadowMap || 1);
    Object.assign(this.key.shadow.camera, { left: -11, right: 11, top: 8, bottom: -8, near: 4, far: 34 });
    this.key.shadow.normalBias = 0.03;
    this.key.position.set(-7, 14, -5);
    this.sparks = new Sparks(ctx.quality === "low" ? 70 : 200);
    this.firefly = new Mesh(new SphereGeometry(0.2, 12, 8), new MeshBasicMaterial({ color: "#fff4a8" }));
    this.firefly.visible = false;
    this.scene.background = new Color("#0c1d20");
    this.scene.add(this.key, this.sky, this.dice.group, this.sparks.mesh, this.firefly);
    for (const { id } of ctx.seats) {
      const frog = new Frog(id);
      this.frogs.set(id, frog);
      this.aside.set(id, { x: 0, z: 0 });
      this.scene.add(frog.group, frog.marker);
      ctx.dress?.(id, frog.group, { height: 1, turn: Math.PI / 2, hide: [frog.body] });
    }
    this.moveCamera(0);
    this.hud = new Hud(ctx.seats, this.text);
    ctx.root.append(this.hud.root);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, _ahead: number, events: readonly GameEvent[]): void {
    if (!this.garden) this.plant(state);
    this.time += dt;
    this.hello = Math.max(0, this.hello - dt / 3);
    for (const event of events) this.react(state, event);
    const run = (best(state) - state.start) / (RULES.goal - state.start);
    const wanted = clamp(Math.max(run, state.round / state.rounds), 0, 1);
    this.dawn += (wanted - this.dawn) * damp(0.8, dt);
    this.light();
    if (state.phase === "choose") this.ctx.audio.intensity = run > 0.75 ? 1 : run > 0.4 ? 0.5 : 0;
    this.garden?.update(this.time, this.dawn);
    this.dice.update(state, dt, this.time);
    this.sparks.update(dt);
    for (const p of state.players) this.moveFrog(state, p, dt);
    this.fly(state);
    const near = state.duel.round > 0 || (state.phase === "over" && best(state) >= RULES.goal);
    this.close += ((near && !this.ctx.reducedMotion ? 1 : 0) - this.close) * damp(3, dt);
    this.moveCamera(this.close);
    for (let i = 0; i < state.dice.length; i++) {
      const { left, top } = this.onStage(this.dice.place(i, state.dice.length), 0, 0.72);
      this.hud.placeTag(i, left, top);
    }
    if (this.hud.update(state, dt)) this.ctx.audio.tone({ freq: 880, time: 0.07, wave: "square", gain: 0.1 });
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    this.garden?.dispose();
    this.scene.traverse((o) => {
      if (!(o instanceof Mesh || o instanceof Points)) return;
      o.geometry.dispose();
      o.material.map?.dispose();
      o.material.dispose();
      if (o instanceof InstancedMesh) o.dispose();
    });
    this.key.shadow.dispose();
    this.stage.dispose();
    this.hud.root.remove();
  }

  /** The stones are known only when the match exists. */
  private plant(state: Readonly<State>): void {
    const { renderer } = this.stage;
    this.garden = new Garden(renderer, state.path, state.start, this.ctx.quality);
    this.scene.environment = this.garden.environment;
    this.scene.add(this.garden.group);
    this.firefly.visible = true;
    renderer.compile(this.scene, this.camera);
  }

  private light(): void {
    const t = this.dawn ** 1.5;
    this.key.color.lerpColors(NIGHT.key, DAWN.key, t);
    this.key.intensity = lerp(2, 3.3, t);
    this.sky.color.lerpColors(NIGHT.sky, DAWN.sky, t);
    this.sky.groundColor.lerpColors(NIGHT.low, DAWN.low, t);
    this.sky.intensity = lerp(1.15, 1.7, t);
    this.scene.environmentIntensity = lerp(0.55, 0.8, t);
  }

  private moveFrog(state: Readonly<State>, p: Readonly<Player>, dt: number): void {
    const frog = this.frogs.get(p.seat);
    const aside = this.aside.get(p.seat);
    if (!frog || !aside) return;
    const { pose, reach } = this.pose(state, p);
    const here = state.players.filter((o) => o.pos === p.pos || (onLily(state, o) && onLily(state, p)));
    const i = here.indexOf(p);
    let x = 0;
    let z = 0;
    if (state.winner === p.seat) z = 0.05;
    else if (here.length > 1 || onLily(state, p)) {
      // Side by side on one stone, or around the flower.
      const a = (i / here.length) * Math.PI * 2 + 0.5;
      const far = onLily(state, p) ? 0.98 : here.length > 4 ? 0.8 : here.length > 2 ? 0.52 : 0.36;
      x = Math.cos(a) * far;
      z = Math.sin(a) * far;
    }
    aside.x += (x - aside.x) * damp(9, dt);
    aside.z += (z - aside.z) * damp(9, dt);
    pose.x += aside.x;
    pose.z += aside.z;
    frog.update(pose, dt, this.time, reach, Math.min(1, this.hello * 2));
    frog.marker.quaternion.copy(this.camera.quaternion);
  }

  /** Where a frog is now. The match says where it starts and ends, and this fills the way between. */
  private pose(state: Readonly<State>, p: Readonly<Player>): { pose: Pose; reach: number } {
    const m = p.move;
    const { age, phase } = state;
    let from = p.pos;
    let to = p.pos;
    let t = 0;
    let high = 0;
    let spin = 0;
    let reach = 0;
    if (m && phase === "hop") {
      const done = Math.min(m.steps, age / RULES.hop);
      from = p.pos + Math.floor(done);
      to = Math.min(p.pos + m.steps, from + 1);
      t = done - Math.floor(done);
      high = 0.55;
      this.croak(p, Math.ceil(done));
    } else if (m && phase === "zip" && m.zip > 0) {
      to = p.pos + m.zip;
      t = clamp((age - 0.3) / (RULES.zip - 0.38), 0, 1) ** 2;
      const a = stoneAt(from);
      const b = stoneAt(to);
      const far = Math.max(0, Math.hypot(b.x - a.x, b.z - a.z) - 0.6);
      reach = far * Math.min(1, age / 0.2) * (1 - t);
      high = 0.3;
    } else if (m && phase === "knock" && m.knockedBy.length > 0) {
      to = Math.max(state.start, p.pos - RULES.knock);
      t = clamp(age / (RULES.knockTime - 0.15), 0, 1);
      high = 1.5;
      spin = t * Math.PI * 2;
    } else if (m && phase === "land" && m.slide !== 0) {
      t = clamp((age - 0.12) / (RULES.land - 0.3), 0, 1);
      if (m.slide > 0) {
        to = p.pos + m.slide;
        high = 1.7;
      } else {
        // Slides back from stone to stone.
        const done = Math.min(-m.slide, p.pos - state.start) * t;
        from = p.pos - Math.floor(done);
        to = Math.max(state.start, from - 1);
        t = done - Math.floor(done);
      }
    } else if (onLily(state, p) && !isHome(p)) {
      to = RULES.goal;
      t = phase === "duel" && state.duel.round === 1 ? Math.min(1, age / 0.8) : 1;
      high = 1.7;
    }
    // In the decider everyone who leaps goes straight up, and comes down on the same place.
    const leapt = phase === "duel" ? (state.duel.leaps[state.duel.tied.indexOf(p.seat)] ?? null) : null;
    const leap = leapt === null ? 0 : Math.sin(clamp((age - leapt) / 0.5, 0, 1) * Math.PI) * 1.1;
    const { x, z } = between(from, to, t);
    const y = TOP + Math.sin(t * Math.PI) * high + leap;
    // Looks along the path. A frog that goes backwards keeps looking forwards.
    const a = stoneAt(Math.min(from, to));
    const b = stoneAt(from === to ? from + 1 : Math.max(from, to));
    const facing = onLily(state, p) ? -Math.PI / 2 : Math.atan2(-(b.z - a.z), b.x - a.x);
    return { pose: { x, y, z, spin, face: facing }, reach };
  }

  /** One croak for each hop. */
  private croak(p: Readonly<Player>, hop: number): void {
    if (this.hops.get(p.seat) === hop || hop === 0) return;
    this.hops.set(p.seat, hop);
    const freq = (NOTES[p.seat] as number) * (1 + hop * 0.06) * (0.98 + Math.random() * 0.04);
    const pan = clamp(stoneAt(p.pos + hop).x / 12, -0.7, 0.7);
    this.ctx.audio.tone({ freq, to: freq * 1.5, time: 0.09, gain: 0.13, pan });
    this.ctx.audio.noise({ time: 0.03, from: 1500, gain: 0.05, pan });
  }

  private fly(state: Readonly<State>): void {
    const { duel, phase, age } = state;
    this.firefly.visible = phase === "duel";
    if (phase !== "duel") return;
    // Crosses the middle of the lily exactly at `duel.at`, always at the same speed.
    this.firefly.position.set(LILY.x + (age - duel.at) * 1.7, 1.15, LILY.z);
    if (Math.random() < 0.3) this.sparks.burst(this.firefly.position.x, 1.1, LILY.z, ["#fff4a8"], 1, 0.4, 0.4, 0.5);
  }

  private react(state: Readonly<State>, event: GameEvent): void {
    const { audio } = this.ctx;
    const p = event.seat === undefined ? undefined : playerAt(state, event.seat);
    const at = stoneAt(p?.pos ?? 0);
    const color = p ? seatLook(p.seat).color : "#fff3d6";
    const note = p ? (NOTES[p.seat] as number) : 262;
    const pan = clamp(at.x / 12, -0.7, 0.7);
    const pop = (text: string) => {
      if (!p) return;
      const { left, top } = this.onStage(at.x, at.z, 0);
      this.hud.pop(text, p.seat, clamp(left, 200, STAGE_WIDTH - 200), Math.max(260, top));
    };
    switch (event.type) {
      case "roll":
        this.hops.clear();
        for (let i = 0; i < state.dice.length; i++) {
          const delay = 0.3 + i * 0.08;
          audio.tone({ freq: 520 + i * 60, to: 300, time: 0.07, gain: 0.2, delay });
          audio.noise({ time: 0.12, from: 900, to: 400, gain: 0.12, delay: delay + 0.12 });
        }
        break;
      case "ready":
        audio.tone({ freq: note * 2, to: note * 2.5, time: 0.08, gain: 0.16 });
        break;
      case "show":
        audio.noise({ time: 0.2, from: 600, to: 2600, gain: 0.12 });
        for (const [i, freq] of [392, 523].entries()) audio.tone({ freq, time: 0.2, gain: 0.16, delay: i * 0.08 });
        break;
      case "zip":
        if (!state.players.some((o) => o.move?.zip)) break;
        audio.tone({ freq: 300, to: 1300, time: 0.22, wave: "square", gain: 0.1 });
        audio.noise({ time: 0.12, from: 2200, gain: 0.15, delay: 0.2 });
        break;
      case "knocked": {
        audio.tone({ freq: 620, to: 170, time: 0.4, wave: "square", gain: 0.13, pan });
        audio.tone({ freq: 190, to: 80, time: 0.2, gain: 0.35, pan });
        audio.noise({ time: 0.1, from: 1800, to: 600, gain: 0.25, pan });
        this.sparks.burst(at.x, 0.6, at.z, [color, "#fff3d6"], 18, 4.5, 0.7, 1.2);
        pop(`−${RULES.knock}`);
        break;
      }
      case "lantern":
        for (const [i, freq] of [784, 988, 1175].entries())
          audio.tone({ freq, time: 0.2, gain: 0.12, delay: i * 0.06, pan });
        this.sparks.burst(at.x, 0.7, at.z, ["#ffd37a", "#fff3d6"], 14, 2.6, 0.7);
        pop(this.text.plusCard);
        break;
      case "toadstool":
        audio.tone({ freq: 220, to: 880, time: 0.35, gain: 0.28, pan });
        this.sparks.burst(at.x, 0.4, at.z, ["#d9774a", "#fbeed2"], 12, 3.4, 0.6);
        pop(`+${RULES.toadstool}`);
        break;
      case "slime":
        audio.tone({ freq: 500, to: 130, time: 0.5, gain: 0.2, pan });
        audio.noise({ time: 0.4, from: 900, to: 300, gain: 0.12, pan });
        this.sparks.burst(at.x, 0.3, at.z, ["#a9cc4c"], 10, 2.4, 0.5);
        pop(`−${RULES.slime}`);
        break;
      case "gift":
        audio.tone({ freq: 1175, to: 1568, time: 0.25, gain: 0.1, pan, delay: 0.5 });
        this.sparks.burst(at.x, 1.3, at.z, ["#fff4a8"], 10, 1.4, 0.9);
        pop(this.text.giftCard);
        break;
      case "duel":
        audio.intensity = 1;
        this.hud.say(this.text.tie, 1.8, this.text.leapNow);
        break;
      case "leap":
        audio.tone({ freq: note * 1.5, to: note * 3, time: 0.16, gain: 0.22 });
        break;
      case "duelEnd":
        if (state.duel.tied.length > 1) this.hud.say(this.text.again, 1.6, this.text.tooClose);
        else this.hud.say(this.hud.misses(state), 1.6, "", seatLook(state.duel.tied[0] as number).color);
        break;
      case "won": {
        if (!p) break;
        const others = state.players.filter((o) => o !== p && isHome(o)).length;
        const furthest = others > 0 && state.duel.round === 0;
        const reason = this.text.won[onLily(state, p) ? (furthest ? "furthest" : "home") : "sunrise"];
        audio.intensity = 0;
        this.hud.say(this.hud.name(p.seat), RULES.over + 2, reason, color);
        this.sparks.burst(at.x, 0.8, at.z, [color, "#fff3d6", "#f6d9e2"], 60, 6, 1.5, 1.6);
        for (const [i, freq] of [392, 494, 587, 784, 988].entries())
          audio.tone({ freq, time: 0.45, wave: "square", gain: 0.12, delay: i * 0.09 });
        break;
      }
    }
  }

  private onStage(x: number, z: number, down: number): { left: number; top: number } {
    this.spot.set(x, 0.1, z + down).project(this.camera);
    return { left: (this.spot.x * 0.5 + 0.5) * STAGE_WIDTH, top: (0.5 - this.spot.y * 0.5) * STAGE_HEIGHT };
  }

  /** Stands still, and goes to the lily for the end. */
  private moveCamera(close: number): void {
    const x = LILY.x * close;
    const far = lerp(1, 0.42, close);
    const z = lerp(-0.72, LILY.z - 0.85, close);
    this.camera.position.set(x, 25 * far, z + 18.6 * far);
    this.camera.lookAt(x, 0, z);
    this.camera.updateMatrixWorld();
  }
}
