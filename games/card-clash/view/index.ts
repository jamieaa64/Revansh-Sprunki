import { damp, type GameEvent, mix, seatLook, shapePoints, type View, type ViewContext } from "@gamerr/kit";
import { QUALITY, Stage } from "@gamerr/kit/stage";
import {
  Color,
  DirectionalLight,
  Euler,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Quaternion,
  Scene,
  Vector3,
} from "three";
import { hourOf, isStanding, type State } from "../sim/index.ts";
import { RULES } from "../sim/rules.ts";
import { texts } from "../text/index.ts";
import { CARD_HEIGHT, CARD_WIDTH, CardSet } from "./cards.ts";
import { Dial } from "./dial.ts";
import { House } from "./house.ts";
import { COLUMN, Hud, type Slot, slots } from "./hud.ts";
import { buildWall, Feathers } from "./room.ts";
import { free, paper, texture } from "./shapes.ts";
import { SONG } from "./song.ts";

const DISTANCE = 27.8;
const DIAL_Y = -0.36;
const TICKS = 4;
/** One low bell note for each hour, going up. */
const BELLS = [220, 247, 262, 294, 330, 349, 392, 440, 494, 523, 587, 659];

/** A card as last drawn. It glides to wherever the match says it is now. */
interface Drawn {
  place: "none" | "hand" | "table" | "leaving";
  at: Vector3;
  goal: Vector3;
  /** Half a turn shows the back. */
  flip: number;
  flipGoal: number;
  lean: number;
  leanGoal: number;
  size: number;
  sizeGoal: number;
  hour: number;
}

interface Home {
  house: House;
  slot: Slot;
  fan: Vector3;
  size: number;
}

export const createView = (ctx: ViewContext): View<State> => new WorkshopView(ctx);

class WorkshopView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(22, 16 / 9, 5, 60);
  private readonly key = new DirectionalLight("#fff0d8", 2.7);
  private readonly sky = new HemisphereLight("#dcecff", "#4a3a34", 1.5);
  private readonly spot = new PointLight("#ffd9a0", 0, 14, 1.2);
  private readonly dial: Dial;
  private readonly cards: CardSet;
  private readonly feathers: Feathers;
  private readonly homes = new Map<number, Home>();
  private readonly marks = new Map<number, Mesh>();
  private readonly hud: Hud;
  private readonly drawn: Drawn[];
  private readonly gone: number[] = [];
  private deal = -1;
  private goneShown = -1;
  private tick = 0;
  private nudge = 0;
  private readonly matrix = new Matrix4();
  private readonly turn = new Quaternion();
  private readonly euler = new Euler();
  private readonly size = new Vector3();
  private readonly point = new Vector3();

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    const text = texts.in(ctx.lang);
    this.stage = new Stage(ctx.root, ctx.quality);
    const { shadowMap } = QUALITY[ctx.quality];
    const shadows = shadowMap > 0;
    this.stage.renderer.shadowMap.type = PCFShadowMap;
    this.scene.background = new Color("#0b1a1f");
    this.key.position.set(-6, 9, 14);
    this.key.castShadow = shadows;
    this.key.shadow.mapSize.set(shadowMap || 1, shadowMap || 1);
    Object.assign(this.key.shadow.camera, { left: -11, right: 11, top: 7, bottom: -7, near: 2, far: 30 });
    this.key.shadow.normalBias = 0.03;
    this.spot.position.set(0, DIAL_Y + 1.5, 5);

    const crowd = ctx.seats.length >= RULES.crowd;
    const copies = crowd ? RULES.crowdCopies : RULES.copies;
    this.dial = new Dial(copies, shadows);
    this.dial.group.position.y = DIAL_Y;
    this.cards = new CardSet(this.scene, shadows, text.cuckoo);
    this.feathers = new Feathers(ctx.quality === "low" ? 40 : 90);
    this.scene.add(buildWall(shadows), this.key, this.sky, this.spot, this.dial.group, this.feathers.mesh);

    const places = slots(ctx.seats.length);
    ctx.seats.forEach(({ id }, i) => {
      const slot = places[i] as Slot;
      const size = Math.min(1.2, (slot.height - 78) / 178);
      const house = new House(id, -slot.side, shadows);
      ctx.dress?.(id, house.bird, { y: -0.36, z: 0.15, height: 1.12, hide: [...house.bird.children] });
      const middle = (540 - slot.top - (slot.height - 66) / 2) / 100;
      const outer = (slot.side < 0 ? slot.left - 960 : slot.left + COLUMN - 960) / 100;
      house.group.position.set(outer - slot.side * 0.92 * size, middle - 0.1 * size, 0);
      house.group.scale.setScalar(size);
      const fan = new Vector3(outer - slot.side * (COLUMN / 100 - 1.12), middle, 0.2);
      this.homes.set(id, { house, slot, fan, size: Math.min(1.25, size * 1.1) });
      const mark = new Mesh(
        new PlaneGeometry(0.86, 0.86),
        new MeshBasicMaterial({ map: badgeFace(id), transparent: true, depthWrite: false }),
      );
      mark.visible = false;
      this.marks.set(id, mark);
      this.scene.add(house.group, mark);
    });

    const deck = copies * RULES.hours + (crowd ? RULES.crowdCuckoos : RULES.cuckoos);
    this.drawn = Array.from({ length: deck }, () => ({
      place: "none",
      at: new Vector3(),
      goal: new Vector3(),
      flip: Math.PI,
      flipGoal: Math.PI,
      lean: 0,
      leanGoal: 0,
      size: 0,
      sizeGoal: 0,
      hour: 0,
    }));
    this.hud = new Hud(ctx.seats, text);
    ctx.root.append(this.hud.root);
    this.camera.position.set(0, 0, DISTANCE);
    // Every mark is shown once here, so that nothing has to be compiled during play.
    for (const mark of this.marks.values()) mark.visible = true;
    this.stage.renderer.compile(this.scene, this.camera);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, _ahead: number, events: readonly GameEvent[]): void {
    const still = this.ctx.reducedMotion;
    if (state.deal !== this.deal) {
      this.deal = state.deal;
      this.dial.jump(state.hour);
      for (const card of this.drawn) if (card.place !== "none") this.leave(card, 0);
    }
    for (const event of events) this.react(event, state);
    const standing = isStanding(state);
    const active = state.phase === "play";
    this.beatSound(state, standing);
    this.ctx.audio.intensity = standing || (active && state.clock < 15) ? 1 : 0;

    this.placeCards(state);
    this.drawCards(state, dt);
    this.moveMarks(state);
    for (const p of state.players) {
      const { house } = this.homes.get(p.seat) as Home;
      const onTable = active && state.table.some((t) => t.seat === p.seat);
      const won = state.phase !== "play" && state.phase !== "intro" && state.winners.includes(p.seat);
      house.mood = won ? "proud" : onTable ? "out" : p.ready !== null ? "peek" : "in";
      house.update(dt, still);
    }
    this.dial.update(state.hour, state.beat / state.beatLength, active, standing, dt, still);
    this.countGone(state);
    this.feathers.update(dt);

    this.key.intensity += ((standing ? 1 : 2.7) - this.key.intensity) * damp(6, dt);
    this.sky.intensity += ((standing ? 0.6 : 1.5) - this.sky.intensity) * damp(6, dt);
    this.spot.intensity += ((standing ? 24 : 0) - this.spot.intensity) * damp(6, dt);
    this.nudge *= 1 - damp(8, dt);
    this.camera.position.z = DISTANCE - (still ? 0 : this.nudge * 0.5);
    if (this.hud.update(state)) this.ctx.audio.tone({ freq: 880, time: 0.08, wave: "square", gain: 0.08 });
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    free(this.scene);
    this.stage.dispose();
    this.hud.root.remove();
  }

  /** Reads from the match where every card belongs. */
  private placeCards(state: Readonly<State>): void {
    const elapsed = state.phase === "intro" ? RULES.intro - state.clock : 99;
    const open = state.phase === "score" || state.phase === "over";
    for (const card of this.drawn) if (card.place === "hand" || card.place === "table") card.sizeGoal = -1;
    state.players.forEach((p, index) => {
      const home = this.homes.get(p.seat) as Home;
      const n = p.hand.length;
      const wide = CARD_WIDTH * home.size;
      const space = n > 1 ? Math.min(0.34, (2.02 - wide) / (n - 1)) : 0;
      for (const id of p.hand) {
        const known = open || p.seen.includes(id);
        let k = 0;
        // Cards that everyone knows lie on top, face up. The backs lie in an order that says nothing.
        for (const other of p.hand) {
          const shown = open || p.seen.includes(other);
          if (shown !== known ? known : open ? other < id : mixed(state, other) < mixed(state, id)) k++;
        }
        if (elapsed < 0.4 + k * 0.16 + index * 0.02) continue;
        const card = this.drawn[id] as Drawn;
        if (card.place === "none" || card.place === "leaving") {
          card.at.set(0, DIAL_Y, 0.8);
          card.size = 0.5;
          card.flip = Math.PI;
        }
        card.place = "hand";
        const off = k - (n - 1) / 2;
        card.goal.set(home.fan.x + off * space, home.fan.y - Math.abs(off) * 0.02, home.fan.z + k * 0.03);
        card.flipGoal = known ? 0 : Math.PI;
        card.leanGoal = -off * 0.045;
        card.sizeGoal = home.size;
      }
    });
    const count = state.table.length;
    const size = count === 1 ? 2.05 : count === 2 ? 1.6 : 1.25;
    state.table.forEach((t, i) => {
      const card = this.drawn[t.card] as Drawn;
      const off = i - (count - 1) / 2;
      card.place = "table";
      card.hour = t.hour;
      card.goal.set(off * Math.min(1.35, 3 / count), DIAL_Y, 0.75 + i * 0.05);
      card.flipGoal = 0;
      card.leanGoal = count === 1 ? -0.04 : -off * 0.14;
      card.sizeGoal = size;
    });
    for (const card of this.drawn) if (card.sizeGoal === -1) this.leave(card, card.hour);
  }

  /** Off the clock and into the peg of its hour, or into the clock itself after a deal. */
  private leave(card: Drawn, hour: number): void {
    card.place = "leaving";
    card.sizeGoal = 0;
    if (hour > 0) this.dial.peg(hour, card.goal);
    else card.goal.set(0, DIAL_Y, 0.4);
  }

  private drawCards(state: Readonly<State>, dt: number): void {
    this.cards.begin();
    this.drawn.forEach((card, id) => {
      if (card.place === "none") return;
      const near = damp(card.place === "leaving" ? 9 : 13, dt);
      const far = card.at.distanceTo(card.goal);
      card.at.lerp(card.goal, near);
      card.flip += (card.flipGoal - card.flip) * near;
      card.lean += (card.leanGoal - card.lean) * near;
      card.size += (card.sizeGoal - card.size) * near;
      if (card.place === "leaving" && card.size < 0.05) {
        card.place = "none";
        return;
      }
      this.point.copy(card.at);
      // Cards fly in a small arc towards the room.
      if (card.place !== "leaving") this.point.z += Math.min(1.4, far * 0.5);
      this.turn.setFromEuler(this.euler.set(0, card.flip, card.flip > Math.PI / 2 ? -card.lean : card.lean));
      this.matrix.compose(this.point, this.turn, this.size.setScalar(card.size));
      this.cards.add(hourOf(state, id), this.matrix);
    });
    this.cards.finish();
  }

  /** A player's shape on the corner of their card in the middle. */
  private moveMarks(state: Readonly<State>): void {
    for (const mark of this.marks.values()) mark.visible = false;
    for (const t of state.table) {
      const card = this.drawn[t.card] as Drawn;
      const mark = this.marks.get(t.seat) as Mesh;
      mark.visible = true;
      mark.scale.setScalar(card.size / 2);
      mark.position.set(
        card.at.x + (state.table.length > 1 ? 0 : (CARD_WIDTH / 2) * card.size),
        card.at.y + (CARD_HEIGHT / 2) * card.size * (state.table.length > 1 ? 1.15 : 0.92),
        card.at.z + 0.3,
      );
    }
  }

  private countGone(state: Readonly<State>): void {
    const key = state.deal * 1000 + state.gone.length;
    if (key === this.goneShown) return;
    this.goneShown = key;
    this.gone.length = 0;
    for (const card of state.gone) {
      const hour = hourOf(state, card);
      this.gone[hour] = (this.gone[hour] ?? 0) + 1;
    }
    this.dial.count(this.gone);
  }

  /** The clock ticks four times to every strike, and like a heart while a last card stands. */
  private beatSound(state: Readonly<State>, standing: boolean): void {
    if (state.phase !== "play") return;
    const ticks = standing ? RULES.stand * 2 : TICKS;
    const now = Math.floor((1 - state.beat / state.beatLength) * ticks);
    if (now === this.tick) return;
    this.tick = now;
    const { audio } = this.ctx;
    if (standing) {
      audio.tone({ freq: 98, to: 62, time: 0.2, wave: "sine", gain: 0.5 });
      audio.tone({ freq: 196, to: 120, time: 0.1, gain: 0.2 });
      return;
    }
    const high = now % 2 === 0;
    audio.noise({ time: 0.03, from: high ? 3400 : 2500, sharpness: 6, gain: 0.22 });
    audio.tone({ freq: high ? 1250 : 940, time: 0.025, wave: "square", gain: 0.035 });
  }

  /** The two notes of a cuckoo, at a pitch of its own for every player. */
  private cuckoo(seat: number, gain: number, delay = 0): void {
    const base = 620 * 2 ** (((seat * 5) % 12) / 24);
    const pan = ((this.homes.get(seat) as Home).slot.side * 0.5) as number;
    this.ctx.audio.tone({ freq: base * 1.26, to: base * 1.24, time: 0.13, wave: "sine", gain, delay, pan });
    this.ctx.audio.tone({ freq: base, to: base * 0.98, time: 0.2, wave: "sine", gain, delay: delay + 0.15, pan });
  }

  private react(event: GameEvent, state: Readonly<State>): void {
    const { audio } = this.ctx;
    const home = event.seat === undefined ? undefined : this.homes.get(event.seat);
    const seat = event.seat ?? 0;
    const some = 0.96 + Math.random() * 0.08;
    const power = event.power ?? 0.5;
    switch (event.type) {
      case "ready":
        audio.tone({ freq: 1500 * some, time: 0.03, gain: 0.05, pan: (home?.slot.side ?? 0) * 0.5 });
        break;
      case "tick":
        audio.tone({ freq: 330 * some, to: 210, time: 0.08, gain: 0.16 });
        this.dial.bump(0.2);
        break;
      case "play": {
        const bell = BELLS[state.hour - 1] as number;
        audio.noise({ time: 0.08, from: 1400 * some, to: 500, gain: 0.26 });
        audio.tone({ freq: bell, time: 0.7, wave: "sine", gain: 0.2 });
        audio.tone({ freq: bell * 2.76, time: 0.3, wave: "sine", gain: 0.05 });
        this.cuckoo(seat, 0.12, 0.05);
        home?.house.call();
        this.dial.bump(0.4);
        break;
      }
      case "knock":
        audio.noise({ time: 0.12, from: 900 * some, to: 160, gain: 0.45 });
        audio.tone({ freq: 210 * some, to: 70, time: 0.2, gain: 0.42 });
        this.cuckoo(seat, 0.2);
        this.cuckoo(seat, 0.2, 0.36);
        home?.house.call();
        this.dial.bump(1);
        this.nudge = power;
        break;
      case "knocked": {
        audio.tone({ freq: 720 * some, to: 240, time: 0.34, wave: "triangle", gain: 0.2, delay: 0.1 });
        if (!home) break;
        home.house.hit();
        const { color } = seatLook(seat);
        this.point.set(0, DIAL_Y, 1.2);
        this.feathers.burst(this.point, Math.round(8 + power * 14), 6, [color, "#fff3d8"]);
        this.point.copy(home.house.group.position).setZ(1.2);
        this.feathers.burst(this.point, 6, 3, [color, "#fff3d8"]);
        break;
      }
      case "standing":
        this.cuckoo(seat, 0.24, 0.1);
        for (const [i, freq] of [440, 415].entries())
          audio.tone({ freq, time: 0.3, wave: "sawtooth", gain: 0.06, delay: i * 0.18 });
        break;
      case "stood":
        for (const [i, freq] of [523, 659, 784, 1047].entries())
          audio.tone({ freq, time: 0.4, wave: "square", gain: 0.1, delay: i * 0.09 });
        for (let i = 0; i < 3; i++) this.cuckoo(seat, 0.18, 0.45 + i * 0.4);
        for (const x of [-3, 0, 3]) {
          this.point.set(x, DIAL_Y + 1, 1.4);
          this.feathers.burst(this.point, 14, 7, [seatLook(seat).color, "#ffd06b", "#fff3d8"]);
        }
        break;
      case "time":
        for (const freq of [262, 311]) audio.tone({ freq, time: 0.9, wave: "sine", gain: 0.2 });
        break;
      case "deal":
      case "playoff":
        for (let i = 0; i < 6; i++)
          audio.noise({ time: 0.05, from: 2200, to: 1200, gain: 0.12, delay: 0.4 + i * 0.16 });
        break;
      case "start":
        audio.tone({ freq: 440, time: 0.8, wave: "sine", gain: 0.22 });
        audio.tone({ freq: 1214, time: 0.4, wave: "sine", gain: 0.06 });
        break;
    }
  }
}

const mixed = (state: Readonly<State>, card: number) => mix(state.seed, state.deal, card);

function badgeFace(seat: number) {
  const { color, shape } = seatLook(seat);
  const [el, pen] = paper(128, 128);
  pen.fillStyle = "#1b1626";
  pen.beginPath();
  pen.arc(64, 64, 62, 0, 7);
  pen.fill();
  pen.lineWidth = 7;
  pen.strokeStyle = "#fff3d8";
  pen.stroke();
  pen.fillStyle = color;
  pen.beginPath();
  for (const [x, y] of shapePoints(shape)) pen.lineTo(64 + x * 38, 64 - y * 38);
  pen.fill();
  return texture(el);
}
