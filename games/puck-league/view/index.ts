import { clamp, damp, type GameEvent, seatLook, type View, type ViewContext } from "@gamerr/kit";
import { QUALITY, Stage } from "@gamerr/kit/stage";
import {
  BackSide,
  BoxGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  Vector3,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from "three";
import { type Figure, forward, type State, TEAM_IDS, type Team } from "../sim/index.ts";
import { RULES } from "../sim/rules.ts";
import type { Text } from "../text/en.ts";
import { texts } from "../text/index.ts";
import { Chips, Marks } from "./effects.ts";
import { buildFigure, type FigureModel } from "./figure.ts";
import { Hud } from "./hud.ts";
import { BRASS, EBONY, IVORY } from "./paint.ts";
import { merge, tint } from "./shapes.ts";
import { SONG } from "./song.ts";
import { buildTable, type Table } from "./table.ts";

const WOOD = ["#c08b54", "#7a4a2c", IVORY];

export function createView(ctx: ViewContext): View<State> {
  return new TableView(ctx);
}

class TableView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly text: Text;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(20, 16 / 9, 20, 240);
  private readonly look = new Vector3(0, 0, -2.1);
  private readonly lamp = new DirectionalLight("#ffebca", 3);
  private readonly fill = new HemisphereLight("#b9cbe0", "#6a4030", 0.75);
  private readonly shine: WebGLRenderTarget;
  private readonly table: Table;
  private readonly chips: Chips;
  private readonly puck = buildPuck();
  private readonly gates: [number, number] = [RULES.gate[0], RULES.gate[0]];
  private models: FigureModel[] = [];
  private marks: Marks | null = null;
  private hud: Hud | null = null;
  private trailColor = IVORY;
  private shake = 0;
  private flash: [number, number] = [0, 0];
  private spotlight = 1;
  private overtime = 0;
  private click = 0;
  private time = 0;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.stage = new Stage(ctx.root, ctx.quality);
    const { shadowMap } = QUALITY[ctx.quality];
    this.stage.renderer.shadowMap.type = PCFShadowMap;
    this.lamp.castShadow = shadowMap > 0;
    this.lamp.shadow.mapSize.set(shadowMap || 1, shadowMap || 1);
    Object.assign(this.lamp.shadow.camera, { left: -28, right: 28, top: 18, bottom: -18, near: 10, far: 90 });
    this.lamp.shadow.normalBias = 0.06;
    this.lamp.shadow.intensity = 0.88;
    this.lamp.position.set(-14, 40, -12);
    this.scene.background = new Color("#0c0708");
    this.shine = lampRoom(this.stage.renderer);
    this.scene.environment = this.shine.texture;
    this.scene.environmentIntensity = 0.5;
    this.table = buildTable();
    this.chips = new Chips(ctx.quality === "low" ? 70 : 180);
    this.scene.add(this.lamp, this.fill, this.table.group, this.puck, this.chips.mesh);
  }

  render(state: Readonly<State>, dt: number, ahead: number, events: readonly GameEvent[]): void {
    this.time += dt;
    if (!this.hud) this.begin(state);
    for (const event of events) this.react(state, event);
    this.spotlight = Math.max(0, this.spotlight - dt / 2.4);
    const moving = state.phase === "ready" || state.phase === "over" ? 0 : ahead;
    state.figures.forEach((f, i) => {
      this.pose(f, this.models[i] as FigureModel, i, moving, dt);
    });
    this.drawPuck(state, moving, dt);
    this.drawGates(state, dt);
    this.chips.update(dt);
    this.moveCamera(state, dt);
    this.music(state);
    this.hud?.update(state, dt);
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
    this.lamp.dispose();
    this.shine.dispose();
    this.stage.dispose();
    this.hud?.root.remove();
  }

  /** Teams are known only from the state, so the figures are built with the first picture. */
  private begin(state: Readonly<State>): void {
    this.hud = new Hud(this.ctx.seats, state, this.text);
    this.ctx.root.append(this.hud.root);
    this.models = state.figures.map((f) => {
      const model = buildFigure(f.seat, f.team);
      this.scene.add(model.group);
      if (f.seat !== null)
        this.ctx.dress?.(f.seat, model.body, { height: 3, y: 0.37, turn: Math.PI / 2, hide: [model.figure] });
      if (model.marker) this.scene.add(model.marker);
      return model;
    });
    this.marks = new Marks(state.figures.length, this.ctx.quality === "low");
    this.scene.add(this.marks.group);
    this.moveCamera(state, 0);
    this.stage.renderer.compile(this.scene, this.camera);
    this.ctx.audio.play(SONG);
  }

  private pose(f: Readonly<Figure>, model: FigureModel, i: number, ahead: number, dt: number): void {
    const x = f.x + f.vx * ahead;
    const z = f.z + f.vz * ahead;
    const { group, body, marker } = model;
    const speed = Math.hypot(f.vx, f.vz);
    const hop =
      f.lunge > 0 ? 0.35 : f.stagger > 0 ? 0 : Math.abs(Math.sin(this.time * 11 + i)) * Math.min(1, speed / 12) * 0.22;
    group.position.set(x, hop, z);
    const spin = f.stagger > 0 ? f.stagger * 14 : 0;
    group.rotation.y = -f.angle + spin;
    const lean = f.lunge > 0 ? -0.55 : f.charge !== null ? 0.14 + f.charge * 0.22 : (-speed / 12) * 0.13;
    const roll = f.stagger > 0 ? Math.sin(this.time * 26) * 0.3 : 0;
    body.rotation.z += (lean - body.rotation.z) * damp(20, dt);
    body.rotation.x += (roll - body.rotation.x) * damp(20, dt);
    const squash = f.charge !== null ? 1 - f.charge * 0.12 : f.lunge > 0 ? 0.94 : 1;
    body.scale.y += (squash - body.scale.y) * damp(22, dt);
    body.scale.x = body.scale.z = 1 + (1 - body.scale.y) * 0.6;
    this.marks?.shadow(i, x, z, 1);
    if (!marker) return;
    marker.position.set(x, 4.5 + hop + this.spotlight * 0.8, z);
    marker.quaternion.copy(this.camera.quaternion);
    marker.scale.setScalar(1 + this.spotlight * 0.9);
  }

  private drawPuck(state: Readonly<State>, ahead: number, dt: number): void {
    const { puck } = state;
    const x = puck.x + puck.vx * ahead;
    const z = puck.z + puck.vz * ahead;
    const speed = Math.hypot(puck.vx, puck.vz);
    this.puck.position.set(x, 0, z);
    this.puck.rotation.y += speed * dt * 0.35;
    const holder = state.figures[puck.owner];
    this.marks?.puck(x, z, holder ? 0 : speed, this.trailColor, dt);
    this.marks?.shadow(state.figures.length, x, z, 0.5);
    this.marks?.carrier(
      state,
      holder,
      holder ? holder.x + holder.vx * ahead : 0,
      holder ? holder.z + holder.vz * ahead : 0,
    );
  }

  private drawGates(state: Readonly<State>, dt: number): void {
    const { audio, reducedMotion } = this.ctx;
    this.overtime += ((state.overtime ? 1 : 0) - this.overtime) * damp(2, dt);
    for (const team of [0, 1] as const) {
      const before = this.gates[team];
      this.gates[team] += (state.gates[team] - before) * damp(12, dt);
      const moved = Math.abs(this.gates[team] - before);
      this.table.setGate(team, this.gates[team]);
      // A ratchet while the brass slides.
      this.click += moved;
      if (this.click > 0.16) {
        this.click = 0;
        audio.tone({
          freq: 1250 + this.gates[team] * 90,
          time: 0.035,
          wave: "square",
          gain: 0.05,
          pan: -forward(team) * 0.6,
        });
      }
      this.flash[team] = Math.max(0, this.flash[team] - dt * 0.7);
      const pulse = reducedMotion ? 0.5 : 0.5 + Math.sin(this.time * 4) * 0.5;
      this.table.setGlow(team, 0.12 + this.flash[team] * 1.5 + this.overtime * (0.35 + pulse * 0.45));
    }
    this.lamp.intensity = 3 - this.overtime * 0.9;
    this.fill.intensity = 0.75 - this.overtime * 0.25;
  }

  private music(state: Readonly<State>): void {
    const setPoint = Math.max(...state.goals) === RULES.goalsToWin - 1;
    this.ctx.audio.intensity = state.overtime ? 1 : state.clock < 15 || setPoint ? 0.5 : 0;
  }

  private react(state: Readonly<State>, event: GameEvent): void {
    const { audio } = this.ctx;
    const power = event.power ?? 0.5;
    const x = event.x ?? 0;
    const z = event.z ?? 0;
    const pan = clamp(x / 30, -0.7, 0.7);
    const vary = 0.94 + Math.random() * 0.12;
    const color = event.seat === undefined ? IVORY : seatLook(event.seat).color;
    /** Two notes of wood, the sound of almost everything on this table. */
    const knock = (freq: number, gain: number, time = 0.09) => {
      audio.tone({ freq: freq * vary, to: freq * 0.55, time, gain, pan });
      audio.noise({ time: 0.04, from: freq * 5, to: freq * 2, sharpness: 2, gain: gain * 0.7, pan });
    };
    switch (event.type) {
      case "go":
        audio.tone({ freq: 880, time: 0.3, gain: 0.14 });
        break;
      case "tick":
        audio.tone({ freq: 660, time: 0.08, wave: "square", gain: 0.07 });
        break;
      case "take":
        knock(420, 0.07 + power * 0.06, 0.05);
        break;
      case "shoot":
        this.trailColor = color;
        // Everyone's shot has its own pitch.
        knock(250 + (event.seat ?? 0) * 22 + power * 60, 0.14 + power * 0.18);
        if (power > 0.7) {
          audio.noise({ time: 0.2, from: 2600, to: 500, gain: 0.12, pan });
          this.chips.burst(x, z, WOOD, 6, 5, 0.4);
        }
        break;
      case "block":
      case "wall":
        knock(event.type === "wall" ? 190 : 330, 0.08 + power * 0.2);
        this.chips.burst(x, z, WOOD, Math.round(power * 7), 4 + power * 4, 0.4);
        break;
      case "save":
        for (const [i, freq] of [784, 1175].entries())
          audio.tone({ freq, time: 0.3, gain: 0.12, delay: i * 0.07, pan });
        this.chips.burst(x, z, [color, IVORY], 12, 7, 0.6);
        break;
      case "lunge":
        audio.noise({ time: 0.13, from: 500 * vary, to: 1500, gain: 0.08, pan });
        break;
      case "tackle":
        knock(130, 0.2 + power * 0.18, 0.16);
        audio.noise({ time: 0.12, from: 900, to: 200, gain: 0.12 + power * 0.12, pan });
        this.chips.burst(x, z, WOOD, 6 + power * 8, 8, 0.5);
        this.shake = Math.max(this.shake, power * 0.22);
        break;
      case "thump":
        knock(90, 0.35, 0.25);
        this.trailColor = IVORY;
        this.shake = Math.max(this.shake, 0.3);
        break;
      case "goal":
        this.goal(state, event, color);
        break;
      case "overtime":
        this.hud?.say(this.text.overtime, this.text.goalsKeepOpening, 2.4, BRASS);
        for (const i of [0, 1, 2]) audio.tone({ freq: 587, time: 0.5, wave: "square", gain: 0.12, delay: i * 0.22 });
        break;
      case "setover": {
        const done = power === 1;
        const team = this.text.teams[event.text as (typeof TEAM_IDS)[number]];
        this.hud?.say(done ? this.text.winMatch(team) : this.text.winSet(team), "", done ? 9 : 3.2);
        for (const [i, freq] of [523, 659, 784, 1047, 1319].entries())
          audio.tone({ freq, time: 0.45, wave: "square", gain: 0.12, delay: i * 0.1 });
        if (done) for (const px of [-12, 0, 12]) this.chips.burst(px, 0, [BRASS, IVORY, "#e8472f"], 40, 15, 1.8);
        break;
      }
      case "set":
        this.spotlight = 1;
        this.hud?.say(this.text.set(state.set + 1), "", 1.1);
        break;
    }
  }

  private goal(state: Readonly<State>, event: GameEvent, color: string): void {
    const { audio, seats } = this.ctx;
    const lost: Team = (event.x ?? 0) < 0 ? 0 : 1;
    const team: Team = lost === 0 ? 1 : 0;
    const name = seats.find((s) => s.id === event.seat)?.name;
    const last = state.overtime || state.goals[team] >= RULES.goalsToWin;
    this.hud?.say(
      event.text === "own" ? this.text.ownGoal : name ? this.text.scores(name) : this.text.goal,
      last ? "" : this.text.widerGoal(this.text.teams[TEAM_IDS[team]]),
      2.3,
      color,
    );
    this.flash[lost] = 1;
    this.shake = 0.7;
    this.chips.burst(event.x ?? 0, event.z ?? 0, [color, IVORY, BRASS], 60, 14, 1.4);
    audio.tone({ freq: 110, to: 50, time: 0.5, gain: 0.4 });
    audio.noise({ time: 0.6, from: 1800, to: 300, gain: 0.25 });
    // A brass bell with a slightly wrong overtone, as real ones have.
    for (const [freq, gain] of [
      [932, 0.2],
      [1870, 0.1],
      [2560, 0.05],
    ] as const)
      for (const i of [0, 1]) audio.tone({ freq, time: 1.1, gain, delay: i * 0.28 });
  }

  /** Leans towards the puck, and further towards a goal. The whole table always stays in the picture. */
  private moveCamera(state: Readonly<State>, dt: number): void {
    const still = this.ctx.reducedMotion;
    const lean = still ? 0 : clamp(state.puck.x, -22, 22) * (state.phase === "goal" ? 0.07 : 0.035);
    this.look.x += (lean - this.look.x) * damp(2.2, dt);
    this.shake = Math.max(0, this.shake - dt * 1.6);
    const s = still ? 0 : this.shake * 0.5;
    this.camera.position.set(this.look.x * 0.75 + Math.sin(this.time * 71) * s, 76, 50 + Math.cos(this.time * 83) * s);
    this.camera.lookAt(this.look);
  }
}

function buildPuck(): Mesh {
  const r = RULES.puck;
  const mesh = new Mesh(
    merge([
      tint(new CylinderGeometry(r + 0.1, r + 0.1, 0.34, 32), EBONY, 0, 0.22, 0),
      tint(new CylinderGeometry(r, r, 0.42, 32), IVORY, 0, 0.26, 0),
      tint(new BoxGeometry(r * 1.2, 0.02, 0.16), "#c23a20", 0, 0.48, 0),
      tint(new BoxGeometry(0.16, 0.02, r * 1.2), "#c23a20", 0, 0.48, 0),
    ]),
    new MeshStandardMaterial({ vertexColors: true, roughness: 0.3, emissive: "#ffffff", emissiveIntensity: 0.12 }),
  );
  mesh.castShadow = true;
  return mesh;
}

/** What polished surfaces reflect: a dark room, one warm lamp and two windows at night. */
function lampRoom(renderer: WebGLRenderer): WebGLRenderTarget {
  const scene = new Scene();
  const box = (color: string, strength: number, size: [number, number, number], at: [number, number, number]) => {
    const mesh = new Mesh(
      new BoxGeometry(...size),
      new MeshBasicMaterial({ color: new Color(color).multiplyScalar(strength), side: BackSide }),
    );
    mesh.position.set(...at);
    scene.add(mesh);
  };
  box("#3a2a26", 1, [40, 24, 40], [0, 4, 0]);
  for (const [color, strength, size, at] of [
    ["#ffd9a0", 14, [12, 0.5, 5], [0, 13, -3]],
    ["#7fa8d8", 5, [0.5, 7, 9], [-17, 6, 4]],
    ["#7fa8d8", 5, [0.5, 7, 9], [17, 6, 4]],
  ] as const)
    box(color, strength, [...size], [...at]);
  const maker = new PMREMGenerator(renderer);
  const target = maker.fromScene(scene, 0.03);
  maker.dispose();
  scene.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    o.geometry.dispose();
    o.material.dispose();
  });
  return target;
}
