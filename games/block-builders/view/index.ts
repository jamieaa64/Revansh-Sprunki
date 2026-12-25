import { clamp, damp, type GameEvent, lerp, seatLook, type View, type ViewContext } from "@gamerr/kit";
import { QUALITY, Stage } from "@gamerr/kit/stage";
import {
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  Mesh,
  MeshLambertMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  Vector3,
} from "three";
import {
  aim,
  type Crab,
  held,
  housed,
  mapOf,
  puddle,
  rectOf,
  STAGE,
  type State,
  type Thing,
  target,
  workSeconds,
} from "../sim/index.ts";
import { FIELD, gap } from "../sim/maps.ts";
import { wayTo } from "../sim/paths.ts";
import { RULES } from "../sim/rules.ts";
import type { Text } from "../text/en.ts";
import { texts } from "../text/index.ts";
import { Block, PIER_END, sea } from "./block.ts";
import { buildCrab, type CrabModel, guest } from "./crab.ts";
import { Effects } from "./effects.ts";
import { FERRY_Z, Ferry } from "./ferry.ts";
import { Goods } from "./goods.ts";
import { House } from "./house.ts";
import { Hud } from "./hud.ts";
import { PAINT } from "./paint.ts";
import { SONG } from "./song.ts";

const DUST = ["#d8c6a2", "#b9a582", PAINT.cream];
const WOOD = ["#e2b577", PAINT.wood, "#9a6936"];
const CLAY = [PAINT.clay, "#d4683c", "#8f3d20"];
const WET = ["#7cc7de", "#d9efe6", "#3aa3c8"];

interface Walker {
  mesh: Mesh;
  x: number;
  z: number;
  wait: number;
  /** Index of the plot, or -1 for the beach. */
  plot: number;
  home: boolean;
}

export function createView(ctx: ViewContext): View<State> {
  return new IslandView(ctx);
}

class IslandView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly text: Text;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(24.5, 16 / 9, 10, 170);
  private readonly look = new Vector3(0, 0, 0.9);
  private readonly sun = new DirectionalLight("#fff0d2", 3);
  private readonly sky = new HemisphereLight("#cfe4f2", "#8a6a4c", 1.35);
  private readonly paint = new MeshLambertMaterial({ vertexColors: true });
  private readonly seaTime = { value: 0 };
  private readonly gloom = { value: 0 };
  private readonly water = sea(this.seaTime, this.gloom);
  private readonly effects: Effects;
  private readonly goods = new Goods(this.paint);
  private readonly ferry = new Ferry(this.paint);
  private readonly walkers: Walker[] = [];
  private readonly people: ReadonlySet<number>;
  private crabs: CrabModel[] = [];
  private walk: number[] = [];
  private block: Block | null = null;
  private houses: House[] = [];
  private hud: Hud | null = null;
  private day = -1;
  private time = 0;
  private shake = 0;
  private flash = 0;
  private spotlight = 1;
  private smoke = 0;
  private knocks = 0;
  private readonly at = new Vector3();
  private readonly tone = new Color();

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.people = new Set(ctx.seats.filter((s) => !s.bot).map((s) => s.id));
    this.stage = new Stage(ctx.root, ctx.quality);
    const { shadowMap } = QUALITY[ctx.quality];
    this.stage.renderer.shadowMap.type = PCFShadowMap;
    this.sun.castShadow = shadowMap > 0;
    this.sun.shadow.mapSize.set(shadowMap || 1, shadowMap || 1);
    Object.assign(this.sun.shadow.camera, { left: -27, right: 27, top: 18, bottom: -18, near: 10, far: 90 });
    this.sun.shadow.normalBias = 0.05;
    this.sun.shadow.bias = -0.0006;
    this.scene.background = new Color(PAINT.deep);
    this.scene.fog = new Fog(PAINT.deep, 76, 120);
    this.aimCamera(0);
    this.camera.updateMatrixWorld();
    this.effects = new Effects(this.camera.quaternion.clone(), ctx.quality === "low");
    this.scene.add(this.sun, this.sky, this.water, this.effects.group, this.goods.group, this.ferry.group);
    for (let i = 0; i < 6; i++) {
      const mesh = new Mesh(guest(i), this.paint);
      mesh.castShadow = QUALITY[ctx.quality].scale === 1;
      mesh.visible = false;
      this.scene.add(mesh);
      this.walkers.push({ mesh, x: 0, z: 0, wait: 0, plot: -1, home: false });
    }
  }

  render(state: Readonly<State>, dt: number, ahead: number, events: readonly GameEvent[]): void {
    this.time += dt;
    if (!this.hud) this.begin(state);
    if (this.day !== state.day) this.newDay(state);
    for (const e of events) this.react(state, e);
    this.spotlight = Math.max(0, this.spotlight - dt / 3);
    this.flash = Math.max(0, this.flash - dt * 1.6);
    this.seaTime.value = this.time;
    const moving = state.phase === "work" ? ahead : 0;
    this.workSounds(state);
    this.effects.begin();
    state.crabs.forEach((c, i) => {
      this.drawCrab(state, c, i, moving, dt);
    });
    this.drawThings(state, moving);
    this.drawPlots(state, dt);
    this.drawTrouble(state, dt);
    this.drawFerry(state, dt);
    this.light(state, dt);
    this.effects.end(dt, state.phase === "work" && this.stormy(state));
    this.aimCamera(dt);
    this.hud?.update(state, dt);
    const late = state.phase === "work" ? 1 - state.clock / workSeconds(state) : 0.4;
    this.ctx.audio.intensity = state.phase === "dock" ? 0.3 : state.clock < 20 ? 0.9 : late > 0.35 ? 0.4 : 0.1;
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    this.block?.dispose();
    for (const h of this.houses) h.dispose();
    this.goods.dispose();
    this.ferry.dispose();
    this.effects.dispose();
    this.scene.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.geometry.dispose();
      for (const m of [o.material].flat()) m.dispose();
      if ("isInstancedMesh" in o) (o as unknown as { dispose(): void }).dispose();
    });
    this.paint.dispose();
    this.sun.dispose();
    this.stage.dispose();
    this.hud?.root.remove();
  }

  private begin(state: Readonly<State>): void {
    this.hud = new Hud(state, this.text);
    this.ctx.root.append(this.hud.root);
    this.crabs = state.crabs.map((c) => {
      const model = buildCrab(c.seat, this.paint, QUALITY[this.ctx.quality].scale === 1);
      this.scene.add(model.group, model.marker);
      this.ctx.dress?.(c.seat, model.body, { height: 1.72, y: 0.24, turn: Math.PI / 2, hide: [model.shell] });
      return model;
    });
    this.walk = state.crabs.map(() => 0);
    this.newDay(state);
    this.stage.renderer.compile(this.scene, this.camera);
    this.ctx.audio.play(SONG);
  }

  private newDay(state: Readonly<State>): void {
    this.day = state.day;
    this.spotlight = 1;
    if (this.block) {
      this.scene.remove(this.block.group);
      this.block.dispose();
    }
    for (const h of this.houses) {
      this.scene.remove(h.group);
      h.dispose();
    }
    const map = mapOf(state);
    this.block = new Block(map, state.plots.length, this.paint);
    this.scene.add(this.block.group);
    this.houses = state.plots.map((p, i) => {
      const house = new House(p, 100 + state.day * 17 + i * 5, this.paint);
      const { x, z } = rectOf(state, p);
      house.group.position.set(x, 0, z);
      this.scene.add(house.group);
      return house;
    });
    for (const w of this.walkers) w.mesh.visible = false;
    this.ferry.update(0, map.pier, state.plots.length, this.time, 0, true);
    this.hud?.day(
      state,
      state.plots.map((p, i) => {
        const { x, z } = rectOf(state, p);
        return this.onScreen(x, (this.houses[i] as House).top + 0.5, z);
      }),
    );
  }

  private onScreen(x: number, y: number, z: number): { x: number; y: number } {
    this.at.set(x, y, z).project(this.camera);
    return { x: (this.at.x + 1) * 960, y: (1 - this.at.y) * 540 };
  }

  // ---- Everything that moves -------------------------------------------------------------------------------

  private drawCrab(state: Readonly<State>, c: Readonly<Crab>, i: number, ahead: number, dt: number): void {
    const model = this.crabs[i] as CrabModel;
    const x = c.x + c.vx * ahead;
    const z = c.z + c.vz * ahead;
    const speed = Math.hypot(c.vx, c.vz);
    const load = held(state, c);
    this.walk[i] = (this.walk[i] as number) + speed * dt * 2.6;
    const t = this.walk[i] as number;
    const { group, body, legs, claws, marker } = model;
    const busy = c.work !== "";
    const swing = busy ? Math.sin(this.time * 19 + i) : 0;
    group.position.set(x, 0, z);
    group.rotation.y = -c.angle + (c.stun > 0 ? Math.sin(this.time * 24) * 0.5 : 0);
    const step = Math.min(1, speed / 6);
    body.position.y = Math.abs(Math.sin(t)) * 0.1 * step + (busy ? Math.max(0, swing) * 0.12 : 0);
    const lean = c.dash > 0 ? -0.2 : -0.05 * step;
    body.rotation.z += (lean - body.rotation.z) * damp(18, dt);
    body.rotation.x = Math.sin(t) * 0.05 * step;
    legs[0].rotation.y = Math.sin(t) * 0.24 * step;
    legs[1].rotation.y = -Math.sin(t) * 0.24 * step;
    const lift = load ? (load.kind === "beam" ? 0.75 : 1.15) : 0;
    claws.forEach((claw, k) => {
      const idle = Math.sin(this.time * 2.2 + i + k * 2) * 0.08;
      const work = busy ? (k === 0 ? swing : -swing) * 0.75 + 0.3 : 0;
      claw.rotation.z += (lift + idle + work - claw.rotation.z) * damp(busy ? 40 : 16, dt);
      claw.rotation.y = (k === 0 ? 1 : -1) * (load ? 0.1 : -0.25);
    });
    this.effects.shadow(x, z, 3.1);
    const person = this.people.has(c.seat);
    const { color } = seatLook(c.seat);
    const top = load ? (load.kind === "goat" ? 4.5 : load.kind === "beam" ? 2.9 : 3.9) : 2.6;
    marker.position.set(x, top + this.spotlight * 0.7, z);
    marker.quaternion.copy(this.camera.quaternion);
    marker.scale.setScalar(1 + this.spotlight * 0.9);
    // A star over the head while it cannot move.
    marker.rotation.z += c.stun > 0 ? Math.sin(this.time * 20) * 0.4 : 0;
    if (!person || state.phase !== "work" || c.stun > 0) return;
    if (!load) {
      const what = target(state, c);
      if (what?.kind === "thing") this.effects.ring(what.thing.x, what.thing.z, 1.35, color);
      else if (what?.kind === "stand") {
        const s = what.stand;
        this.effects.ring(s.x, s.z + s.d + 0.45, 0.8, color);
      } else if (what?.kind === "job" && what.job.kind === "pipe") {
        this.effects.ring(what.job.pipe.x, what.job.pipe.z, 1.35, color);
      } else if (what) {
        // Rubble, a house to hammer or the saw: where the crab touches it.
        const r =
          what.kind === "rubble"
            ? rectOf(state, what.plot)
            : what.job.kind === "hammer"
              ? rectOf(state, what.job.plot)
              : mapOf(state).saw;
        this.effects.ring(clamp(c.x, r.x - r.w, r.x + r.w), clamp(c.z, r.z - r.d, r.z + r.d), 0.8, color);
      }
    } else if (load.kind !== "beam") {
      const way = aim(state, c, load.kind);
      this.effects.ring(way.toX, way.toZ, way.crab >= 0 || way.plot >= 0 ? 1.5 : 0.6, color);
    }
  }

  private drawThings(state: Readonly<State>, ahead: number): void {
    const { goods, effects } = this;
    goods.begin();
    for (const t of state.things) {
      const c = state.crabs[t.by[0] ?? -1];
      if (t.fly) {
        const f = t.fly;
        const p = Math.min(1, f.t + ahead / f.time);
        const x = lerp(f.fromX, f.toX, p);
        const z = lerp(f.fromZ, f.toZ, p);
        const y = 1.7 * (1 - p) + (f.crab >= 0 ? 1.7 * p : 0.2) + Math.sin(p * Math.PI) * (1.4 + f.time * 1.6);
        goods.put(t, x, y, z, t.angle + p * 5, p * (t.kind === "door" ? 6.28 : 3), 0);
        effects.shadow(x, z, 1.7);
      } else if (t.kind === "beam" && c) {
        const other = state.crabs[t.by[1] ?? -1];
        const x = t.x + ((c.vx + (other?.vx ?? c.vx)) / 2) * ahead;
        const z = t.z + ((c.vz + (other?.vz ?? c.vz)) / 2) * ahead;
        goods.put(t, x, other ? 1.35 : 0.72, z, t.angle, other ? 0 : -0.34, 0);
        if (!other && Math.sin(this.time * 7) > -0.4)
          effects.ring(
            t.x + Math.cos(t.angle) * RULES.beamLength * 0.56,
            t.z + Math.sin(t.angle) * RULES.beamLength * 0.56,
            0.95,
            "#fff6dd",
          );
      } else if (c) {
        const x = c.x + c.vx * ahead + Math.cos(c.angle) * 0.35;
        const z = c.z + c.vz * ahead + Math.sin(c.angle) * 0.35;
        const bob = Math.sin(this.time * 12) * 0.03 * Math.min(1, Math.hypot(c.vx, c.vz) / 5);
        const kick = t.goat ? Math.sin(this.time * 21) * 0.14 : 0;
        goods.put(t, x, 1.85 + bob, z, t.kind === "door" ? 0 : c.angle, kick, t.kind === "door" ? -0.35 : kick);
      } else if (t.goat) {
        const trot = t.goat.rest > 0 || t.goat.eat > 0 ? 0 : 1;
        const bite = t.goat.eat > 0 ? Math.sin(this.time * 16) * 0.12 - 0.2 : 0;
        goods.put(t, t.x, Math.abs(Math.sin(this.time * 11)) * 0.18 * trot, t.z, t.angle, bite, 0);
        effects.shadow(t.x, t.z, 2.8);
      } else {
        const drop = Math.max(0, 1 - t.age * 7) * 0.5;
        if (t.kind === "door") goods.put(t, t.x, 0.12, t.z + 0.6, 0, 0, -1.2);
        else goods.put(t, t.x, drop, t.z, t.kind === "beam" ? t.angle : t.id * 0.7, 0, 0);
        effects.shadow(t.x, t.z, t.kind === "beam" ? 3.4 : 2.1);
      }
    }
    goods.end();
  }

  private drawPlots(state: Readonly<State>, dt: number): void {
    const { flames, puffs } = this.effects;
    this.smoke += dt;
    const puff = this.smoke > 0.09;
    if (puff) this.smoke = 0;
    state.plots.forEach((p, i) => {
      const house = this.houses[i] as House;
      const { x, z } = rectOf(state, p);
      const worked =
        state.phase === "work" &&
        state.crabs.some((c) => c.work === "hammer" && gap(rectOf(state, p), c.x, c.z) < RULES.reach);
      house.update(p, dt, this.time, worked);
      if (!puff) return;
      if (p.fire >= 0) {
        for (let k = 0; k < 3; k++)
          flames.add(
            {
              x: x + (Math.random() - 0.5) * 3.8,
              y: house.top - 1 + Math.random(),
              z: z + 0.4 + (Math.random() - 0.5) * 2,
            },
            [(Math.random() - 0.5) * 0.8, 2.2 + Math.random() * 2, 0],
            { color: Math.random() < 0.5 ? "#ff7a1f" : "#ffc02e", size: 1.4 + Math.random(), time: 0.5, drag: 0.4 },
          );
        puffs.add({ x, y: house.top + 1, z }, [0.8, 2.6, -0.6], { color: "#3a3230", size: 2.6, time: 1.5, drag: 0.3 });
      } else if (p.stage === STAGE.done && Math.random() < 0.3)
        puffs.add({ x: x + 1.35, y: house.top + 1.5, z: z - 0.6 }, [0.5, 1.1, 0], {
          color: "#f4ece0",
          size: 0.9,
          time: 1.8,
          drag: 0.2,
        });
    });
  }

  private drawTrouble(state: Readonly<State>, dt: number): void {
    const { effects } = this;
    for (const p of state.pipes) {
      effects.puddle(p.x, p.z, puddle(p));
      const strong = 1 - p.fix * 0.7;
      for (let k = 0; k < 2; k++)
        if (Math.random() < dt * 90)
          effects.chips.add(
            { x: p.x, y: 0.2, z: p.z },
            [(Math.random() - 0.5) * 4, 8 * strong + 2, (Math.random() - 0.5) * 4],
            {
              color: WET[k] as string,
              size: 0.2,
              time: 0.8,
              fall: 18,
            },
          );
    }
    const g = state.gust;
    if (g && Math.random() < dt * 40) {
      effects.streaks.add(
        { x: (Math.random() - 0.5) * 44, y: 0.6 + Math.random() * 4, z: 13 - Math.random() * 14 },
        [g.x * 30, 0, g.z * 30],
        { color: "#fffaf0", size: 1, time: 0.6, drag: 0 },
      );
      effects.puffs.add(
        { x: (Math.random() - 0.5) * 42, y: 0.3, z: 10 - Math.random() * 14 },
        [g.x * 13, 0.5, g.z * 13],
        {
          color: "#e4d2ac",
          size: 1.6,
          time: 0.9,
          drag: 0,
        },
      );
    }
    if (this.block) {
      this.block.blade.rotation.z -= dt * (state.crabs.some((c) => c.work === "saw") ? 26 : 0.6);
      const { saw } = mapOf(state);
      if (state.saw.log) {
        const t = { kind: "log", sign: -1 } as Thing;
        this.goods.put(t, saw.x - 1.1 + state.saw.cut * 1.5, 1, saw.z, 0, 0, 0);
        this.goods.end();
        if (state.crabs.some((c) => c.work === "saw") && Math.random() < dt * 40)
          effects.chips.add({ x: saw.x, y: 1.5, z: saw.z }, [3 + Math.random() * 3, 3, (Math.random() - 0.5) * 3], {
            color: WOOD[0] as string,
            size: 0.13,
            time: 0.6,
            fall: 14,
          });
      }
    }
  }

  private drawFerry(state: Readonly<State>, dt: number): void {
    const map = mapOf(state);
    const all = state.plots.length;
    const total = workSeconds(state);
    const way = state.phase === "intro" ? 0 : state.phase === "work" ? (1 - state.clock / total) * 0.97 : 1;
    const landed = state.phase === "dock" || state.phase === "over";
    const past = RULES.dockSeconds - state.clock;
    let aboard = all;
    if (landed) {
      const order = [
        ...state.plots.flatMap((p, i) => (p.stage === STAGE.done ? [i] : [])),
        ...state.plots.filter((p) => p.stage !== STAGE.done).map(() => -1),
      ];
      order.forEach((plot, i) => {
        const w = this.walkers[i] as Walker;
        const start = 0.9 + i * 0.4;
        if (state.phase === "dock" && past < start) return;
        aboard--;
        if (!w.mesh.visible && !w.home) {
          w.x = map.pier;
          w.z = PIER_END;
          w.plot = plot;
          w.mesh.visible = true;
          this.ctx.audio.tone({ freq: 500 + i * 60, to: 760 + i * 60, time: 0.1, gain: 0.08 });
        }
        this.stroll(state, w, i, dt);
      });
    } else
      for (const w of this.walkers) {
        w.mesh.visible = false;
        w.home = false;
      }
    this.ferry.update(way, map.pier, Math.max(0, aboard), this.time, dt * (landed ? 2.2 : 1), false);
    if (Math.random() < dt * 6)
      this.effects.puffs.add(this.ferry.funnel, [-1.4, 1.5, 0], { color: "#e9e4dc", size: 1.5, time: 1.9, drag: 0.3 });
    if (!landed && Math.random() < dt * 14)
      this.effects.puffs.add({ x: this.ferry.stern, y: -0.7, z: FERRY_Z + Math.random() * 2 }, [-1, 0, 0.3], {
        color: PAINT.foam,
        size: 1.3,
        time: 1.4,
        drag: 0.6,
      });
  }

  private stroll(state: Readonly<State>, w: Walker, i: number, dt: number): void {
    if (w.home) return;
    const map = mapOf(state);
    const rect = map.plots[state.plots[w.plot]?.slot ?? -1];
    const beach = { x: map.pier + (i % 2 ? 1 : -1) * (0.7 + i * 0.35), z: FIELD.back - 0.9 - (i % 3) * 0.7 };
    let dir: { x: number; z: number } | null;
    if (!rect) {
      const dx = beach.x - w.x;
      const dz = beach.z - w.z;
      const d = Math.hypot(dx, dz);
      dir = d < 0.2 ? null : { x: dx / d, z: dz / d };
    } else if (w.z < FIELD.back + 1) dir = { x: 0, z: 1 };
    else {
      const d = Math.hypot(rect.x - w.x, rect.z + rect.d - w.z);
      dir = d < 1.7 ? null : gap(rect, w.x, w.z) < 1.5 ? toDoor(rect, w) : wayTo(map, w.x, w.z, rect);
      if (!dir) {
        w.home = true;
        w.mesh.visible = false;
        const house = this.houses[w.plot];
        if (house) house.wantLight = true;
        this.effects.chips.burst(rect.x, 3, rect.z + 1.6, ["#ffd34d", PAINT.bloom, PAINT.cream], 16, 5);
        for (const [k, f] of [659, 880].entries())
          this.ctx.audio.tone({ freq: f, time: 0.25, gain: 0.12, delay: k * 0.09 });
        return;
      }
    }
    const fast = dir ? 8.5 : 0;
    if (dir) {
      w.x += dir.x * fast * dt;
      w.z += dir.z * fast * dt;
      w.mesh.rotation.y = -Math.atan2(dir.z, dir.x);
    } else w.mesh.rotation.y = -Math.PI / 2 + Math.sin(this.time * 2 + i) * 0.3;
    const hop = dir ? Math.abs(Math.sin(this.time * 13 + i)) * 0.3 : 0;
    w.mesh.position.set(w.x, 0.08 + hop, w.z);
    this.effects.shadow(w.x, w.z, 1.5);
  }

  private stormy(state: Readonly<State>): boolean {
    return state.hazards.some((h) => h.kind === "bolt" && h.warned && state.now < h.at + 9);
  }

  /** Noon at the start of the day, evening when the ferry docks. Bad weather takes the colour out. */
  private light(state: Readonly<State>, dt: number): void {
    const total = workSeconds(state);
    const late =
      state.phase === "intro" ? 0 : state.phase === "work" ? clamp(1 - state.clock / total, 0, 1) ** 1.6 * 0.8 : 1;
    const bad = state.phase === "work" && (this.stormy(state) || state.gust !== null) ? 1 : 0;
    this.gloom.value += (bad - this.gloom.value) * damp(1.4, dt);
    const g = this.gloom.value;
    this.tone.set("#fff0d2").lerp(new Color("#ff9a55"), late);
    this.sun.color.copy(this.tone).lerp(new Color("#b9c8d8"), g * 0.6);
    this.sun.intensity = (3.1 - late * 0.35) * (1 - g * 0.5) + this.flash * 2.5;
    this.sky.color.set("#cfe4f2").lerp(new Color("#8d8fd0"), late * 0.7);
    this.sky.intensity = 1.35 + late * 0.05 - g * 0.15;
    this.sun.position.set(-16 - late * 14, 38 - late * 14, 10 - late * 2);
  }

  private aimCamera(dt: number): void {
    this.shake = Math.max(0, this.shake - dt * 1.8);
    const s = this.ctx.reducedMotion ? 0 : this.shake * 0.35;
    this.camera.position.set(Math.sin(this.time * 71) * s, 50, 31.5 + Math.cos(this.time * 83) * s);
    this.camera.lookAt(this.look);
  }

  // ---- What happened ---------------------------------------------------------------------------------------

  private react(state: Readonly<State>, e: GameEvent): void {
    const { audio } = this.ctx;
    const { chips, puffs } = this.effects;
    const x = e.x ?? 0;
    const z = e.z ?? 0;
    const pan = clamp(x / 28, -0.7, 0.7);
    const vary = 0.93 + Math.random() * 0.14;
    const own = 1 + (e.seat ?? 0) * 0.045;
    const thud = (freq: number, gain: number, time = 0.1) => {
      audio.tone({ freq: freq * vary, to: freq * 0.5, time, gain, pan });
      audio.noise({ time: 0.05, from: freq * 6, to: freq * 2, sharpness: 1.5, gain: gain * 0.7, pan });
    };
    const chime = (notes: readonly number[], gain = 0.13, gap = 0.08) => {
      for (const [i, freq] of notes.entries()) audio.tone({ freq, time: 0.4, gain, delay: i * gap, pan });
    };
    const smoke = (count: number, color: string, size: number) => {
      for (let i = 0; i < count; i++) {
        const a = Math.random() * 7;
        puffs.add({ x: x + Math.cos(a) * 1.4, y: 0.4, z: z + Math.sin(a) }, [Math.cos(a) * 3, 1, Math.sin(a) * 3], {
          color,
          size,
          time: 0.7,
          drag: 2,
        });
      }
    };
    switch (e.type) {
      case "go":
        this.hud?.say(this.text.go, "hammer", 1.4);
        this.horn(0.16);
        break;
      case "tick":
        audio.tone({ freq: 780, time: 0.07, wave: "square", gain: 0.08 });
        break;
      case "grab":
        audio.tone({ freq: 330 * own * vary, to: 520 * own, time: 0.07, gain: 0.12, pan });
        break;
      case "drop":
        thud(180, 0.1);
        break;
      case "throw":
        audio.noise({ time: 0.16, from: 500 * own, to: 1700, gain: 0.1, pan });
        break;
      case "catch":
        chime([660 * own, 880 * own], 0.1, 0.05);
        chips.burst(x, 2, z, [seatLook(e.seat ?? 0).color, PAINT.cream], 6, 3, 0.16);
        break;
      case "dash":
        audio.noise({ time: 0.1, from: 900 * vary, to: 2200, gain: 0.05, pan });
        smoke(3, "#dcc9a4", 1);
        break;
      case "place":
        thud(e.text === "stone" ? 210 : e.text === "tiles" ? 420 : 280, 0.2);
        chips.burst(x, 1.4, z + 1.8, e.text === "tiles" ? CLAY : e.text === "stone" ? DUST : WOOD, 6, 4, 0.2);
        break;
      case "stage":
        chime([523, 659, 784], 0.11, 0.06);
        thud(150, 0.25, 0.16);
        smoke(8, "#e4d2ac", 1.8);
        this.shake = Math.max(this.shake, 0.25);
        break;
      case "secret":
        chime([988, 1319], 0.1, 0.12);
        this.hud?.say(this.text.askPhones, "phone", 3.2);
        break;
      case "wish":
        chime([784, 988], 0.09);
        break;
      case "wrong":
        audio.tone({ freq: 190, to: 130, time: 0.28, wave: "square", gain: 0.1, pan });
        this.hud?.say(this.text.wrong, "", 1.4);
        break;
      case "house":
        chime([523, 659, 784, 1047, 1319], 0.14, 0.07);
        thud(120, 0.3, 0.2);
        this.hud?.say(this.text.home, "", 1.6);
        chips.burst(x, 3.4, z, [PAINT.bloom, "#ffd34d", PAINT.cream, PAINT.clay], 46, 8, 0.3);
        smoke(12, "#f1e3c2", 2);
        this.shake = Math.max(this.shake, 0.45);
        break;
      case "clear":
        thud(130, 0.25, 0.16);
        chips.burst(x, 0.6, z, DUST, 14, 5, 0.3);
        break;
      case "beam":
        thud(300, 0.2);
        chips.burst(x, 0.6, z, WOOD, 12, 4, 0.2);
        break;
      case "smash":
        for (let i = 0; i < 4; i++)
          audio.tone({ freq: 1500 + Math.random() * 1600, to: 700, time: 0.09, gain: 0.08, delay: i * 0.03, pan });
        chips.burst(x, 0.4, z, CLAY, 20, 5, 0.3);
        break;
      case "land":
        thud(e.text === "goat" ? 260 : 140, 0.12 + (e.power ?? 0.3) * 0.2);
        smoke(4, "#dcc9a4", 1.2);
        break;
      case "plunge":
      case "splash":
        audio.noise({ time: 0.4, from: 1500, to: 300, gain: 0.22, pan });
        chips.burst(x, e.type === "splash" ? 1.6 : -0.6, z, WET, 26, 6, 0.24);
        break;
      case "saved":
        chime([587, 784, 988], 0.12);
        smoke(10, "#e8eef0", 2.2);
        break;
      case "knock":
        thud(170, 0.24);
        chips.burst(x, 1.4, z, ["#ffd34d", PAINT.cream], 8, 4, 0.2);
        this.shake = Math.max(this.shake, 0.2);
        break;
      case "goat":
        this.bleat(pan);
        this.hud?.say(this.text.goatIn, "", 2.4);
        break;
      case "goatgrab":
      case "butt":
        this.bleat(pan);
        break;
      case "eaten":
        this.bleat(pan);
        chips.burst(x, 0.5, z, WOOD, 14, 4, 0.2);
        break;
      case "burst":
        audio.noise({ time: 0.7, from: 700, to: 2600, gain: 0.2, pan });
        this.hud?.say(this.text.burst, "", 2.6);
        break;
      case "fixed":
        chime([440, 587, 740], 0.1);
        break;
      case "warn":
        audio.tone({ freq: 440, to: 330, time: 0.5, gain: 0.12 });
        this.hud?.say(e.text === "gust" ? this.text.warnGust : this.text.warnBolt, e.text ?? "", 3);
        break;
      case "gust":
        audio.noise({ time: 3.6, from: 380, to: 900, sharpness: 2.5, gain: 0.26 });
        break;
      case "lift":
        thud(420, 0.15);
        for (let i = 0; i < 10; i++)
          chips.add(
            { x: x + Math.random() * 3 - 1.5, y: 3.4, z },
            [Math.random() * 4 - 2, 5, -11 - Math.random() * 5],
            {
              color: CLAY[i % 3] as string,
              size: 0.4,
              time: 1.3,
              fall: 9,
              drag: 0.2,
            },
          );
        break;
      case "bolt":
        this.flash = this.ctx.reducedMotion ? 0.2 : 1;
        this.shake = 0.8;
        audio.noise({ time: 0.9, from: 2600, to: 90, gain: 0.4, pan });
        audio.tone({ freq: 70, to: 36, time: 0.9, gain: 0.4 });
        for (let i = 0; i < 26; i++)
          this.effects.flames.add({ x: x + Math.sin(i * 2.3) * 0.55, y: 3.4 + i * 0.5, z }, [0, 0, 0], {
            color: "#dfe9ff",
            size: 1.3,
            time: 0.32,
          });
        this.hud?.say(this.text.fire, "fire", 3);
        break;
      case "burnt":
        thud(110, 0.26, 0.2);
        chips.burst(x, 2.4, z, ["#2b2422", PAINT.wood, "#5a4a40"], 18, 5, 0.3);
        break;
      case "dock": {
        this.horn(0.24);
        const all = state.plots.length;
        const done = state.plots.filter((p) => p.stage === STAGE.done).length;
        this.hud?.show(
          "",
          done === all ? this.text.allHoused : this.text.housed(done, all),
          "",
          state.families.length === state.day + 1 && housed(state) > 0 ? 6.4 : 4.6,
        );
        break;
      }
    }
  }

  /** Hammers and the saw, in one shared beat, so that eight crabs do not become a drone. */
  private workSounds(state: Readonly<State>): void {
    if (this.time - this.knocks < 0.165) return;
    this.knocks = this.time;
    if (state.phase !== "work") return;
    const { audio } = this.ctx;
    const c = state.crabs.find((o) => o.work === "hammer");
    if (c) {
      const freq = (700 + c.seat * 40) * (0.94 + Math.random() * 0.12);
      audio.tone({ freq, to: freq * 0.6, time: 0.05, wave: "square", gain: 0.05, pan: c.x / 40 });
      audio.noise({ time: 0.04, from: 3000, to: 900, gain: 0.12, pan: c.x / 40 });
    }
    if (state.crabs.some((o) => o.work === "saw"))
      audio.noise({ time: 0.15, from: 1900, to: 2700, sharpness: 5, gain: 0.12 });
  }

  private horn(gain: number): void {
    for (const freq of [147, 185, 220]) this.ctx.audio.tone({ freq, time: 1.1, wave: "sawtooth", gain: gain * 0.35 });
  }

  private bleat(pan: number): void {
    const base = 420 + Math.random() * 90;
    for (let i = 0; i < 6; i++)
      this.ctx.audio.tone({
        freq: base * (i % 2 ? 0.93 : 1.04),
        time: 0.075,
        wave: "sawtooth",
        gain: 0.07,
        delay: i * 0.055,
        pan,
      });
  }
}

function toDoor(r: { x: number; z: number; d: number }, w: Walker): { x: number; z: number } {
  // Around the corner first when it comes from the back.
  const front = r.z + r.d + 1.1;
  const goal = w.z < front - 0.3 && Math.abs(w.x - r.x) > 1 ? { x: w.x, z: front } : { x: r.x, z: front - 0.3 };
  const dx = goal.x - w.x;
  const dz = goal.z - w.z;
  const d = Math.hypot(dx, dz) || 1;
  return { x: dx / d, z: dz / d };
}
