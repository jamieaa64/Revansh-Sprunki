import { clamp, damp, type GameEvent, lerp, seatLook, shapePoints, type View, type ViewContext } from "@gamerr/kit";
import { Stage } from "@gamerr/kit/stage";
import {
  type BufferGeometry,
  CircleGeometry,
  Color,
  Float32BufferAttribute,
  HemisphereLight,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Quaternion,
  Scene,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  Vector3,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { isDouble, onPath, type State, shooterOf } from "../sim/index.ts";
import { RULES } from "../sim/rules.ts";
import type { Text } from "../text/en.ts";
import { texts } from "../text/index.ts";
import { Figure } from "./figure.ts";
import { buildGround, type Ground } from "./ground.ts";
import { Hud } from "./hud.ts";
import { ink, outline, press, shadow } from "./ink.ts";
import { Parts } from "./parts.ts";
import { SONG } from "./song.ts";

const TRAIL = 16;
const CONFETTI = 60;
const UP = new Vector3(0, 1, 0);

interface Scrap {
  at: Vector3;
  speed: Vector3;
  life: number;
  color: Color;
}

export function createView(ctx: ViewContext): View<State> {
  return new ShootOut(ctx);
}

class ShootOut implements View<State> {
  private readonly ctx: ViewContext;
  private readonly text: Text;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(24, 16 / 9, 0.5, 120);
  private readonly ground: Ground;
  private readonly parts: Parts;
  private readonly figures: Map<number, Figure>;
  private readonly markers: Map<number, Mesh>;
  /** The ball, and one more for every keeper who stopped it. */
  private readonly balls: InstancedMesh;
  private readonly ballLines: InstancedMesh;
  private readonly trail: InstancedMesh;
  private readonly trailAt: Vector3[] = Array.from({ length: TRAIL }, () => new Vector3());
  private readonly shadows: InstancedMesh;
  private readonly confetti: InstancedMesh;
  private readonly scraps: Scrap[];
  private nextScrap = 0;
  private readonly hud: Hud;
  private readonly marked: { x: number; level: number }[] = [];
  private readonly matrix = new Matrix4();
  private readonly turn = new Quaternion();
  private readonly spin = new Quaternion();
  private readonly ballTurn = new Quaternion();
  private readonly place = new Vector3();
  private readonly size = new Vector3();
  private readonly at = new Vector3();
  private readonly eye = new Vector3(0.7, 4, 21.5);
  private readonly look = new Vector3(0, 1, 0);
  private time = 0;
  private shake = 0;
  private roar = 0;
  private murmur = 0;
  private steps = 0;
  private spotlight = 2;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.stage = new Stage(ctx.root, ctx.quality);
    this.ground = buildGround({ best: 372, high: 372, medium: 270, low: 150 }[ctx.quality], this.text);
    this.scene.background = new Color("#2c5a5d");
    this.scene.add(this.ground.group);
    this.parts = new Parts(this.scene);
    this.figures = new Map(ctx.seats.map(({ id }) => [id, new Figure(id)]));
    this.markers = new Map(ctx.seats.map(({ id }) => [id, marker(id)]));
    this.scene.add(...this.markers.values());
    if (ctx.dress) {
      this.scene.add(new HemisphereLight(0xffffff, 0xffe3bf, 2.8));
      for (const [id, figure] of this.figures) {
        this.scene.add(figure.performer);
        ctx.dress(id, figure.performer, { height: 1.06 });
      }
    }

    const sphere = new SphereGeometry(1, 20, 14);
    this.balls = pool(sphere, ink({ color: "#fffaf0", spots: true }), 9);
    this.ballLines = pool(sphere, outline(0.03), 9);
    this.trail = pool(new SphereGeometry(1, 8, 6), new MeshBasicMaterial(), TRAIL);
    this.shadows = pool(new CircleGeometry(1, 20).rotateX(-Math.PI / 2), shadow(), 10);
    this.confetti = pool(new CircleGeometry(1, 4), new MeshBasicMaterial({ side: 2 }), CONFETTI);
    this.scraps = Array.from({ length: CONFETTI }, () => ({
      at: new Vector3(),
      speed: new Vector3(),
      life: 0,
      color: new Color(),
    }));
    this.trail.setColorAt(0, new Color());
    this.confetti.setColorAt(0, new Color());
    this.scene.add(this.shadows, this.trail, this.balls, this.ballLines, this.confetti);
    this.hud = new Hud(ctx.seats, this.text);
    ctx.root.append(this.hud.root);
    this.camera.position.copy(this.eye);
    this.camera.lookAt(this.look);
    this.stage.renderer.compile(this.scene, this.camera);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, ahead: number, events: readonly GameEvent[]): void {
    this.time += dt;
    for (const event of events) this.react(state, event);
    this.moveCamera(state, dt);
    this.players(state, dt, ahead);
    this.ball(state, dt, ahead);
    this.paper(dt);
    this.sound(state, dt);
    this.roar = Math.max(0, this.roar - dt * 0.45);
    press.time.value = this.time;
    press.height.value = this.stage.renderer.domElement.height;
    press.roar.value = this.ctx.reducedMotion ? Math.min(0.2, this.roar) : this.roar;
    this.hud.update(state, dt);
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    this.scene.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      (o.geometry as BufferGeometry).dispose();
      (o.material as MeshBasicMaterial).map?.dispose();
      (o.material as Material).dispose();
      if (o instanceof InstancedMesh) o.dispose();
    });
    this.stage.dispose();
    this.hud.root.remove();
  }

  private players(state: Readonly<State>, dt: number, ahead: number): void {
    const shooter = shooterOf(state);
    const { phase, t } = state;
    const seconds = state.shot?.seconds ?? 1;
    const since = phase === "after" || phase === "over" ? t : -1;
    let row = 0;
    let shade = 0;
    this.marked.length = 0;
    this.spotlight = Math.max(0, this.spotlight - dt);
    for (const p of state.players) {
      const figure = this.figures.get(p.seat) as Figure;
      if (p.seat === shooter) {
        const strike =
          phase === "run" ? t + ahead - RULES.runSeconds : phase === "fly" ? t + ahead : since >= 0 ? seconds + t : -9;
        const joy =
          state.outcome === null ? 0 : p.gained > 0 || state.players.some((k) => k.fate === "beaten") ? 1 : -1;
        figure.kick(strike, RULES.distance, this.time, joy, since);
      } else {
        // Three rows in depth keep a full goal readable. It changes nothing in the rules.
        figure.keep(p, (row++ % 3) * 0.42 - 0.2, this.time, since);
      }
      figure.draw(this.parts, p.seat !== shooter);
      const { hip, head } = figure.pose;
      this.matrix.compose(this.at.set(hip.x, 0.015, hip.z), this.turn.identity(), this.size.set(0.62, 1, 0.36));
      this.shadows.setMatrixAt(shade++, this.matrix);

      const kicks = p.seat === shooter;
      const mark = this.markers.get(p.seat) as Mesh;
      // Marks of keepers who stand together are stacked, so none is hidden.
      let level = 0;
      if (!kicks) {
        while (this.marked.some((m) => m.level === level && Math.abs(m.x - head.x) < 0.5)) level++;
        this.marked.push({ x: head.x, level });
      }
      // Raised arms with a ball need room below the mark.
      const cheers = since > 0 && p.fate === "saved" ? 0.5 : 0;
      const lift = kicks ? 0.38 : 0.5 + (level % 3) * 0.46 + cheers;
      const aside = Math.floor(level / 3) * 0.46;
      mark.userData.lift = lerp(mark.userData.lift ?? lift, lift, damp(12, dt));
      mark.position.set(head.x + aside, head.y + mark.userData.lift, head.z);
      mark.quaternion.copy(this.camera.quaternion);
      mark.scale.setScalar((kicks ? 0.12 : 0.2) + this.spotlight * 0.05);
    }
    this.parts.finish();
    const { x, y, z } = state.ball;
    const far = clamp(1 - y * 0.18, 0.4, 1);
    this.matrix.compose(this.at.set(x, 0.02, z), this.turn.identity(), this.size.set(0.3 * far, 1, 0.24 * far));
    this.shadows.setMatrixAt(shade++, this.matrix);
    this.shadows.count = shade;
    this.shadows.instanceMatrix.needsUpdate = true;
  }

  private ball(state: Readonly<State>, dt: number, ahead: number): void {
    const { phase, ball, shot } = state;
    if (phase === "fly" && shot) {
      const next = onPath(shot, Math.min(1, (state.t + ahead) / shot.seconds));
      this.at.set(next.x, next.y, next.z);
    } else this.at.set(ball.x, ball.y, ball.z);
    const speed = Math.hypot(ball.vx, ball.vz);
    if (phase === "fly" || phase === "after") {
      this.spin.setFromAxisAngle(this.size.set(-1, ball.vx * 0.1, 0).normalize(), speed * dt * 3);
      this.ballTurn.premultiply(this.spin);
    }
    let count = 0;
    const put = (x: number, y: number, z: number) => {
      this.matrix.compose(this.place.set(x, y, z), this.ballTurn, this.size.setScalar(RULES.ball * 1.1));
      this.balls.setMatrixAt(count, this.matrix);
      this.ballLines.setMatrixAt(count, this.matrix);
      count++;
    };
    const keepers = state.players.filter((p) => p.fate !== null);
    const allSaved = keepers.length > 0 && keepers.every((p) => p.fate === "saved");
    put(this.at.x, this.at.y, this.at.z);
    // Whoever saved it holds their own ball, because each keeper faced the shot alone.
    if (phase === "after" && !(allSaved && keepers.length === 1)) {
      for (const p of keepers) {
        if (p.fate !== "saved") continue;
        const { handL, handR } = (this.figures.get(p.seat) as Figure).pose;
        put((handL.x + handR.x) / 2, (handL.y + handR.y) / 2, Math.max(handL.z, handR.z) + 0.16);
      }
    }
    for (const mesh of [this.balls, this.ballLines]) {
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
    }

    const color = this.figures.get(shooterOf(state))?.shirt as Color;
    if (phase === "fly" && shot) {
      // Taken from the path and not from old pictures, so it has no gaps on a slow TV.
      this.trailAt.forEach((v, i) => {
        const { x, y, z } = onPath(shot, clamp((state.t + ahead - i * 0.011) / shot.seconds, 0, 1));
        v.set(x, y, z);
      });
    } else if (phase !== "after") for (const v of this.trailAt) v.set(0, -5, 0);
    const fade = phase === "after" ? clamp(1 - state.t * 2.5, 0, 1) : 1;
    this.trailAt.forEach((v, i) => {
      const r = v.y < -1 ? 0 : RULES.ball * 0.8 * (1 - i / TRAIL) * fade;
      this.matrix.compose(v, this.turn.identity(), this.size.setScalar(r));
      this.trail.setMatrixAt(i, this.matrix);
      this.trail.setColorAt(i, color);
    });
    this.trail.instanceMatrix.needsUpdate = true;
    if (this.trail.instanceColor) this.trail.instanceColor.needsUpdate = true;

    const { hit } = this.ground.net.uniforms;
    const inNet = phase === "after" && ball.z <= -1.45 && state.outcome === "in";
    if (inNet && hit.value.w < 0.02) hit.value.set(ball.x, ball.y, 0, 0.75);
    hit.value.w *= 1 - damp(inNet ? 2 : 6, dt);
  }

  private burst(x: number, y: number, z: number, colors: string[], count: number, speed: number): void {
    for (let i = 0; i < count; i++) {
      const scrap = this.scraps[this.nextScrap] as Scrap;
      this.nextScrap = (this.nextScrap + 1) % CONFETTI;
      scrap.at.set(x, y, z);
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random());
      scrap.speed.set(Math.cos(a) * s, Math.sin(a) * s + speed * 0.5, Math.random() * speed * 0.6);
      scrap.life = 0.7 + Math.random() * 0.7;
      scrap.color.set(colors[i % colors.length] as string);
    }
  }

  private paper(dt: number): void {
    this.scraps.forEach((s, i) => {
      s.life -= dt;
      s.speed.y -= 7 * dt;
      s.speed.multiplyScalar(1 - Math.min(1, dt * 1.5));
      s.at.addScaledVector(s.speed, dt);
      s.at.y = Math.max(0.05, s.at.y);
      this.turn.setFromAxisAngle(UP, this.time * 6 + i);
      this.matrix.compose(s.at, this.turn, this.size.setScalar(s.life > 0 ? 0.11 * Math.min(1, s.life * 3) : 0));
      this.confetti.setMatrixAt(i, this.matrix);
      this.confetti.setColorAt(i, s.color);
    });
    this.confetti.instanceMatrix.needsUpdate = true;
    if (this.confetti.instanceColor) this.confetti.instanceColor.needsUpdate = true;
  }

  /** Stands behind the kicker, and moves in with the ball. */
  private moveCamera(state: Readonly<State>, dt: number): void {
    const still = this.ctx.reducedMotion;
    const close = !still && (state.phase === "after" || state.phase === "over") ? 1 : 0;
    const run = !still && (state.phase === "run" || state.phase === "fly") ? 1 : 0;
    const goalX = close ? clamp((state.shot?.x ?? 0) * 0.12, -0.6, 0.6) : 0;
    this.eye.x += ((close ? goalX : 0.7) - this.eye.x) * damp(3, dt);
    this.eye.y += ((close ? 3 : 4) - this.eye.y) * damp(3, dt);
    this.eye.z += ((close ? 17.5 : run ? 20.6 : 21.5) - this.eye.z) * damp(close ? 4 : 1.6, dt);
    this.look.x += (goalX - this.look.x) * damp(4, dt);
    this.shake = Math.max(0, this.shake - dt * 1.4);
    const s = still ? 0 : this.shake * 0.25;
    this.camera.position.set(
      this.eye.x + Math.sin(this.time * 71) * s,
      this.eye.y + Math.cos(this.time * 83) * s,
      this.eye.z,
    );
    this.camera.lookAt(this.look.x, lerp(0.1, 1.15, clamp((21.5 - this.eye.z) / 4, 0, 1)), 0);
    this.camera.updateMatrixWorld();
  }

  /** The crowd breathes, and the steps of the run tell keepers when the ball will go. */
  private sound(state: Readonly<State>, dt: number): void {
    const { audio } = this.ctx;
    this.murmur -= dt;
    if (this.murmur <= 0) {
      this.murmur = 0.7;
      const build = state.phase === "run" ? 0.05 : 0;
      audio.noise({ time: 1.6, from: 420 + Math.random() * 200, to: 380, sharpness: 0.6, gain: 0.03 + build });
    }
    const until = state.phase === "run" ? RULES.runSeconds - state.t : -1;
    const step = until > 0 && until < 1.05 ? Math.ceil((1.05 - until) / 0.21) : 0;
    if (step > this.steps) {
      audio.noise({ time: 0.07, from: 300 + step * 90, to: 200, gain: 0.12 + step * 0.03 });
      audio.tone({ freq: 120 + step * 14, to: 80, time: 0.08, gain: 0.14 });
    }
    this.steps = step;
  }

  private react(state: Readonly<State>, event: GameEvent): void {
    const { audio } = this.ctx;
    const { x = 0, y = 1, power = 0.5, seat = 0 } = event;
    const pan = clamp(x / 7, -0.7, 0.7);
    const { color } = seatLook(seat);
    const tune = (notes: number[], gain: number, gapTime = 0.09) => {
      for (const [i, freq] of notes.entries())
        audio.tone({ freq, time: 0.3, wave: "square", gain, delay: 0.12 + i * gapTime });
    };
    switch (event.type) {
      case "run":
        for (const delay of [0, 0.13])
          audio.tone({ freq: 2350, to: 2250, time: 0.11, wave: "square", gain: 0.05, delay });
        audio.intensity = isDouble(state) || state.tied ? 1 : 0;
        break;
      case "strike":
        audio.noise({ time: 0.12, from: 1500, to: 260, gain: 0.3 + power * 0.2 });
        audio.tone({ freq: 210, to: 70, time: 0.16, gain: 0.45 });
        audio.noise({ time: 0.5, from: 500, to: 1500 + power * 900, sharpness: 2, gain: 0.05 + power * 0.08 });
        this.burst(0, 0.2, RULES.distance, ["#6fae74", "#3f7f58"], 6, 1.6);
        this.shake = Math.max(this.shake, 0.15 + power * 0.2);
        break;
      case "dive":
        audio.noise({ time: 0.16, from: 500 + Math.random() * 250, to: 1200, gain: 0.06, pan });
        break;
      case "save":
        audio.noise({ time: 0.09, from: 1900 + seat * 90, to: 500, gain: 0.28, pan });
        audio.tone({ freq: 260 + seat * 22, to: 130, time: 0.12, gain: 0.25, pan });
        this.burst(x, y, 0.5, [color, "#fffaf0"], 8, 3);
        this.roar = Math.max(this.roar, 0.4);
        break;
      case "goal":
      case "sweep":
        audio.noise({ time: 0.25, from: 2600, to: 900, gain: 0.12, delay: 0.1, pan });
        audio.noise({ time: 1.8, from: 600, to: 1200, sharpness: 0.5, gain: 0.12 + power * 0.16, delay: 0.1 });
        tune(event.type === "sweep" ? [523, 659, 784, 1047] : [523, 784], 0.1);
        this.burst(x, y, -0.6, [color, "#fffaf0", "#f0875a"], Math.round(10 + power * 30), 5);
        this.roar = 0.5 + power * 0.5;
        this.shake = 0.3 + power * 0.4;
        break;
      case "denied":
        audio.noise({ time: 1.4, from: 900, to: 350, sharpness: 0.6, gain: 0.16, delay: 0.08 });
        tune([392, 311, 262], 0.09, 0.13);
        this.roar = 0.9;
        this.shake = 0.5;
        break;
      case "post":
        for (const freq of [620, 987, 1480]) audio.tone({ freq, time: 0.7, wave: "sine", gain: 0.16, pan });
        audio.noise({ time: 1.2, from: 700, to: 300, sharpness: 0.6, gain: 0.12, delay: 0.1 });
        this.shake = 0.5;
        break;
      case "over":
      case "wide":
        audio.noise({ time: 1.3, from: 700, to: 260, sharpness: 0.6, gain: 0.14 });
        audio.tone({ freq: 330, to: 165, time: 0.7, gain: 0.12, delay: 0.1 });
        break;
      case "double":
      case "sudden":
        this.hud.say(event.type === "double" ? this.text.doublePoints : this.text.suddenDeathCall, 2);
        audio.intensity = 1;
        tune([392, 392, 587], 0.13, 0.14);
        break;
    }
  }
}

function pool(geometry: BufferGeometry, material: Material, size: number): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, size);
  mesh.frustumCulled = false;
  const hidden = new Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < size; i++) mesh.setMatrixAt(i, hidden);
  return mesh;
}

/** The player's shape, over their head and in front of everything. */
function marker(seat: number): Mesh {
  const { color, shape } = seatLook(seat);
  const layer = (size: number, paint: string, z: number) => {
    const path = new Shape();
    shapePoints(shape).forEach(([x, y], i) => {
      if (i === 0) path.moveTo(x * size, y * size);
      else path.lineTo(x * size, y * size);
    });
    const geometry = new ShapeGeometry(path).translate(0, 0, z);
    const c = new Color(paint);
    const count = geometry.getAttribute("position").count;
    geometry.setAttribute(
      "color",
      new Float32BufferAttribute(Array.from({ length: count }, () => [c.r, c.g, c.b]).flat(), 3),
    );
    return geometry;
  };
  const shapes = mergeGeometries([layer(1.38, "#17302f", 0), layer(1.02, color, 0)]) as BufferGeometry;
  const mesh = new Mesh(shapes, new MeshBasicMaterial({ vertexColors: true, depthTest: false, transparent: true }));
  mesh.renderOrder = 10;
  return mesh;
}
