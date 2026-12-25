import { clamp, damp, type GameEvent, type View, type ViewContext } from "@gamerr/kit";
import { Stage } from "@gamerr/kit/stage";
import {
  type BufferGeometry,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Vector3,
} from "three";
import { fallenPlank, type Goat, goal, holdsFor, mountain, type State, wind } from "../sim/index.ts";
import { RULES } from "../sim/rules.ts";
import { type Mountain, type Plank, shift, wheelX } from "../sim/sections.ts";
import { texts } from "../text/index.ts";
import { Bits } from "./bits.ts";
import { PROPS, type Prop } from "./drawings.ts";
import { GoatFigure } from "./goat.ts";
import { Hud } from "./hud.ts";
import { bandOf, buildRock, buildScenery, Distance } from "./land.ts";
import { INK } from "./palette.ts";
import { Ropes } from "./rope.ts";
import { Sheet } from "./sheet.ts";
import { SONG } from "./song.ts";

const FIELD = 18;
/** Seconds of the climb in which names are shown: after the first message has gone. */
const NAMES_FROM = 2.2;
const NAMES_UNTIL = 6.5;
const spot = new Vector3();

export function createView(ctx: ViewContext): View<State> {
  return new MountainView(ctx);
}

/** Everything that is made for one mountain, and not known before the first picture. */
interface Climb {
  m: Mountain;
  planks: Mesh[];
  wheels: Mesh[];
  bells: Mesh[];
  cloths: Mesh[];
  socks: { mesh: Mesh; pass: number }[];
  cabin: Mesh;
  hud: Hud;
}

class MountainView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(FIELD, 16 / 9, 10, 400);
  private readonly sheet = new Sheet<Prop>(PROPS, 2048, 1024, 92);
  private readonly paper: MeshBasicMaterial;
  private readonly distance = new Distance();
  private readonly goats = new Map<number, GoatFigure>();
  private readonly ropes: Ropes;
  private readonly puffs: Bits;
  private readonly stars: Bits;
  private readonly streaks: Bits;
  private readonly clouds: Mesh[];
  private readonly eagle: Mesh;
  private readonly text;
  private climb: Climb | null = null;
  private x = 0;
  private y = 0;
  private time = 0;
  private shake = 0;
  private eagleFor = 0;
  private hurried = false;
  private started = false;
  private rings = 0;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.stage = new Stage(ctx.root, ctx.quality);
    const low = ctx.quality === "low";
    this.paper = new MeshBasicMaterial({ map: this.sheet.texture, transparent: true, depthWrite: false });
    const bell = this.sheet.piece("cowbell");
    if (ctx.dress) this.scene.add(new HemisphereLight(0xffffff, 0xc8afdc, 2.6));
    ctx.seats.forEach(({ id }, i) => {
      const goat = new GoatFigure(id, i, bell, this.paper);
      this.goats.set(id, goat);
      this.scene.add(goat.group, goat.marker);
      ctx.dress?.(id, goat.tilt, { height: 1.55, y: -0.61, z: 0.04, hide: [goat.costume] });
    });
    this.ropes = new Ropes(ctx.seats.length - 1);
    this.puffs = new Bits(this.sheet, this.paper, "puff", low ? 30 : 80, -1);
    this.stars = new Bits(this.sheet, this.paper, "star", low ? 24 : 70, 14);
    this.streaks = new Bits(this.sheet, this.paper, "streak", low ? 16 : 44, 0);
    this.clouds = Array.from({ length: low ? 3 : 6 }, (_, i) => {
      const cloud = this.sprite("cloud", -4);
      cloud.position.z = -48 + i * 5;
      cloud.scale.setScalar(1.6 + (i % 3) * 0.6);
      return cloud;
    });
    this.eagle = this.sprite("eagle", 9);
    this.eagle.position.z = 1.2;
    this.eagle.scale.setScalar(1.3);
    this.scene.add(this.distance.group, this.ropes.mesh, this.puffs.mesh, this.stars.mesh, this.streaks.mesh);
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, ahead: number, events: readonly GameEvent[]): void {
    this.time += dt;
    const climb = this.climb ?? this.build(state);
    const { m, hud } = climb;
    for (const event of events) this.react(state, climb, event);
    const played = state.total - state.clock;
    if (!this.started && played > 0) {
      this.started = true;
      hud.say(this.text.start, this.text.startSmall, NAMES_FROM);
    }
    const still = state.phase === "fallen" || state.phase === "lost";
    const lead = still ? 0 : ahead;
    this.moveCamera(state, m, dt);
    this.moveThings(state, climb, lead, dt);
    for (const g of state.goats) {
      const { x, y } = this.place(state, m, g, lead);
      this.goats.get(g.seat)?.update(g, x, y, dt, this.time, state.blame === g.seat, state.phase === "won" ? 1 : 0);
      if (g.dizzy > 0) this.circleStars(x, y);
      const named = played > NAMES_FROM && played < NAMES_UNTIL && state.phase === "climb";
      if (named) spot.set(x, y + 3.2 + (state.goats.indexOf(g) % 3) * 0.95, 0.6).project(this.camera);
      hud.name(g.seat, (spot.x + 1) * 960, (1 - spot.y) * 540, named);
    }
    this.ropes.update(state, m, this.time, (x, y) => groundAt(m, x, y), lead);
    this.puffs.update(dt);
    this.stars.update(dt);
    this.streaks.update(dt);
    const tight = state.clock < 30 && state.phase === "climb";
    this.ctx.audio.intensity = state.clock < 12 ? 1 : tight ? 0.6 : 0;
    if (tight && !this.hurried && state.clock > 20) {
      this.hurried = true;
      hud.say(this.text.hurry, "", 1.4);
    }
    hud.update(state, dt);
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    free(this.scene);
    for (const goat of this.goats.values()) goat.dispose();
    this.ropes.mesh.material.map?.dispose();
    this.sheet.texture.dispose();
    this.paper.dispose();
    this.stage.dispose();
    this.climb?.hud.root.remove();
  }

  private sprite(name: Prop, order: number): Mesh {
    const mesh = new Mesh(this.sheet.piece(name), this.paper);
    mesh.renderOrder = order;
    this.scene.add(mesh);
    return mesh;
  }

  private build(state: Readonly<State>): Climb {
    const m = mountain(state);
    const { back, front } = buildScenery(m, this.sheet);
    const behind = new Mesh(back, this.paper);
    behind.renderOrder = 1;
    const before = new Mesh(front, this.paper);
    before.renderOrder = 7;
    this.scene.add(buildRock(m), behind, before);
    const cable = new MeshBasicMaterial({ color: INK });
    const planks = m.planks.map((p) => {
      const glides = p.dx !== 0 || p.dy !== 0;
      const mesh = this.sprite(glides ? "gondola" : p.loose ? "slab" : "wood", 2);
      mesh.scale.x = (p.x1 - p.x0) / (glides ? 3.5 : 3);
      if (glides) this.scene.add(wire(cable, p));
      return mesh;
    });
    for (const h of m.hay) this.sprite("hay", 7).position.set(h.x, h.y, 0.7);
    const wheels = m.wheels.map(() => this.sprite("cheese", 4));
    const bells = m.bells.map((b) => {
      const mesh = this.sprite("bell", 4);
      mesh.position.set(b.x, b.y, 0.4);
      return mesh;
    });
    const cloths = m.flags.slice(0, -1).map((f) => {
      this.sprite("pole", 3).position.set(f.x, f.y, -0.4);
      return this.sprite("cloth", 3);
    });
    const socks = m.passes.flatMap((p, pass) =>
      m.rocks
        .filter((r) => r.x0 >= p.x0 - 0.1 && r.x1 <= p.x1 + 1 && r.x1 - r.x0 > 3)
        .map((r) => {
          this.sprite("pole", 1).position.set(r.x1 - 1.2, r.top, -1);
          const mesh = this.sprite("windsock", 3);
          mesh.position.set(r.x1 - 1.2, r.top + 2.6, -0.9);
          mesh.scale.setScalar(1.2);
          return { mesh, pass };
        }),
    );
    const cabin = this.sprite("cabin", 3);
    const last = m.flags.at(-1) as { y: number };
    cabin.position.set(m.end - 2.6, last.y + 0.2, -0.8);
    const line = new Mesh(new PlaneGeometry(60, 0.09), cable);
    line.position.set(m.end + 23, last.y + 8.4, -1);
    line.rotation.z = 0.15;
    this.scene.add(line);
    const hud = new Hud(this.ctx.seats, m);
    this.ctx.root.append(hud.root);
    this.climb = { m, planks, wheels, bells, cloths, socks, cabin, hud };
    const aim = herd(state.goats);
    this.x = aim.x;
    this.y = aim.y;
    this.moveCamera(state, m, 0);
    this.stage.renderer.compile(this.scene, this.camera);
    return this.climb;
  }

  /** Where a goat is right now, between two steps. */
  private place(state: Readonly<State>, m: Mountain, g: Readonly<Goat>, ahead: number) {
    let x = g.x + g.vx * ahead;
    let y = g.on === null ? g.y + g.vy * ahead : g.y;
    if (g.on !== null && g.on >= 0 && ahead > 0) {
      const p = m.planks[g.on] as Plank;
      const now = shift(p, state.time);
      const soon = shift(p, state.time + ahead);
      x += soon.x - now.x;
      y += soon.y - now.y;
    }
    return { x, y };
  }

  private moveCamera(state: Readonly<State>, m: Mountain, dt: number): void {
    const { goats } = state;
    const aim = herd(goats);
    // A long herd needs a wider picture.
    const wide = clamp(26 + goats.length * 1.1, 28, 35);
    const ends = aim.right - aim.left;
    const x = clamp(aim.x + clamp((wide - ends) * 0.16, 0, 3), wide / 2 - 4, m.end - wide / 2 + 6);
    const rate = state.phase === "climb" ? 3.2 : 1.2;
    this.x += (x - this.x) * damp(rate, dt);
    this.y += (aim.y + 1.6 - this.y) * damp(rate * 0.8, dt);
    this.shake = Math.max(0, this.shake - dt * 2.4);
    const s = this.ctx.reducedMotion ? 0 : this.shake ** 2 * 0.35;
    const away = wide / (16 / 9) / 2 / Math.tan((FIELD * Math.PI) / 360);
    this.camera.position.set(this.x + Math.sin(this.time * 61) * s, this.y + 4.5 + Math.sin(this.time * 47) * s, away);
    this.camera.lookAt(this.x, this.y, 0);
    this.camera.updateMatrixWorld();
    const progress = clamp(this.x / goal(m), 0, 1);
    this.distance.update(this.x, this.y, bandOf(m, this.x), progress);
    this.clouds.forEach((cloud, i) => {
      const lane = 74;
      const drift = this.time * (0.5 + i * 0.13) + i * 17;
      const from = this.x - lane / 2;
      cloud.position.x = from + ((((drift - from) % lane) + lane) % lane);
      cloud.position.y = this.y + 3 + ((i * 5.3) % 12);
    });
  }

  private moveThings(state: Readonly<State>, climb: Climb, ahead: number, dt: number): void {
    const { m } = climb;
    const time = state.time + ahead;
    const holds = holdsFor(state);
    climb.planks.forEach((mesh, i) => {
      const p = m.planks[i] as Plank;
      const s = shift(p, time);
      let [x, y] = [(p.x0 + p.x1) / 2 + s.x, p.y + s.y];
      const worn = state.loose[i] as number;
      mesh.rotation.z = 0;
      mesh.visible = true;
      if (worn > 0 && worn <= holds) {
        // It trembles more and more before it goes.
        x += Math.sin(this.time * 60 + i) * 0.06 * (worn / holds);
      } else if (fallenPlank(state, i)) {
        const gone = worn - holds;
        y -= 18 * gone * gone;
        mesh.rotation.z = gone * 0.9;
        mesh.visible = gone < 1.1;
      }
      mesh.position.set(x, y, 0.1);
    });
    climb.wheels.forEach((mesh, i) => {
      const w = m.wheels[i] as Mountain["wheels"][0];
      const x = wheelX(w, time);
      mesh.position.set(x, w.y + w.radius, 0.45);
      mesh.rotation.z = -x / w.radius;
    });
    climb.bells.forEach((mesh, i) => {
      mesh.visible = !state.bells[i];
      mesh.rotation.z = Math.sin(this.time * 3 + i) * 0.16;
    });
    climb.cloths.forEach((mesh, i) => {
      const f = m.flags[i] as { x: number; y: number };
      const up = i <= state.flag ? 2.25 : 0.65;
      const y = mesh.userData.y ?? 0.65;
      mesh.userData.y = y + (up - y) * damp(7, dt);
      mesh.position.set(f.x + 0.06, f.y + mesh.userData.y, -0.35);
      mesh.scale.set(1 - Math.abs(Math.sin(this.time * 4 + i)) * 0.12, 1, 1);
      mesh.rotation.z = Math.sin(this.time * 4 + i) * 0.06;
    });
    for (const { mesh, pass } of climb.socks) {
      const p = m.passes[pass] as Mountain["passes"][0];
      const w = wind(p, state.time);
      // Points to where the wind goes, which is always back down the mountain.
      const hang = -Math.PI / 2 - (w > 0 ? 0.35 + w * 1.15 : 0.12);
      mesh.rotation.z += (hang + Math.sin(this.time * (6 + w * 20)) * 0.07 - mesh.rotation.z) * damp(9, dt);
      if (w === 1 && Math.abs(mesh.position.x - this.x) < 20 && Math.random() < dt * 22)
        this.streaks.add(
          this.x + 6 + Math.random() * 14,
          this.y - 5 + Math.random() * 11,
          -34,
          0,
          1 + Math.random(),
          0.7,
        );
    }
    if (state.phase === "won" || state.phase === "lost") {
      const gone = RULES.endPause - state.pause;
      const go = state.phase === "lost" ? gone : 0;
      climb.cabin.position.x = m.end - 2.6 + go * go * 2.4;
      climb.cabin.position.y = (m.flags.at(-1)?.y ?? 0) + 0.2 + go * go * 0.36;
    }
    this.eagleFor = Math.max(0, this.eagleFor - dt);
    this.eagle.visible = this.eagleFor > 0;
    if (this.eagle.visible) {
      const t = 1 - this.eagleFor / 2.2;
      const aim = herd(state.goats);
      this.eagle.position.x = aim.x - 4 + t * 20;
      this.eagle.position.y = aim.y + 3 + t * t * 9;
      this.eagle.scale.y = 1.3 + Math.sin(this.time * 14) * 0.35;
    }
  }

  private circleStars(x: number, y: number): void {
    if (Math.random() > 0.12) return;
    const a = this.time * 6;
    this.stars.add(x + Math.cos(a) * 0.7, y + 1.3 + Math.sin(a) * 0.15, Math.cos(a) * 1.4, 3, 0.8, 0.45, 5);
  }

  private react(state: Readonly<State>, climb: Climb, e: GameEvent): void {
    const { audio } = this.ctx;
    const { hud } = climb;
    const x = e.x ?? 0;
    const y = e.y ?? 0;
    const pan = clamp((x - this.x) / 18, -0.8, 0.8);
    // Every goat has its own voice.
    const voice = 1 + ((e.seat ?? 0) - 3.5) * 0.07;
    const vary = 0.95 + Math.random() * 0.1;
    switch (e.type) {
      case "jump":
        audio.tone({ freq: 300 * voice * vary, to: 560 * voice, wave: "triangle", time: 0.13, gain: 0.16, pan });
        this.puffs.burst(x, y + 0.1, 3, 1.6, 0.4, 0.3);
        break;
      case "kick":
        this.bleat(voice * 1.25 * vary, 0.12, pan);
        this.puffs.burst(x, y, 2, 2, 0.35, 0.25);
        break;
      case "land":
        audio.noise({ time: 0.09, from: 420, to: 180, gain: 0.12 + (e.power ?? 0) * 0.2, pan });
        this.puffs.burst(x, y + 0.1, 2 + Math.round((e.power ?? 0) * 5), 2.2, 0.5, 0.35);
        break;
      case "hold":
        audio.noise({ time: 0.07, from: 900, to: 500, sharpness: 3, gain: 0.14, pan });
        this.puffs.burst(x, y + 0.1, 3, 1.4, 0.35, 0.3);
        break;
      case "twang": {
        const power = e.power ?? 0.5;
        audio.tone({ freq: 150 * vary, to: 95, wave: "sawtooth", time: 0.22, gain: 0.07 + power * 0.1, pan });
        audio.tone({ freq: 455 * vary, to: 300, wave: "triangle", time: 0.18, gain: 0.05 + power * 0.1, pan });
        break;
      }
      case "bounce":
        audio.tone({ freq: 180 * voice, to: 720 * voice, wave: "sine", time: 0.32, gain: 0.26, pan });
        audio.noise({ time: 0.2, from: 2400, to: 900, gain: 0.12, pan });
        this.puffs.burst(x, y + 0.5, 6, 3, 0.4, 0.4);
        break;
      case "dizzy":
        audio.tone({ freq: 210, to: 90, wave: "square", time: 0.14, gain: 0.14, pan });
        audio.noise({ time: 0.1, from: 1500, to: 500, gain: 0.25, pan });
        this.bleat(voice * 0.8, 0.4, pan, 0.08);
        this.stars.burst(x, y + 0.8, 9, 7, 1.1, 0.6, 9);
        this.shake = Math.max(this.shake, 0.5);
        break;
      case "awake":
        audio.tone({ freq: 520 * voice, to: 780 * voice, time: 0.1, gain: 0.15, pan });
        this.stars.burst(x, y + 0.8, 4, 4, 0.8, 0.4, 6);
        break;
      case "bell": {
        const note = 1046 * 2 ** (([0, 2, 4, 7, 9, 12][this.rings++ % 6] as number) / 12);
        audio.tone({ freq: note, wave: "sine", time: 0.7, gain: 0.2, pan });
        audio.tone({ freq: note * 2.76, wave: "sine", time: 0.3, gain: 0.08, pan });
        this.stars.burst(x, y, 7, 5, 0.9, 0.5, 6);
        break;
      }
      case "flag":
        [523, 659, 784].forEach((freq, i) => {
          audio.tone({ freq, wave: "square", time: 0.13, gain: 0.08, delay: i * 0.09 });
        });
        this.stars.burst(x, y + 2.4, 8, 5, 1, 0.6, 6);
        break;
      case "crack":
        audio.noise({ time: 0.12, from: 2600, to: 700, sharpness: 2, gain: 0.16, pan });
        break;
      case "crumble":
        audio.noise({ time: 0.5, from: 500, to: 110, gain: 0.3, pan });
        this.puffs.burst(x, y - 0.3, 7, 2.4, 0.7, 0.5);
        break;
      case "windWarning":
        audio.noise({ time: 1.1, from: 320, to: 900, sharpness: 5, gain: 0.16 });
        hud.say(this.text.wind, "", 1.3);
        break;
      case "wind":
        audio.noise({ time: RULES.windSeconds, from: 1000, to: 420, sharpness: 2.5, gain: 0.3 });
        break;
      case "fallen": {
        audio.tone({ freq: 900, to: 130, wave: "sine", time: 0.9, gain: 0.2 });
        audio.noise({ time: 0.4, from: 300, to: 90, gain: 0.35, delay: 0.75 });
        this.bleat(voice * 0.75, 0.5, 0, 0.3);
        const seat = e.seat ?? 0;
        hud.say(
          this.text.fault(this.ctx.seats.find((s) => s.id === seat)?.name ?? ""),
          "",
          RULES.fallPause + 0.5,
          seat,
        );
        for (const g of state.goats) this.puffs.burst(g.x, Math.max(g.y, this.y - 8), 6, 4, 0.8, 0.6);
        this.shake = 1;
        break;
      }
      case "again":
        audio.tone({ freq: 392, to: 523, wave: "square", time: 0.14, gain: 0.07 });
        for (const g of state.goats) this.puffs.burst(g.x, g.y + 0.5, 3, 2, 0.6, 0.4);
        break;
      case "eagle":
        audio.tone({ freq: 1500, to: 850, wave: "sawtooth", time: 0.5, gain: 0.06 });
        audio.tone({ freq: 1650, to: 900, wave: "sawtooth", time: 0.45, gain: 0.05, delay: 0.55 });
        hud.say(this.text.eagle, this.text.eagleSmall, 1.8);
        this.eagleFor = 2.2;
        break;
      case "won":
        [523, 659, 784, 1046, 784, 1046].forEach((freq, i) => {
          audio.tone({ freq, wave: "square", time: i === 5 ? 0.6 : 0.16, gain: 0.1, delay: i * 0.14 });
          audio.tone({ freq: freq / 2, time: i === 5 ? 0.6 : 0.16, gain: 0.18, delay: i * 0.14 });
        });
        for (const g of state.goats) {
          this.stars.burst(g.x, g.y + 1, 8, 8, 1.2, 1, 7);
          this.bleat(1 + (g.seat - 3.5) * 0.07, 0.3, 0, 0.5 + g.seat * 0.09);
        }
        hud.say(this.text.won, "", 9);
        break;
      case "lost":
        [392, 370, 349, 262].forEach((freq, i) => {
          audio.tone({
            freq,
            to: freq * 0.97,
            wave: "sawtooth",
            time: i === 3 ? 0.9 : 0.3,
            gain: 0.09,
            delay: i * 0.32,
          });
        });
        hud.say(this.text.lost, "", 9);
        break;
    }
  }

  /** A trembling voice: a few short tones on top of each other. */
  private bleat(pitch: number, time: number, pan: number, delay = 0): void {
    const parts = Math.max(2, Math.round(time / 0.055));
    for (let i = 0; i < Math.min(6, parts); i++) {
      const wobble = i % 2 === 0 ? 1 : 0.88;
      this.ctx.audio.tone({
        freq: 430 * pitch * wobble,
        to: 400 * pitch * wobble,
        wave: "sawtooth",
        time: 0.07,
        gain: 0.075,
        delay: delay + i * 0.055,
        pan,
      });
    }
  }
}

function herd(goats: readonly Goat[]) {
  let [left, right, y] = [Infinity, -Infinity, 0];
  for (const g of goats) {
    left = Math.min(left, g.x);
    right = Math.max(right, g.x);
    y += g.y / goats.length;
  }
  return { x: (left + right) / 2, y, left, right };
}

/** The highest rock below this height, for a rope that lies on it. */
function groundAt(m: Mountain, x: number, y: number): number {
  for (const r of m.rocks) if (x >= r.x0 && x <= r.x1 && r.top <= y + 0.3) return r.top;
  return -1e9;
}

/** The cable on which a gondola hangs. */
function wire(material: MeshBasicMaterial, p: Plank): Mesh {
  const flat = p.dx !== 0;
  const long = flat ? p.dx * 2 + 9 : 70;
  const mesh = new Mesh<BufferGeometry, MeshBasicMaterial>(new PlaneGeometry(long, 0.08), material);
  if (!flat) mesh.rotation.z = Math.PI / 2;
  mesh.position.set((p.x0 + p.x1) / 2, flat ? p.y - 0.05 : p.y, -0.2);
  return mesh;
}

function free(root: Object3D): void {
  root.traverse((o) => {
    if (o instanceof Group || !(o instanceof Mesh)) return;
    o.geometry.dispose();
    for (const material of Array.isArray(o.material) ? o.material : [o.material]) material.dispose();
    if ("isInstancedMesh" in o) (o as unknown as { dispose(): void }).dispose();
  });
}
