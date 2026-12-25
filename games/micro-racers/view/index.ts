import { damp, type GameEvent, seatLook, type View, type ViewContext } from "@gamerr/kit";
import type { Hum } from "@gamerr/kit/audio";
import { Ahead, QUALITY, Stage, type Steps } from "@gamerr/kit/stage";
import {
  Color,
  DirectionalLight,
  Fog,
  type Group,
  HemisphereLight,
  InstancedMesh,
  Mesh,
  type Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Vector3,
} from "three";
import { races, type State, trackOf } from "../sim/index.ts";
import type { Text } from "../text/en.ts";
import { texts } from "../text/index.ts";
import { buildCar, type CarModel, pilot } from "./car.ts";
import { Hud } from "./hud.ts";
import { buildLand, paperGrain } from "./land.ts";
import { Particles } from "./particles.ts";
import { SONG } from "./song.ts";

const CAR_SCALE = 1.15;

export function createView(ctx: ViewContext): View<State> {
  return new RallyView(ctx);
}

class RallyView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly text: Text;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(25.5, 16 / 9, 20, 420);
  private readonly home = new Vector3(0, 128, 92);
  private readonly look = new Vector3(0, 0, 1.5);
  private readonly sun = new DirectionalLight("#fff0d2", 2.9);
  private readonly sky = new HemisphereLight("#ffffff", "#8a6a5a", 1.35);
  private readonly dust: Particles;
  private readonly hud: Hud;
  private readonly hums: { hum: Hum; seat: number }[] = [];
  private readonly fog = new Fog("#000000", 170, 330);
  private readonly grain = paperGrain();
  private readonly next = new Ahead<Group>();
  private land: Group | null = null;
  private race = -1;
  private readonly cars = new Map<number, CarModel>();
  private shake = 0;
  private spotlight = 0;
  private time = 0;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.stage = new Stage(ctx.root, ctx.quality);
    const { shadowMap } = QUALITY[ctx.quality];
    this.stage.renderer.shadowMap.type = PCFShadowMap;
    this.sun.castShadow = shadowMap > 0;
    this.sun.shadow.mapSize.set(shadowMap || 1, shadowMap || 1);
    Object.assign(this.sun.shadow.camera, { left: -70, right: 70, top: 46, bottom: -46, near: 10, far: 220 });
    this.sun.shadow.normalBias = 0.12;
    this.sun.shadow.intensity = 0.8;
    this.sun.position.set(-58, 84, -34);
    this.dust = new Particles(new PlaneGeometry(1, 1), ctx.quality === "low" ? 90 : 240);
    this.scene.add(this.sun, this.sky, this.dust.mesh);
    this.scene.fog = this.fog;
    for (const { id } of ctx.seats) {
      const model = buildCar(id);
      model.group.scale.setScalar(CAR_SCALE);
      this.cars.set(id, model);
      this.scene.add(model.group, model.marker);
      ctx.dress?.(id, model.body, pilot());
    }
    this.camera.position.copy(this.home);
    this.camera.lookAt(this.look);
    this.hud = new Hud(ctx.seats, this.text);
    ctx.root.append(this.hud.root);
    // Engines only for people. Eight at once are a drone.
    for (const { id, bot } of ctx.seats)
      if (!bot && this.hums.length < 4) this.hums.push({ hum: ctx.audio.hum("sawtooth"), seat: id });
  }

  render(state: Readonly<State>, dt: number, ahead: number, events: readonly GameEvent[]): void {
    this.time += dt;
    if (state.race !== this.race) this.build(state);
    for (const event of events) this.react(event);
    for (const car of state.cars) {
      const model = this.cars.get(car.seat);
      if (!model) continue;
      const moving = state.phase === "race" && car.hop <= 0;
      const x = car.x + (moving ? car.vx * ahead : 0);
      const z = car.z + (moving ? car.vz * ahead : 0);
      const hop = car.hop > 0 ? Math.sin((1 - car.hop / 0.7) * Math.PI) * 5 : 0;
      model.group.position.set(x, 0.1 + hop, z);
      model.group.rotation.y = -car.angle;
      model.body.rotation.x += (car.steer * (car.drifting ? 0.2 : 0.11) - model.body.rotation.x) * damp(12, dt);
      model.body.rotation.z += ((car.boost > 0 ? 0.09 : 0) - model.body.rotation.z) * damp(10, dt);
      this.spotlight = Math.max(0, this.spotlight - dt / state.cars.length);
      const big = 1 + this.spotlight * 0.7;
      model.marker.position.set(x, 4.4 + hop + this.spotlight, z);
      model.marker.quaternion.copy(this.camera.quaternion);
      model.marker.scale.setScalar(big * (car.slipstream > 0.6 ? 1.12 : 1));
      if (moving) this.trail(state, car, x, z, dt);
    }
    for (const { hum, seat } of this.hums) {
      const car = state.cars.find((c) => c.seat === seat);
      const speed = car ? Math.hypot(car.vx, car.vz) / 24 : 0;
      hum.set(46 + speed * 74 + (car?.charge ?? 0) * 46 + seat * 3, state.phase === "race" ? 0.022 : 0);
    }
    this.dust.update(dt);
    this.moveCamera(state, dt);
    this.hud.update(state, dt);
    if (state.phase === "table" && state.race + 1 < races(state)) {
      const after = { ...state, race: state.race + 1 };
      this.next.work(String(after.race), () => this.landSteps(after));
    }
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    for (const { hum } of this.hums) hum.stop();
    this.scene.remove(this.dust.mesh);
    free(this.scene);
    this.grain.dispose();
    this.dust.mesh.dispose();
    this.stage.dispose();
    this.hud.root.remove();
  }

  private *landSteps(state: Readonly<State>): Steps<Group> {
    const land = yield* buildLand(trackOf(state), 11 + (state.order[state.race] as number) * 17, this.grain);
    yield* this.stage.load(land, this.scene, this.camera);
    return land;
  }

  private build(state: Readonly<State>): void {
    if (this.land) {
      this.scene.remove(this.land);
      free(this.land);
    }
    this.race = state.race;
    const track = trackOf(state);
    const night = track.id === "nightShift";
    this.scene.background = new Color(track.look.sky);
    this.fog.color.set(track.look.sky);
    this.sun.color.set(night ? "#a9b6ff" : "#fff0d2");
    this.sun.intensity = night ? 2.1 : 2.9;
    this.sky.intensity = night ? 1.7 : 1.35;
    this.land = this.next.take(String(state.race), () => this.landSteps(state));
    this.scene.add(this.land);
    for (const { beam, body } of this.cars.values()) {
      beam.visible = night;
      body.rotation.set(0, 0, 0);
    }
    this.spotlight = 1;
    this.stage.renderer.compile(this.scene, this.camera);
    this.ctx.audio.intensity = 0;
    this.ctx.audio.play(SONG);
    if (state.race > 0) this.hud.say(this.text.tracks[track.id], 2);
  }

  private trail(state: Readonly<State>, car: State["cars"][number], x: number, z: number, dt: number): void {
    const wanted = (car.boost > 0 ? 46 : 0) + (car.drifting ? 26 : 0) + (car.offRoad ? 22 : 0);
    if (Math.random() > wanted * dt) return;
    const look = trackOf(state).look;
    const color = car.boost > 0 ? seatLook(car.seat).color : car.offRoad ? (look.layers[1] as string) : "#fff3da";
    const side = Math.random() - 0.5;
    const at = {
      x: x - Math.cos(car.angle) * 1.8 - Math.sin(car.angle) * side * 1.7,
      y: 0.4,
      z: z - Math.sin(car.angle) * 1.8 + Math.cos(car.angle) * side * 1.7,
    };
    this.dust.add(
      at,
      [car.vx * 0.15 + side * 4, 2 + Math.random() * 3, car.vz * 0.15],
      color,
      0.55 + Math.random() * 0.6,
      0.55 + Math.random() * 0.3,
      5,
    );
  }

  private burst(event: GameEvent, colors: string[], count: number, speed: number, time = 0.7): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.4 + Math.random());
      this.dust.add(
        { x: event.x ?? 0, y: 1, z: event.z ?? 0 },
        [Math.cos(a) * s, 4 + Math.random() * speed, Math.sin(a) * s],
        colors[i % colors.length] as string,
        0.5 + Math.random() * 0.6,
        time * (0.7 + Math.random() * 0.6),
        16,
      );
    }
  }

  private react(event: GameEvent): void {
    const { audio } = this.ctx;
    const power = event.power ?? 0.5;
    const pan = Math.max(-0.7, Math.min(0.7, (event.x ?? 0) / 60));
    const color = event.seat === undefined ? "#fff3da" : seatLook(event.seat).color;
    switch (event.type) {
      case "go":
        this.hud.say(this.text.go, 0.8);
        break;
      case "bump":
      case "wall":
        audio.noise({
          time: 0.1 + power * 0.08,
          from: 900 + Math.random() * 500,
          to: 240,
          gain: 0.12 + power * 0.25,
          pan,
        });
        audio.tone({ freq: 190 + Math.random() * 60, to: 80, time: 0.12, gain: 0.1 + power * 0.2, pan });
        this.burst(event, ["#fff3da"], Math.round(2 + power * 6), 6, 0.45);
        this.shake = Math.max(this.shake, power * 0.35);
        break;
      case "boost":
        audio.noise({ time: 0.45, from: 400, to: 2600, sharpness: 2, gain: 0.1 + power * 0.14, pan });
        audio.tone({ freq: 260, to: 620 + power * 200, time: 0.3, wave: "sawtooth", gain: 0.06, pan });
        break;
      case "hop":
        audio.tone({ freq: 300, to: 900, time: 0.25, gain: 0.15, pan });
        break;
      case "lap":
        if (power < 1) audio.tone({ freq: 880, time: 0.14, gain: 0.1, pan });
        else if (this.ctx.audio.intensity < 1) {
          this.ctx.audio.intensity = 1;
          this.hud.say(this.text.lastLap);
          for (const [i, freq] of [660, 660, 990].entries())
            audio.tone({ freq, time: 0.16, wave: "square", gain: 0.14, delay: i * 0.12 });
        }
        break;
      case "finish":
        this.burst(event, [color, "#fff3da", "#e8472f"], power === 1 ? 60 : 16, 13, 1.3);
        if (power === 1) {
          const name = this.ctx.seats.find((s) => s.id === event.seat)?.name ?? "";
          this.hud.say(name, 2.2);
          this.shake = 0.6;
          for (const [i, freq] of [523, 659, 784, 1047].entries())
            audio.tone({ freq, time: 0.42, wave: "square", gain: 0.16, delay: i * 0.09 });
        } else audio.tone({ freq: 700, time: 0.2, gain: 0.15 });
        break;
      case "table":
        this.ctx.audio.intensity = 0;
        break;
    }
  }

  /** Drifts gently towards the leaders. The whole track always stays in the picture. */
  private moveCamera(state: Readonly<State>, dt: number): void {
    const still = this.ctx.reducedMotion;
    const middle = state.cars.reduce((sum, c) => sum + c.x, 0) / state.cars.length;
    this.shake = Math.max(0, this.shake - dt * 1.6);
    const s = still ? 0 : this.shake;
    this.home.x += ((still ? 0 : middle * 0.07) - this.home.x) * damp(1.2, dt);
    this.camera.position.set(
      this.home.x + Math.sin(this.time * 71) * s,
      this.home.y,
      this.home.z + Math.cos(this.time * 83) * s,
    );
    this.camera.lookAt(this.look.x + this.home.x * 0.4, this.look.y, this.look.z);
  }
}

/** The paper is shared, so it stays. */
function free(root: Object3D): void {
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    o.geometry.dispose();
    o.material.dispose();
    if (o instanceof InstancedMesh) o.dispose();
  });
}
