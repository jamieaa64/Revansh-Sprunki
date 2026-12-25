import { clamp, damp, type GameEvent, seatLook, type View, type ViewContext } from "@gamerr/kit";
import { QUALITY, STAGE_HEIGHT, STAGE_WIDTH, Stage } from "@gamerr/kit/stage";
import {
  type BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  DynamicDrawUsage,
  HemisphereLight,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  RingGeometry,
  Scene,
  Sprite,
  SpriteMaterial,
  TetrahedronGeometry,
  Vector3,
} from "three";
import { PLANS } from "../sim/floor.ts";
import { crown, type Player, pictureSize, type State, standPrize } from "../sim/index.ts";
import { RULES } from "../sim/rules.ts";
import type { Text } from "../text/en.ts";
import { texts } from "../text/index.ts";
import { buildHippo, type HippoModel, pilot } from "./hippo.ts";
import { Hud } from "./hud.ts";
import { PAINT, softDot } from "./paint.ts";
import { Particles } from "./particles.ts";
import { buildRoom, WATER } from "./room.ts";
import { SONG } from "./song.ts";
import { Tiles } from "./tiles.ts";

const RINGS = 16;
const RING_TIME = 1.1;
/** From the point the camera looks at, for a floor of size 1. */
const FROM = new Vector3(0, 52, 36);

export function createView(ctx: ViewContext): View<State> {
  return new BathView(ctx);
}

class BathView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly text: Text;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(26, 16 / 9, 10, 200);
  private readonly look = new Vector3(0, 0, -0.9);
  private readonly time = { value: 0 };
  private readonly tiles = new Tiles();
  private readonly shards: Particles;
  private readonly drops: Particles;
  private readonly rings: InstancedMesh;
  private readonly ringLife = new Float32Array(RINGS);
  private readonly ringAt = Array.from({ length: RINGS }, () => new Vector3());
  private nextRing = 0;
  private readonly steam: Sprite[] = [];
  private readonly hippos = new Map<number, HippoModel>();
  /** Turn of each hippo as drawn, and how much it is still squashed from a hit. */
  private readonly pose = new Map<number, { squash: number; spin: number; walk: number }>();
  private readonly hud: Hud;
  private readonly matrix = new Matrix4();
  private readonly point = new Vector3();
  private zoom = 0;
  private shake = 0;
  private spotlight = 1;
  private lastTick = 0;
  private started = false;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.stage = new Stage(ctx.root, ctx.quality);
    const { shadowMap } = QUALITY[ctx.quality];
    this.stage.renderer.shadowMap.type = PCFShadowMap;
    this.scene.background = new Color("#152c29");
    const sun = new DirectionalLight("#ffe0b0", 2.7);
    sun.position.set(-24, 44, -16);
    sun.castShadow = shadowMap > 0;
    sun.shadow.mapSize.set(shadowMap || 1, shadowMap || 1);
    Object.assign(sun.shadow.camera, { left: -33, right: 33, top: 26, bottom: -26, near: 5, far: 100 });
    sun.shadow.normalBias = 0.06;
    this.scene.add(sun, new HemisphereLight("#e8fff6", "#2d6a62", 1.7));
    const rich = ctx.quality !== "low";
    this.shards = new Particles(new TetrahedronGeometry(0.42), rich ? 120 : 50);
    this.drops = new Particles(new IcosahedronGeometry(0.3, 0), rich ? 200 : 80);
    this.rings = new InstancedMesh(
      new RingGeometry(0.8, 1, 32).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ color: "#dff7ee", transparent: true, opacity: 0.6, depthWrite: false, side: DoubleSide }),
      RINGS,
    );
    this.rings.frustumCulled = false;
    this.rings.instanceMatrix.setUsage(DynamicDrawUsage);
    this.scene.add(buildRoom(this.time), this.tiles.group, this.shards.mesh, this.drops.mesh, this.rings);
    if (QUALITY[ctx.quality].scale === 1) this.addSteam();
    for (const { id } of ctx.seats) {
      const hippo = buildHippo(id);
      this.hippos.set(id, hippo);
      this.pose.set(id, { squash: 0, spin: 0, walk: 0 });
      this.scene.add(hippo.group, hippo.marker, hippo.arrow);
      ctx.dress?.(id, hippo.body, pilot(hippo));
    }
    this.hud = new Hud(ctx.seats, this.text);
    ctx.root.append(this.hud.root);
    this.camera.position.copy(FROM).add(this.look);
    this.camera.lookAt(this.look);
    this.stage.renderer.compile(this.scene, this.camera);
  }

  render(state: Readonly<State>, dt: number, ahead: number, events: readonly GameEvent[]): void {
    this.time.value += dt;
    if (!this.started) {
      this.started = true;
      this.zoom = pictureSize(state);
      this.ctx.audio.play(SONG);
      this.announce(state);
    }
    for (const event of events) this.react(event, state);
    this.tick(state);
    this.tiles.update(state, dt);
    this.spotlight = state.phase === "ready" || state.phase === "gather" ? 1 : Math.max(0, this.spotlight - dt * 1.5);
    const leader = crown(state);
    for (const p of state.players) this.pour(state, p, leader === p.seat, dt, state.freeze > 0 ? 0 : ahead);
    this.shards.update(dt);
    this.drops.update(dt);
    this.updateRings(dt);
    for (const [i, s] of this.steam.entries()) {
      s.position.x = Math.sin(this.time.value * 0.05 + i * 2.4) * 20;
      s.position.y = 1.5 + ((this.time.value * 0.35 + i * 1.7) % 7);
      s.material.opacity = 0.07 * Math.sin(((s.position.y - 1.5) / 7) * Math.PI);
    }
    this.moveCamera(state, dt);
    this.hud.update(state, dt);
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    this.scene.traverse((o) => {
      if (o instanceof Sprite) {
        o.material.map?.dispose();
        o.material.dispose();
        return;
      }
      if (!(o instanceof Mesh)) return;
      (o.geometry as BufferGeometry).dispose();
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        m.map?.dispose();
        m.dispose();
      }
    });
    this.tiles.dispose();
    for (const mesh of [this.shards.mesh, this.drops.mesh, this.rings]) mesh.dispose();
    this.stage.dispose();
    this.hud.root.remove();
  }

  /** Puts one hippo where it is, in the pose for what it does. */
  private pour(state: Readonly<State>, p: Player, leads: boolean, dt: number, ahead: number): void {
    const model = this.hippos.get(p.seat);
    const pose = this.pose.get(p.seat);
    if (!model || !pose) return;
    const { group, body, ring, marker, arrow, halo } = model;
    const still = p.mode === "hop" || state.phase === "ready" || state.phase === "gather" || state.phase === "table";
    const x = p.x + (still ? 0 : p.vx * ahead);
    const z = -(p.y + (still ? 0 : p.vy * ahead));
    const t = this.time.value;
    const speed = Math.hypot(p.vx, p.vy);
    let y = 0;
    let pitch = 0;
    let roll = 0;
    let tall = 1;
    pose.squash = Math.max(0, pose.squash - dt * 3.4);
    pose.spin *= 1 - damp(3.2, dt);
    pose.walk += speed * dt * 1.7;
    if (p.mode === "hop") {
      const way = 1 - p.timer / p.hop.time;
      const from = state.phase === "open" ? WATER : 0;
      const high = state.phase === "won" ? 1 : 4.5;
      y = from * (1 - way) + Math.sin(way * Math.PI) * high;
      pitch = -0.3 + way * 0.6;
      tall = 1 + Math.sin(way * Math.PI) * 0.12;
    } else if (p.mode === "fall") {
      const way = 1 - p.timer / RULES.fallTime;
      y = 0.5 * Math.sin(way * Math.PI) + (WATER - 0.9) * way * way;
      pitch = way * 1.1;
    } else if (p.mode === "wet") {
      y = WATER - 0.72 + Math.sin(t * 2.6 + p.seat) * 0.12;
      roll = Math.sin(t * 2.1 + p.seat * 2) * 0.12;
      pitch = -0.12;
    } else if (p.charge >= 0) {
      // Rears back, and trembles when full.
      pitch = -0.22 - p.charge * 0.3;
      tall = 1 - p.charge * 0.16;
      roll = p.charge >= 1 ? Math.sin(t * 60) * 0.05 : 0;
    } else if (p.dash > 0) {
      pitch = 0.5;
      tall = 1.08;
    } else {
      roll = Math.sin(pose.walk) * Math.min(1, speed / 6) * 0.17;
      y = Math.abs(Math.cos(pose.walk)) * Math.min(1, speed / 6) * 0.16;
      if (state.lastDry === p.seat && state.phase === "won") {
        y = Math.abs(Math.sin(t * 7)) * 1.1;
        pose.spin += dt * 9;
      }
    }
    const wobble = Math.sin(pose.squash * 16) * pose.squash * 0.28;
    group.position.set(x, y, z);
    group.rotation.y = p.dir + pose.spin;
    const ease = damp(20, dt);
    body.rotation.z += (-pitch - body.rotation.z) * ease;
    body.rotation.x += (roll - body.rotation.x) * ease;
    const h = tall + wobble;
    body.scale.set(1 / Math.sqrt(h), h, 1 / Math.sqrt(h));
    const puff = 1 + Math.max(0, p.charge) * 0.2 + pose.squash * 0.15;
    ring.scale.set(puff, puff, puff);
    const dressed = !model.hide.visible;
    if (dressed) model.crown.position.set(0, 2.62, 0);
    model.crown.visible = leads;
    halo.visible = p.safe > 0 && state.phase === "open";
    halo.scale.setScalar(1 + Math.sin(t * 9) * 0.08);

    marker.position.set(x, y + 3.35 + (leads ? 0.35 : 0) + this.spotlight * 0.5, z - (dressed ? 0.85 : 0));
    marker.quaternion.copy(this.camera.quaternion);
    marker.scale.setScalar((p.mode === "wet" && state.phase !== "open" ? 0.75 : 1) + this.spotlight * 0.6);
    if (dressed) marker.scale.setScalar(0.78 + this.spotlight * 0.16);
    arrow.visible = p.charge >= 0 && p.mode === "dry";
    if (arrow.visible) {
      arrow.position.set(x, 0, z);
      arrow.rotation.y = p.dir;
      const reach = 0.55 + p.charge * 0.75;
      arrow.scale.set(reach, 1, 0.8 + p.charge * 0.4 + (p.charge >= 1 ? Math.sin(t * 24) * 0.1 : 0));
    }
    if (p.dash > 0 && p.mode === "dry" && Math.random() < dt * 40) this.puff(p, x, z);
    if (p.mode === "wet" && speed > 3 && Math.random() < dt * 9) this.drop(x, WATER + 0.2, z, 1.5, 3, 0.45);
  }

  private puff(p: Player, x: number, z: number): void {
    this.drops.add(
      { x: x - Math.cos(p.dir) * 0.8, y: 0.3, z: z + Math.sin(p.dir) * 0.8 },
      [-p.vx * 0.12 + (Math.random() - 0.5) * 3, 1.5 + Math.random() * 2, p.vy * 0.12 + (Math.random() - 0.5) * 3],
      "#e8f6ee",
      0.5 + Math.random() * 0.5,
      0.4,
      7,
    );
  }

  private drop(x: number, y: number, z: number, out: number, up: number, time: number): void {
    const a = Math.random() * Math.PI * 2;
    const s = out * (0.4 + Math.random() * 0.8);
    this.drops.add(
      { x: x + Math.cos(a) * 0.5, y, z: z + Math.sin(a) * 0.5 },
      [Math.cos(a) * s, up * (0.5 + Math.random() * 0.7), Math.sin(a) * s],
      Math.random() < 0.4 ? "#8fd0c4" : "#e8f8f0",
      0.5 + Math.random() * 0.9,
      time * (0.7 + Math.random() * 0.5),
      17,
    );
  }

  private chips(x: number, z: number, count: number, speed: number): void {
    const colors = [PAINT.glaze, PAINT.clay, PAINT.sea];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random());
      this.shards.add(
        { x, y: 0.4, z },
        [Math.cos(a) * s, 4 + Math.random() * speed, Math.sin(a) * s],
        colors[i % 3] as string,
        0.5 + Math.random() * 0.8,
        0.6 + Math.random() * 0.4,
        20,
      );
    }
  }

  private ripple(x: number, z: number): void {
    this.ringLife[this.nextRing] = RING_TIME;
    (this.ringAt[this.nextRing] as Vector3).set(x, WATER + 0.06, z);
    this.nextRing = (this.nextRing + 1) % RINGS;
  }

  private updateRings(dt: number): void {
    for (let i = 0; i < RINGS; i++) {
      const life = Math.max(0, (this.ringLife[i] as number) - dt);
      this.ringLife[i] = life;
      const age = 1 - life / RING_TIME;
      const size = life > 0 ? 1 + age * 3.2 : 0;
      this.matrix.makeScale(size, 1, size).setPosition(this.ringAt[i] as Vector3);
      this.rings.setMatrixAt(i, this.matrix);
    }
    this.rings.instanceMatrix.needsUpdate = true;
  }

  private addSteam(): void {
    const map = softDot();
    for (let i = 0; i < 6; i++) {
      const s = new Sprite(
        new SpriteMaterial({ map, transparent: true, depthWrite: false, opacity: 0, color: "#fff3dc" }),
      );
      s.scale.set(22, 10, 1);
      s.position.set(0, 0, -14 + i * 2.2);
      this.steam.push(s);
      this.scene.add(s);
    }
  }

  private announce(state: Readonly<State>): void {
    const plan = PLANS[state.order[state.round] as number];
    this.hud.say(plan ? this.text.floors[plan.id] : "", RULES.readyTime - 0.2);
    this.ctx.audio.intensity = 0;
  }

  /** Beeps in the last five seconds of the open bath. */
  private tick(state: Readonly<State>): void {
    const left = state.phase === "open" ? Math.ceil(state.clock) : 0;
    if (left === this.lastTick) return;
    this.lastTick = left;
    if (left > 0 && left <= 5)
      this.ctx.audio.tone({ freq: 720 + (5 - left) * 60, wave: "square", time: 0.09, gain: 0.1 });
  }

  private react(event: GameEvent, state: Readonly<State>): void {
    const { audio } = this.ctx;
    const x = event.x ?? 0;
    const z = -(event.y ?? 0);
    const power = event.power ?? 0.5;
    const pan = clamp(x / 28, -0.7, 0.7);
    const loose = 0.92 + Math.random() * 0.16;
    const voice = 1 + (event.seat ?? 0) * 0.045;
    const name = this.ctx.seats.find((s) => s.id === event.seat)?.name ?? "";
    switch (event.type) {
      case "round":
        this.announce(state);
        break;
      case "go":
        this.hud.say(this.text.go, 0.7);
        this.whistle(1);
        break;
      case "gather":
        this.hud.say(
          state.decider ? this.text.deciderCall : this.text.lastStand,
          RULES.gatherTime - 0.1,
          state.decider ? this.text.deciderPrize : this.text.standPrize(standPrize(state)),
        );
        audio.intensity = 1;
        this.whistle(3);
        break;
      case "launch":
        // Rubber on a wet floor.
        audio.tone({
          freq: 210 * voice * loose,
          to: (380 + power * 260) * voice,
          time: 0.14,
          wave: "sine",
          gain: 0.12 + power * 0.1,
          pan,
        });
        audio.noise({ time: 0.16 + power * 0.1, from: 700, to: 2200, sharpness: 1.5, gain: 0.05 + power * 0.09, pan });
        break;
      case "bump":
      case "hit": {
        const hard = event.type === "hit" ? power : power * 0.4;
        audio.tone({
          freq: (330 - hard * 90) * loose,
          to: 110,
          time: 0.13 + hard * 0.14,
          wave: "triangle",
          gain: 0.1 + hard * 0.28,
          pan,
        });
        audio.tone({ freq: 620 * loose, to: 240, time: 0.09, wave: "sine", gain: 0.05 + hard * 0.12, pan });
        if (hard > 0.5) audio.noise({ time: 0.12, from: 1500, to: 300, gain: hard * 0.22, pan });
        for (const p of state.players)
          if (Math.hypot(p.x - x, -p.y - z) < 2.4) {
            const pose = this.pose.get(p.seat);
            if (!pose) continue;
            pose.squash = Math.max(pose.squash, 0.3 + hard * 0.7);
            if (p.seat !== event.seat && hard > 0.6) pose.spin += (Math.random() < 0.5 ? -1 : 1) * Math.PI * 2;
          }
        if (hard >= RULES.breakPower) this.shake = Math.max(this.shake, 0.3 * hard);
        break;
      }
      case "crack":
        this.chips(x, z, 6, 4);
        audio.noise({ time: 0.07, from: 3200 * loose, to: 1700, sharpness: 5, gain: 0.2, pan });
        audio.tone({ freq: 1450 * loose, to: 900, time: 0.06, wave: "square", gain: 0.05, pan });
        break;
      case "break":
        this.chips(x, z, 18, 7);
        for (let i = 0; i < 3; i++)
          audio.noise({
            time: 0.09,
            from: (3600 - i * 600) * loose,
            to: 1300,
            sharpness: 4,
            gain: 0.22,
            delay: i * 0.045,
            pan,
          });
        audio.tone({ freq: 240, to: 90, time: 0.2, gain: 0.2, pan });
        break;
      case "drop":
        this.ripple(x, z);
        for (let i = 0; i < 4; i++) this.drop(x, WATER, z, 3, 7, 0.6);
        if (Math.random() < 0.5) audio.tone({ freq: 300 * loose, to: 130, time: 0.12, wave: "sine", gain: 0.08, pan });
        break;
      case "splash":
        this.ripple(x, z);
        for (let i = 0; i < 26; i++) this.drop(x, WATER, z, 5.5, 14, 0.9);
        audio.noise({ time: 0.5, from: 1900 * loose, to: 420, sharpness: 0.6, gain: 0.34, pan });
        audio.tone({ freq: 160, to: 560 * loose, time: 0.17, wave: "sine", gain: 0.16, delay: 0.08, pan });
        break;
      case "climb":
        for (let i = 0; i < 8; i++) this.drop(x, WATER, z, 3, 8, 0.6);
        audio.tone({ freq: 330 * voice, to: 700 * voice, time: 0.16, wave: "sine", gain: 0.12, pan });
        break;
      case "land": {
        const pose = event.seat === undefined ? undefined : this.pose.get(event.seat);
        if (pose) pose.squash = 0.7;
        audio.tone({ freq: 190 * loose, to: 90, time: 0.1, gain: 0.16, pan });
        break;
      }
      case "leap":
        audio.tone({ freq: 700 * voice, to: 1050 * voice, time: 0.1, wave: "sine", gain: 0.09, pan });
        break;
      case "slip":
        audio.tone({ freq: 620, to: 170, time: 0.32, wave: "sine", gain: 0.14, pan });
        break;
      case "point": {
        if (event.text) this.popAt(event.text, event.seat ?? 0, x, z);
        const royal = power === 1;
        for (const [i, freq] of (royal ? [784, 988, 1319] : [784, 1047]).entries())
          audio.tone({ freq: freq * loose, wave: "square", time: 0.13, gain: 0.09, delay: i * 0.07, pan });
        this.shake = Math.max(this.shake, royal ? 0.45 : 0.2);
        break;
      }
      case "stand":
        this.hud.say(
          name,
          RULES.wonTime - 0.2,
          state.decider ? this.text.winsDecider : this.text.winsStand(event.text ?? ""),
        );
        this.shake = 0.5;
        audio.intensity = 0;
        for (const [i, freq] of [392, 523, 659, 784].entries()) {
          audio.tone({ freq, wave: "sawtooth", time: 0.4, gain: 0.07, delay: i * 0.1 });
          audio.tone({ freq: freq / 2, time: 0.4, gain: 0.14, delay: i * 0.1 });
        }
        for (let i = 0; i < 40; i++)
          this.shards.add(
            { x, y: 3, z },
            [(Math.random() - 0.5) * 16, 6 + Math.random() * 9, (Math.random() - 0.5) * 16],
            i % 2 ? seatLook(event.seat ?? 0).color : PAINT.brass,
            0.7 + Math.random() * 0.6,
            1.3,
            11,
          );
        break;
    }
  }

  private popAt(text: string, seat: number, x: number, z: number): void {
    this.point.set(x, 2, z).project(this.camera);
    this.hud.pop(
      text,
      seat,
      clamp((this.point.x * 0.5 + 0.5) * STAGE_WIDTH, 140, STAGE_WIDTH - 140),
      clamp((0.5 - this.point.y * 0.5) * STAGE_HEIGHT, 250, STAGE_HEIGHT - 80),
    );
  }

  private whistle(times: number): void {
    for (let i = 0; i < times; i++) {
      this.ctx.audio.tone({ freq: 2100, to: 2350, wave: "square", time: 0.16, gain: 0.05, delay: i * 0.2 });
      this.ctx.audio.tone({ freq: 2160, to: 2290, wave: "sine", time: 0.16, gain: 0.09, delay: i * 0.2 });
    }
  }

  private moveCamera(state: Readonly<State>, dt: number): void {
    this.zoom += (pictureSize(state) - this.zoom) * damp(2.4, dt);
    this.shake = Math.max(0, this.shake - dt * 1.5);
    const s = this.ctx.reducedMotion ? 0 : this.shake;
    const t = this.time.value;
    this.camera.position.copy(FROM).multiplyScalar(this.zoom).add(this.look);
    this.camera.position.x += Math.sin(t * 73) * s;
    this.camera.position.y += Math.cos(t * 81) * s;
    this.camera.lookAt(this.look);
  }
}
