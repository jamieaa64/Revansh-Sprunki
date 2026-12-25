import { clamp, damp, type GameEvent, seatLook, type View, type ViewContext } from "@gamerr/kit";
import type { Hum } from "@gamerr/kit/audio";
import { Ahead, STAGE_HEIGHT, STAGE_WIDTH, Stage, type Steps } from "@gamerr/kit/stage";
import {
  type DataTexture,
  DirectionalLight,
  Fog,
  HemisphereLight,
  InstancedMesh,
  Mesh,
  type Object3D,
  PerspectiveCamera,
  Scene,
  Vector3,
} from "three";
import { gatePoints, type Kart, leader, roadOf, type State, stages } from "../sim/index.ts";
import { type Road, sample } from "../sim/roads.ts";
import { RULES } from "../sim/rules.ts";
import type { Text } from "../text/en.ts";
import { texts } from "../text/index.ts";
import { Scarves, Wakes } from "./air.ts";
import { Gate } from "./gates.ts";
import { Hud } from "./hud.ts";
import { buildKart, inkSteps, type KartModel, pilot } from "./kart.ts";
import { buildLand, HAZE, inGorge, type Land } from "./land.ts";
import { LOOKS, type Look } from "./looks.ts";
import { place } from "./place.ts";
import { Puffs } from "./puffs.ts";
import { SONG } from "./song.ts";

/** What belongs to one road. */
interface Place {
  land: Land;
  gates: Gate[];
}

export function createView(ctx: ViewContext): View<State> {
  return new SlipstreamView(ctx);
}

class SlipstreamView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly text: Text;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(44, STAGE_WIDTH / STAGE_HEIGHT, 1, 1800);
  private readonly sun = new DirectionalLight("#ffffff", 2.4);
  private readonly fill = new HemisphereLight("#ffffff", "#b79a94", 1.5);
  private readonly steps: DataTexture = inkSteps();
  private readonly puffs: Puffs;
  private readonly hud: Hud;
  private readonly hums: { hum: Hum; seat: number }[] = [];
  private readonly models = new Map<number, KartModel>();
  private readonly fog = new Fog("#000000", HAZE[0], HAZE[1]);
  private readonly next = new Ahead<Place>();
  private look: Look = LOOKS.saddlePass;
  private land: Land | null = null;
  private gates: Gate[] = [];
  private scarves: Scarves | null = null;
  private wakes: Wakes | null = null;
  private stageShown = -1;
  private time = 0;
  /** How far the camera is behind the leader, and how far to the side. */
  private back = 40;
  private aside = 0;
  private shake = 0;
  private push = 0;
  private spotlight = 1;
  private readonly at = new Vector3();
  private readonly neck = new Vector3();
  private readonly target = new Vector3();

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.stage = new Stage(ctx.root, ctx.quality);
    // Shadows are drawn by hand, flat and hard as in a print. So the picture is the same on every TV.
    this.stage.renderer.shadowMap.enabled = false;
    this.puffs = new Puffs(ctx.quality === "low" ? 90 : 180);
    this.scene.add(this.sun, this.sun.target, this.fill, this.puffs.mesh);
    this.scene.fog = this.fog;
    for (const { id } of ctx.seats) {
      const model = buildKart(id, this.steps);
      this.models.set(id, model);
      this.scene.add(model.group, model.marker, model.shadow);
      ctx.dress?.(id, model.body, pilot(model));
    }
    this.hud = new Hud(ctx.seats, this.text);
    ctx.root.append(this.hud.root);
    // Engines only for people. Eight at once are a drone.
    for (const { id, bot } of ctx.seats)
      if (!bot && this.hums.length < 4) this.hums.push({ hum: ctx.audio.hum("sawtooth"), seat: id });
  }

  render(state: Readonly<State>, dt: number, ahead: number, events: readonly GameEvent[]): void {
    this.time += dt;
    if (state.stage !== this.stageShown) this.build(state);
    const road = roadOf(state);
    const moving = state.phase === "race" ? ahead : 0;
    // Markers are larger for the first two seconds, so that everybody finds their kart.
    this.spotlight = Math.max(0, this.spotlight - dt / 2);
    this.moveCamera(state, road, dt, moving);
    state.karts.forEach((kart, i) => {
      this.moveKart(road, kart, i, dt, moving);
    });
    for (const event of events) this.react(state, road, event);
    this.wakes?.update(road, state.karts, this.time, dt, moving);
    this.gates.forEach((gate, i) => {
      gate.update((state.passed[i] ?? 0) > 0, dt);
    });
    for (const { hum, seat } of this.hums) {
      const kart = state.karts.find((k) => k.seat === seat);
      const speed = kart ? kart.speed / RULES.topSpeed : 0;
      hum.set(52 + speed * 66 + (kart && kart.boost > 0 ? 34 : 0) + seat * 3, state.phase === "race" ? 0.02 : 0);
    }
    const front = leader(state);
    const next = road.gates[Math.min(front.gate, road.gates.length - 1)] as number;
    const near = state.phase === "race" && next - front.s < 170;
    const last = front.gate >= road.gates.length - 1;
    this.ctx.audio.intensity = near ? (last ? 1 : 0.6) : 0;
    this.puffs.update(dt);
    const pays = gatePoints(state, Math.min(front.gate, road.gates.length - 1));
    this.hud.update(state, dt, pays, (seat) => this.onStage(seat));
    if (state.phase === "table" && state.stage + 1 < stages(state)) {
      const after = { ...state, stage: state.stage + 1 };
      this.next.work(String(after.stage), () => this.placeSteps(after));
    }
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    for (const { hum } of this.hums) hum.stop();
    this.clear()();
    for (const m of this.models.values()) for (const root of [m.group, m.marker, m.shadow]) free(root);
    this.puffs.dispose();
    this.steps.dispose();
    this.stage.dispose();
    this.hud.root.remove();
  }

  private *placeSteps(state: Readonly<State>): Steps<Place> {
    const road = roadOf(state);
    const look = LOOKS[road.id];
    const land = yield* buildLand(road, look, this.ctx.quality !== "low");
    yield;
    const gates: Gate[] = [];
    for (const [i, s] of road.gates.entries()) {
      const finish = i === road.gates.length - 1 ? this.text.finish : null;
      gates.push(new Gate(road, s, look, gatePoints(state, i), finish));
      yield;
    }
    for (const root of [land.root, land.sky, ...gates.map((g) => g.root)])
      yield* this.stage.load(root, this.scene, this.camera);
    return { land, gates };
  }

  private build(state: Readonly<State>): void {
    const freeOld = this.clear();
    const first = this.stageShown < 0;
    this.stageShown = state.stage;
    const road = roadOf(state);
    this.look = LOOKS[road.id];
    const { look } = this;
    this.fog.color.set(look.haze);
    this.sun.color.set(look.light);
    const { land, gates } = this.next.take(String(state.stage), () => this.placeSteps(state));
    this.land = land;
    this.gates = gates;
    land.lay(state.obstacles);
    this.scene.add(land.root, land.sky, ...gates.map((g) => g.root));
    for (const { shadow, body, head } of this.models.values()) {
      shadow.material.color.set(look.shadow);
      body.rotation.set(0, 0, 0);
      head.rotation.set(0, 0, 0);
    }
    this.scarves = new Scarves(state.karts);
    this.wakes = new Wakes(state.karts.length, look.line);
    this.scene.add(this.scarves.mesh, this.wakes.mesh);
    this.back = 26;
    this.aside = 0;
    this.spotlight = 1;
    this.stage.renderer.compile(this.scene, this.camera);
    freeOld();
    this.ctx.audio.intensity = 0;
    this.ctx.audio.play(SONG);
    if (!first) this.hud.say(this.text.roads[road.id], 2.2);
  }

  /**
   * Takes the old road out of the scene. The returned function frees its memory. Call that when the next
   * road is built, so that the next one can use the same shaders.
   */
  private clear(): () => void {
    const old: Object3D[] = [...this.gates.map((g) => g.root)];
    if (this.land) old.push(this.land.root, this.land.sky);
    const air = [this.scarves, this.wakes];
    this.scene.remove(...old);
    for (const a of air) if (a) this.scene.remove(a.mesh);
    this.land = null;
    this.gates = [];
    return () => {
      for (const root of old) free(root);
      for (const a of air) a?.dispose();
    };
  }

  private moveKart(road: Road, kart: Kart, i: number, dt: number, ahead: number): void {
    const model = this.models.get(kart.seat);
    if (!model) return;
    const s = kart.s + (kart.lift > 0 ? 0 : kart.speed * Math.cos(kart.course) * ahead);
    const d = kart.d + (kart.speed * Math.sin(kart.course) + kart.shove) * ahead;
    const y = Math.max(0, kart.y + kart.vy * ahead);
    const yaw = sample(road.angle, s) + kart.angle;
    const pitch = (sample(road.y, s + 2) - sample(road.y, s - 2)) / 4;
    place(road, s, d, y, this.at);
    const { group, body, head, marker, shadow, balloon } = model;
    group.position.copy(this.at);
    group.rotation.set(0, -yaw, Math.atan(pitch) + clamp(kart.vy * 0.018, -0.3, 0.3), "YXZ");
    // The victim of a ram spins once.
    const spin =
      kart.shield > RULES.shieldSeconds - 0.45 && kart.lift <= 0 ? (RULES.shieldSeconds - kart.shield) / 0.45 : 0;
    group.rotation.y -= spin * Math.PI * 2;
    const jolt = kart.onVerge && y === 0 ? Math.sin(this.time * 55 + i) * 0.09 : Math.sin(this.time * 31 + i) * 0.02;
    body.position.y = jolt + (kart.boost > 0 ? 0.08 : 0);
    body.rotation.x += (kart.steer * 0.17 - body.rotation.x) * damp(12, dt);
    body.rotation.z += ((kart.boost > 0 ? 0.13 : kart.braking ? -0.09 : 0) - body.rotation.z) * damp(10, dt);
    head.rotation.x += (kart.steer * 0.3 - head.rotation.x) * damp(10, dt);
    // Tucked in behind somebody, the driver ducks.
    head.position.x += ((kart.air > 0 ? -0.45 : -0.75) - head.position.x) * damp(8, dt);
    head.position.y += ((kart.air > 0 ? 2.25 : 2.55) - head.position.y) * damp(8, dt);
    balloon.visible = kart.lift > 0;

    this.neck.set(this.at.x - Math.cos(yaw) * 1.25, this.at.y + 2.15 + jolt, this.at.z - Math.sin(yaw) * 1.25);
    this.scarves?.set(i, kart, this.neck, yaw, pitch, this.time, dt);

    shadow.visible = !inGorge(road, s);
    place(road, s, d + y * 0.6, 0.09, shadow.position);
    shadow.position.x += y * 0.4;
    shadow.rotation.set(0, -yaw, Math.atan(pitch), "YXZ");

    const away = this.camera.position.distanceTo(this.at);
    marker.position.set(this.at.x, this.at.y + 4.1 + body.position.y, this.at.z);
    marker.quaternion.copy(this.camera.quaternion);
    marker.scale.setScalar((0.32 + away / 95) * (1 + this.spotlight * 0.5));
    marker.visible = kart.lift <= 0;

    if (ahead > 0 || kart.speed > 1) this.trail(road, kart, yaw, y, dt);
  }

  private trail(road: Road, kart: Kart, yaw: number, y: number, dt: number): void {
    const boosting = kart.boost > 0;
    const wanted = (boosting ? 26 : 0) + (kart.onVerge && y === 0 ? 24 : 0) + (kart.braking && y === 0 ? 12 : 0);
    if (Math.random() > wanted * dt) return;
    const side = Math.random() < 0.5 ? -1.1 : 1.1;
    this.target.set(
      this.at.x - Math.cos(yaw) * 2.2 - Math.sin(yaw) * side,
      this.at.y + 0.5,
      this.at.z - Math.sin(yaw) * 2.2 + Math.cos(yaw) * side,
    );
    const color = boosting ? (Math.random() < 0.5 ? this.look.line : seatLook(kart.seat).color) : this.look.dust;
    const keep = kart.speed * (boosting ? 0.45 : 0.25);
    const a = sample(road.angle, kart.s);
    this.puffs.add(
      this.target,
      { x: Math.cos(a) * keep, y: 1.5 + Math.random() * 3, z: Math.sin(a) * keep },
      color,
      0.5 + Math.random() * 0.5,
      0.3 + Math.random() * 0.2,
    );
  }

  private burst(road: Road, kart: Kart, colors: readonly string[], count: number, speed: number, high = 1): void {
    place(road, kart.s, kart.d, kart.y + high, this.at);
    const a = sample(road.angle, kart.s);
    for (let i = 0; i < count; i++) {
      const turn = Math.random() * Math.PI * 2;
      const out = speed * (0.4 + Math.random() * 0.8);
      const keep = kart.speed * 0.7;
      this.puffs.add(
        this.at,
        {
          x: Math.cos(turn) * out + Math.cos(a) * keep,
          y: 4 + Math.random() * speed,
          z: Math.sin(turn) * out + Math.sin(a) * keep,
        },
        colors[i % colors.length] as string,
        0.6 + Math.random() * 0.8,
        0.6 + Math.random() * 0.5,
        26,
      );
    }
  }

  private react(state: Readonly<State>, road: Road, event: GameEvent): void {
    const { audio } = this.ctx;
    const power = event.power ?? 0.5;
    const kart = state.karts.find((k) => k.seat === event.seat);
    const pan = clamp((event.x ?? 0) / 14, -0.7, 0.7);
    const vary = 0.94 + Math.random() * 0.12;
    const own = 1 + (event.seat ?? 0) * 0.035;
    const color = event.seat === undefined ? "#fff3da" : seatLook(event.seat).color;
    switch (event.type) {
      case "go":
        this.hud.say(this.text.go, 0.8);
        audio.tone({ freq: 784, time: 0.4, wave: "square", gain: 0.14 });
        break;
      case "piece":
        // One, two, three: the pitch tells how long the scarf is.
        audio.tone({ freq: (480 + power * 420) * own, time: 0.12, gain: 0.11, pan });
        break;
      case "boost":
        audio.noise({ time: 0.5, from: 500 * vary, to: 3000, sharpness: 1.5, gain: 0.17, pan });
        audio.tone({ freq: 230 * own, to: 560 * own, time: 0.32, wave: "sawtooth", gain: 0.07, pan });
        if (kart && state.karts.every((k) => k.s <= kart.s)) this.push = 1;
        break;
      case "empty":
        audio.tone({ freq: 150 * vary, to: 110, time: 0.1, gain: 0.1, pan });
        break;
      case "hop":
        audio.tone({ freq: 300 * own, to: 620 * own, time: 0.14, gain: 0.1, pan });
        break;
      case "leap":
        audio.noise({ time: 0.8, from: 700 * vary, to: 1800, sharpness: 0.8, gain: 0.08, pan });
        break;
      case "land":
        audio.tone({ freq: 130 * vary, to: 70, time: 0.12, gain: 0.08 + power * 0.14, pan });
        if (kart && power > 0.5) this.burst(road, kart, [this.look.dust], 5, 5, 0.3);
        break;
      case "bump":
      case "wall":
        audio.noise({ time: 0.1, from: 1100 * vary, to: 300, gain: 0.06 + power * 0.16, pan });
        audio.tone({ freq: 200 * vary, to: 90, time: 0.1, gain: 0.06 + power * 0.12, pan });
        if (kart && event.type === "wall") this.burst(road, kart, [this.look.wall, this.look.dust], 5, 6);
        break;
      case "ram": {
        const victim = state.karts.find((k) => String(k.seat) === event.text);
        if (!victim) break;
        const cloth = seatLook(victim.seat).color;
        this.burst(road, victim, power > 0 ? [cloth, cloth, "#fff3da"] : ["#fff3da"], 14, 9, 2);
        this.shake = Math.max(this.shake, 0.3);
        audio.noise({ time: 0.16, from: 1500 * vary, to: 260, gain: 0.3, pan });
        audio.tone({ freq: 170, to: 60, time: 0.2, wave: "square", gain: 0.16, pan });
        if (power > 0) audio.tone({ freq: 900 * own, to: 1500 * own, time: 0.16, gain: 0.12, delay: 0.07, pan });
        break;
      }
      case "crash":
        if (kart) this.burst(road, kart, crumbs[this.look.obstacle], 18, 11);
        this.shake = Math.max(this.shake, 0.25);
        audio.noise({ time: 0.28, from: 700 * vary, to: 180, sharpness: 0.7, gain: 0.32, pan });
        audio.tone({ freq: 120 * vary, to: 55, time: 0.2, gain: 0.2, pan });
        break;
      case "lift":
        audio.tone({ freq: 330 * own, to: 880 * own, time: 0.6, wave: "sine", gain: 0.13, pan });
        break;
      case "drop":
        audio.tone({ freq: 660 * own, to: 300 * own, time: 0.2, wave: "sine", gain: 0.13, pan });
        break;
      case "gate":
      case "finish":
        if (!kart) break;
        if (Number(event.text) > 0) this.hud.pop(kart.seat, `+${event.text}`);
        if (power === 1) {
          this.burst(road, kart, [color, "#fff3da", "#e0523a"], event.type === "finish" ? 50 : 22, 12, 3);
          const tune = event.type === "finish" ? [587, 740, 880, 1175] : [880, 1175];
          for (const [i, freq] of tune.entries())
            audio.tone({ freq, time: 0.34, wave: "square", gain: 0.13, delay: i * 0.085 });
          if (event.type === "finish") {
            this.hud.say(this.ctx.seats.find((s) => s.id === kart.seat)?.name ?? "", 2.2);
            this.shake = 0.4;
          } else if (kart.gate === road.gates.length - 1) this.hud.say(this.text.lastSprint, 1.4);
        } else if (power > 0) audio.tone({ freq: 700 * own, time: 0.12, gain: 0.09, pan });
        break;
    }
  }

  /** Low behind the pack. It moves back when the pack stretches, so everybody stays in the picture. */
  private moveCamera(state: Readonly<State>, road: Road, dt: number, ahead: number): void {
    const still = this.ctx.reducedMotion;
    const front = leader(state);
    const pack = state.karts.filter((k) => k.lift <= 0 && front.s - k.s < RULES.leash + 6);
    const last = Math.min(...pack.map((k) => k.s));
    const middle = pack.reduce((sum, k) => sum + k.d, 0) / pack.length;
    const wanted = clamp(front.s - last + 30, 38, 84);
    // Quick to make room, slow to come closer.
    this.back += (wanted - this.back) * damp(wanted > this.back ? 8 : 0.8, dt);
    this.aside += (middle * 0.4 - this.aside) * damp(1.5, dt);
    this.shake = Math.max(0, this.shake - dt * 1.4);
    this.push = Math.max(0, this.push - dt * 1.1);
    const s = front.s + front.speed * ahead - this.back;
    const high = 9.5 + this.back * 0.11;
    place(road, s, this.aside, high, this.camera.position);
    const shake = still ? 0 : this.shake;
    this.camera.position.x += Math.sin(this.time * 71) * shake;
    this.camera.position.y += Math.cos(this.time * 83) * shake;
    place(road, s + this.back * 0.75 + 12, this.aside * 0.6, 2.2, this.target);
    this.camera.lookAt(this.target);
    const fov = 44 + (still ? 0 : this.push * 5);
    if (Math.abs(fov - this.camera.fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    const a = sample(road.angle, s);
    this.sun.target.position.copy(this.target);
    // The light comes from the left, a little from behind, whatever way the road turns.
    this.sun.position.set(
      this.target.x - Math.cos(a) * 30 + Math.sin(a) * 45,
      this.target.y + 60,
      this.target.z - Math.sin(a) * 30 - Math.cos(a) * 45,
    );
    this.land?.show(s, state.obstacles);
    this.land?.sky.position.set(this.camera.position.x, this.camera.position.y - 12, this.camera.position.z);
  }

  private onStage(seat: number): [number, number] {
    const model = this.models.get(seat);
    if (!model) return [-200, -200];
    this.at.copy(model.group.position);
    this.at.y += 5.4;
    this.at.project(this.camera);
    return [
      clamp((this.at.x * 0.5 + 0.5) * STAGE_WIDTH, 140, STAGE_WIDTH - 140),
      clamp((0.5 - this.at.y * 0.5) * STAGE_HEIGHT, 380, STAGE_HEIGHT - 80),
    ];
  }
}

function free(root: Object3D): void {
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    o.geometry.dispose();
    o.material.map?.dispose();
    o.material.dispose();
    if (o instanceof InstancedMesh) o.dispose();
  });
}

const crumbs = {
  bale: ["#f0b93f", "#d99a35", "#fff3da"],
  barrel: ["#e8553a", "#fffaf0", "#a7323a"],
  pumpkin: ["#ff9b2f", "#d2592b", "#6fae5c"],
} as const;
