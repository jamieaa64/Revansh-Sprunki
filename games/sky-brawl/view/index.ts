import { clamp, damp, type GameEvent, lerp, seatLook, type View, type ViewContext } from "@gamerr/kit";
import { QUALITY, Stage } from "@gamerr/kit/stage";
import {
  Color,
  DirectionalLight,
  type Group,
  HemisphereLight,
  type Mesh,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
} from "three";
import { inPlay, leader, lightness, type Player, roofOf, type State } from "../sim/index.ts";
import { ROOFS, type Roof } from "../sim/roofs.ts";
import { RULES } from "../sim/rules.ts";
import type { Text } from "../text/en.ts";
import { texts } from "../text/index.ts";
import { Chips, Flashes, Puffs, Streaks, Sweeps } from "./effects.ts";
import { Hud } from "./hud.ts";
import { BRASS, CREAM, HOURS, type Hour } from "./palette.ts";
import { buildCrown, buildPerson, type Person } from "./person.ts";
import { free } from "./shapes.ts";
import { SONG } from "./song.ts";
import { buildTown, type Weather } from "./town.ts";

const EYE = 5.2;
const FAR = 76;

export function createView(ctx: ViewContext): View<State> {
  return new RoofView(ctx);
}

/** What the picture remembers about one player, to move smoothly. */
interface Pose {
  yaw: number;
  arm: number;
  open: number;
  squash: number;
  stride: number;
  puff: number;
}

class RoofView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(20, 16 / 9, 20, 200);
  private readonly key = new DirectionalLight("#ffffff", 3);
  private readonly fill = new HemisphereLight("#ffffff", "#ffffff", 1);
  private readonly weather: Weather = { uTime: { value: 0 }, uWind: { value: 0 }, uUp: { value: 0 } };
  private readonly towns: Group[];
  private readonly people: Person[];
  private readonly poses: Pose[];
  private readonly crown: Mesh = buildCrown();
  private readonly chips: Chips;
  private readonly puffs: Puffs;
  private readonly streaks: Streaks;
  private readonly sweeps: Sweeps;
  private readonly flashes = new Flashes(14);
  private readonly text: Text;
  private readonly hud: Hud;
  private shown = -1;
  private lean = 0;
  private shake = 0;
  private spotlight = 1;
  private steam = 0;
  private time = 0;
  private lastOpen = 0;
  private started = false;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.stage = new Stage(ctx.root, ctx.quality);
    const low = ctx.quality === "low";
    const { shadowMap } = QUALITY[ctx.quality];
    this.stage.renderer.shadowMap.type = PCFShadowMap;
    this.key.castShadow = shadowMap > 0;
    this.key.shadow.mapSize.set(shadowMap || 1, shadowMap || 1);
    Object.assign(this.key.shadow.camera, { left: -27, right: 27, top: 19, bottom: -19, near: 5, far: 90 });
    this.key.shadow.normalBias = 0.05;
    this.key.shadow.intensity = 0.7;
    this.key.position.set(-15, 32, 28);
    // The storm comes back to the first roof.
    this.towns = HOURS.map((hour, i) =>
      buildTown(ROOFS[i % ROOFS.length] as Roof, hour, i % ROOFS.length, this.weather, this.text),
    );
    this.people = ctx.seats.map(({ id }) => buildPerson(id));
    this.people.forEach((person, i) => {
      ctx.dress?.(ctx.seats[i]!.id, person.body, { height: 2.18, y: 0.22, hide: [person.coat] });
    });
    this.poses = ctx.seats.map(() => ({ yaw: 0, arm: -1, open: 0, squash: 1, stride: 0, puff: 0 }));
    this.chips = new Chips(low ? 60 : 160);
    this.puffs = new Puffs(low ? 40 : 90);
    this.streaks = new Streaks(low ? 50 : 110);
    this.sweeps = new Sweeps(ctx.seats.length);
    ctx.seats.forEach(({ id }, i) => {
      this.sweeps.color(i, seatLook(id).color);
    });
    this.scene.add(this.key, this.fill, this.crown, this.chips.mesh, this.puffs.mesh, this.streaks.mesh);
    this.scene.add(this.sweeps.mesh, ...this.flashes.meshes, ...this.towns);
    for (const p of this.people) this.scene.add(p.group, p.marker);
    // Everything is still visible here, so nothing has to be prepared during play.
    this.moveCamera(0);
    this.stage.renderer.compile(this.scene, this.camera);
    this.hud = new Hud(ctx.seats, this.text);
    ctx.root.append(this.hud.root);
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, ahead: number, events: readonly GameEvent[]): void {
    this.time += dt;
    this.setScene(state);
    if (!this.started) {
      this.started = true;
      this.hud.say(this.text.roofs[roofOf(state).id], state.rounds > 1 ? this.text.roof(1, state.rounds) : "", 1.5);
    }
    for (const event of events) this.react(state, event);
    this.spotlight = Math.max(0, this.spotlight - dt / 2.4);
    this.weather.uTime.value = this.time;
    this.weather.uWind.value = state.gust.x;
    this.weather.uUp.value = state.gust.up;
    const moving = state.freeze > 0 ? 0 : ahead;
    state.players.forEach((p, i) => {
      this.pose(state, p, i, moving, dt);
    });
    this.crownLeader(state);
    this.blowSteam(state, dt);
    this.chips.update(dt, state.gust.x);
    this.puffs.update(dt, state.gust.x);
    this.streaks.update(dt, state.gust.x, state.gust.up, state.storm);
    this.flashes.update(dt);
    const middle = state.players.reduce((sum, p) => sum + (inPlay(p) ? p.x : 0), 0) / state.players.length;
    this.lean += (clamp(middle, -10, 10) * 0.09 - this.lean) * damp(1.6, dt);
    this.moveCamera(dt);
    const tight = state.phase === "play" && state.clock < 15;
    this.ctx.audio.intensity = state.storm ? 1 : tight ? 0.6 : 0;
    this.hud.update(state, dt);
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    free(this.scene);
    this.key.dispose();
    this.stage.dispose();
    this.hud.root.remove();
  }

  private setScene(state: Readonly<State>): void {
    const hour = state.storm ? HOURS.length - 1 : state.roof;
    if (hour === this.shown) return;
    this.shown = hour;
    this.towns.forEach((town, i) => {
      town.visible = i === hour;
    });
    const h = HOURS[hour] as Hour;
    this.key.color.set(h.key);
    this.key.intensity = h.keyPower;
    this.fill.color.set(h.fill);
    this.fill.groundColor.set(h.ground);
    this.fill.intensity = h.fillPower;
    this.scene.background = new Color(h.sky[1]);
  }

  private pose(state: Readonly<State>, p: Readonly<Player>, i: number, ahead: number, dt: number): void {
    const model = this.people[i] as Person;
    const pose = this.poses[i] as Pose;
    const { group, body, boots, arm, closed, open, marker } = model;
    const here = inPlay(p);
    group.visible = marker.visible = here;
    const [px, py] = [p.x, p.y + 1.1];
    if (!here) {
      this.sweeps.show(i, 0, 0, 0, 0, 1, 1);
      return;
    }
    const x = p.x + p.vx * ahead;
    const y = p.on >= 0 ? p.y : p.y + p.vy * ahead;
    // Everyone has their own depth, so that nobody flickers inside another.
    const z = (i - state.players.length / 2) * 0.17;
    group.position.set(x, y, z);

    const winner = state.phase === "over" && p.seat === state.champion;
    const tumbling = p.stun > 0 || (p.flying && Math.hypot(p.vx, p.vy) > 16);
    const speed = Math.abs(p.vx);
    pose.yaw += ((winner ? 0 : p.face * 0.95) - pose.yaw) * damp(20, dt);
    body.rotation.y = pose.yaw;
    if (tumbling) body.rotation.z += -Math.sign(p.vx || 1) * dt * 15;
    else {
      const turned = Math.atan2(Math.sin(body.rotation.z), Math.cos(body.rotation.z));
      const tilt = p.on >= 0 ? -p.vx * 0.012 : -p.vx * 0.022;
      body.rotation.z = turned + (tilt - turned) * damp(16, dt);
    }
    // A turning body turns around its middle and not around its feet.
    const lift = tumbling ? 1.1 : 0;
    body.position.set(Math.sin(body.rotation.z) * lift, lift - Math.cos(body.rotation.z) * lift, 0);

    const stretch = p.on >= 0 ? (p.charge !== null ? 0.86 : 1) : 1 + clamp(p.vy, -20, 20) * 0.006;
    pose.squash += (stretch - pose.squash) * damp(18, dt);
    const breath = p.on >= 0 && speed < 1 ? Math.sin(this.time * 3 + i * 2) * 0.015 : 0;
    const hop = winner ? Math.abs(Math.sin(this.time * 7)) * 0.7 : 0;
    group.position.y += hop;
    body.scale.set(2 - pose.squash, pose.squash + breath, 2 - pose.squash);

    pose.stride += speed * dt * 1.5;
    boots.forEach((boot, k) => {
      const step = Math.sin(pose.stride + k * Math.PI);
      const walk = p.on >= 0 ? Math.min(1, speed / 5) : 0;
      boot.position.z = step * 0.42 * walk;
      boot.position.y = p.on >= 0 ? Math.max(0, Math.cos(pose.stride + k * Math.PI)) * 0.26 * walk : -0.12 - k * 0.1;
    });

    this.holdUmbrella(p, pose, winner, dt);
    arm.rotation.set(0, p.face > 0 ? 0 : Math.PI, pose.arm);
    pose.open += ((p.gliding || winner ? 1 : 0) - pose.open) * damp(p.gliding ? 26 : 18, dt);
    open.visible = pose.open > 0.25;
    closed.visible = !open.visible;
    open.scale.set(0.8 + pose.open * 0.2, pose.open, pose.open);

    const total = RULES.windup + RULES.active + 0.06;
    const angle = p.aim === "up" ? Math.PI / 2 : p.aim === "down" ? -Math.PI / 2 : p.face > 0 ? 0 : Math.PI;
    const swing = p.swing === null ? 0 : clamp(p.swing / total, 0, 1);
    this.sweeps.show(i, x, y + 1.1, angle, swing, p.face, 0.8 + p.power * 0.2);

    // Someone who has just come back blinks slowly until they can be hit.
    if (p.safe > 0 && Math.sin(this.time * 14) > 0.35) group.visible = false;

    // A light player loses fluff, and a flying one leaves a trail.
    pose.puff += dt * (p.flying && tumbling ? 34 : lightness(p) > 0.66 ? 5 : 0);
    if (pose.puff > 1) {
      pose.puff = 0;
      if (tumbling) this.puffs.add(px, py, -0.6, 0, 0, 1.1, 0.42, seatLook(p.seat).color);
      else this.puffs.add(px + (Math.random() - 0.5), py + 0.4, 0.5, 0, 1.6, 0.34, 0.8);
    }

    // Markers stay in the picture when their players do not.
    const above = p.gliding || winner ? 5 : 3.35;
    const bob = lightness(p) > 0.66 ? Math.sin(this.time * 6 + i) * 0.16 : 0;
    // In the middle the wind board is in the way.
    const top = Math.abs(x) < 9.8 ? 13.3 : 17.1;
    marker.position.set(clamp(x, -22.6, 22.6), clamp(y + hop + above + bob + this.spotlight * 0.5, -4, top), 2);
    marker.scale.setScalar(0.88 + this.spotlight * 0.8);
  }

  /** Where the umbrella points: 0 is ahead, a quarter turn is up. */
  private holdUmbrella(p: Readonly<Player>, pose: Pose, winner: boolean, dt: number): void {
    if (p.swing !== null) {
      const t = clamp(p.swing / (RULES.windup + RULES.active), 0, 1);
      const sweep = 1 - (1 - t) ** 2;
      const [from, to] = p.aim === "up" ? [-0.7, 2.6] : p.aim === "down" ? [1.2, -2.2] : [2.5, -0.75];
      pose.arm = lerp(from, to, sweep);
      return;
    }
    const shiver = p.charge !== null && p.charge > RULES.chargeFull ? Math.sin(this.time * 60) * 0.07 : 0;
    const wind = p.aim === "up" ? -0.9 : p.aim === "down" ? 1.5 : 2.6;
    const lean = p.gliding ? clamp(-p.vx * p.face * 0.02, -0.4, 0.4) : 0;
    const rest =
      winner || p.gliding ? Math.PI / 2 + lean : p.charge !== null ? wind + shiver : p.on >= 0 ? -0.85 : -0.4;
    pose.arm += (rest - pose.arm) * damp(p.charge !== null ? 30 : 16, dt);
  }

  private crownLeader(state: Readonly<State>): void {
    const first = state.storm ? null : leader(state);
    const i = first ? state.players.indexOf(first) : -1;
    const marker = this.people[i]?.marker;
    this.crown.visible = marker?.visible ?? false;
    if (!marker) return;
    this.crown.position.copy(marker.position);
    this.crown.position.y += 0.72 * marker.scale.y;
    this.crown.rotation.set(0.25, this.time * 0.8, 0);
  }

  private blowSteam(state: Readonly<State>, dt: number): void {
    this.steam += dt * (this.ctx.quality === "low" ? 4 : 9);
    if (this.steam < 1) return;
    this.steam = 0;
    for (const v of roofOf(state).vents)
      this.puffs.add(
        v.x + (Math.random() - 0.5) * 1.6,
        v.y + 0.8,
        -0.8 + Math.random(),
        0,
        v.height / 1.5,
        0.7 + Math.random() * 0.9,
        1.5,
        "#fff0dc",
      );
  }

  private react(state: Readonly<State>, event: GameEvent): void {
    const { audio, seats } = this.ctx;
    const power = event.power ?? 0.5;
    const x = event.x ?? 0;
    const y = event.y ?? 0;
    const pan = clamp(x / 28, -0.7, 0.7);
    const vary = 0.93 + Math.random() * 0.14;
    const seat = event.seat ?? 0;
    const color = event.seat === undefined ? CREAM : seatLook(seat).color;
    const nameOf = (id: number) => seats.find((s) => s.id === id)?.name ?? "";
    const pose = this.poses[seats.findIndex((s) => s.id === event.seat)];
    switch (event.type) {
      case "go":
        audio.tone({ freq: 880, time: 0.3, gain: 0.14 });
        this.hud.say(this.text.go, "", 0.7);
        break;
      case "tick":
        audio.tone({ freq: 700, time: 0.08, wave: "square", gain: 0.07 });
        break;
      case "whistle":
        for (const i of [0, 1]) audio.tone({ freq: 2100, to: 2350, time: 0.32, gain: 0.12, delay: i * 0.36 });
        break;
      case "jump":
      case "hop":
        audio.tone({
          freq: (event.type === "hop" ? 420 : 300) * vary + seat * 14,
          to: 620 + seat * 14,
          time: 0.1,
          gain: 0.07,
          pan,
        });
        for (const side of [-1, 1]) this.puffs.add(x, y + 0.1, 0.6, side * 4, 0.6, 0.6, 0.3);
        if (pose) pose.squash = 1.22;
        break;
      case "land":
        audio.noise({ time: 0.07, from: 420 * vary, to: 160, gain: 0.05 + power * 0.06, pan });
        for (const side of [-1, 1]) this.puffs.add(x, y + 0.1, 0.6, side * 5 * power, 0.5, 0.7 * power + 0.2, 0.32);
        if (pose) pose.squash = 1 - power * 0.3;
        break;
      case "open":
        // Many umbrellas open in a second. One sound is enough.
        if (this.time - this.lastOpen < 0.12) break;
        this.lastOpen = this.time;
        audio.noise({ time: 0.09, from: 700 * vary, to: 1900, gain: 0.07, pan });
        break;
      case "swat":
        audio.noise({
          time: 0.12 + power * 0.06,
          from: 2400 * vary,
          to: 700,
          sharpness: 1.4,
          gain: 0.08 + power * 0.07,
          pan,
        });
        break;
      case "clash":
        for (const [freq, gain] of [
          [1560, 0.13],
          [2330, 0.07],
        ] as const)
          audio.tone({ freq: freq * vary, time: 0.22, wave: "square", gain: gain * 0.6, pan });
        this.flashes.add(0, x, y, 1.3, 0.2, CREAM);
        break;
      case "hit":
        audio.tone({
          freq: (210 - power * 70) * vary + Number(event.text) * 9,
          to: 70,
          time: 0.14 + power * 0.1,
          gain: 0.2 + power * 0.18,
          pan,
        });
        audio.noise({ time: 0.06, from: 2600, to: 700, gain: 0.13 + power * 0.1, pan });
        // The weights that fell out of the coat.
        audio.tone({ freq: 1900 * vary, time: 0.12, gain: 0.04, delay: 0.09, pan });
        this.flashes.add(0, x, y, 1 + power * 1.4, 0.16 + power * 0.1, CREAM);
        this.chips.burst(x, y, [BRASS], 2 + Math.round(power * 4), 5, 0, 3);
        this.shake = Math.max(this.shake, power * 0.35);
        break;
      case "bounce":
      case "wall":
        audio.tone({ freq: 120 * vary, to: 60, time: 0.14, gain: 0.22, pan });
        this.flashes.add(1, x, y + 0.3, 1.7, 0.25, CREAM);
        this.shake = Math.max(this.shake, 0.2);
        break;
      case "wind":
        if (power === 0) break;
        audio.noise({
          time: 1.2,
          from: 300,
          to: 900 + power * 700,
          sharpness: 0.8,
          gain: 0.09 + power * 0.12,
          pan: -pan,
        });
        break;
      case "forecast":
        for (const [i, freq] of [988, 1319].entries()) audio.tone({ freq, time: 0.16, gain: 0.08, delay: i * 0.1 });
        break;
      case "back":
        this.flashes.add(1, x, y + 1, 2.4, 0.4, color);
        audio.tone({ freq: 392, to: 784, time: 0.2, gain: 0.07, pan });
        break;
      case "out":
        this.out(event, color, nameOf);
        break;
      case "roundover": {
        const best = Math.max(...state.players.map((p) => p.points));
        const top = state.players.filter((p) => p.points === best);
        const left = state.rounds - 1 - state.round;
        const first = top[0] as Player;
        if (power === 1) this.hud.say(this.text.tie, this.text.stormDecides, 3.6, "#9fe0f0");
        else if (top.length === 1)
          this.hud.say(this.text.leads(nameOf(first.seat)), this.text.roofsToGo(left), 3.6, seatLook(first.seat).color);
        else this.hud.say(this.text.allSquare, this.text.roofsToGo(left), 3.6);
        for (const [i, freq] of [523, 659, 784].entries())
          audio.tone({ freq, time: 0.35, gain: 0.12, delay: i * 0.12 });
        break;
      }
      case "round":
        this.spotlight = 1;
        this.setScene(state);
        if (state.storm) this.hud.say(this.text.storm, this.text.stormRule, 1.6, "#9fe0f0");
        else this.hud.say(this.text.roofs[roofOf(state).id], this.text.roof(state.round + 1, state.rounds), 1.5);
        break;
      case "win":
        this.hud.say(this.text.wins(nameOf(seat)), "", 9, color);
        this.chips.burst(x, y + 3, [color, CREAM, BRASS], 60, 13, 0, 5);
        for (const [i, freq] of [523, 659, 784, 1047, 1319].entries())
          audio.tone({ freq, time: 0.45, wave: "square", gain: 0.1, delay: 0.15 + i * 0.1 });
        break;
    }
  }

  private out(event: GameEvent, color: string, nameOf: (id: number) => string): void {
    const { audio } = this.ctx;
    // Beyond the picture, so the burst is drawn at its edge and points back in.
    const x = clamp(event.x ?? 0, -22.5, 22.5);
    const y = clamp(event.y ?? 0, -5, 15);
    const pan = clamp(x / 28, -0.7, 0.7);
    const [dx, dy] = [-Math.sign(Math.abs(x) > 22 ? x : 0) * 13, y < -4 ? 14 : y > 14 ? -8 : 2];
    this.chips.burst(x, y, [color, color, CREAM, BRASS], 34, 8, dx, dy);
    this.flashes.add(1, x, y, 6, 0.5, color);
    this.flashes.add(0, x, y, 3.2, 0.35, CREAM);
    this.shake = 0.75;
    audio.tone({ freq: 150, to: 45, time: 0.45, gain: 0.4, pan });
    audio.noise({ time: 0.5, from: 1700, to: 240, gain: 0.24, pan });
    audio.tone({ freq: 1250, to: 380, time: 0.5, gain: 0.09, pan });
    if (event.power === 1 && event.text)
      this.hud.say(
        this.text.crownDown,
        this.text.takesCrown(nameOf(Number(event.text)), RULES.leaderKnockout),
        1.3,
        BRASS,
      );
  }

  private moveCamera(dt: number): void {
    const still = this.ctx.reducedMotion;
    this.shake = Math.max(0, this.shake - dt * 2);
    const s = still ? 0 : this.shake * 0.4;
    const lean = still ? 0 : this.lean;
    this.camera.position.set(lean * 2.4 + Math.sin(this.time * 71) * s, EYE + 7 + Math.cos(this.time * 83) * s, FAR);
    this.camera.lookAt(lean * 0.3, EYE, 0);
  }
}
