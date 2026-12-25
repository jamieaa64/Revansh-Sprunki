import { clamp, damp, type GameEvent, mix, seatLook, type View, type ViewContext } from "@gamerr/kit";
import type { Hum } from "@gamerr/kit/audio";
import { QUALITY, STAGE_HEIGHT, STAGE_WIDTH, Stage } from "@gamerr/kit/stage";
import {
  Color,
  DirectionalLight,
  HemisphereLight,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector3,
} from "three";
import { type Boat, lagoonOf, openWater, type State } from "../sim/index.ts";
import { RULES } from "../sim/rules.ts";
import type { Text } from "../text/en.ts";
import { texts } from "../text/index.ts";
import { type BoatModel, buildBoat, pilot } from "./boats.ts";
import { Hud } from "./hud.ts";
import { Land, onShore } from "./lagoon.ts";
import { SONG } from "./song.ts";
import { CROWN, drawAtlas, PUFF, SPARK, Sprites, WHITE } from "./sprites.ts";
import { Trails } from "./trails.ts";

const MIST = new Color("#9fb4bb");
const SPRAY = new Color("#cfe9e4");
const LAMP = new Color("#ffd98a");
const BITS = 220;

export function createView(ctx: ViewContext): View<State> {
  return new LagoonView(ctx);
}

interface Bit {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  life: number;
  time: number;
  color: Color;
  fall: number;
}

class LagoonView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(24.4, 16 / 9, 20, 400);
  private readonly atlas = drawAtlas();
  private readonly low: Sprites;
  private readonly top: Sprites;
  private readonly meters: Meters;
  private readonly trails: Trails;
  private readonly land: Land;
  private readonly text: Text;
  private readonly hud: Hud;
  private readonly boats = new Map<number, BoatModel>();
  private readonly colors = Array.from({ length: 8 }, (_, seat) => new Color(seatLook(seat).color));
  private readonly bits: Bit[] = Array.from({ length: BITS }, () => ({
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    size: 1,
    life: 0,
    time: 1,
    color: WHITE,
    fall: 0,
  }));
  private nextBit = 0;
  /** Seconds since each seat sank, for the picture only. */
  private readonly under = new Map<number, number>();
  private readonly hums: { hum: Hum; seat: number }[] = [];
  private readonly puffs: number;
  private round = -1;
  private spotlight = 0;
  private shake = 0;
  private time = 0;
  private ahead = 0;
  private readonly spot = { x: 0, z: 0 };
  private readonly projected = new Vector3();

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.stage = new Stage(ctx.root, ctx.quality);
    const { shadowMap } = QUALITY[ctx.quality];
    this.stage.renderer.shadowMap.type = PCFShadowMap;
    this.scene.background = new Color("#16303a");
    const sun = new DirectionalLight("#ffb27a", 2.6);
    sun.position.set(-50, 46, -52);
    sun.castShadow = shadowMap > 0;
    sun.shadow.mapSize.set(shadowMap || 1, shadowMap || 1);
    Object.assign(sun.shadow.camera, { left: -72, right: 72, top: 44, bottom: -44, near: 10, far: 180 });
    sun.shadow.normalBias = 0.15;
    this.scene.add(sun, new HemisphereLight("#a9c9e8", "#3c4a4a", 1.5));
    this.land = new Land(ctx.quality === "low" ? 0.5 : 1);
    this.trails = new Trails(ctx.seats.length);
    this.puffs = ctx.quality === "low" ? 26 : 56;
    this.low = new Sprites(this.atlas, 700, false);
    this.top = new Sprites(this.atlas, 40, true);
    this.low.mesh.renderOrder = 5;
    this.top.mesh.renderOrder = 6;
    this.meters = new Meters(ctx.seats.length);
    this.scene.add(this.land.group, this.trails.group, this.meters.mesh, this.low.mesh, this.top.mesh);
    for (const { id, bot } of ctx.seats) {
      const model = buildBoat(id);
      this.boats.set(id, model);
      this.scene.add(model.group);
      ctx.dress?.(id, model.hull, pilot());
      // Hums only for people. Eight at once are a drone.
      if (!bot && this.hums.length < 4) this.hums.push({ hum: ctx.audio.hum("triangle"), seat: id });
    }
    this.camera.position.set(0, 106, 88);
    this.camera.lookAt(0, 0, -4.2);
    this.camera.updateMatrixWorld();
    this.hud = new Hud(ctx.seats, this.text);
    ctx.root.append(this.hud.root);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
    this.stage.renderer.compile(this.scene, this.camera);
  }

  render(state: Readonly<State>, dt: number, ahead: number, events: readonly GameEvent[]): void {
    this.time += dt;
    this.ahead = state.phase === "ride" ? ahead : state.phase === "end" ? ahead * RULES.endPace : 0;
    if (state.round !== this.round) this.begin(state);
    for (const event of events) this.react(state, event);
    this.low.begin();
    this.top.begin();
    this.meters.begin();
    this.spotlight = Math.max(0, this.spotlight - dt * 0.45);
    for (const boat of state.boats) this.boat(state, boat, dt);
    this.trails.update(state, (boat) => this.at(boat), this.low, dt);
    const open = openWater(state);
    this.land.update(dt, open);
    this.mist(open);
    this.moveBits(dt);
    this.low.end();
    this.top.end();
    this.meters.end();
    this.hud.update(state, dt);
    this.shake = Math.max(0, this.shake - dt * 2);
    const s = this.ctx.reducedMotion ? 0 : this.shake;
    this.camera.position.set(Math.sin(this.time * 71) * s, 106, 88 + Math.cos(this.time * 83) * s);
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    for (const { hum } of this.hums) hum.stop();
    this.land.dispose();
    this.trails.dispose();
    this.low.dispose();
    this.top.dispose();
    this.meters.dispose();
    this.atlas.dispose();
    for (const { group } of this.boats.values())
      group.traverse((o) => {
        if (!(o instanceof Mesh)) return;
        o.geometry.dispose();
        o.material.dispose();
      });
    this.stage.dispose();
    this.hud.root.remove();
  }

  private begin(state: Readonly<State>): void {
    this.round = state.round;
    this.under.clear();
    this.land.setRocks(lagoonOf(state));
    this.spotlight = 1;
    this.ctx.audio.intensity = 0;
  }

  private at(boat: Readonly<Boat>): { x: number; z: number } {
    this.spot.x = boat.x + Math.cos(boat.angle) * boat.speed * this.ahead;
    this.spot.z = boat.z + Math.sin(boat.angle) * boat.speed * this.ahead;
    return this.spot;
  }

  private boat(state: Readonly<State>, boat: Readonly<Boat>, dt: number): void {
    const model = this.boats.get(boat.seat) as BoatModel;
    const color = this.colors[boat.seat] as Color;
    const { x, z } = this.at(boat);
    const under = boat.afloat ? 0 : (this.under.get(boat.seat) ?? 9) + dt;
    this.under.set(boat.seat, under);
    const bob = Math.sin(this.time * 2.4 + boat.seat * 1.7) * 0.12;
    const { top } = this;
    if (boat.afloat) {
      model.group.visible = true;
      model.group.position.set(x, bob, z);
      model.group.rotation.y = -boat.angle;
      model.hull.position.y = 0;
      model.hull.rotation.x += (boat.steer * 0.32 - model.hull.rotation.x) * damp(10, dt);
      model.hull.rotation.z += ((boat.bursting ? 0.16 : 0) - model.hull.rotation.z) * damp(9, dt);
      const shield = boat.glow >= RULES.shieldNeeds;
      model.lamp.material.color.set(shield ? "#fff6dc" : "#a8814a");
      const flare = boat.bursting ? 1.5 : 1;
      this.low.add(x, 2.6, z, (3 + boat.glow * 4.5) * flare, SPARK, LAMP, 0.35 + boat.glow * 0.5, 1);
      if (boat.safe > 0) this.low.add(x, 1.5, z, 11, PUFF, WHITE, boat.safe, 1);
      this.meters.add(x, z, boat.glow, shield ? 1 : 0);
      if (state.phase === "ride") this.wake(boat, x, z, color, dt);
    } else if (under < 1.1) {
      // The boat stays where it was hit and goes down.
      model.hull.position.y = -under * 2.6;
      model.hull.rotation.z = under * 0.9;
      model.hull.rotation.x = under * 0.7;
    } else {
      model.group.visible = false;
    }
    const size = boat.afloat ? 2.7 + this.spotlight * 2.4 : 2;
    const high = boat.afloat ? 5.6 + this.spotlight : 2.6 + bob * 3;
    if (!boat.afloat && under > 0.5) {
      this.low.add(x, high, z, 5.5, SPARK, color, 0.75, 1);
      if (state.phase === "ride" && Math.random() < dt * 14) this.spray(x, high, z, 1, color, 0.9, 1.5, 0.6, -1);
    }
    top.add(x, high, z - 0.4, size, boat.seat, WHITE, boat.afloat ? 1 : 0.6);
    if (boat.seat === state.crown) top.add(x, high + size * 0.62, z - 0.9, 2.2, CROWN, WHITE, boat.afloat ? 1 : 0.6);
    const own = this.hums.find((h) => h.seat === boat.seat);
    own?.hum.set(
      120 + boat.seat * 9 + boat.speed * 5 + (boat.claiming ? 90 : 0),
      state.phase === "ride" && boat.afloat ? (boat.claiming ? 0.035 : 0.016) : 0,
    );
  }

  private wake(boat: Readonly<Boat>, x: number, z: number, color: Color, dt: number): void {
    const back = { x: x - Math.cos(boat.angle) * 2, z: z - Math.sin(boat.angle) * 2 };
    if (boat.bursting && Math.random() < dt * 55) this.spray(back.x, 0.6, back.z, 1, LAMP, 1.5, 4, 0.5, 4);
    if (boat.claiming && Math.random() < dt * 40) this.spray(x, 1.2, z, 1, color, 1.1, 5, 0.5, 2);
    if (boat.scraping && Math.random() < dt * 24) this.spray(x, 0.5, z, 1, SPRAY, 1, 4, 0.5, 9);
  }

  /** Banks of mist that stand where the open water ends. */
  private mist(open: number): void {
    if (open > 0.999) return;
    const thick = clamp((1 - open) * 12, 0, 1);
    for (let i = 0; i < this.puffs; i++) {
      const a = (i / this.puffs) * Math.PI * 2 + this.time * 0.03 * (i % 2 === 0 ? 1 : -1);
      onShore(a, open + 0.06 + mix(i, 4) * 0.12, this.spot);
      const breathe = Math.sin(this.time * 0.7 + i * 2.1);
      this.low.add(
        this.spot.x,
        1.4 + breathe * 0.4,
        this.spot.z,
        9 + mix(i, 9) * 5 + breathe,
        PUFF,
        MIST,
        0.24 * thick,
      );
    }
  }

  private spray(
    x: number,
    y: number,
    z: number,
    count: number,
    color: Color,
    size: number,
    speed: number,
    time: number,
    fall: number,
  ): void {
    for (let i = 0; i < count; i++) {
      const bit = this.bits[this.nextBit++ % BITS] as Bit;
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random() * 0.9);
      bit.x = x;
      bit.y = y;
      bit.z = z;
      bit.vx = Math.cos(a) * s;
      bit.vz = Math.sin(a) * s;
      bit.vy = speed * (0.3 + Math.random() * 0.8);
      bit.size = size * (0.6 + Math.random() * 0.8);
      bit.life = bit.time = time * (0.7 + Math.random() * 0.6);
      bit.color = color;
      bit.fall = fall;
    }
  }

  private moveBits(dt: number): void {
    for (const bit of this.bits) {
      if (bit.life <= 0) continue;
      bit.life -= dt;
      bit.vy -= bit.fall * dt;
      bit.x += bit.vx * dt;
      bit.y = Math.max(0.1, bit.y + bit.vy * dt);
      bit.z += bit.vz * dt;
      const left = Math.max(0, bit.life / bit.time);
      this.low.add(bit.x, bit.y, bit.z, bit.size * (0.5 + left * 0.5), SPARK, bit.color, left, 0.8);
    }
  }

  private react(state: Readonly<State>, event: GameEvent): void {
    const { audio } = this.ctx;
    const { x = 0, z = 0, seat = 0 } = event;
    const pan = clamp(x / 60, -0.7, 0.7);
    const color = this.colors[seat] as Color;
    // Each seat has its own pitch, a step of a scale that fits the song.
    const pitch = [220, 247, 262, 294, 330, 349, 392, 440][seat] as number;
    const loose = 0.97 + Math.random() * 0.06;
    switch (event.type) {
      case "go":
        audio.tone({ freq: 880, time: 0.4, gain: 0.16 });
        audio.tone({ freq: 1320, time: 0.5, gain: 0.08, delay: 0.05 });
        break;
      case "claim":
        for (const [i, k] of [2, 2.5, 3].entries())
          audio.tone({ freq: pitch * k * loose, time: 0.16, wave: "sine", gain: 0.11, delay: i * 0.05, pan });
        break;
      case "burst":
        audio.noise({ time: 0.4, from: 500, to: 2400, sharpness: 1.6, gain: 0.13, pan });
        audio.tone({ freq: pitch * loose, to: pitch * 2, time: 0.25, wave: "sawtooth", gain: 0.05, pan });
        break;
      case "scrape":
        audio.noise({ time: 0.12, from: 700 * loose, to: 350, gain: 0.07, pan });
        break;
      case "bump":
        audio.tone({ freq: 210 * loose, to: 120, time: 0.14, gain: 0.22, pan });
        audio.noise({ time: 0.09, from: 900, to: 400, gain: 0.14, pan });
        this.spray(x, 0.8, z, 6, SPRAY, 1, 6, 0.5, 12);
        break;
      case "shield":
        audio.noise({ time: 0.3, from: 5200, to: 1800, sharpness: 3, gain: 0.2, pan });
        for (const [i, k] of [4, 3.2, 2.4].entries())
          audio.tone({ freq: pitch * k * loose, time: 0.22, wave: "square", gain: 0.07, delay: i * 0.045, pan });
        this.spray(x, 2, z, 18, LAMP, 1.5, 12, 0.6, 14);
        this.shake = Math.max(this.shake, 0.2);
        break;
      case "sink":
        audio.noise({ time: 0.7, from: 1500, to: 220, gain: 0.34, pan });
        audio.tone({ freq: pitch, to: pitch / 3, time: 0.6, wave: "sawtooth", gain: 0.14, pan });
        audio.tone({ freq: 150, to: 55, time: 0.35, gain: 0.3, pan });
        this.spray(x, 1, z, 26, SPRAY, 1.9, 13, 0.9, 20);
        this.spray(x, 1.5, z, 20, color, 2, 9, 1, 8);
        this.under.set(seat, 0);
        this.shake = Math.max(this.shake, event.power === 1 ? 0.8 : 0.5);
        break;
      case "snag":
        audio.tone({ freq: pitch * 3, time: 0.3, wave: "square", gain: 0.09, delay: 0.12 });
        audio.tone({ freq: pitch * 4, time: 0.4, wave: "square", gain: 0.09, delay: 0.21 });
        if (event.text) this.pop(event.text, seat, x, z);
        break;
      case "last-light":
        audio.intensity = 1;
        this.hud.say(this.text.lastLight);
        for (const [i, freq] of [659, 659, 988].entries())
          audio.tone({ freq, time: 0.2, wave: "square", gain: 0.12, delay: i * 0.13 });
        break;
      case "end": {
        audio.intensity = 0;
        const boat = state.boats.find((b) => b.seat === event.seat && event.seat !== undefined);
        if (!boat) break;
        this.hud.say(this.ctx.seats.find((s) => s.id === boat.seat)?.name ?? "", 1.5);
        this.spray(boat.x, 2, boat.z, 40, color, 2, 14, 1.3, 10);
        for (const [i, k] of [2, 2.5, 3, 4].entries())
          audio.tone({ freq: pitch * k, time: 0.4, wave: "square", gain: 0.12, delay: 0.25 + i * 0.09 });
      }
    }
  }

  private pop(text: string, seat: number, x: number, z: number): void {
    const p = this.projected.set(x, 3, z).project(this.camera);
    this.hud.pop(
      text,
      seat,
      clamp(((p.x + 1) / 2) * STAGE_WIDTH, 200, STAGE_WIDTH - 200),
      clamp(((1 - p.y) / 2) * STAGE_HEIGHT, 230, STAGE_HEIGHT - 60),
    );
  }
}

/** A ring on the water around each boat that fills with glow. A full, bright ring means a shield. */
class Meters {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly data: InstancedBufferAttribute;
  private count = 0;

  constructor(most: number) {
    const quad = new PlaneGeometry(1, 1);
    const geometry = new InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute("position", quad.getAttribute("position"));
    this.data = new InstancedBufferAttribute(new Float32Array(most * 4), 4);
    geometry.setAttribute("data", this.data);
    this.mesh = new Mesh(
      geometry,
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        vertexShader: /* glsl */ `
          attribute vec4 data;
          varying vec2 vAt;
          varying vec2 vGlow;
          void main() {
            vAt = position.xy * 2.0;
            vGlow = data.zw;
            vec3 at = vec3(data.x + position.x * 8.4, 0.12, data.y - position.y * 8.4);
            gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          varying vec2 vAt;
          varying vec2 vGlow;
          void main() {
            float d = length(vAt);
            float turn = atan(vAt.x, vAt.y) / 6.28318 + 0.5;
            float wide = 0.07 + vGlow.y * 0.05;
            float ring = smoothstep(wide + 0.03, wide, abs(d - 0.82));
            float full = step(turn, vGlow.x);
            vec3 color = mix(vec3(1.0, 0.55, 0.2), vec3(1.0, 0.95, 0.75), vGlow.y);
            gl_FragColor = vec4(color, ring * mix(0.14, 0.9, full));
          }`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  begin(): void {
    this.count = 0;
  }

  add(x: number, z: number, glow: number, shield: number): void {
    this.data.setXYZW(this.count++, x, z, glow, shield);
  }

  end(): void {
    this.mesh.geometry.instanceCount = this.count;
    this.data.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
