import { damp, type GameEvent, seatLook, type View, type ViewContext } from "@gamerr/kit";
import { QUALITY, Stage } from "@gamerr/kit/stage";
import {
  type BufferGeometry,
  Color,
  DirectionalLight,
  type Group,
  HemisphereLight,
  type Material,
  Mesh,
  type MeshBasicMaterial,
  MeshLambertMaterial,
  type Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Vector3,
} from "three";
import { holeOf, isPlaying, type State } from "../sim/index.ts";
import { RULES } from "../sim/rules.ts";
import type { Text } from "../text/en.ts";
import { texts } from "../text/index.ts";
import { Ball, Stitches } from "./balls.ts";
import { Bits } from "./bits.ts";
import { Course, type Paint } from "./course.ts";
import { Hud } from "./hud.ts";
import { feltTexture, holeTexture, matTexture, rulerTexture, softTexture } from "./paint.ts";
import { buildProps, MAT } from "./props.ts";
import { SONG } from "./song.ts";

const HOME = new Vector3(0, 55, 31.5);
const LOOK = new Vector3(0, 0, -1.3);
/** Notes for the first, second, third ball in, and so on. */
const SCALE = [784, 698, 659, 587, 523, 494, 440, 392];

export const createView = (ctx: ViewContext): View<State> => new GolfView(ctx);

class GolfView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly text: Text;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(25, 16 / 9, 10, 160);
  private readonly paint: Paint = { felt: feltTexture(), ruler: rulerTexture(), hole: holeTexture() };
  private readonly soft = softTexture();
  private readonly balls = new Map<number, Ball>();
  private readonly people: Set<number>;
  private readonly stitches = new Stitches();
  private readonly bits: Bits;
  private readonly hud: Hud;
  private course: Course | null = null;
  private props: Mesh | null = null;
  private built = "";
  private clock = 0;
  private near = 0;
  private shake = 0;
  private beep = 0;
  private readonly spot = new Vector3();
  private readonly look = new Vector3();

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.stage = new Stage(ctx.root, ctx.quality);
    this.stage.renderer.shadowMap.type = PCFShadowMap;
    this.scene.background = new Color("#1a2a2f");
    const lamp = new DirectionalLight("#ffe6c0", 2.7);
    const { shadowMap } = QUALITY[ctx.quality];
    lamp.position.set(-26, 44, -20);
    lamp.castShadow = shadowMap > 0;
    lamp.shadow.mapSize.set(shadowMap || 1, shadowMap || 1);
    Object.assign(lamp.shadow.camera, { left: -31, right: 31, top: 20, bottom: -20, near: 10, far: 95 });
    lamp.shadow.normalBias = 0.05;
    const mat = new Mesh(
      new PlaneGeometry(96, 60).rotateX(-Math.PI / 2),
      new MeshLambertMaterial({ map: matTexture() }),
    );
    mat.position.y = MAT;
    mat.receiveShadow = true;
    this.bits = new Bits(ctx.quality === "low" ? 60 : 160);
    this.scene.add(lamp, new HemisphereLight("#dfe4ff", "#6a5548", 1.45), mat, this.stitches.mesh, this.bits.mesh);
    this.people = new Set(ctx.seats.filter((s) => !s.bot).map((s) => s.id));
    for (const { id } of ctx.seats) {
      const ball = new Ball(id, this.soft);
      ctx.dress?.(id, ball.rider, { height: 1.85 });
      this.balls.set(id, ball);
      this.scene.add(ball.group);
    }
    this.hud = new Hud(ctx.seats, this.text);
    ctx.root.append(this.hud.root);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, ahead: number, events: readonly GameEvent[]): void {
    this.clock += dt;
    const key = `${state.hole}${state.playoff ? "p" : ""}`;
    if (key !== this.built) this.build(state, key);
    const moving = state.phase === "play" || state.phase === "settle";
    this.moveCamera(state, dt);
    for (const event of events) this.react(event, state);
    this.tick(state);
    this.course?.update(state.time + (moving || state.phase === "intro" ? ahead : 0), this.clock, state.gold, dt);
    const { cup } = holeOf(state);
    const intro = state.phase === "intro";
    for (const p of state.players) {
      this.balls.get(p.seat)?.update(
        p,
        {
          visible: isPlaying(state, p),
          // Before the start everyone may look for their arrow.
          arrow: this.people.has(p.seat) && (p.ready || intro),
          crowned: p.seat === state.crown,
          big: this.near,
          ahead: moving ? ahead : 0,
          dt,
          time: this.clock,
          camera: this.camera.quaternion,
          cup,
        },
        (x, z, angle) => this.stitches.add(p.seat, x, z, angle),
      );
    }
    this.bits.update(dt);
    this.hud.update(state, dt);
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    this.clear();
    for (const { group } of this.balls.values()) free(group);
    free(this.scene);
    this.stitches.mesh.dispose();
    this.bits.mesh.dispose();
    for (const texture of [this.paint.felt, this.paint.ruler, this.paint.hole, this.soft]) texture.dispose();
    this.stage.dispose();
    this.hud.root.remove();
  }

  private build(state: Readonly<State>, key: string): void {
    this.clear();
    this.built = key;
    const hole = holeOf(state);
    this.course = new Course(hole, state.playoff ? "!" : String(state.hole + 1), this.paint);
    this.props = buildProps(hole, state.hole * 31 + 7);
    this.scene.add(this.course.group, this.props);
    this.stitches.clear();
    this.near = 1;
    this.ctx.audio.intensity = 0;
    this.stage.renderer.compile(this.scene, this.camera);
  }

  private clear(): void {
    for (const root of [this.course?.group, this.props]) {
      if (!root) continue;
      this.scene.remove(root);
      free(root, [this.paint.felt, this.paint.ruler, this.paint.hole]);
    }
    this.course = null;
    this.props = null;
  }

  /** Starts a little closer, so that everyone finds their ball, and then shows the whole hole. */
  private moveCamera(state: Readonly<State>, dt: number): void {
    const wanted = state.phase === "intro" && state.clock > 0.8 ? 1 : 0;
    this.near += (wanted - this.near) * damp(3.2, dt);
    this.shake = Math.max(0, this.shake - dt * 1.8);
    const still = this.ctx.reducedMotion;
    const close = still ? 0 : this.near * 0.13;
    const { tee } = holeOf(state);
    this.look.copy(LOOK).lerp(this.spot.set(tee.x, 0, tee.z), close);
    this.camera.position
      .copy(HOME)
      .multiplyScalar(1 - close * 0.9)
      .add(this.spot.set(this.look.x, 0, this.look.z));
    if (!still) this.camera.position.x += Math.sin(this.clock * 67) * this.shake * 0.4;
    this.camera.lookAt(this.look);
    this.camera.updateMatrixWorld();
  }

  /** The last five seconds of a hole can be heard. */
  private tick(state: Readonly<State>): void {
    const left = Math.ceil(state.clock);
    if (state.phase !== "play" || left > 5 || left === this.beep) {
      if (state.phase !== "play") this.beep = 0;
      return;
    }
    this.beep = left;
    this.ctx.audio.tone({ freq: left === 1 ? 990 : 740, time: 0.09, wave: "square", gain: 0.1 });
  }

  private pop(event: GameEvent, color: string): void {
    if (!event.text) return;
    this.spot.set(event.x ?? 0, 1, event.z ?? 0).project(this.camera);
    // Several balls can drop together, so their numbers spread out a little.
    this.hud.pop(this.spot.x + ((event.seat ?? 0) - 3.5) * 0.012, this.spot.y, event.text, color);
    if (event.seat !== undefined) this.hud.paid(event.seat);
  }

  private react(event: GameEvent, state: Readonly<State>): void {
    const { audio } = this.ctx;
    const power = event.power ?? 0.5;
    const [x, z] = [event.x ?? 0, event.z ?? 0];
    const pan = Math.max(-0.7, Math.min(0.7, x / 26));
    const color = event.seat === undefined ? "#fff3da" : seatLook(event.seat).color;
    const vary = 1 + (Math.random() - 0.5) * 0.08;
    const lift = 1 + (event.seat ?? 0) * 0.035;
    switch (event.type) {
      case "go":
        this.hud.say(this.text.go, 0.8);
        audio.tone({ freq: 523, to: 1046, time: 0.22, wave: "square", gain: 0.12 });
        break;
      case "putt":
        audio.tone({ freq: 620 * vary * lift, to: 300, time: 0.07, gain: 0.16 + power * 0.22, pan });
        audio.noise({ time: 0.06, from: 2400, to: 900, gain: 0.08 + power * 0.12, pan });
        break;
      case "clack":
        audio.tone({ freq: 1500 * vary, to: 900, time: 0.05, wave: "sine", gain: 0.12 + power * 0.3, pan });
        audio.noise({ time: 0.04, from: 3600, to: 1800, sharpness: 2, gain: 0.08 + power * 0.2, pan });
        if (power > 0.35) this.bits.burst(x, z, [color, "#fff3da"], Math.round(power * 8), 4 + power * 5, 0.3);
        break;
      case "wall":
        audio.noise({ time: 0.09, from: 520 * vary, to: 200, gain: 0.08 + power * 0.22, pan });
        audio.tone({ freq: 210 * vary, to: 130, time: 0.08, gain: 0.06 + power * 0.12, pan });
        break;
      case "wood":
        audio.tone({ freq: 430 * vary, to: 260, time: 0.08, gain: 0.12 + power * 0.2, pan });
        break;
      case "button":
        this.course?.kick(x, z);
        audio.tone({ freq: 330 * vary, to: 760, time: 0.16, gain: 0.22, pan });
        audio.tone({ freq: 660 * vary, to: 1200, time: 0.1, wave: "sine", gain: 0.12, pan });
        break;
      case "splash":
        this.bits.burst(x, z, ["#a5622a", "#d99a55", "#8f4f1f"], 22, 8, 0.4);
        audio.noise({ time: 0.35, from: 1600, to: 380, gain: 0.3, pan });
        audio.tone({ freq: 520, to: 170, time: 0.3, wave: "sine", gain: 0.2, pan });
        break;
      case "back":
        audio.tone({ freq: 260, to: 480, time: 0.14, gain: 0.1, pan });
        break;
      case "pocketIn":
        audio.tone({ freq: 700, to: 200, time: 0.22, gain: 0.18, pan });
        break;
      case "pocketOut":
        audio.tone({ freq: 240, to: 820, time: 0.18, gain: 0.2, pan });
        this.bits.burst(x, z, ["#5f7bb5", "#f0b45a"], 10, 5, 0.35);
        break;
      case "gold":
        this.pop(event, "#ffd257");
        this.bits.burst(x, z, ["#ffd257", "#fff0a8"], 20, 8, 0.35);
        for (const [i, freq] of [988, 1319].entries())
          audio.tone({ freq, time: 0.2, wave: "square", gain: 0.12, delay: i * 0.08, pan });
        break;
      case "steal":
        this.pop(event, color);
        this.bits.burst(x, z, ["#ffd257", color], 16, 7, 0.35);
        for (const [i, freq] of [880, 660, 1175].entries())
          audio.tone({ freq, time: 0.1, wave: "square", gain: 0.1, delay: i * 0.06, pan });
        break;
      case "lip":
        audio.tone({ freq: 1250, to: 1050, time: 0.06, wave: "sine", gain: 0.12, pan });
        break;
      case "ace":
      case "in":
        this.sunk(event, state, color, pan);
        break;
      case "closing":
        audio.intensity = 1;
        this.hud.say(this.text.secondsLeft(RULES.closingSeconds), 1);
        break;
      case "time":
        this.hud.say(this.text.time, 0.9);
        audio.tone({ freq: 392, to: 262, time: 0.4, wave: "square", gain: 0.14 });
        break;
      case "end":
        audio.intensity = 0;
        break;
      case "fewest":
        for (const p of state.players) if (p.neat) this.hud.paid(p.seat);
        for (const [i, freq] of [587, 880].entries())
          audio.tone({ freq, time: 0.16, gain: 0.16, delay: 0.3 + i * 0.09 });
        break;
      case "table":
        audio.noise({ time: 0.18, from: 700, to: 1900, gain: 0.1 });
        break;
    }
  }

  private sunk(event: GameEvent, state: Readonly<State>, color: string, pan: number): void {
    const { audio } = this.ctx;
    const first = event.power === 1;
    const ace = event.type === "ace";
    this.pop(event, color);
    this.bits.burst(event.x ?? 0, event.z ?? 0, [color, "#fff3da", color], first ? 44 : 18, first ? 11 : 7, 0.5);
    // The ball rattles in the cup, then its place sounds.
    for (const [i, delay] of [0, 0.07, 0.12].entries())
      audio.tone({ freq: 900 - i * 160, time: 0.04, wave: "sine", gain: 0.2, delay, pan });
    const note = SCALE[Math.min(state.home, SCALE.length) - 1] ?? 784;
    for (const [i, k] of (first ? [0.5, 0.75, 1, 1.5] : [0.75, 1]).entries())
      audio.tone({ freq: note * k, time: 0.26, wave: "square", gain: 0.12, delay: 0.14 + i * 0.07, pan });
    if (first) this.shake = 0.5;
    const name = this.ctx.seats.find((s) => s.id === event.seat)?.name ?? "";
    if (ace) this.hud.say(this.text.holeInOne, 1.3);
    else if (state.playoff) this.hud.say(`${name}!`, 1.6);
  }
}

/** Frees everything below `root`, except for textures that are used again. */
function free(root: Object3D | Group, keep: readonly unknown[] = []): void {
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    (o.geometry as BufferGeometry).dispose();
    const { map } = o.material as MeshBasicMaterial;
    if (map && !keep.includes(map)) map.dispose();
    (o.material as Material).dispose();
    if ("isInstancedMesh" in o) (o as unknown as { dispose(): void }).dispose();
  });
}
