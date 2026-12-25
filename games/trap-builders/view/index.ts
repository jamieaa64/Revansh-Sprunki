import { clamp, damp, type GameEvent, seatLook, shapePoints, type View, type ViewContext } from "@gamerr/kit";
import { QUALITY, Stage } from "@gamerr/kit/stage";
import {
  DirectionalLight,
  DoubleSide,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShapeGeometry,
  Vector3,
} from "three";
import { layout, type Player, reach, roomOf, type State } from "../sim/index.ts";
import { AIM, KINDS, type Kind, mothAt, type Piece, pegsAt, shelfAt, sizeOf, sweepOf, under } from "../sim/pieces.ts";
import { RULES, WIDE } from "../sim/rules.ts";
import { texts } from "../text/index.ts";
import { box, Copies, dye, feltMaterial, feltTexture, outline, signs } from "./felt.ts";
import { Hud } from "./hud.ts";
import { RoomSet } from "./room.ts";
import { Sock, Wool } from "./sock.ts";
import { SONG } from "./song.ts";
import { THINGS, type Thing } from "./things.ts";

const FIELD = 22;
/** Middle and height of what the camera shows. */
const [MID_X, MID_Y, TALL] = [WIDE / 2, 6.5, 20];
const AWAY = TALL / 2 / Math.tan((FIELD * Math.PI) / 360);
const QUARTER = Math.PI / 2;
const BAD = "#ff2e2e";

interface Bit {
  what: "lint" | "thread";
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  spin: number;
  color: string;
}

export function createView(ctx: ViewContext): View<State> {
  return new LaundryView(ctx);
}

class LaundryView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(FIELD, 16 / 9, 5, 120);
  private readonly felt = feltTexture();
  private readonly cloth = feltMaterial(this.felt);
  private readonly flat = new MeshBasicMaterial({ vertexColors: true, side: DoubleSide });
  private readonly glass = new MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
  });
  private readonly things: Copies<Thing>;
  private readonly marks: Copies<string>;
  private readonly veils: Copies<"veil">;
  private readonly wool = new Wool();
  private readonly socks = new Map<number, Sock>();
  private readonly dim: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly hud: Hud;
  private readonly text;
  private readonly shadows: boolean;
  private readonly most: number;
  private room: RoomSet | null = null;
  private bits: Bit[] = [];
  /** When things were put down, for a small jump of joy. */
  private readonly born = new Map<number, number>();
  private readonly spot = new Vector3();
  private time = 0;
  private shake = 0;
  private zoom = 0;
  private notes = 0;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.stage = new Stage(ctx.root, ctx.quality);
    const { shadowMap } = QUALITY[ctx.quality];
    this.shadows = shadowMap > 0;
    this.most = ctx.quality === "low" ? 60 : 150;

    const sun = new DirectionalLight("#fff0d2", 2.5);
    sun.position.set(MID_X - 9, MID_Y + 17, 24);
    sun.target.position.set(MID_X, MID_Y, 0);
    sun.castShadow = this.shadows;
    if (this.shadows) {
      sun.shadow.mapSize.set(shadowMap, shadowMap);
      const c = sun.shadow.camera;
      [c.left, c.right, c.top, c.bottom, c.near, c.far] = [-20, 20, 12, -12, 4, 60];
      sun.shadow.bias = -0.0006;
      sun.shadow.normalBias = 0.03;
      sun.shadow.radius = 3;
    }
    this.scene.add(sun, sun.target, new HemisphereLight("#eaf2ff", "#8a6a78", 1.75));

    const shapes = Object.fromEntries(Object.entries(THINGS).map(([name, make]) => [name, make()]));
    this.things = new Copies<Thing>(shapes, this.cloth, 170, this.shadows);
    this.marks = new Copies<string>(markShapes(), this.flat, 260, false);
    this.veils = new Copies<"veil">({ veil: dye(new PlaneGeometry(1, 1), "#ffffff") }, this.glass, 40, false);
    for (const mesh of this.veils.meshes) mesh.renderOrder = 2;
    this.dim = new Mesh(
      new PlaneGeometry(80, 50),
      new MeshBasicMaterial({ color: "#1d1426", transparent: true, opacity: 0, depthWrite: false }),
    );
    this.dim.position.set(MID_X, MID_Y, 3.2);
    this.dim.renderOrder = 1;
    this.scene.add(...this.things.meshes, ...this.marks.meshes, ...this.veils.meshes, this.dim);
    for (const { id } of ctx.seats) {
      const sock = new Sock(id, this.wool, this.shadows);
      this.socks.set(id, sock);
      this.scene.add(sock.group, sock.marker);
      ctx.dress?.(id, sock.group, { height: 1.55, hide: [sock.costume] });
    }
    this.hud = new Hud(ctx.seats, this.text);
    ctx.root.append(this.hud.root);
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, ahead: number, events: readonly GameEvent[]): void {
    this.time += dt;
    if (!this.room) {
      this.room = new RoomSet(roomOf(state), this.cloth, this.shadows);
      this.scene.add(this.room.group);
      this.moveCamera(state, 0);
      this.stage.renderer.compile(this.scene, this.camera);
    }
    for (const event of events) this.react(state, event);
    this.moveCamera(state, dt);
    const { phase } = state;
    const building = phase === "pick" || phase === "place";
    // Before a race everything waits where it will start.
    const time = building || phase === "set" ? 0 : phase === "race" ? state.time + ahead : state.time;
    const somebodyIn = state.players.some((p) => p.status === "home");
    const closing = phase === "race" && somebodyIn && !state.duel ? 0.5 * (1 - state.clock / RULES.closing) : 0;
    this.room.update(dt, this.time, phase === "tally" ? 0.6 : clamp(closing, 0, 0.5));

    this.things.begin();
    this.marks.begin();
    this.veils.begin();
    for (const p of state.pieces) this.drawPiece(state, p, time);
    if (phase === "race" || phase === "tally")
      for (const ball of state.balls)
        this.things.put("ball", ball.x + ball.vx * ahead, ball.y + ball.vy * ahead, 0.4, -ball.x / RULES.ballRadius);
    this.drawSocks(state, dt, phase === "race" ? ahead : 0);
    this.dim.material.opacity += ((phase === "pick" ? 0.62 : 0) - this.dim.material.opacity) * damp(9, dt);
    this.dim.visible = this.dim.material.opacity > 0.01;
    this.drawOffers(state);
    if (phase === "place") for (const p of state.players) this.drawGhost(state, p);
    this.drawBits(dt);
    if (phase === "set") {
      const [dx, dy, dw] = roomOf(state).drawer;
      this.marks.put(
        "nib",
        dx + dw / 2,
        dy + 4 + Math.abs(Math.sin(this.time * 5)) * 0.5,
        1.5,
        Math.PI,
        1.5,
        1.2,
        "#ffd24a",
      );
    }
    this.things.end();
    this.marks.end();
    this.veils.end();

    const { audio } = this.ctx;
    audio.intensity = state.duel || (phase === "race" && somebodyIn) ? 1 : phase === "race" ? 0.6 : 0;
    this.hud.update(state, dt);
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    for (const sock of this.socks.values()) sock.dispose();
    this.wool.dispose();
    this.room?.dispose();
    for (const copies of [this.things, this.marks, this.veils]) copies.dispose();
    this.dim.geometry.dispose();
    this.dim.material.dispose();
    for (const material of [this.cloth, this.flat, this.glass]) material.dispose();
    this.felt.dispose();
    this.stage.dispose();
    this.hud.root.remove();
  }

  private moveCamera(state: Readonly<State>, dt: number): void {
    this.zoom += ((state.phase === "over" ? 1 : 0) - this.zoom) * damp(2.6, dt);
    this.shake = Math.max(0, this.shake - dt * 3);
    const s = this.ctx.reducedMotion ? 0 : this.shake ** 2 * 0.22;
    const [dx, dy, dw] = roomOf(state).drawer;
    const near = this.zoom * 0.52;
    const x = MID_X + (clamp(dx + dw / 2, 8, WIDE - 8) - MID_X) * this.zoom + Math.sin(this.time * 63) * s;
    const y = MID_Y + (dy + 1.6 - MID_Y) * this.zoom + Math.sin(this.time * 49) * s;
    this.camera.position.set(x, y + 1.6, AWAY * (1 - near));
    this.camera.lookAt(x, y, 0);
    this.camera.updateMatrixWorld();
  }

  /** Where a point of the room is on the stage, in pixels. */
  private onStage(x: number, y: number, z: number): [number, number] {
    this.spot.set(x, y, z).project(this.camera);
    return [(this.spot.x + 1) * 960, (1 - this.spot.y) * 540];
  }

  private drawPiece(state: Readonly<State>, p: Piece, time: number): void {
    const { things } = this;
    const age = this.time - (this.born.get(p.id) ?? -9);
    const pop = age < 0.5 ? 1 + Math.sin(age * 22) * 0.28 * (1 - age * 2) : 1;
    const [w, h] = sizeOf(p.kind, p.turn);
    let [x, y] = [p.x + w / 2, p.y + h / 2];
    const flutter = this.time * 22 + p.id;
    switch (p.kind) {
      case "dryer":
        things.put(p.turn === 0 ? "dryerRight" : "dryerLeft", x, y + Math.abs(Math.sin(flutter)) * 0.02, 0, 0, pop);
        break;
      case "shelf": {
        const [sx, sy] = shelfAt(p, time);
        const [, , sw, sh] = sweepOf(p);
        const flat = p.turn === 0;
        const long = flat ? sw - 3 : sh - 1;
        // The rail behind it shows how far it goes.
        things.put("hook", x, p.y + 0.8, -0.9, flat ? -QUARTER : 0, 1.4, long);
        things.put("wheel", x, p.y + 0.8, -0.85, sx + sy);
        things.put("wheel", flat ? x + long : x, flat ? p.y + 0.8 : p.y + 0.8 + long, -0.85, sx + sy);
        [x, y] = [sx + 1.5, sy + 0.5];
        things.put("shelf", x, y, 0, 0, pop);
        break;
      }
      case "iron": {
        const iron =
          state.phase === "race" || state.phase === "tally" ? state.irons.find((i) => i.id === p.id) : undefined;
        const down = iron?.down ?? 0;
        const jitter = iron?.phase === 1 ? Math.sin(this.time * 70) * 0.07 : 0;
        things.put("wheel", x, p.y + 1.05, 0, down);
        things.put("hook", x, p.y + 1 - down, 0, 0, 1, down + 0.05);
        things.put("iron", x + jitter, y - down, 0.1, jitter * 0.6, pop);
        y -= down;
        break;
      }
      case "moth": {
        const [, , sw, sh] = sweepOf(p);
        const [ax, ay] = [p.x + 0.5, p.y + 0.5];
        for (let i = -2; i <= 2; i++)
          things.put(
            "lint",
            ax + (sw > 1 ? (i / 2) * (sw / 2 - 0.5) : 0),
            ay + (sh > 1 ? (i / 2) * (sh / 2 - 0.5) : 0),
            -1.1,
            0,
            0.36,
          );
        [x, y] = mothAt(p, time);
        const flap = Math.sin(flutter) * 0.55;
        things.put("wing", x + 0.08, y + 0.05, 0.45, flap, pop);
        things.put("wing", x - 0.08, y + 0.05, 0.45, Math.PI - flap, pop);
        things.put("moth", x, y, 0.5, Math.sin(this.time * 5 + p.id) * 0.2, pop);
        break;
      }
      case "pegs": {
        things.put("pegs", x, y, 0, p.turn * QUARTER, pop);
        if (state.phase !== "race" && state.phase !== "tally") break;
        const [dx, dy] = AIM[p.turn] as readonly [number, number];
        for (const d of pegsAt(p, time, layout(state).ranges.get(p.id) ?? 0))
          things.put("peg", x + dx * d, y + dy * d, 0.4, p.turn * QUARTER + this.time * 9);
        break;
      }
      case "button": {
        const by = state.phase === "race" ? state.players.find((q) => q.button === p.id) : undefined;
        if (by) [x, y] = [by.body.x - by.body.face * 0.5, by.body.y + 1.05];
        things.put(
          "button",
          x,
          y + (by ? 0 : Math.sin(this.time * 3) * 0.08),
          by ? 0.95 : 0.3,
          Math.sin(this.time * 2.2) * 0.5,
          by ? 0.75 : pop,
        );
        break;
      }
      default:
        things.put(p.kind as Thing, x, y, 0, p.turn * QUARTER, pop);
    }
    // Whose trap this is, so that people know whom to thank.
    if (KINDS[p.kind].hurts) {
      const [tw, th] = p.kind === "moth" ? [0.5, 0.9] : [w, h];
      this.marks.put(`tag${p.owner}`, x + tw / 2 - 0.08, y - th / 2 + 0.14, 1.15, 0, 0.62);
    }
  }

  private drawSocks(state: Readonly<State>, dt: number, ahead: number): void {
    const { phase } = state;
    const shown = phase !== "pick" && phase !== "place";
    const [dx, dy, dw] = roomOf(state).drawer;
    const inside = state.players.filter((p) => (phase === "over" ? p.seat === state.champion : p.status === "home"));
    // Those who stand together carry their marks at different heights.
    const row = [...state.players].sort((a, b) => a.body.x - b.body.x || a.seat - b.seat);
    row.forEach((p, i) => {
      const sock = this.socks.get(p.seat);
      if (!sock) return;
      if (!shown) {
        sock.group.visible = sock.marker.visible = false;
        return;
      }
      const b = p.body;
      const at = inside.indexOf(p);
      if (at >= 0) {
        const side = inside.length === 1 ? 0 : (at / (inside.length - 1) - 0.5) * (dw - 0.7);
        const cheers = phase === "over";
        sock.update(p, dx + dw / 2 + side, dy + 0.3, dt, this.time, (at % 3) * 0.5, cheers);
        sock.group.position.z = (this.room?.drawer.position.z ?? 0) + (at % 2 ? -0.1 : 0.4);
        sock.group.scale.multiplyScalar(cheers ? 1 : 0.85);
        return;
      }
      const crowded = phase === "set" && state.players.length > 3 ? (i % 3) * 0.72 : 0;
      const lead = b.lock > 0.3 ? 0 : ahead;
      sock.update(p, b.x + b.vx * lead, b.y + (b.ground ? 0 : b.vy * lead), dt, this.time, crowded, false);
    });
  }

  private drawOffers(state: Readonly<State>): void {
    const picking = state.phase === "pick";
    const z = 5;
    for (let i = 0; i < 10; i++) {
      const offer = picking ? state.offers[i] : undefined;
      if (!offer) {
        this.hud.offer(i, undefined, 0, 0);
        continue;
      }
      const taken = offer.by >= 0;
      const wanted = state.players.some((p) => !p.holds && reach(state, p) === i);
      const size = taken ? 0.8 : wanted ? 1.06 : 1;
      this.things.put("card", offer.x, offer.y, z, 0, size, size, taken ? seatLook(offer.by).color : "#ffffff");
      const wobble = Math.sin(this.time * 3 + i) * 0.05;
      this.drawLoose(
        offer.kind,
        0,
        offer.x,
        offer.y + (taken ? 0 : 0.35),
        z + 1.1,
        sizeInCard(offer.kind) * size,
        wobble,
      );
      if (taken) this.marks.put(`tag${offer.by}`, offer.x, offer.y - 1, z + 2, 0, 1.6);
      const danger = KINDS[offer.kind].hurts;
      if (danger && !taken) this.marks.put("warn", offer.x + 1.75, offer.y + 1.2, z + 0.6, 0, 1);
      const [px, py] = this.onStage(offer.x, offer.y - 1.18, z);
      this.hud.offer(i, offer, px, py);
    }
    if (!picking) return;
    for (const p of state.players)
      if (!p.holds) {
        this.marks.put("nib", p.cx, p.cy, z + 2.5, 0, 0.8);
        this.marks.put(`tag${p.seat}`, p.cx, p.cy - 0.62, z + 2.6, 0, 1.35);
      }
  }

  /** A thing that is not in the room yet. */
  private drawLoose(kind: Kind, turn: number, x: number, y: number, z: number, size: number, tilt = 0): void {
    const { things } = this;
    if (kind === "moth") {
      const flap = Math.sin(this.time * 18) * 0.5;
      things.put("wing", x + 0.08 * size, y, z, flap, size);
      things.put("wing", x - 0.08 * size, y, z, Math.PI - flap, size);
    }
    if (kind === "dryer") things.put(turn === 0 ? "dryerRight" : "dryerLeft", x, y, z, tilt, size);
    else things.put(kind, x, y, z, tilt + (kind === "moth" || kind === "shelf" ? 0 : turn * QUARTER), size);
  }

  /** What a player is about to put down, in the colour of that player, crossed out where it cannot go. */
  private drawGhost(state: Readonly<State>, p: Readonly<Player>): void {
    if (p.done || !p.holds) return;
    const z = 1.6;
    const spot = { kind: p.holds, x: p.gx, y: p.gy, turn: p.turn };
    let [w, h] = sizeOf(p.holds, p.turn);
    let [x, y] = [p.gx + w / 2, p.gy + h / 2];
    const color = p.fits ? seatLook(p.seat).color : BAD;
    this.drawLoose(p.holds, p.turn, x, y, z, 1);
    if (p.holds === "scissors") {
      const cut = under(state.pieces, p.gx, p.gy);
      if (cut) {
        [w, h] = sizeOf(cut.kind, cut.turn);
        [x, y] = [cut.x + w / 2, cut.y + h / 2];
      }
    } else {
      const [sx, sy, sw, sh] = sweepOf(spot);
      if (sw * sh > w * h) this.veils.put("veil", sx + sw / 2, sy + sh / 2, z - 0.1, 0, sw, sh, color);
      if (p.holds === "iron") this.veils.put("veil", x, y - 1.75, z - 0.1, 0, 1.4, 2.5, color);
      if (p.holds === "pegs") {
        const [dx, dy] = AIM[p.turn] as readonly [number, number];
        this.veils.put("veil", x + dx * 2.6, y + dy * 2.6, z - 0.1, 0, dx === 0 ? 0.3 : 4, dy === 0 ? 0.3 : 4, color);
      }
    }
    const front = z + 1.1;
    const bar = (bx: number, by: number, bw: number, bh: number, angle = 0) =>
      this.marks.put("bar", bx, by, front, angle, bw, bh, color);
    const t = 0.14;
    bar(x, y + h / 2, w + t, t);
    bar(x, y - h / 2, w + t, t);
    bar(x - w / 2, y, t, h + t);
    bar(x + w / 2, y, t, h + t);
    if (!p.fits) {
      const long = Math.min(w, h) * 1.1;
      bar(x, y, long, t * 1.3, QUARTER / 2);
      bar(x, y, long, t * 1.3, -QUARTER / 2);
    }
    this.marks.put(`tag${p.seat}`, x - w / 2, y + h / 2, front + 0.1, 0, 1.25);
  }

  private burst(
    what: Bit["what"],
    x: number,
    y: number,
    count: number,
    speed: number,
    color: string,
    life = 0.6,
  ): void {
    for (let i = 0; i < count && this.bits.length < this.most; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.4 + Math.random() * 0.7);
      this.bits.push({
        what,
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v + speed * 0.3,
        age: 0,
        life: life * (0.7 + Math.random() * 0.6),
        size: 0.6 + Math.random() * 0.8,
        spin: (Math.random() - 0.5) * 14,
        color,
      });
    }
  }

  private drawBits(dt: number): void {
    for (const b of this.bits) {
      b.age += dt;
      b.vy -= (b.what === "thread" ? 13 : 3) * dt;
      b.vx *= 1 - 1.6 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      const left = 1 - b.age / b.life;
      if (left > 0)
        this.things.put(b.what, b.x, b.y, 1.3, b.spin * b.age, b.size * Math.min(1, left * 1.8), undefined, b.color);
    }
    this.bits = this.bits.filter((b) => b.age < b.life);
  }

  private react(state: Readonly<State>, e: GameEvent): void {
    const { audio } = this.ctx;
    const { hud, text } = this;
    const x = e.x ?? MID_X;
    const y = e.y ?? MID_Y;
    const pan = clamp((x - MID_X) / 18, -0.8, 0.8);
    const voice = 1 + ((e.seat ?? 0) - 3.5) * 0.06;
    const vary = 0.95 + Math.random() * 0.1;
    const color = e.seat === undefined ? "#fbf1da" : seatLook(e.seat).color;
    const nameOf = (seat: number) => this.ctx.seats.find((s) => s.id === seat)?.name ?? "";
    const tune = (notes: readonly number[], every: number, gain = 0.1, wave: OscillatorType = "square") =>
      notes.forEach((freq, i) => {
        audio.tone({ freq, wave, time: i === notes.length - 1 ? 0.5 : every * 1.1, gain, delay: i * every });
      });
    switch (e.type) {
      case "round":
        hud.say(
          text.pick,
          state.verdict === "easy" ? text.moreTraps : state.verdict === "hard" ? text.moreHelp : "",
          1.6,
        );
        break;
      case "take": {
        const note = 392 * 2 ** ((this.notes++ % 5) / 6);
        audio.tone({ freq: note, to: note * 1.5, wave: "triangle", time: 0.13, gain: 0.24, pan });
        audio.noise({ time: 0.1, from: 1500, to: 700, gain: 0.14, pan });
        break;
      }
      case "place":
        hud.say(text.place, "", 1.5);
        audio.noise({ time: 0.3, from: 500, to: 1500, gain: 0.14 });
        break;
      case "turn":
        audio.tone({ freq: 520 * voice, to: 640 * voice, wave: "triangle", time: 0.07, gain: 0.14, pan });
        break;
      case "put":
        this.born.set(state.nextId - 1, this.time);
        for (const p of state.pieces) if (!this.born.has(p.id)) this.born.set(p.id, this.time);
        audio.tone({ freq: 190 * vary, to: 110, wave: "triangle", time: 0.14, gain: 0.34, pan });
        audio.noise({ time: 0.12, from: 900, to: 350, gain: 0.24, pan });
        this.burst("lint", x, y, 9, 4, "#fbf1da", 0.5);
        break;
      case "cut":
        for (const delay of [0, 0.12])
          audio.noise({ time: 0.07, from: 5200, to: 2600, sharpness: 3, gain: 0.3, delay, pan });
        this.burst("thread", x, y, 18, 7, "#fbf1da", 0.9);
        break;
      case "refused":
      case "lost":
        audio.tone({ freq: 175, to: 140, wave: "square", time: 0.13, gain: 0.11, pan });
        break;
      case "duel":
        hud.say(text.duel, text.duelSmall, 2);
        tune([392, 392, 523], 0.16);
        break;
      case "go":
        hud.say(text.go, "", 0.8);
        tune([523, 784], 0.1, 0.13);
        break;
      case "tick":
        audio.tone({ freq: 880, wave: "square", time: 0.05, gain: 0.07 });
        break;
      case "jump":
        audio.tone({ freq: 270 * voice * vary, to: 560 * voice, wave: "triangle", time: 0.12, gain: 0.17, pan });
        this.burst("lint", x, y + 0.1, 3, 1.8, "#fbf1da", 0.35);
        break;
      case "wallJump":
        audio.tone({ freq: 350 * voice * vary, to: 700 * voice, wave: "triangle", time: 0.12, gain: 0.17, pan });
        this.burst("lint", x, y + 0.4, 4, 2.4, "#fbf1da", 0.35);
        break;
      case "land":
        audio.noise({ time: 0.07, from: 480, to: 200, gain: 0.09 + (e.power ?? 0) * 0.14, pan });
        this.socks.get(e.seat ?? -1)?.thud(e.power ?? 0.5);
        this.burst("lint", x, y + 0.1, 3, 2, "#fbf1da", 0.35);
        break;
      case "bounce":
        audio.tone({ freq: 170 * voice, to: 780 * voice, wave: "sine", time: 0.28, gain: 0.3, pan });
        this.socks.get(e.seat ?? -1)?.thud(1);
        this.burst("lint", x, y + 0.2, 6, 3.4, "#ff9db4", 0.45);
        break;
      case "button":
        tune([988, 1319], 0.07, 0.12);
        this.burst("thread", x, y, 8, 5, "#ffc94a");
        break;
      case "tremble":
        audio.noise({ time: 0.3, from: 2600, to: 3400, sharpness: 5, gain: 0.12, pan });
        break;
      case "slam":
        audio.tone({ freq: 130, to: 55, wave: "square", time: 0.16, gain: 0.2, pan });
        audio.noise({ time: 0.35, from: 3600, to: 1500, gain: 0.2, pan });
        this.burst("lint", x, y + 0.2, 10, 5, "#ffffff", 0.7);
        this.shake = Math.max(this.shake, 0.35);
        break;
      case "shoot":
        audio.noise({ time: 0.06, from: 1900, to: 900, sharpness: 3, gain: 0.12, pan });
        break;
      case "roll":
        audio.tone({ freq: 150, to: 95, wave: "triangle", time: 0.16, gain: 0.16, pan });
        break;
      case "out": {
        audio.tone({ freq: 640 * voice, to: 150, wave: "sawtooth", time: 0.3, gain: 0.12, pan });
        audio.noise({ time: 0.12, from: 1400, to: 400, gain: 0.26, pan });
        this.burst("thread", x, y + 0.6, 14, 8, color, 0.9);
        this.burst("lint", x, y + 0.6, 6, 4, "#fbf1da", 0.5);
        this.shake = Math.max(this.shake, 0.55);
        if (e.text === "pit") break;
        const owner = e.buzz?.[1];
        const [px, py] = this.onStage(x, y + 2.2, 0.5);
        if (owner !== undefined) hud.pop(px, py, text.caughtBy(nameOf(owner)), owner);
        else hud.pop(px, py, text.ownTrap, e.seat ?? 0);
        break;
      }
      case "flop":
        audio.noise({ time: 0.1, from: 700, to: 250, gain: 0.18, pan });
        this.burst("lint", x, y + 0.4, 4, 3, color, 0.4);
        break;
      case "back":
        audio.tone({ freq: 300 * voice, to: 420 * voice, wave: "triangle", time: 0.12, gain: 0.12, pan });
        break;
      case "home":
        tune((e.power ?? 0) === 1 ? [659, 784, 1047] : [659, 880], 0.08, 0.12);
        this.burst("thread", x, y + 0.8, 20, 8, color, 1);
        break;
      case "slid":
        audio.tone({ freq: 500, to: 900, wave: "sine", time: 0.25, gain: 0.2, pan });
        this.burst("lint", x, y + 0.5, 8, 4, color, 0.6);
        break;
      case "closing":
        hud.say(text.closing, "", 1.1);
        break;
      case "cheer":
        audio.tone({ freq: 560 * voice, to: 840 * voice, wave: "triangle", time: 0.1, gain: 0.1, pan });
        break;
      case "tally": {
        const home = state.players.filter((p) => p.arrived > 0);
        if (state.verdict === "easy") {
          hud.say(text.easy, text.easySmall, 3.6);
          tune([523, 494, 466, 440], 0.17, 0.09, "sawtooth");
        } else if (state.verdict === "hard") {
          hud.say(text.hard, text.hardSmall, 3.6);
          tune([392, 370, 349, 262], 0.2, 0.09, "sawtooth");
        } else {
          const first = home[0] as Player;
          if (home.length === 1) hud.say(text.scored(nameOf(first.seat)), "", 3.6, first.seat);
          else hud.say(text.scoredMany(home.length, state.players.length), "", 3.6);
          tune([523, 659, 784, 1047], 0.1);
        }
        break;
      }
      case "win": {
        const seat = e.seat ?? 0;
        hud.say(text.wins(nameOf(seat)), "", 9, seat);
        tune([523, 659, 784, 1047, 784, 1047], 0.13, 0.12);
        const [dx, dy, dw] = roomOf(state).drawer;
        for (const c of [color, "#fbf1da", "#ffc94a"]) this.burst("thread", dx + dw / 2, dy + 1.6, 26, 10, c, 1.8);
        break;
      }
    }
  }
}

/** Fits every thing onto a card of the same size. */
function sizeInCard(kind: Kind): number {
  const { w, h } = KINDS[kind];
  return Math.min(3.3 / w, 1.75 / h, 1.75);
}

/** Flat signs: the badge of every seat, a pointer, a bar for frames, and a warning. */
function markShapes() {
  const shapes: Record<string, ReturnType<typeof dye>> = {
    bar: box(1, 1, 0.04, "#ffffff"),
    nib: dye(
      new ShapeGeometry(
        outline([
          [0, 0.5],
          [-0.5, -0.5],
          [0.5, -0.5],
        ]),
      ),
      "#fbf1da",
    ),
    warn: signs([
      [
        [
          [0, 0.42],
          [-0.46, -0.36],
          [0.46, -0.36],
        ],
        "#d93a2b",
      ],
      [
        [
          [-0.06, 0.18],
          [0.06, 0.18],
          [0.04, -0.1],
          [-0.04, -0.1],
        ],
        "#fff6e2",
      ],
      [
        [
          [-0.05, -0.16],
          [0.05, -0.16],
          [0.05, -0.26],
          [-0.05, -0.26],
        ],
        "#fff6e2",
      ],
    ]),
  };
  for (let seat = 0; seat < 8; seat++) {
    const { color, ink, shape } = seatLook(seat);
    const points = shapePoints(shape);
    const ring = Array.from(
      { length: 24 },
      (_, i) => [Math.cos((i / 24) * 6.2832) * 0.5, Math.sin((i / 24) * 6.2832) * 0.5] as const,
    );
    shapes[`tag${seat}`] = signs([
      [ring, ink],
      [ring.map(([x, y]) => [x * 0.88, y * 0.88] as const), ink === "#1b1a17" ? "#4a4356" : "#fff8ec"],
      [points.map(([x, y]) => [x * 0.31, y * 0.31] as const), color],
    ]);
  }
  return shapes;
}
