import { damp, type GameEvent, type View, type ViewContext } from "@gamerr/kit";
import { Ink } from "@gamerr/kit/ink";
import { Stage } from "@gamerr/kit/stage";
import {
  CylinderGeometry,
  Group,
  HemisphereLight,
  InstancedMesh,
  type Material,
  Mesh,
  MeshMatcapMaterial,
  PerspectiveCamera,
  Scene,
  Texture,
} from "three";
import { artistOf, fallen, hasAnswered, payAt, type State } from "../sim/index.ts";
import { at, Cave, DISTANCE } from "./cave.ts";
import { Hud } from "./hud.ts";
import { Mammoth, type Mood } from "./mammoth.ts";
import { fireLight, PATCH } from "./paint.ts";
import { SONG } from "./song.ts";

/** Height of the mammoths above the wall, and the stage pixel under their feet. */
const DEPTH = 2;
const GROUND = 962;
const NOTES = [220, 247, 262, 294, 330, 392, 440, 494];

export const createView = (ctx: ViewContext): View<State> => new CaveView(ctx);

class CaveView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera((2 * Math.atan(5.4 / DISTANCE) * 180) / Math.PI, 16 / 9, 5, 40);
  private readonly cave: Cave;
  private readonly ink: Ink;
  private readonly herd = new Map<number, Mammoth>();
  private readonly spots: Map<number, number>;
  private readonly light = fireLight();
  private readonly hud: Hud;
  private drawing = "";
  private time = 0;
  private scratch = 0;
  private glance = 0;
  private lastSecond = 0;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.stage = new Stage(ctx.root, ctx.quality);
    this.cave = new Cave({ best: 26, high: 26, medium: 14, low: 0 }[ctx.quality]);
    const stick = new Group();
    const coal = new Mesh(
      new CylinderGeometry(0.1, 0.06, 0.9, 8),
      new MeshMatcapMaterial({ matcap: this.light, color: "#3a2f2b" }),
    );
    coal.position.y = 0.45;
    stick.add(coal);
    stick.rotation.set(0.6, 0, -0.6);
    this.ink = new Ink(PATCH.size / 100, "#2a1610", stick, 0.115);
    this.ink.group.position.set(...at(PATCH.x, PATCH.y, 0.03));
    this.scene.add(this.cave.group, this.ink.group);
    if (ctx.dress) this.scene.add(new HemisphereLight(0xffe9cc, 0xffc4a9, 2.8));

    const n = ctx.seats.length;
    const width = Math.min(290, 1728 / n);
    this.spots = new Map(ctx.seats.map(({ id }, i) => [id, 960 + (i - (n - 1) / 2) * width]));
    for (const [seat, px] of this.spots) {
      const mammoth = new Mammoth(seat, this.light, ctx.quality === "low");
      const [x, y, z] = at(px, GROUND, DEPTH);
      mammoth.group.position.set(x, y, z);
      mammoth.group.rotation.y = -Math.atan2(x, DISTANCE - DEPTH) * 0.8;
      mammoth.group.scale.setScalar(Math.min(1.02, width / 205) * 0.9);
      this.herd.set(seat, mammoth);
      this.scene.add(mammoth.group);
      ctx.dress?.(seat, mammoth.body, { height: 2.3, hide: [mammoth.costume] });
    }
    this.hud = new Hud(ctx.seats, this.spots, width, ctx.lang);
    ctx.root.append(this.hud.root);
    this.camera.position.z = DISTANCE;
    this.stage.renderer.compile(this.scene, this.camera);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, _ahead: number, events: readonly GameEvent[]): void {
    this.time += dt;
    const drawing = `${state.round}-${state.duel.count}`;
    if (drawing !== this.drawing) {
      this.drawing = drawing;
      this.ink.reset();
    }
    for (const event of events) this.react(event, state);
    this.scribble(this.ink.update(state.page, dt), dt);
    this.herdLooks(state, dt);
    const hot = state.phase === "duel" || (state.phase === "reveal" && fallen(state) > 0) ? 1 : 0;
    this.cave.heat += (hot - this.cave.heat) * damp(3, dt);
    this.cave.update(this.time, this.ctx.reducedMotion);
    this.tick(state);
    this.hud.update(state);
    const sway = this.ctx.reducedMotion ? 0 : 1;
    this.camera.position.set(
      Math.sin(this.time * 0.21) * 0.12 * sway,
      Math.sin(this.time * 0.29) * 0.05 * sway,
      DISTANCE,
    );
    this.camera.lookAt(0, 0, 0);
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    this.scene.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      if (o instanceof InstancedMesh) o.dispose();
      o.geometry.dispose();
      const material = o.material as Material;
      for (const value of Object.values(material)) if (value instanceof Texture) value.dispose();
      material.dispose();
    });
    this.light.dispose();
    this.stage.dispose();
    this.hud.root.remove();
  }

  private herdLooks(state: Readonly<State>, dt: number): void {
    this.glance -= dt;
    const newGlance = this.glance <= 0;
    if (newGlance) this.glance = 0.6 + Math.random();
    const artist = artistOf(state);
    const paid = state.phase === "reveal" && state.age >= payAt(state);
    for (const p of state.players) {
      const mammoth = this.herd.get(p.seat);
      if (!mammoth) continue;
      let mood: Mood = "calm";
      if (p.seat === artist && (state.phase === "draw" || state.phase === "vote")) mood = "drawing";
      else if (hasAnswered(state, p)) mood = "ready";
      else if (paid && p.gained === 0) mood = "sad";
      else if (state.phase === "duelEnd" && state.duel.winner === p.seat) mood = "ready";
      mammoth.mood = mood;
      if (newGlance && Math.random() < 0.6) {
        // Mostly at the wall, sometimes at a neighbour. Pure chance, so it says nothing about who lies.
        const wall = ((PATCH.x - (this.spots.get(p.seat) as number)) / 700) * 0.9;
        mammoth.lookX = Math.random() < 0.6 ? Math.max(-1, Math.min(1, wall)) : Math.random() * 2 - 1;
        mammoth.lookY = Math.random() * 0.9;
      }
      mammoth.update(this.time, dt, this.ctx.reducedMotion);
    }
  }

  /** Charcoal on stone. */
  private scribble(points: number, dt: number): void {
    this.scratch -= dt / 2;
    if (points === 0 || this.scratch > 0) return;
    this.scratch = 0.06;
    const from = 1100 + Math.random() * 1100;
    this.ctx.audio.noise({ time: 0.09, from, to: from * 1.3, sharpness: 1.6, gain: 0.05, pan: -0.4 });
  }

  /** The last seconds are counted aloud. */
  private tick(state: Readonly<State>): void {
    const second = Math.ceil(state.clock);
    if (second === this.lastSecond) return;
    this.lastSecond = second;
    if ((state.phase === "draw" || state.phase === "vote") && second <= 5 && second > 0)
      this.ctx.audio.tone({ freq: second === 1 ? 740 : 554, time: 0.09, wave: "triangle", gain: 0.2 });
  }

  /** A mammoth's voice, higher or lower by seat. */
  private trumpet(seat: number, power: number, delay = 0): void {
    const { audio } = this.ctx;
    const freq = (NOTES[seat % NOTES.length] as number) * (0.98 + Math.random() * 0.04);
    const pan = ((this.spots.get(seat) ?? 960) - 960) / 1100;
    audio.tone({ freq, to: freq * 1.7, time: 0.28, wave: "sawtooth", gain: 0.05 + power * 0.06, delay, pan });
    audio.tone({ freq: freq * 1.5, to: freq * 2.4, time: 0.24, gain: 0.05 + power * 0.06, delay: delay + 0.03, pan });
  }

  private knock(pitch: number, gain: number, delay = 0): void {
    this.ctx.audio.tone({ freq: pitch, to: pitch * 0.6, time: 0.14, wave: "sine", gain, delay });
    this.ctx.audio.noise({ time: 0.05, from: pitch * 5, gain: gain * 0.4, delay });
  }

  private react(event: GameEvent, state: Readonly<State>): void {
    const { audio } = this.ctx;
    const seat = event.seat ?? -1;
    const mammoth = this.herd.get(seat);
    switch (event.type) {
      case "round":
        audio.intensity = 0;
        audio.noise({ time: 0.5, from: 300, to: 1100, gain: 0.16 });
        return;
      case "draw":
      case "vote":
      case "duel":
        audio.intensity = event.type === "draw" ? 0 : event.type === "vote" ? 0.5 : 1;
        for (const [i, pitch] of [196, 262, 392].entries()) this.knock(pitch, 0.3, i * 0.09);
        return;
      case "clear":
        audio.noise({ time: 0.25, from: 2200, to: 600, sharpness: 0.7, gain: 0.16 });
        return;
      case "extra":
        this.knock(880, 0.16);
        return;
      case "answered":
        mammoth?.jump(0.3);
        this.trumpet(seat, 0.3);
        return;
      case "refused":
        // The same grunt for every reason. The room must not learn that somebody typed the truth.
        audio.tone({ freq: 130, to: 96, time: 0.16, wave: "triangle", gain: 0.12 });
        return;
      case "reveal":
        audio.intensity = 0.9;
        for (let i = 0; i < 9; i++) this.knock(110 + i * 7, 0.08 + i * 0.02, i * 0.14);
        return;
      case "lie":
        mammoth?.jump(1);
        this.knock(147, 0.4);
        audio.noise({ time: 0.3, from: 900, to: 200, gain: 0.2 });
        if (seat >= 0) this.trumpet(seat, 1, 0.12);
        return;
      case "truth":
        audio.intensity = 0;
        for (const [i, freq] of [330, 440, 554, 659, 880].entries())
          audio.tone({ freq, time: 0.6, wave: "triangle", gain: 0.17, delay: i * 0.06 });
        return;
      case "pay":
        state.players
          .filter((p) => p.gained > 0)
          .forEach((p, i) => {
            this.herd.get(p.seat)?.jump(0.8);
            this.trumpet(p.seat, 0.5, i * 0.07);
          });
        return;
      case "out":
        mammoth?.no();
        audio.tone({ freq: 150, to: 82, time: 0.35, wave: "square", gain: 0.1 });
        return;
      case "duelEnd":
        audio.intensity = 0;
        if (seat < 0) return;
        mammoth?.jump(1.5);
        this.trumpet(seat, 1);
        for (const [i, freq] of [440, 554, 659, 880].entries())
          audio.tone({ freq, time: 0.4, wave: "triangle", gain: 0.18, delay: 0.1 + i * 0.08 });
        return;
    }
  }
}
