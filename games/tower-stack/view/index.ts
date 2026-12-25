import { damp, type GameEvent, seatLook, type View, type ViewContext } from "@gamerr/kit";
import { QUALITY, STAGE_HEIGHT, STAGE_WIDTH, Stage } from "@gamerr/kit/stage";
import {
  BoxGeometry,
  Color,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  Vector3,
  type WebGLRenderTarget,
} from "three";
import { type Block, hookY, rows, type State, siteOf, worth } from "../sim/index.ts";
import { RULES } from "../sim/rules.ts";
import type { Text } from "../text/en.ts";
import { texts } from "../text/index.ts";
import { Bases } from "./bases.ts";
import { Bell } from "./bell.ts";
import { Bits } from "./bits.ts";
import { Hooks } from "./hooks.ts";
import { Hud } from "./hud.ts";
import { Luggage } from "./luggage.ts";
import { Scenery, SKY } from "./scenery.ts";
import { CREAM } from "./shapes.ts";
import { SONG } from "./song.ts";
import { play } from "./sounds.ts";

const FOV = 17;
const TILT = 0.055;
/** Share of the picture under the platform, where the cards are. */
const CARDS = 0.155;
/** The payout shows the pieces from the lowest to the highest in this time. */
const COUNT_FROM = 0.5;
const COUNT_SECONDS = 3;
/** The steam covers the picture this long after it starts. */
const STEAM = 0.95;

export function createView(ctx: ViewContext): View<State> {
  return new StationView(ctx);
}

class StationView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly text: Text;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(FOV, STAGE_WIDTH / STAGE_HEIGHT, 10, 260);
  private readonly sun = new DirectionalLight("#ffd3a0", 2.7);
  private readonly shine: WebGLRenderTarget;
  private readonly scenery = new Scenery();
  private readonly bases = new Bases();
  private readonly bell = new Bell();
  private readonly luggage: Luggage;
  private readonly hooks: Hooks;
  private readonly bits: Bits;
  private readonly hud: Hud;
  private readonly spot = new Vector3();
  private readonly order: { block: Readonly<Block>; at: number }[] = [];
  private readonly paid = new Map<number, number>();
  private readonly squash = new Map<number, number>();
  private counted = 0;
  private round = -1;
  private tall = 0;
  private shake = 0;
  private time = 0;
  private steamed = false;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    const seats = ctx.seats.map((s) => s.id);
    this.stage = new Stage(ctx.root, ctx.quality);
    const { shadowMap } = QUALITY[ctx.quality];
    this.stage.renderer.shadowMap.type = PCFShadowMap;
    this.sun.castShadow = shadowMap > 0;
    this.sun.shadow.mapSize.set(shadowMap || 1, shadowMap || 1);
    Object.assign(this.sun.shadow.camera, { left: -17, right: 17, top: 20, bottom: -14, near: 5, far: 90 });
    this.sun.shadow.normalBias = 0.05;
    this.sun.shadow.intensity = 0.75;
    this.sun.position.set(-17, 32, 30);
    this.sun.target.position.set(0, 8, 0);
    this.scene.background = new Color(SKY[0]);
    this.shine = evening(this.stage);
    this.scene.environment = this.shine.texture;
    this.scene.environmentIntensity = 0.55;
    this.luggage = new Luggage(seats);
    this.hooks = new Hooks(seats);
    // The crew watches from either side of the station platform.
    seats.forEach((seat, i) => {
      const side = i % 2 ? 1 : -1;
      ctx.dress?.(seat, this.scene, {
        x: side * (9.6 + Math.floor(i / 2) * 2.35),
        y: RULES.floor,
        z: 0,
        height: 3.3,
        turn: -side * 0.55,
      });
    });
    this.bits = new Bits(ctx.quality === "low" ? 60 : 170, RULES.floor);
    this.hud = new Hud(ctx.seats, this.text);
    ctx.root.append(this.hud.root);
    this.scene.add(
      this.sun,
      this.sun.target,
      new HemisphereLight("#a9b6e8", "#6b4650", 1.1),
      this.scenery.group,
      this.bases.group,
      this.bell.group,
      this.luggage.group,
      this.hooks.group,
      this.bits.mesh,
    );
  }

  render(state: Readonly<State>, dt: number, ahead: number, events: readonly GameEvent[]): void {
    const first = this.round < 0;
    this.time += dt;
    if (this.round !== state.round) this.begin(state);
    for (const event of events) this.react(state, event);
    const moving = state.phase === "payout" || state.phase === "over" ? 0 : ahead;
    this.moveCamera(state, first ? 10 : dt);
    this.drawLuggage(state, moving, dt);
    this.bases.update(state.bases, state.phase === "ready" ? 0 : moving);
    const share = state.ringing && state.phase === "play" ? state.ringing.seconds / RULES.bellHold : 0;
    this.bell.update(state.bell, share, dt, this.time);
    this.scenery.update(sinceTrain(state), dt, this.time);
    this.bits.update(dt);
    this.countUp(state);
    this.hud.update(state, dt, this.order.length > 0 || state.phase === "payout" ? this.paid : null);
    this.music(state);
    if (first) {
      this.scenery.train.visible = true;
      this.stage.renderer.compile(this.scene, this.camera);
      this.ctx.audio.play(SONG);
    }
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    this.scene.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.geometry.dispose();
      o.material.map?.dispose();
      o.material.dispose();
      if ("isInstancedMesh" in o) (o as unknown as { dispose(): void }).dispose();
    });
    this.sun.dispose();
    this.shine.dispose();
    this.stage.dispose();
    this.hud.root.remove();
  }

  private begin(state: Readonly<State>): void {
    this.round = state.round;
    this.order.length = 0;
    this.counted = 0;
    this.paid.clear();
    this.squash.clear();
    this.steamed = false;
    this.tall = 0;
    const site = siteOf(state);
    this.bases.build(site, state.bases);
    this.hud.say(this.text.sites[site].name, this.text.sites[site].hint, RULES.readySeconds - 0.2);
  }

  /** Straight on and slightly from above. It pulls back as the hooks rise. */
  private moveCamera(state: Readonly<State>, dt: number): void {
    const count = rows(state.players.length);
    const top = Math.max(state.lift + (count - 1) * RULES.hookRow + 3.4, 14.5);
    this.tall += (top - this.tall) * (this.tall === 0 ? 1 : damp(2.5, dt));
    const height = (this.tall - RULES.floor) / (1 - CARDS);
    const low = this.tall - height;
    const far = height / 2 / Math.tan((FOV * Math.PI) / 360);
    this.shake = Math.max(0, this.shake - dt * 1.7);
    const s = this.ctx.reducedMotion ? 0 : this.shake * 0.3;
    const y = low + height / 2;
    this.camera.position.set(
      Math.sin(this.time * 61) * s,
      y + Math.sin(TILT) * far + Math.cos(this.time * 73) * s,
      far,
    );
    this.camera.lookAt(0, y, 0);
  }

  private drawLuggage(state: Readonly<State>, ahead: number, dt: number): void {
    const { luggage } = this;
    luggage.begin();
    for (const b of state.blocks) {
      let size = 1;
      if (b.where === "lost") size = Math.min(1, Math.max(0, RULES.lostSeconds - b.gone) * 4);
      const left = this.squash.get(b.id);
      if (left !== undefined) {
        size *= 1 + Math.sin(left * Math.PI) * 0.06;
        if (left <= 0) this.squash.delete(b.id);
        else this.squash.set(b.id, left - dt * 6);
      }
      // A small step in depth for each piece, so that faces never lie in the same plane.
      const z = ((b.id * 5) % 9) * 0.035 - 0.14 + (b.where === "lost" ? 1.6 : 0);
      luggage.add(b.piece, b.seat, b.x + b.vx * ahead, b.y + b.vy * ahead, z, b.angle + b.spin * ahead, size);
    }
    this.hooks.update(state, ahead, dt, state.phase === "ready" ? 1.45 : 1.1);
    if (state.phase === "ready" || state.phase === "play")
      for (const p of state.players) {
        if (p.wait > 0) continue;
        const fresh = this.hooks.fresh.get(p.seat) ?? 1;
        const size = Math.min(1, 0.4 + fresh * 5);
        const piece = state.belt[p.taken % state.belt.length] as number;
        luggage.add(piece, p.seat, p.x + p.vx * ahead, hookY(state, p), this.hooks.depth(state, p), p.angle, size);
      }
    luggage.end();
  }

  /** After a round, every piece shows what it pays, from the bottom to the top. */
  private countUp(state: Readonly<State>): void {
    if (state.phase !== "payout") return;
    const since = RULES.payoutSeconds - state.clock;
    while (this.counted < this.order.length) {
      const next = this.order[this.counted];
      if (!next || since < next.at) break;
      const { block: b } = next;
      this.counted++;
      this.paid.set(b.seat, (this.paid.get(b.seat) ?? 0) + worth(b));
      this.float(`+${worth(b)}`, b.seat, b.x, b.y);
      this.squash.set(b.id, 1);
      play(this.ctx.audio, { type: "coin", x: b.x, power: this.counted / this.order.length });
    }
    if (since > COUNT_FROM + COUNT_SECONDS + 0.2) for (const p of state.players) this.paid.set(p.seat, p.score);
    const more = state.round + 1 < state.sites.length;
    if (more && !this.steamed && state.clock < STEAM) {
      this.steamed = true;
      this.hud.blow();
      play(this.ctx.audio, { type: "round" });
    }
  }

  private float(text: string, seat: number, x: number, y: number, big = false): void {
    this.spot.set(x, y, 1).project(this.camera);
    this.hud.rise(text, seat, ((this.spot.x + 1) / 2) * STAGE_WIDTH, ((1 - this.spot.y) / 2) * STAGE_HEIGHT, big);
  }

  private music(state: Readonly<State>): void {
    const top = Math.max(0, ...state.skyline) / state.bell;
    const late = state.phase === "play" && state.clock < 12 ? 0.85 : 0;
    this.ctx.audio.intensity = state.phase === "payout" ? 0.2 : Math.min(1, Math.max(top, late));
  }

  private react(state: Readonly<State>, event: GameEvent): void {
    if (event.type !== "round") play(this.ctx.audio, event);
    const { x = 0, y = 0, power = 0.5, seat } = event;
    const color = seat === undefined ? CREAM : seatLook(seat).color;
    const name = this.ctx.seats.find((s) => s.id === seat)?.name ?? "";
    switch (event.type) {
      case "land":
        this.bits.burst(x, y - 0.6, ["#d9c3a5", "#b79c86"], 3 + Math.round(power * 4), 2.5 + power * 2, 0.45, 0.24, 2);
        this.shake = Math.max(this.shake, power * 0.12);
        break;
      case "firm":
        this.float(event.text ?? "", seat ?? 0, x, y);
        break;
      case "lost":
        // It bursts open, and the clothes fly out.
        this.bits.burst(x, RULES.floor + 0.7, [color, CREAM, color, "#7fa6b8"], 9, 6.5, 1.3, 0.55, 15);
        this.shake = Math.max(this.shake, 0.18);
        break;
      case "topple":
        this.hud.say(this.text.topple, "", 1.8, "#d8452e");
        this.shake = 1;
        break;
      case "warning":
        this.hud.say(this.text.train.big, this.text.train.small, 2.2, "#ff9a4d");
        break;
      case "train":
        this.shake = Math.max(this.shake, 0.6);
        break;
      case "touch":
        this.hud.say(this.text.touch, "", 1.1, color);
        break;
      case "bell":
        this.bell.strike();
        this.shake = 0.5;
        this.hud.say(this.text.bell.big(name), this.text.bell.small(RULES.bellBonus), 3.4, color);
        this.bits.burst(x, y, [color, CREAM, "#ffcf6b"], this.ctx.quality === "low" ? 20 : 55, 12, 1.8, 0.4, 9);
        this.float(`+${RULES.bellBonus}`, seat ?? 0, x, y + 1.6, true);
        break;
      case "closed":
        this.hud.say(this.text.closed.big, this.text.closed.small, 1.9);
        break;
      case "pay":
        this.lineUp(state);
        break;
    }
  }

  private lineUp(state: Readonly<State>): void {
    const standing = state.blocks.filter((b) => b.where === "tower").sort((a, b) => a.y - b.y);
    standing.forEach((b, i) => {
      this.order.push({ block: b, at: COUNT_FROM + (i / Math.max(1, standing.length - 1)) * COUNT_SECONDS });
    });
    this.counted = 0;
    for (const p of state.players) this.paid.set(p.seat, p.score - p.standing);
    if (state.rung === null) this.hud.say(standing.length > 0 ? this.text.stands : this.text.gone, "", 2.6);
  }
}

/** Seconds since the last train came, or until the next one as a negative number. Null when none is near. */
function sinceTrain(state: Readonly<State>): number | null {
  if (state.phase === "ready") return null;
  for (const at of RULES.trains) {
    const since = state.time - at;
    if (since > -RULES.trainWarning && since < RULES.trainSeconds + 0.6) return since;
  }
  return null;
}

/** What glossy leather reflects: a dusk sky, a low sun and the lamps of the station. */
function evening(stage: Stage): WebGLRenderTarget {
  const scene = new Scene();
  scene.background = new Color("#3a3350");
  for (const [color, strength, size, at] of [
    ["#ffc58a", 7, [16, 1.2, 6], [-4, 13, 6]],
    ["#ff9d6a", 3, [0.5, 9, 14], [-16, 4, 0]],
    ["#8fa2ea", 2.4, [0.5, 9, 14], [16, 5, 4]],
  ] as const) {
    const lamp = new Mesh(
      new BoxGeometry(size[0], size[1], size[2]),
      new MeshBasicMaterial({ color: new Color(color).multiplyScalar(strength) }),
    );
    lamp.position.set(at[0], at[1], at[2]);
    scene.add(lamp);
  }
  const maker = new PMREMGenerator(stage.renderer);
  const target = maker.fromScene(scene, 0.04);
  maker.dispose();
  scene.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    o.geometry.dispose();
    o.material.dispose();
  });
  return target;
}
