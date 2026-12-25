import { damp, type GameEvent, type View, type ViewContext } from "@gamerr/kit";
import { QUALITY, Stage } from "@gamerr/kit/stage";
import {
  Color,
  DirectionalLight,
  HemisphereLight,
  PCFShadowMap,
  PerspectiveCamera,
  PointLight,
  Scene,
  Vector3,
} from "three";
import { hasAnswered, playerAt, type State } from "../sim/index.ts";
import { texts } from "../text/index.ts";
import { MARK_AT, NAME_AT } from "../timing.ts";
import { Club } from "./club.ts";
import { Head, type Mood, Workshop } from "./head.ts";
import { Hud } from "./hud.ts";
import { SONG } from "./song.ts";

/** Top of the counter, and where that is on the screen. */
const COUNTER = -3.4;
const COUNTER_PX = 884;
const NOTES = [262, 294, 330, 392, 440, 523, 587, 659];

export const createView = (ctx: ViewContext): View<State> => new ClubView(ctx);

class ClubView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(22, 16 / 9, 5, 60);
  private readonly club: Club;
  private readonly shop = new Workshop();
  private readonly heads = new Map<number, Head>();
  private readonly lamp = new PointLight("#ffd48a", 0, 9, 1.4);
  private readonly hud: Hud;
  private readonly point = new Vector3();
  private readonly spacing: number;
  private size = 1;
  private glance = 0;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.stage = new Stage(ctx.root, ctx.quality);
    const { renderer } = this.stage;
    const { shadowMap } = QUALITY[ctx.quality];
    renderer.shadowMap.type = PCFShadowMap;
    this.club = new Club(renderer);
    this.scene.background = new Color("#16090f");
    this.scene.environment = this.club.environment;
    this.scene.environmentIntensity = 0.75;
    const key = new DirectionalLight("#fff4e2", 2.5);
    key.position.set(-5, 9, 11);
    key.castShadow = shadowMap > 0;
    key.shadow.mapSize.set(shadowMap || 1, shadowMap || 1);
    Object.assign(key.shadow.camera, { left: -11, right: 11, top: 6, bottom: -6, near: 2, far: 30 });
    key.shadow.normalBias = 0.04;
    this.scene.add(this.club.group, key, new HemisphereLight("#fff0e6", "#5b2a30", 0.9), this.lamp);
    this.camera.position.set(0, 1.4, 27.8);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();

    this.hud = new Hud(ctx.seats, texts.in(ctx.lang), ctx.lang);
    this.spacing = Math.min(3.6, 17.4 / ctx.seats.length);
    ctx.seats.forEach(({ id }, i) => {
      const head = new Head(id, this.shop, shadowMap > 0);
      head.group.position.x = (i - (ctx.seats.length - 1) / 2) * this.spacing;
      head.group.rotation.y = -head.group.position.x / this.camera.position.z;
      this.heads.set(id, head);
      this.scene.add(head.group);
      ctx.dress?.(id, head.group, { height: 2.1, y: -0.34, hide: [head.tilt] });
    });
    ctx.root.append(this.hud.root);
    renderer.compile(this.scene, this.camera);
    ctx.audio.intensity = 0;
    ctx.audio.play(SONG);
  }

  render(state: Readonly<State>, dt: number, _ahead: number, events: readonly GameEvent[]): void {
    for (const event of events) this.hear(event, state);
    if (this.hud.update(state)) this.ctx.audio.tone({ freq: 880, time: 0.07, wave: "square", gain: 0.1 });

    const writers = state.cards[state.order[state.turn] as number]?.authors ?? [];
    const named = state.phase === "lie" && state.paid;
    const star = named ? writers[0] : state.phase === "duelEnd" ? (state.duel.winner ?? undefined) : undefined;
    const starX = star === undefined ? null : (this.heads.get(star)?.group.position.x ?? null);
    this.club.spot = starX;
    this.club.excitement = named || state.phase === "point" || state.phase.startsWith("duel") ? 1 : 0;
    this.club.update(dt, this.ctx.reducedMotion);
    this.lamp.intensity += ((starX === null ? 0 : 60) - this.lamp.intensity) * damp(8, dt);
    if (starX !== null) this.lamp.position.set(starX, 2.4, 4);

    // As large as the text above leaves room for. With the tallest hat a head is 3.75 units high.
    const room = Math.min(1.2, this.spacing / 2.1, (COUNTER_PX - this.hud.bottom - 14) / 375);
    this.size += (room - this.size) * damp(7, dt);
    this.glance -= dt;
    const newGlance = this.glance <= 0;
    if (newGlance) this.glance = 0.5 + Math.random() * 0.9;

    for (const p of state.players) {
      const head = this.heads.get(p.seat);
      if (!head) continue;
      head.mood = moodOf(state, p.seat, named);
      const answered = hasAnswered(state, p);
      head.card.visible = answered;
      head.card.position.set(0, -0.78, 1.3);
      if (starX !== null && star !== p.seat) {
        head.lookX = Math.max(-1, Math.min(1, (starX - head.group.position.x) / 3));
        head.lookY = 0.1;
      } else if (head.mood === "busy") {
        head.lookX = 0;
        head.lookY = -1;
      } else if (star === p.seat) {
        head.lookX = head.lookY = 0;
      } else if (newGlance && Math.random() < 0.5) {
        // Glances are pure chance. They must never say anything about who wrote the lie.
        head.lookX = Math.random() * 2 - 1;
        head.lookY = Math.random() * 0.8 - 0.2;
      }
      head.update(dt, this.ctx.reducedMotion);
      head.group.scale.setScalar(this.size);
      head.group.position.y += COUNTER + 0.75 * this.size;
      this.point.set(head.group.position.x, COUNTER, 0).project(this.camera);
      this.hud.place(p.seat, (0.5 + this.point.x / 2) * 1920);
    }
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    for (const head of this.heads.values()) head.dispose();
    this.shop.dispose();
    this.club.dispose();
    this.stage.dispose();
    this.hud.root.remove();
  }

  private pay(state: Readonly<State>): void {
    state.players.forEach((p, i) => {
      if (p.gained === 0) return;
      (this.heads.get(p.seat) as Head).hop = 0.9;
      const freq = (NOTES[p.seat] as number) * 2;
      this.ctx.audio.tone({ freq, to: freq * 1.5, time: 0.16, gain: 0.13, delay: i * 0.06 });
    });
  }

  private hear(event: GameEvent, state: Readonly<State>): void {
    const { audio } = this.ctx;
    const note = NOTES[event.seat ?? 0] as number;
    const x = event.seat === undefined ? 0 : (this.heads.get(event.seat)?.group.position.x ?? 0) / 10;
    switch (event.type) {
      case "intro":
      case "write":
      case "vote":
      case "point":
      case "duel":
      case "scores":
        audio.intensity = event.type === "vote" ? 0.5 : event.type === "point" || event.type === "duel" ? 1 : 0;
        audio.noise({ time: 0.25, from: 500, to: 2200, gain: 0.12 });
        audio.tone({ freq: event.type === "write" ? 330 : 247, to: 494, time: 0.2, gain: 0.14 });
        break;
      case "answered": {
        // A wooden knock, each player with their own pitch. The same for writing, voting and pointing.
        const pitch = note * (0.98 + Math.random() * 0.04);
        audio.tone({ freq: pitch, to: pitch * 0.7, time: 0.09, gain: 0.26, pan: x });
        audio.noise({ time: 0.05, from: 1500, gain: 0.16, pan: x });
        (this.heads.get(event.seat as number) as Head).hop = 0.45;
        break;
      }
      case "lie":
      case "truth": {
        audio.intensity = 0;
        const until = event.type === "truth" ? MARK_AT : NAME_AT;
        for (let t = 0; t < until - 0.1; t += 0.085)
          audio.noise({ time: 0.07, from: 260 + t * 160, gain: 0.05 + t * 0.07, delay: t });
        break;
      }
      case "named":
        audio.noise({ time: 0.7, from: 5000, to: 1800, gain: 0.2 });
        for (const freq of [196, 294, 370, 466]) audio.tone({ freq, time: 0.6, wave: "sawtooth", gain: 0.06 });
        this.pay(state);
        for (const seat of event.buzz ?? []) (this.heads.get(seat) as Head).hop = 1.6;
        break;
      case "marked":
        for (const [i, freq] of [392, 494, 587, 784].entries())
          audio.tone({ freq, time: 0.5, gain: 0.16, delay: i * 0.05 });
        this.pay(state);
        break;
      case "out":
        audio.tone({ freq: 160, to: 90, time: 0.3, wave: "square", gain: 0.12, pan: x });
        break;
      case "duelEnd":
        audio.intensity = 0;
        if (event.seat === undefined || !playerAt(state, event.seat)) break;
        (this.heads.get(event.seat) as Head).hop = 2;
        for (const [i, freq] of [523, 659, 784, 1047].entries())
          audio.tone({ freq, time: 0.4, wave: "square", gain: 0.12, delay: i * 0.09 });
        break;
    }
  }
}

function moodOf(state: Readonly<State>, seat: number, named: boolean): Mood {
  const p = playerAt(state, seat);
  if (!p) return "straight";
  switch (state.phase) {
    case "write":
      return p.lie === null ? "busy" : "sly";
    case "vote":
    case "point":
      return hasAnswered(state, p) ? "straight" : "sly";
    case "lie": {
      const card = state.order[state.turn] as number;
      if (p.vote === card) return "shock";
      return named && state.cards[card]?.authors.includes(seat) ? "grin" : "straight";
    }
    case "truth":
      if (!state.paid) return "straight";
      return p.gained > 0 ? "grin" : "sad";
    case "scores":
      return p.earned > 0 ? "grin" : "sad";
    case "duel":
      if (!state.duel.tied.includes(seat)) return "sly";
      return state.duel.out.includes(seat) ? "sad" : "straight";
    case "duelEnd":
      return state.duel.winner === seat ? "grin" : "sad";
    default:
      return "straight";
  }
}
