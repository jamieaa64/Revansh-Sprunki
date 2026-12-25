import { angleTo, clamp, damp, type GameEvent, seatLook, type View, type ViewContext } from "@gamerr/kit";
import { Ahead, QUALITY, Stage, type Steps } from "@gamerr/kit/stage";
import {
  BoxGeometry,
  CircleGeometry,
  Color,
  DirectionalLight,
  Fog,
  type Group,
  HemisphereLight,
  IcosahedronGeometry,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  type Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  RingGeometry,
  Scene,
  SphereGeometry,
  Vector3,
} from "three";
import { cast, type Hit } from "../sim/geometry.ts";
import { bounceLimit, isRush, light, rounds, type Shell, type State, type Tank, things, yardOf } from "../sim/index.ts";
import { RULES } from "../sim/rules.ts";
import type { Text } from "../text/en.ts";
import { texts } from "../text/index.ts";
import { Hud } from "./hud.ts";
import { buildCrate, buildTank, CREAM, INK, merge, pilot, type TankModel, tint } from "./models.ts";
import { Bits, Copies } from "./pool.ts";
import { buildPort } from "./port.ts";
import { SONG } from "./song.ts";

const DOTS = 30;
const DOT_GAP = 0.95;
const GOLD = "#ffb300";
/** Notes for the first, second and later bounces, so a bank shot climbs. */
const CLIMB = [740, 880, 1109, 1318, 1480, 1760, 1976];

export function createView(ctx: ViewContext): View<State> {
  return new YardView(ctx);
}

class YardView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly text: Text;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(28.2, 16 / 9, 10, 260);
  private readonly sun = new DirectionalLight("#ffd9a0", 3.2);
  private readonly sky = new HemisphereLight("#bcd4ee", "#5a5148", 1.5);
  private readonly tanks = new Map<number, TankModel>();
  private readonly crates: Group[];
  private readonly cubes: Copies;
  private readonly cores: Copies;
  private readonly rims: Copies;
  private readonly dots: Copies;
  private readonly chips: Bits;
  private readonly puffs: Bits;
  private readonly dark: Mesh;
  private readonly rim: Mesh;
  private readonly hud: Hud;
  private readonly people: Set<number>;
  private readonly recoil = new Map<number, number>();
  private readonly point = new Vector3();
  private readonly hit: Hit = { distance: 0, nx: 0, nz: 0, cube: -1, fence: false };
  private readonly next = new Ahead<Group>();
  private port: Group | null = null;
  private yard = "";
  private round = -1;
  private spotlight = 0;
  private shake = 0;
  private radius = 40;
  /** 0 to 1, how far the camera has moved in on the winner. */
  private zoom = 0;
  private time = 0;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.stage = new Stage(ctx.root, ctx.quality);
    const { shadowMap } = QUALITY[ctx.quality];
    const low = ctx.quality === "low";
    this.stage.renderer.shadowMap.type = PCFShadowMap;
    this.sun.castShadow = shadowMap > 0;
    this.sun.shadow.mapSize.set(shadowMap || 1, shadowMap || 1);
    Object.assign(this.sun.shadow.camera, { left: -36, right: 36, top: 24, bottom: -24, near: 10, far: 120 });
    this.sun.shadow.normalBias = 0.06;
    this.sun.position.set(-34, 40, -20);
    this.scene.background = new Color("#16323c");
    this.scene.fog = new Fog("#16323c", 78, 130);

    for (const { id } of ctx.seats) {
      const model = buildTank(id, shadowMap > 0);
      this.tanks.set(id, model);
      this.scene.add(model.group, model.marker, model.cable, model.spot, model.bubble);
      ctx.dress?.(id, model.gun, pilot());
    }
    this.crates = Array.from({ length: RULES.crates }, buildCrate);
    this.cubes = new Copies(cubeGeometry(), new MeshLambertMaterial({ vertexColors: true }), RULES.cubes + 8);
    this.cubes.mesh.castShadow = this.cubes.mesh.receiveShadow = shadowMap > 0;
    this.rims = new Copies(new SphereGeometry(1, 12, 8), new MeshBasicMaterial(), 48);
    this.cores = new Copies(new SphereGeometry(1, 12, 8), new MeshBasicMaterial(), 48);
    this.dots = new Copies(
      new CircleGeometry(1, 10).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ depthWrite: false }),
      ctx.seats.length * DOTS,
    );
    this.chips = new Bits(new BoxGeometry(1, 0.35, 0.7), new MeshLambertMaterial(), low ? 80 : 200);
    this.puffs = new Bits(new IcosahedronGeometry(1, 1), new MeshBasicMaterial(), low ? 120 : 320);
    this.dark = new Mesh(
      new RingGeometry(1, 400, 72, 1).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ color: "#060d14", transparent: true, opacity: 0.66, depthTest: false }),
    );
    this.rim = new Mesh(
      new RingGeometry(0.97, 1.03, 72, 1).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ color: "#ffe08a", depthTest: false, transparent: true }),
    );
    this.dark.renderOrder = 8;
    this.rim.renderOrder = 9;
    this.scene.add(
      this.sun,
      this.sky,
      ...this.crates,
      this.cubes.mesh,
      this.rims.mesh,
      this.cores.mesh,
      this.dots.mesh,
      this.chips.mesh,
      this.puffs.mesh,
      this.dark,
      this.rim,
    );
    this.hud = new Hud(ctx.seats, this.text);
    ctx.root.append(this.hud.root);
    this.people = new Set(ctx.seats.filter((s) => !s.bot).map((s) => s.id));
    this.moveCamera(0);
  }

  render(state: Readonly<State>, dt: number, ahead: number, events: readonly GameEvent[]): void {
    this.time += dt;
    const yard = yardOf(state);
    if (yard.id !== this.yard || state.round !== this.round) this.build(state);
    for (const event of events) {
      const winner = event.type === "table" ? state.tanks.find((t) => t.seat === event.seat) : undefined;
      if (winner) this.point.set(winner.x, 0, winner.z);
      this.react(event);
    }
    this.spotlight = Math.max(0, this.spotlight - dt);
    const moving = state.phase === "fight" ? ahead : 0;
    this.dots.begin();
    for (const tank of state.tanks) this.drawTank(state, tank, dt, moving);
    this.dots.end();
    this.drawShells(state, dt, moving);
    this.drawThings(state);
    this.chips.update(dt);
    this.puffs.update(dt);
    const winner = state.tanks.find((t) => t.seat === state.winner);
    const night = state.finalists !== null || winner !== undefined;
    // In the end the light goes to the winner.
    if (winner) {
      this.radius += (4.5 - this.radius) * damp(5, dt);
      this.dark.position.set(winner.x, 0, winner.z);
    } else {
      this.radius = state.finalists ? Math.max(0.001, light(state)) : 40;
      this.dark.position.set(0, 0, 0);
    }
    this.rim.position.copy(this.dark.position);
    this.dark.visible = this.rim.visible = night;
    this.dark.scale.setScalar(this.radius);
    this.rim.scale.setScalar(this.radius);
    this.ctx.audio.intensity = isRush(state) || state.finalists ? 1 : 0;
    this.moveCamera(
      dt,
      state.tanks.find((t) => t.seat === state.winner),
    );
    this.hud.update(state, dt);
    if (state.phase === "table" && state.round + 1 < rounds(state)) {
      const after = { ...state, round: state.round + 1 };
      this.next.work(portKey(after), () => this.portSteps(after));
    }
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    free(this.scene);
    this.stage.dispose();
    this.hud.root.remove();
  }

  private *portSteps(state: Readonly<State>): Steps<Group> {
    const yard = yardOf(state);
    const seed = 5 + state.round * 31 + (state.order[0] as number);
    const port = yield* buildPort(yard, this.text.yards[yard.id], seed, this.sun.castShadow);
    yield* this.stage.load(port, this.scene, this.camera);
    return port;
  }

  private build(state: Readonly<State>): void {
    const yard = yardOf(state);
    if (this.port) {
      this.scene.remove(this.port);
      free(this.port);
    }
    const first = this.round < 0;
    this.yard = yard.id;
    this.round = state.round;
    this.port = this.next.take(portKey(state), () => this.portSteps(state));
    this.scene.add(this.port);
    this.spotlight = 2.5;
    // Everything is visible once, so that no shader is built in the middle of a fight.
    this.scene.traverse((o) => {
      o.visible = true;
    });
    this.stage.renderer.compile(this.scene, this.camera);
    if (first) this.ctx.audio.play(SONG);
    if (!first || state.finalists)
      this.hud.say(state.finalists ? this.text.stayInLight : this.text.yards[yard.id], 1.8);
  }

  private drawTank(state: Readonly<State>, tank: Tank, dt: number, ahead: number): void {
    const m = this.tanks.get(tank.seat);
    if (!m) return;
    const hanging = tank.status === "crane";
    const here = tank.status !== "out";
    m.group.visible = m.marker.visible = here;
    m.cable.visible = m.spot.visible = hanging;
    m.bubble.visible = tank.status === "on" && tank.safe > 0;
    if (!here) return;
    const x = tank.x + tank.vx * ahead;
    const z = tank.z + tank.vz * ahead;
    // The crane lowers the tank slowly and drops it at the end.
    const y = hanging ? 1.2 + 3.4 * clamp(tank.back / RULES.craneSeconds, 0, 1) ** 0.6 * Math.min(1, tank.back * 6) : 0;
    m.group.position.set(x, y, z);
    m.group.rotation.z = hanging ? Math.sin(this.time * 4 + tank.seat) * 0.07 : 0;
    // The hull turns smoothly even when a new round turns it at once.
    m.hull.rotation.y -= angleTo(-m.hull.rotation.y, tank.hull) * damp(40, dt);
    m.gun.rotation.y = -tank.gun;
    const kick = Math.max(0, (this.recoil.get(tank.seat) ?? 0) - dt * 5);
    this.recoil.set(tank.seat, kick);
    // The barrel pulls back while its player aims, and jumps back after a shot.
    m.barrel.position.x = -0.45 * kick - (tank.aiming ? 0.16 : 0);
    const squash = 1 + kick * 0.1;
    m.gun.scale.set(squash, 1 / squash, squash);
    m.lamp.visible = tank.special !== null;
    m.lamp.scale.setScalar(1 + Math.sin(this.time * 9) * 0.22);
    if (hanging) {
      m.cable.position.set(x, y, z);
      m.spot.position.set(x, 0.09, z);
      m.spot.scale.setScalar(1 + clamp(tank.back, 0, 2) * 0.35);
    }
    if (m.bubble.visible) {
      m.bubble.position.set(x, 0.1, z);
      m.bubble.scale.setScalar(1 + Math.sin(this.time * 12) * 0.05);
    }
    const big = 0.72 + Math.min(1, this.spotlight) * 0.7;
    m.marker.position.set(x, y + 2.9 + Math.min(1, this.spotlight), z - 0.6);
    m.marker.quaternion.copy(this.camera.quaternion);
    m.marker.scale.setScalar(big);
    if (tank.status === "on" && state.phase === "fight") {
      if (tank.aiming) this.drawSight(state, tank);
      const speed = Math.hypot(tank.vx, tank.vz);
      if (speed > 4 && Math.random() < dt * 9)
        this.puffs.add(
          x - Math.cos(tank.hull) * 1.3 + Math.random() - 0.5,
          0.3,
          z - Math.sin(tank.hull) * 1.3 + Math.random() - 0.5,
          0,
          1.2,
          0,
          "#a9a79c",
          0.25 + Math.random() * 0.2,
          0.45,
          0,
        );
    }
  }

  /** Dots to the first wall and a little beyond. The rest of the way is up to the player. */
  private drawSight(state: Readonly<State>, tank: Tank): void {
    const { color } = seatLook(tank.seat);
    let { x, z } = tank;
    let dx = Math.cos(tank.gun);
    let dz = Math.sin(tank.gun);
    let from = 2.6;
    let shown = 0;
    const flow = (this.time * 3) % DOT_GAP;
    for (let leg = 0; leg < 2; leg++) {
      const met = cast(things(state), x, z, dx, dz, RULES.shellRadius, 60, this.hit);
      const end = leg === 0 ? this.hit.distance : Math.min(this.hit.distance, 5);
      for (let d = from + flow; d < end && shown < DOTS; d += DOT_GAP) {
        const size = leg === 0 ? 0.2 : 0.2 * (1 - d / 5.5);
        this.dots.add(x + dx * d, 0.12, z + dz * d, tank.ammo > 0 ? size : size * 0.55, color);
        shown++;
      }
      if (!met) return;
      x += dx * this.hit.distance;
      z += dz * this.hit.distance;
      const into = dx * this.hit.nx + dz * this.hit.nz;
      dx -= 2 * into * this.hit.nx;
      dz -= 2 * into * this.hit.nz;
      from = 0;
    }
  }

  private drawShells(state: Readonly<State>, dt: number, ahead: number): void {
    this.cores.begin();
    this.rims.begin();
    for (const s of state.shells) {
      const speed = RULES.shellSpeed * (s.kind === "superball" ? RULES.superSpeed : 1);
      const x = s.x + s.dx * speed * ahead;
      const z = s.z + s.dz * speed * ahead;
      const { color } = seatLook(s.seat);
      const banked = s.bounces > 0;
      const size = banked ? 0.52 : 0.44;
      this.rims.add(x, 0.9, z, size + 0.17, color);
      // Drawn a little higher, so that the camera sees the core inside the coloured rim.
      this.cores.add(x, 1.35, z + 0.18, size * 0.74, banked ? GOLD : CREAM);
      this.trail(state, s, x, z, color, dt);
    }
    this.cores.end();
    this.rims.end();
  }

  private trail(state: Readonly<State>, s: Shell, x: number, z: number, color: string, dt: number): void {
    if (Math.random() > dt * 50) return;
    const last = s.bounces >= bounceLimit(state, s.kind);
    this.puffs.add(x - s.dx * 0.5, 0.7, z - s.dz * 0.5, 0, 0.3, 0, color, last ? 0.2 : 0.32, last ? 0.22 : 0.38, 0);
  }

  private drawThings(state: Readonly<State>): void {
    this.cubes.begin();
    for (const c of state.cubes) {
      const wear = 1 - (RULES.cubeHits - c.hits) * 0.09;
      const color = SCRAP[c.seat] as Color;
      this.cubes.add(c.x, 0, c.z, wear, color, (c.id % 4) * (Math.PI / 2), wear);
    }
    this.cubes.end();
    this.crates.forEach((model, i) => {
      const crate = state.crates[i];
      model.visible = crate !== undefined;
      if (!crate) return;
      const fall = Math.max(0, crate.fall) / RULES.crateFall;
      model.position.set(crate.x, 0, crate.z);
      const body = model.children[0] as Object3D;
      body.position.y = fall * fall * 16 + (fall > 0 ? 0 : Math.abs(Math.sin(this.time * 3)) * 0.25);
      body.rotation.y = Math.sin(this.time * 2) * 0.2;
      const spot = model.children[1] as Object3D;
      spot.visible = fall > 0;
      spot.scale.setScalar(1 + fall);
    });
  }

  private burst(x: number, z: number, colors: string[], count: number, speed: number, size = 0.4): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random());
      this.chips.add(
        x,
        1,
        z,
        Math.cos(a) * s,
        4 + Math.random() * speed,
        Math.sin(a) * s,
        colors[i % colors.length] as string,
        size * (0.6 + Math.random() * 0.8),
        0.5 + Math.random() * 0.5,
        24,
      );
    }
  }

  private smoke(x: number, z: number, color: string, count: number, speed: number, size: number, time: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * Math.random();
      this.puffs.add(
        x,
        0.8,
        z,
        Math.cos(a) * s,
        Math.random() * speed * 0.5,
        Math.sin(a) * s,
        color,
        size * (0.5 + Math.random() * 0.7),
        time * (0.6 + Math.random() * 0.6),
        0,
      );
    }
  }

  private react(event: GameEvent): void {
    const { audio } = this.ctx;
    const x = event.x ?? 0;
    const z = event.z ?? 0;
    const power = event.power ?? 0.5;
    const pan = clamp(x / 32, -0.7, 0.7);
    const seat = event.seat ?? 0;
    const color = event.seat === undefined ? CREAM : seatLook(seat).color;
    const wobble = 0.94 + Math.random() * 0.12;
    switch (event.type) {
      case "go":
        this.hud.say(this.text.go, 0.7);
        audio.tone({ freq: 392, to: 523, time: 0.35, wave: "sawtooth", gain: 0.12 });
        break;
      case "fire":
        this.recoil.set(seat, 1);
        this.smoke(x, z, CREAM, 5, 5, 0.5, 0.22);
        audio.noise({ time: 0.16, from: 1500 * wobble, to: 260, gain: 0.26, pan });
        audio.tone({ freq: (250 + seat * 17) * wobble, to: 85, time: 0.17, gain: 0.26, pan });
        if (power === 1) audio.tone({ freq: 500, to: 1300, time: 0.25, wave: "sawtooth", gain: 0.07, pan });
        break;
      case "bounce": {
        const note = CLIMB[Math.min(CLIMB.length - 1, Math.round(power * 4) - 1)] as number;
        audio.tone({ freq: note * (0.99 + Math.random() * 0.02), time: 0.2, wave: "triangle", gain: 0.15, pan });
        audio.tone({ freq: note * 2.76, time: 0.07, wave: "square", gain: 0.025, pan });
        this.smoke(x, z, GOLD, 4, 6, 0.3, 0.2);
        break;
      }
      case "fizzle":
        this.smoke(x, z, "#cfc9ba", 4, 2.5, 0.35, 0.3);
        audio.noise({ time: 0.07, from: 1100, to: 500, gain: 0.07, pan });
        break;
      case "split":
        this.smoke(x, z, CREAM, 8, 7, 0.4, 0.25);
        audio.tone({ freq: 1500, to: 600, time: 0.16, wave: "square", gain: 0.07, pan });
        break;
      case "drill":
        this.burst(x, z, ["#b9b2a2", INK], 10, 7);
        audio.noise({ time: 0.35, from: 500, to: 1600, sharpness: 5, gain: 0.3, pan });
        break;
      case "clash":
        this.smoke(x, z, GOLD, 10, 9, 0.4, 0.28);
        for (const freq of [1244, 1865])
          audio.tone({ freq: freq * wobble, time: 0.24, wave: "square", gain: 0.06, pan });
        break;
      case "shield":
        audio.tone({ freq: 620, to: 540, time: 0.18, wave: "square", gain: 0.08, pan });
        this.smoke(x, z, CREAM, 6, 5, 0.3, 0.25);
        break;
      case "wreck":
        this.smoke(x, z, "#ff8a2a", 14, 9, 1, 0.34);
        this.smoke(x, z, CREAM, 6, 4, 1.1, 0.2);
        this.smoke(x, z, "#3b4046", 9, 4, 0.9, 0.7);
        this.burst(x, z, [color, INK, color, "#8b8f90"], 22, 11, 0.5);
        audio.noise({ time: 0.5, from: 1300, to: 130, sharpness: 0.6, gain: 0.5, pan });
        audio.tone({ freq: 210 * wobble, to: 48, time: 0.4, gain: 0.4, pan });
        audio.tone({ freq: 930 * wobble, to: 480, time: 0.16, wave: "square", gain: 0.08, delay: 0.07, pan });
        this.shake = Math.max(this.shake, 0.3 + power * 0.25);
        break;
      case "points": {
        const points = event.text ?? "";
        const good = !points.startsWith("-");
        const banked = good && power === 1;
        const words = banked ? this.text.bank(points) : good ? points : this.text.oops(points);
        this.point.set(x, 2, z).project(this.camera);
        this.hud.float(words, seat, (this.point.x + 1) * 960, (1 - this.point.y) * 540);
        if (banked)
          for (const [i, freq] of [784, 1175].entries())
            audio.tone({ freq, time: 0.16, wave: "square", gain: 0.08, delay: 0.1 + i * 0.07, pan });
        if (!good) audio.tone({ freq: 330, to: 150, time: 0.4, wave: "sawtooth", gain: 0.1, delay: 0.1, pan });
        break;
      }
      case "dent":
        this.burst(x, z, ["#8b8f90", color], 4, 5, 0.3);
        break;
      case "crumble":
        this.burst(x, z, ["#8b8f90", "#5b6063", color], 14, 7, 0.45);
        audio.noise({ time: 0.3, from: 700, to: 200, gain: 0.25, pan });
        break;
      case "land":
        this.smoke(x, z, "#c9c3b2", 10, 6, 0.5, 0.4);
        audio.noise({ time: 0.14, from: 420, to: 160, gain: 0.3, pan });
        audio.tone({ freq: 130, to: 70, time: 0.16, gain: 0.25, pan });
        break;
      case "crate":
        audio.tone({ freq: 990, to: 495, time: 0.7, gain: 0.07, pan });
        break;
      case "take":
        for (const [i, freq] of [587, 880, 1175].entries())
          audio.tone({ freq, time: 0.12, wave: "square", gain: 0.07, delay: i * 0.05, pan });
        this.smoke(x, z, CREAM, 8, 6, 0.4, 0.3);
        break;
      case "loaded":
        if (this.people.has(seat)) audio.noise({ time: 0.04, from: 2600, gain: 0.05, pan });
        break;
      case "empty":
        audio.tone({ freq: 190, time: 0.05, wave: "square", gain: 0.05, pan });
        break;
      case "rush":
        this.hud.say(this.text.rushCall, 1.5);
        for (let i = 0; i < 4; i++)
          audio.tone({ freq: i % 2 === 0 ? 587 : 784, time: 0.2, wave: "sawtooth", gain: 0.12, delay: i * 0.2 });
        break;
      case "decider":
        for (const [i, freq] of [220, 220, 330].entries())
          audio.tone({ freq, time: 0.5, wave: "sawtooth", gain: 0.13, delay: i * 0.25 });
        break;
      case "dark":
        this.smoke(x, z, "#3b4046", 14, 5, 0.9, 0.6);
        audio.tone({ freq: 300, to: 60, time: 0.6, wave: "sawtooth", gain: 0.15, pan });
        break;
      case "table":
        if (event.seat === undefined) {
          audio.tone({ freq: 311, time: 0.6, wave: "sawtooth", gain: 0.12 });
          break;
        }
        this.hud.say(this.hud.name(event.seat), 2.4);
        this.burst(this.point.x, this.point.z, [color, CREAM, color], 60, 13, 0.45);
        for (const [i, freq] of [523, 659, 784, 1047].entries())
          audio.tone({ freq, time: 0.42, wave: "square", gain: 0.15, delay: i * 0.09 });
        break;
    }
  }

  private moveCamera(dt: number, winner?: Readonly<Tank>): void {
    this.shake = Math.max(0, this.shake - dt * 1.7);
    const s = this.ctx.reducedMotion ? 0 : this.shake;
    if (winner && !this.ctx.reducedMotion) this.zoom += (1 - this.zoom) * damp(2.5, dt);
    const x = (winner?.x ?? 0) * this.zoom * 0.7;
    const z = (winner?.z ?? 0) * this.zoom * 0.7;
    const near = 1 - this.zoom * 0.4;
    this.camera.position.set(
      x + Math.sin(this.time * 71) * s,
      58 * near,
      z + 29.5 * near + Math.cos(this.time * 83) * s,
    );
    this.camera.lookAt(x, 0, z - 1.5 * near);
    this.camera.updateMatrixWorld();
  }
}

const portKey = (state: Readonly<State>) => `${yardOf(state).id} ${state.round}`;

/** Scrap keeps a trace of its owner's colour, but never looks like a tank. */
const SCRAP = Array.from({ length: 8 }, (_, seat) => new Color(seatLook(seat).color).lerp(new Color("#80858a"), 0.55));

/** Pressed steel: a block of layers that do not quite line up. */
function cubeGeometry() {
  const layers = [0.94, 1, 0.9, 0.98];
  return merge(
    layers
      .flatMap((size, i) => [
        tint(
          new BoxGeometry(1.92 * size, 0.4, 1.92 * (1.9 - size)),
          i % 2 === 0 ? "#ffffff" : "#b8b8b8",
          (i % 2) * 0.05,
          0.2 + i * 0.39,
          (i % 3) * 0.04 - 0.04,
        ),
      ])
      .concat(
        tint(new BoxGeometry(0.5, 0.1, 1.3), "#7b7b7b", 0.4, 1.6, 0),
        tint(new BoxGeometry(0.8, 0.12, 0.35), "#4c5054", -0.45, 1.6, 0.4),
      ),
  );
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
