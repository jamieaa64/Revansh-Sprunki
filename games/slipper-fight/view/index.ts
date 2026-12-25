import { angleTo, clamp, damp, type GameEvent, mix, seatLook, type View, type ViewContext } from "@gamerr/kit";
import { QUALITY, STAGE_HEIGHT, STAGE_WIDTH, Stage } from "@gamerr/kit/stage";
import {
  BoxGeometry,
  type BufferGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshPhongMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  RingGeometry,
  Scene,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  TetrahedronGeometry,
  Vector3,
} from "three";
import {
  goal,
  hideRounds,
  inHand,
  inTeams,
  islandOf,
  isPot,
  isSea,
  leader,
  lineShare,
  lineSize,
  type Player,
  type State,
} from "../sim/index.ts";
import { middle } from "../sim/islands.ts";
import { type JarKind, RULES, startSize, TEAM_IDS } from "../sim/rules.ts";
import type { Text } from "../text/en.ts";
import { texts } from "../text/index.ts";
import { buildGranny, type Granny } from "./granny.ts";
import { Hud, readyCall, TEAM_COLORS } from "./hud.ts";
import { iconCorners, iconSheet } from "./icons.ts";
import { Ground } from "./island.ts";
import { PAINT } from "./paint.ts";
import { Bits, Copies } from "./pool.ts";
import { SONG } from "./song.ts";
import { guises, jarShape, slipperShape } from "./things.ts";

/** From the point the camera looks at, for a whole island. */
const FROM = new Vector3(0, 52, 38);
const DASHES = 80;
const BLASTS = 4;
const FALL_TIME = 0.75;

/** How one grandma is drawn, apart from what the rules know. */
interface Pose {
  dir: number;
  walk: number;
  swing: number;
  squash: number;
  /** Seconds since she went out, and how. */
  gone: number;
  how: string;
  blow: number;
  x: number;
  y: number;
}

export function createView(ctx: ViewContext): View<State> {
  return new IslandView(ctx);
}

class IslandView implements View<State> {
  private readonly ctx: ViewContext;
  private readonly text: Text;
  private readonly stage: Stage;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(26, 16 / 9, 10, 220);
  private readonly look = new Vector3(0, 0, -2.6);
  private readonly time = { value: 0 };
  private readonly ground = new Ground(this.time);
  private readonly grannies = new Map<number, Granny>();
  private readonly twins = new Map<number, Granny>();
  private readonly poses = new Map<number, Pose>();
  private readonly slippers: Copies;
  private readonly tails: Copies;
  private readonly things: Copies[];
  private readonly flames: Copies;
  private readonly ice: Copies;
  private readonly dashes: Copies;
  private readonly blobs: Copies;
  private readonly slaps: Copies;
  private readonly bits: Bits;
  private readonly puffs: Bits;
  private readonly rings: Bits;
  private readonly jars: { group: Group; icon: Mesh; kind: string }[] = [];
  private readonly gold: Mesh;
  private readonly blasts: { mesh: Mesh; left: number }[] = [];
  private readonly sheet = iconSheet();
  private readonly hud: Hud;
  private readonly point = new Vector3();
  private readonly red = new Color("#ff4a2a");
  private readonly white = new Color("#fff6e4");
  private readonly line: { x: number; y: number; angle: number }[] = [];
  private lineAt = { x: -1, y: -1 };
  private round = -2;
  private zoom = 1;
  private shake = 0;
  private spotlight = 1;
  private lastTick = 0;
  private started = false;
  private teamed = false;

  constructor(ctx: ViewContext) {
    this.ctx = ctx;
    this.text = texts.in(ctx.lang);
    this.stage = new Stage(ctx.root, ctx.quality);
    const { shadowMap } = QUALITY[ctx.quality];
    this.stage.renderer.shadowMap.type = PCFShadowMap;
    this.scene.background = new Color("#135a74");
    const sun = new DirectionalLight("#fff0d2", 2.5);
    sun.position.set(-20, 40, 12);
    sun.castShadow = shadowMap > 0;
    sun.shadow.mapSize.set(shadowMap || 1, shadowMap || 1);
    Object.assign(sun.shadow.camera, { left: -27, right: 27, top: 21, bottom: -21, near: 5, far: 90 });
    sun.shadow.normalBias = 0.05;
    this.scene.add(sun, new HemisphereLight("#eaf6ff", "#8a7a5c", 1.75), this.ground.group);

    const rich = ctx.quality !== "low";
    const basic = (color: string, opacity = 1) =>
      new MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity === 1, side: DoubleSide });
    const painted = () => new MeshLambertMaterial({ vertexColors: true });
    this.slippers = this.pool(slipperShape(), new MeshPhongMaterial({ vertexColors: true, shininess: 30 }), 64, true);
    this.tails = this.pool(tailShape(), basic("#ffffff", 0.5), 48);
    this.things = guises().map((g) => this.pool(g, painted(), 60, true));
    this.flames = this.pool(new ConeGeometry(0.34, 1.1, 6).translate(0, 0.5, 0), basic("#ffffff"), 160);
    this.ice = this.pool(new CircleGeometry(1, 9).rotateX(-Math.PI / 2), basic("#ffffff", 0.72), 90);
    this.dashes = this.pool(new BoxGeometry(1.15, 0.1, 0.26), basic("#ffffff"), DASHES);
    this.blobs = this.pool(new CircleGeometry(1, 16).rotateX(-Math.PI / 2), basic("#1c1710", 0.3), 40);
    this.slaps = this.pool(
      new RingGeometry(1.5, RULES.slapReach, 14, 1, -1.05, 2.1).rotateX(-Math.PI / 2),
      basic("#ffffff", 0.75),
      8,
    );
    this.bits = this.shower(new TetrahedronGeometry(0.32), painted0(), rich ? 160 : 60);
    this.puffs = this.shower(new SphereGeometry(0.34, 7, 5), painted0(), rich ? 140 : 50);
    this.rings = this.shower(new RingGeometry(0.78, 1, 26).rotateX(-Math.PI / 2), basic("#ffffff", 0.7), rich ? 18 : 8);

    const jar = jarShape();
    const jarPaint = new MeshPhongMaterial({ vertexColors: true, shininess: 60 });
    const iconPaint = new MeshBasicMaterial({ map: this.sheet, transparent: true, depthTest: false });
    for (let i = 0; i < 3; i++) {
      const group = new Group();
      const body = new Mesh(jar, jarPaint);
      body.castShadow = true;
      const icon = new Mesh(new PlaneGeometry(2.1, 2.1), iconPaint);
      icon.position.y = 2.3;
      icon.renderOrder = 8;
      group.add(body, icon);
      this.jars.push({ group, icon, kind: "" });
      this.scene.add(group);
    }
    this.gold = new Mesh(
      slipperShape(),
      new MeshPhongMaterial({ color: PAINT.gold, vertexColors: true, shininess: 110, emissive: "#6a4600" }),
    );
    this.gold.castShadow = true;
    this.gold.scale.setScalar(2);
    this.scene.add(this.gold);
    const ball = new SphereGeometry(1, 18, 12);
    for (let i = 0; i < BLASTS; i++) {
      const mesh = new Mesh(ball, basic("#ffd98a", 0.8));
      this.blasts.push({ mesh, left: 0 });
      this.scene.add(mesh);
    }
    for (const { id } of ctx.seats)
      this.poses.set(id, { dir: 0, walk: 0, swing: 0, squash: 0, gone: 9, how: "", blow: 0, x: 0, y: 0 });
    this.dress(null);
    this.hud = new Hud(ctx.seats, this.text);
    ctx.root.append(this.hud.root);
    this.camera.position.copy(FROM).add(this.look);
    this.camera.lookAt(this.look);
  }

  private pool(geometry: BufferGeometry, material: Material, most: number, shadow = false): Copies {
    const copies = new Copies(geometry, material, most);
    copies.mesh.castShadow = shadow;
    this.scene.add(copies.mesh);
    return copies;
  }

  private shower(geometry: BufferGeometry, material: Material, most: number): Bits {
    const bits = new Bits(geometry, material, most);
    this.scene.add(bits.mesh);
    return bits;
  }

  /** Makes the players. In a team match, which is known only after the vote, each stands on her team's ring. */
  private dress(state: Readonly<State> | null): void {
    for (const list of [this.grannies, this.twins]) {
      for (const g of list.values()) {
        this.scene.remove(g.group, g.marker);
        free(g.group);
        free(g.marker);
      }
      list.clear();
    }
    for (const { id } of this.ctx.seats) {
      const team = state ? (TEAM_COLORS[state.players.find((p) => p.seat === id)?.team ?? 0] ?? null) : null;
      for (const list of [this.grannies, this.twins]) {
        const g = buildGranny(id, team);
        list.set(id, g);
        this.scene.add(g.group, g.marker);
        this.ctx.dress?.(id, g.body, { height: 2.6, turn: Math.PI / 2, hide: [g.whole] });
      }
    }
  }

  render(state: Readonly<State>, dt: number, ahead: number, events: readonly GameEvent[]): void {
    this.time.value += dt;
    if (!this.started) {
      this.started = true;
      this.zoom = zoomFor(state);
      this.ctx.audio.play(SONG);
      this.ctx.audio.intensity = 0.1;
    }
    if (state.round >= 0 && inTeams(state) && !this.teamed) {
      this.teamed = true;
      this.dress(state);
    }
    if (state.round !== this.round) {
      this.round = state.round;
      this.ground.show(islandOf(state));
      if (state.round >= 0) this.announce(state);
      if (state.round <= 0) this.stage.renderer.compile(this.scene, this.camera);
    }
    for (const event of events) this.react(event, state);
    this.tick(state);
    this.spotlight = state.phase === "ready" || state.phase === "shuffle" ? 1 : Math.max(0, this.spotlight - dt * 1.4);
    const smooth = state.freeze > 0 ? 0 : ahead;
    const moving = state.phase === "fight" || state.phase === "won" || state.phase === "shuffle";
    const best = inTeams(state) ? -1 : leader(state);
    for (const c of [
      this.blobs,
      this.slaps,
      this.slippers,
      this.tails,
      this.flames,
      this.ice,
      this.dashes,
      ...this.things,
    ])
      c.begin();
    for (const p of state.players) this.pour(state, p, p.seat === best, dt, moving ? smooth : 0);
    this.pourTwins(state, moving ? smooth : 0);
    this.pourSlippers(state, dt, smooth);
    this.pourThings(state, smooth);
    this.pourLine(state);
    for (const c of [
      this.blobs,
      this.slaps,
      this.slippers,
      this.tails,
      this.flames,
      this.ice,
      this.dashes,
      ...this.things,
    ])
      c.end();
    this.bits.update(dt);
    this.puffs.update(dt);
    this.rings.update(dt);
    for (const b of this.blasts) {
      b.left = Math.max(0, b.left - dt);
      b.mesh.visible = b.left > 0;
      const t = 1 - b.left / 0.28;
      b.mesh.scale.setScalar(RULES.blastRadius * (0.45 + 0.6 * Math.sqrt(t)));
      (b.mesh.material as MeshBasicMaterial).opacity = 0.85 * (1 - t);
    }
    this.moveCamera(state, dt);
    this.hud.update(state, dt);
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.ctx.audio.play(null);
    free(this.scene);
    for (const c of [
      this.blobs,
      this.slaps,
      this.slippers,
      this.tails,
      this.flames,
      this.ice,
      this.dashes,
      ...this.things,
    ])
      c.mesh.dispose();
    for (const b of [this.bits, this.puffs, this.rings]) b.mesh.dispose();
    this.sheet.dispose();
    this.ground.dispose();
    this.stage.dispose();
    this.hud.root.remove();
  }

  /** Puts one grandma where she is, in the pose for what she does. */
  private pour(state: Readonly<State>, p: Player, leads: boolean, dt: number, ahead: number): void {
    const model = this.grannies.get(p.seat);
    const pose = this.poses.get(p.seat);
    if (!model || !pose) return;
    const { group, body, arm, held, tray, crown, gold, halo, marker } = model;
    const waits = state.round < 0;
    pose.gone = p.status === "up" ? 0 : pose.gone + dt;
    pose.squash = Math.max(0, pose.squash - dt * 4);
    pose.swing = Math.max(0, pose.swing - dt * 5.5);
    const falls = p.status === "out" && pose.gone < FALL_TIME && pose.how !== "";
    const pot = p.status === "up" && isPot(p);
    group.visible = !waits && !pot && (p.status === "up" || falls);
    marker.visible = group.visible && p.status === "up";
    const x = p.x + p.vx * ahead;
    const z = -(p.y + p.vy * ahead);
    if (pot) {
      const guise = p.hidden ? p.guise : 0;
      const wiggle = Math.hypot(p.vx, p.vy) > 1 ? Math.abs(Math.sin(this.time.value * 16)) * 0.22 : 0;
      this.things[guise]?.add(x, wiggle, z, 1.05, "#ffffff", p.seat);
    }
    if (!group.visible) return;
    if (falls) {
      this.tumble(pose, group, body);
      return;
    }
    const t = this.time.value;
    const speed = Math.hypot(p.vx, p.vy);
    pose.walk += speed * dt * 1.9;
    // Only the picture turns softly. Throws go where the stick points.
    pose.dir += angleTo(pose.dir, p.dir) * damp(26, dt);
    const stride = Math.min(1, speed / 6);
    let lean = -stride * 0.13;
    let roll = Math.sin(pose.walk) * stride * 0.17;
    let y = Math.abs(Math.cos(pose.walk)) * stride * 0.17;
    let tall = 1 + Math.sin(t * 3 + p.seat) * 0.012;
    if (p.dash > 0) {
      lean = -0.62;
      tall = 1.1;
      y = 0.25;
      roll = 0;
    } else if (p.over > 0) {
      roll = Math.sin(t * 40) * 0.3;
    } else if (state.phase === "won" && !p.hidden) {
      y = Math.abs(Math.sin(t * 7 + p.seat)) * 0.9;
      pose.dir += dt * 7;
    }
    if (p.dizzy > 0) roll += Math.sin(t * 9) * 0.22;
    const h = tall + Math.sin(pose.squash * 14) * pose.squash * 0.25;
    group.position.set(x, y, z);
    group.rotation.set(0, pose.dir, 0);
    body.rotation.set(roll, 0, lean);
    body.scale.set(1 / Math.sqrt(h), h, 1 / Math.sqrt(h));
    // The hand is up with a slipper, and comes down in a slap or a throw.
    const has = inHand(state, p) > 0;
    held.visible = has;
    arm.rotation.set(0, pose.swing * 1.7 - 0.25, has ? 0.95 - pose.swing * 1.5 : -0.7 - pose.swing);
    tray.visible = p.tray;
    crown.visible = leads;
    gold.visible = state.gold?.seat === p.seat;
    gold.rotation.y = t * 2.5;
    halo.visible = p.safe > 0;
    halo.scale.setScalar(1 + Math.sin(t * 14) * 0.09);
    this.blobs.add(x, 0.03, z, this.ctx.quality === "low" ? 0.95 : 0.8, "#ffffff");
    this.mark(marker, x, y + (gold.visible ? 1 : leads ? 0.55 : 0), z);
    if (p.slap > 0 || pose.swing > 0.45) {
      if (pose.how === "slap") this.slaps.add(x, 1.1, z, 0.75 + (1 - pose.swing) * 0.45, "#fff6e4", -p.dir);
    } else pose.how = "";
    if (p.outFor > 0 && lineShare(lineSize(state), p.x, p.y) > 1 && Math.sin(t * 22) > 0) marker.visible = false;
    if (p.dash > 0 && Math.random() < dt * 60) this.puff(x, 0.4, z, 1.5, "#fff3da", 0.8);
    else if (speed > 7 && Math.random() < dt * 5) this.puff(x, 0.15, z, 1, "#e6dabd", 0.45);
  }

  private mark(marker: Group, x: number, y: number, z: number): void {
    marker.position.set(x, y + 4.7 + this.spotlight * 0.5, z - 0.5);
    marker.quaternion.copy(this.camera.quaternion);
    marker.scale.setScalar(0.85 + this.spotlight * 0.75);
  }

  /** Off she goes: over the wall after a hit, or down into the water. */
  private tumble(pose: Pose, group: Group, body: Group): void {
    const t = pose.gone / FALL_TIME;
    const wet = pose.how === "water" || pose.how === "edge";
    const far = wet ? 0.6 : 7.5;
    group.position.set(
      pose.x + Math.cos(pose.blow) * far * t,
      wet ? -t * t * (pose.how === "edge" ? 13 : 4.5) + 0.3 : Math.sin(t * Math.PI * 0.72) * 5.5,
      -(pose.y + Math.sin(pose.blow) * far * t),
    );
    group.rotation.set(0, pose.dir + t * (wet ? 3 : 9), 0);
    body.rotation.set(0, 0, wet ? -t * 1.2 : t * 11);
    const s = wet ? 1 - t * 0.35 : 1 - t ** 4;
    body.scale.setScalar(Math.max(0.01, s));
  }

  private pourTwins(state: Readonly<State>, ahead: number): void {
    for (const [seat, model] of this.twins) {
      const t = state.twins.find((o) => o.seat === seat);
      model.group.visible = model.marker.visible = t !== undefined;
      if (!t) continue;
      const x = t.x + Math.cos(t.dir) * RULES.walk * ahead;
      const z = -(t.y + Math.sin(t.dir) * RULES.walk * ahead);
      const walk = this.time.value * 18;
      const y = Math.abs(Math.cos(walk)) * 0.17;
      model.group.position.set(x, y, z);
      model.group.rotation.y = t.dir;
      model.body.rotation.set(Math.sin(walk) * 0.17, 0, -0.13);
      model.arm.rotation.set(0, -0.25, 0.95);
      model.tray.visible = model.crown.visible = model.gold.visible = model.halo.visible = false;
      this.blobs.add(x, 0.03, z, 0.8, "#ffffff");
      this.mark(model.marker, x, y, z);
    }
  }

  private pourSlippers(state: Readonly<State>, dt: number, ahead: number): void {
    const now = this.time.value;
    for (const s of state.slippers) {
      const { color } = seatLook(s.seat);
      if (s.state === "floor") {
        const hot = s.fuse > 0;
        const size = hot ? 1.45 + Math.sin(now * 50) * 0.3 : 1.5;
        const deep = isSea(islandOf(state), s.x, s.y) ? -this.ground.look.depth : 0;
        this.slippers.add(s.x, 0.2 + deep, -s.y, size, hot && Math.sin(now * 40) > 0 ? "#ff5a2a" : color, s.id * 2.1);
        continue;
      }
      const speed = s.state === "home" ? RULES.homeSpeed : RULES.throwSpeed;
      const x = s.x + s.dx * speed * ahead;
      const z = -(s.y + s.dy * speed * ahead);
      const size = s.extra ? 1.25 : 1.75;
      this.slippers.add(x, 1.15, z, size, color, now * 24 + s.id);
      this.tails.add(x, 1.1, z, size, color, -Math.atan2(s.dy, s.dx));
      this.blobs.add(x, 0.03, z, 0.5, "#ffffff");
      if (s.boom && Math.random() < dt * 30) this.puff(x, 1.2, z, 1, "#6b625a", 0.5);
      if (s.ghost && Math.random() < dt * 25) this.puff(x, 1.2, z, 0.6, "#dfe9ff", 0.6);
    }
    for (const f of state.patches) {
      if (f.kind === "ice") {
        const size = RULES.iceRadius * Math.min(1, f.left * 1.5, (RULES.iceTime - f.left) * 8 + 0.2);
        const deep = isSea(islandOf(state), f.x, f.y) ? -Math.min(0.5, this.ground.look.depth) : 0;
        this.ice.add(f.x, 0.05 + deep + (f.id % 7) * 0.004, -f.y, size, f.id % 2 ? "#d5f3ff" : "#bfe8fb", f.id);
        continue;
      }
      const size = Math.min(1, f.left * 3);
      for (let i = 0; i < 3; i++) {
        const a = i * 2.1 + f.id;
        const lick = 0.8 + Math.sin(now * 17 + i * 2 + f.id) * 0.35;
        this.flames.add(
          f.x + Math.cos(a) * 0.38,
          0,
          -f.y + Math.sin(a) * 0.38,
          size * 1.15,
          i === 0 ? "#ffd34a" : i === 1 ? "#ff8a2a" : "#f2542a",
          a,
          size * lick * 1.35,
        );
      }
    }
  }

  private pourThings(state: Readonly<State>, ahead: number): void {
    const island = islandOf(state);
    const now = this.time.value;
    for (let i = 0; i < island.tiles.length; i++) {
      if (island.tiles[i] !== "o") continue;
      const m = middle(i);
      const kind = island.theme === "yard" || island.theme === "cliff" ? 0 : island.theme === "harbour" ? 1 : 2;
      const other = mix(i, 5) < 0.3 ? (kind + 1) % 3 : kind;
      this.things[other]?.add(m.x, 0, -m.y, 1.12, "#ffffff", Math.floor(mix(i, 3) * 4) * 1.571);
    }
    for (const o of state.props) {
      const hop = Math.hypot(o.vx, o.vy) > 1 ? Math.abs(Math.sin(now * 16 + o.id)) * 0.22 : 0;
      this.things[o.guise]?.add(o.x + o.vx * ahead, hop, -(o.y + o.vy * ahead), 1.05, "#ffffff", o.id);
    }
    this.jars.forEach((slot, i) => {
      const jar = state.jars[i];
      slot.group.visible = jar !== undefined;
      if (!jar) return;
      if (slot.kind !== jar.kind) {
        slot.kind = jar.kind;
        const [l, r, b, t] = iconCorners(jar.kind);
        const uv = slot.icon.geometry.getAttribute("uv");
        for (const [k, u, v] of [
          [0, l, t],
          [1, r, t],
          [2, l, b],
          [3, r, b],
        ] as const)
          uv.setXY(k, u, v);
        uv.needsUpdate = true;
      }
      slot.group.position.set(jar.x, Math.abs(Math.sin(now * 3 + jar.id)) * 0.18, -jar.y);
      slot.group.scale.setScalar(1.15);
      slot.icon.quaternion.copy(this.camera.quaternion);
    });
    const { gold } = state;
    this.gold.visible = gold !== null && gold.seat < 0;
    if (gold) this.gold.position.set(gold.x, 1 + Math.sin(now * 3) * 0.2, -gold.y);
    this.gold.rotation.y = now * 1.6;
  }

  /** The dotted line. It turns red when it moves. */
  private pourLine(state: Readonly<State>): void {
    if (state.round < 0 || (state.mode === "hide" && !state.finalists) || state.line <= -0.98) return;
    const size = lineSize(state);
    const moves = state.line < 1 && state.phase === "fight";
    const pulse = moves && Math.sin(this.time.value * 10) > 0 ? 1.25 : 1;
    const color = moves ? this.red : this.white;
    if (size.x !== this.lineAt.x || size.y !== this.lineAt.y) this.layLine(size.x, size.y);
    for (const d of this.line) this.dashes.add(d.x, 0.09, -d.y, pulse, color, -d.angle, 1);
  }

  /** Places the dashes with the same distance between all of them. */
  private layLine(x: number, y: number): void {
    this.lineAt = { x, y };
    this.line.length = 0;
    const steps = 360;
    const around = Array.from({ length: steps + 1 }, (_, i) => {
      const a = (i / steps) * Math.PI * 2;
      const [px, py] = [Math.cos(a) * x, Math.sin(a) * y];
      const k = 1 / Math.max(0.001, lineShare({ x, y }, px, py));
      return { x: px * k, y: py * k };
    });
    const gap = (i: number) => {
      const [a, b] = [around[i], around[i + 1]];
      return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
    };
    let whole = 0;
    for (let i = 0; i < steps; i++) whole += gap(i);
    const count = Math.min(DASHES, Math.max(3, Math.round(whole / 1.75)));
    let walked = 0;
    for (let i = 0; i < steps && this.line.length < count; i++) {
      const [a, b] = [around[i], around[i + 1]];
      const long = gap(i);
      const at = (this.line.length * whole) / count;
      if (a && b && walked + long > at) {
        const t = (at - walked) / long;
        this.line.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, angle: Math.atan2(b.y - a.y, b.x - a.x) });
      }
      walked += long;
    }
  }

  private puff(x: number, y: number, z: number, speed: number, color: string, size: number): void {
    const a = Math.random() * Math.PI * 2;
    const s = speed * (0.4 + Math.random());
    this.puffs.add(x, y, z, Math.cos(a) * s, 0.8 + Math.random(), Math.sin(a) * s, color, size, 0.45, 0);
  }

  private burst(x: number, y: number, z: number, count: number, speed: number, colors: readonly string[]): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random());
      this.bits.add(
        x,
        y,
        z,
        Math.cos(a) * s,
        3 + Math.random() * speed,
        Math.sin(a) * s,
        colors[i % colors.length] as string,
        0.6 + Math.random() * 0.8,
        0.5 + Math.random() * 0.5,
        20,
      );
    }
  }

  private announce(state: Readonly<State>): void {
    const { text } = this;
    this.ctx.audio.intensity = 0.1;
    for (const pose of this.poses.values()) Object.assign(pose, { gone: 9, how: "", swing: 0 });
    if (state.finalists) {
      this.hud.say(text.decider, readyCall, text.deciderMore);
      this.ctx.audio.intensity = 1;
      return;
    }
    const n = state.mode === "hide" ? hideRounds(state.players.length, state.quick) : goal(state);
    const first = state.round === 0;
    this.hud.say(
      first ? text.modes[state.mode] : text.islands[islandOf(state).id],
      readyCall,
      first ? text.rules[state.mode](n) : "",
    );
  }

  /** Beeps in the last five seconds of a timed round, and raises the music when few are left. */
  private tick(state: Readonly<State>): void {
    if (state.phase === "fight" && !state.finalists) {
      const up = state.players.filter((p) => p.status === "up").length;
      const close = state.mode === "gold" ? state.players.some((p) => p.score > goal(state) * 0.75) : up <= 2;
      this.ctx.audio.intensity = close ? 1 : 0.5;
    }
    const left = state.phase === "fight" && state.clock > 0 ? Math.ceil(state.clock) : 0;
    if (left === this.lastTick) return;
    this.lastTick = left;
    if (left > 0 && left <= 5)
      this.ctx.audio.tone({ freq: 720 + (5 - left) * 60, wave: "square", time: 0.09, gain: 0.1 });
  }

  private react(event: GameEvent, state: Readonly<State>): void {
    const { audio } = this.ctx;
    const { text } = this;
    const x = event.x ?? 0;
    const z = -(event.y ?? 0);
    const pan = clamp(x / 28, -0.7, 0.7);
    const loose = 0.93 + Math.random() * 0.14;
    // A round can end without a winner, whose seat is then -1.
    const seat = Math.max(0, event.seat ?? 0);
    const voice = 1 + seat * 0.05;
    const pose = this.poses.get(seat);
    const { color } = seatLook(seat);
    switch (event.type) {
      case "vote":
        audio.tone({ freq: 520 * voice, to: 780 * voice, time: 0.1, gain: 0.16 });
        break;
      case "go":
        this.hud.say(state.mode === "hide" && !state.finalists ? text.hunt : text.go, 0.6);
        for (const [i, freq] of [587, 880].entries())
          audio.tone({ freq, wave: "square", time: 0.16, gain: 0.08, delay: i * 0.08 });
        break;
      case "shuffle":
        this.hud.say(text.shuffle, 1.4);
        audio.tone({ freq: 440, to: 660, time: 0.3, gain: 0.16 });
        break;
      case "throw":
        if (pose) Object.assign(pose, { swing: 1, squash: 0.35, dir: event.z ?? pose.dir, how: "" });
        audio.noise({ time: 0.13, from: 900 * voice, to: 2600, sharpness: 1.6, gain: 0.17, pan });
        audio.tone({ freq: 300 * voice * loose, to: 520 * voice, time: 0.09, wave: "sine", gain: 0.12, pan });
        break;
      case "slap":
        if (pose) Object.assign(pose, { swing: 1, how: "slap" });
        audio.noise({ time: 0.08, from: 2400 * loose, to: 700, sharpness: 0.8, gain: 0.24, pan });
        break;
      case "call":
        audio.tone({ freq: 620 * voice, to: 930 * voice, time: 0.11, wave: "sine", gain: 0.14, pan });
        this.rings.add(x, 0.15, z, 0, 0, 0, color, 1.6, 0.35, 0);
        break;
      case "catch":
        if (pose) pose.squash = Math.max(pose.squash, 0.25);
        audio.tone({ freq: 240 * loose, to: 170, time: 0.06, gain: 0.15, pan });
        break;
      case "drop":
        this.puff(x, 0.3, z, 1.4, "#fff3da", 0.6);
        this.puff(x, 0.3, z, 1.4, "#fff3da", 0.6);
        audio.noise({ time: 0.07, from: 1300 * loose, to: 500, sharpness: 1.4, gain: 0.2, pan });
        audio.tone({ freq: 190 * loose, to: 110, time: 0.08, gain: 0.17, pan });
        break;
      case "clash":
        this.burst(x, 1.2, z, 8, 5, ["#fff3da", PAINT.gold]);
        audio.tone({ freq: 1250 * loose, to: 800, time: 0.09, wave: "square", gain: 0.07, pan });
        audio.noise({ time: 0.06, from: 3000, to: 1500, sharpness: 3, gain: 0.2, pan });
        break;
      case "dash":
        for (let i = 0; i < 4; i++) this.puff(x, 0.3, z, 2.2, "#fff3da", 0.75);
        audio.noise({ time: 0.16, from: 500, to: 1700 * loose, sharpness: 0.9, gain: 0.13, pan });
        break;
      case "push":
        this.burst(x, 1, z, 5, 4, ["#fff3da"]);
        audio.tone({ freq: 210 * loose, to: 90, time: 0.14, gain: 0.26, pan });
        break;
      case "leave":
      case "jump":
        for (let i = 0; i < 8; i++) this.puff(x, 1 + i * 0.2, z, 2, color, 0.9);
        if (event.type === "jump") {
          this.rings.add(x, 0.15, z, 0, 0, 0, color, RULES.callReach * 1.3, 0.3, 0);
          audio.tone({ freq: 380 * voice, to: 1150, time: 0.14, wave: "sine", gain: 0.18, pan });
        }
        break;
      case "reveal":
      case "back":
        for (let i = 0; i < 9; i++) this.puff(x, 0.6 + i * 0.2, z, 2.4, "#fff3da", 1);
        audio.tone({ freq: 330 * voice, to: 700 * voice, time: 0.16, wave: "sine", gain: 0.14, pan });
        break;
      case "smash":
        this.burst(x, 0.8, z, 16, 6, event.z === 0 ? [PAINT.clay, PAINT.leaf, PAINT.blossom] : [PAINT.wood, "#b4956c"]);
        audio.noise({ time: 0.2, from: 2600 * loose, to: 500, sharpness: 1.2, gain: 0.3, pan });
        audio.tone({ freq: 700 * loose, to: 300, time: 0.1, wave: "square", gain: 0.05, pan });
        break;
      case "pop":
        for (let i = 0; i < 12; i++) this.puff(x, 0.4 + i * 0.18, z, 2, i % 2 ? color : "#ffffff", 0.9);
        audio.tone({ freq: 520, to: 1400, time: 0.12, wave: "sine", gain: 0.18, pan });
        break;
      case "blast": {
        const b = this.blasts.find((o) => o.left === 0) ?? (this.blasts[0] as (typeof this.blasts)[0]);
        b.left = 0.28;
        b.mesh.position.set(x, 0.6, z);
        this.rings.add(x, 0.2, z, 0, 0, 0, "#ffe2a0", RULES.blastRadius * 1.25, 0.35, 0);
        this.burst(x, 0.8, z, 14, 9, ["#ff8a2a", "#ffd34a", "#6b625a"]);
        for (let i = 0; i < 8; i++) this.puff(x, 0.6, z, 5, "#8a8078", 1.5);
        this.shake = Math.max(this.shake, 0.35);
        audio.noise({ time: 0.4, from: 900, to: 130, sharpness: 0.5, gain: 0.42, pan });
        audio.tone({ freq: 170, to: 45, time: 0.32, gain: 0.34, pan });
        break;
      }
      case "tray":
        if (pose) pose.squash = 1;
        this.burst(x, 1.4, z, 10, 6, [PAINT.grey, "#ffffff"]);
        for (const f of [523, 789, 1318]) audio.tone({ freq: f * loose, time: 0.4, wave: "square", gain: 0.05, pan });
        audio.noise({ time: 0.1, from: 4000, to: 2000, sharpness: 2, gain: 0.2, pan });
        break;
      case "jar":
        this.puff(x, 0.5, z, 1.6, "#fff3da", 0.9);
        audio.tone({ freq: 880, to: 1180, time: 0.1, wave: "sine", gain: 0.09, pan });
        break;
      case "open": {
        const kind = event.text as JarKind;
        this.popAt(text.powers[kind], seat, x, z);
        this.burst(x, 1, z, 10, 5, [color, "#fff3da"]);
        for (const [i, f] of [659, 880, 1109].entries())
          audio.tone({ freq: f * loose, time: 0.12, gain: 0.13, delay: i * 0.05, pan });
        if (kind === "glasses") audio.tone({ freq: 700, to: 250, time: 0.5, wave: "sawtooth", gain: 0.06 });
        break;
      }
      case "line":
        for (const i of [0, 1]) audio.tone({ freq: 392, wave: "square", time: 0.14, gain: 0.07, delay: i * 0.2 });
        break;
      case "gold":
        this.burst(x, 2, z, 14, 6, [PAINT.gold, "#fff3da"]);
        for (const [i, f] of [784, 988, 1175].entries())
          audio.tone({ freq: f, wave: "square", time: 0.12, gain: 0.07, delay: i * 0.06, pan });
        break;
      case "goldDrop":
        audio.tone({ freq: 900, to: 300, time: 0.25, wave: "square", gain: 0.07, pan });
        break;
      case "second":
        audio.tone({ freq: 1320 * loose, time: 0.05, wave: "sine", gain: 0.07, pan });
        break;
      case "out":
        this.knocked(event, x, z, pan, loose, voice);
        break;
      case "points":
        if (event.text) this.popAt(event.text, seat, x, z);
        break;
      case "won":
        this.cheer(event, state, x, z);
        break;
    }
  }

  private knocked(event: GameEvent, x: number, z: number, pan: number, loose: number, voice: number): void {
    const { audio } = this.ctx;
    const seat = event.seat ?? 0;
    const { color } = seatLook(seat);
    const pose = this.poses.get(seat);
    const how = event.text ?? "";
    if (pose) Object.assign(pose, { gone: 0, how, blow: event.z ?? 0, x, y: -z });
    if (event.power === 0.5) for (let i = 0; i < 9; i++) this.puff(x, 0.5 + i * 0.2, z, 2.6, "#fff3da", 1);
    if (how === "water") {
      this.rings.add(x, -0.9, z, 0, 0, 0, "#dff7ee", 3, 0.7, 0);
      this.burst(x, -0.4, z, 22, 8, ["#c9efe8", "#8fd0c4", "#ffffff"]);
      audio.noise({ time: 0.5, from: 1900 * loose, to: 420, sharpness: 0.6, gain: 0.34, pan });
      audio.tone({ freq: 160, to: 560 * loose, time: 0.17, wave: "sine", gain: 0.16, delay: 0.08, pan });
      return;
    }
    if (how === "edge") {
      audio.tone({ freq: 900 * voice, to: 160, time: 0.7, wave: "sine", gain: 0.17, pan });
      return;
    }
    this.burst(x, 1.4, z, 16, 8, [color, "#fff3da", color]);
    this.rings.add(x, 0.2, z, 0, 0, 0, "#ffffff", 2.6, 0.3, 0);
    this.shake = Math.max(this.shake, 0.22);
    // The smack, and a word about it.
    audio.noise({ time: 0.09, from: 3200 * loose, to: 600, sharpness: 0.7, gain: 0.42, pan });
    audio.tone({ freq: 260 * loose, to: 80, time: 0.16, gain: 0.32, pan });
    audio.tone({
      freq: 640 * voice * loose,
      to: 980 * voice,
      time: 0.1,
      wave: "sawtooth",
      gain: 0.05,
      delay: 0.05,
      pan,
    });
    audio.tone({ freq: 980 * voice, to: 420 * voice, time: 0.22, wave: "sawtooth", gain: 0.05, delay: 0.15, pan });
  }

  private cheer(event: GameEvent, state: Readonly<State>, x: number, z: number): void {
    const { audio } = this.ctx;
    const { text } = this;
    const time = RULES.wonTime - 0.15;
    const name = (seat: number) => this.ctx.seats.find((s) => s.id === seat)?.name ?? "";
    switch (event.text) {
      case "nobody":
        this.hud.say(text.nobody, time);
        audio.tone({ freq: 330, to: 165, time: 0.5, wave: "sawtooth", gain: 0.08 });
        return;
      case "moves":
        this.hud.say(text.goldNext, time);
        return;
      case "found":
        this.hud.say(text.allFound, time);
        break;
      case "hidden":
        this.hud.say(text.someHidden, time);
        break;
      case "won":
        this.hud.say(name(event.seat ?? 0), time, text.enough);
        break;
      default:
        if (inTeams(state)) this.hud.say(text.teams[TEAM_IDS[event.power as 0 | 1]], time, text.teamTakes);
        else this.hud.say(name(event.seat ?? 0), time, text.takes);
    }
    audio.intensity = 0;
    for (const [i, freq] of [587, 740, 880].entries()) {
      audio.tone({ freq, wave: "sawtooth", time: 0.3, gain: 0.06, delay: 0.1 + i * 0.08 });
      audio.tone({ freq: freq / 2, time: 0.3, gain: 0.13, delay: 0.1 + i * 0.08 });
    }
    if (event.text === "found" || event.text === "hidden") return;
    const { color } = seatLook(event.seat ?? 0);
    this.burst(x, 2.5, z, 34, 11, [inTeams(state) ? PAINT.gold : color, PAINT.gold, "#fff3da"]);
  }

  private popAt(text: string, seat: number, x: number, z: number): void {
    this.point.set(x, 4, z).project(this.camera);
    this.hud.pop(
      text,
      seat,
      clamp((this.point.x * 0.5 + 0.5) * STAGE_WIDTH, 250, STAGE_WIDTH - 250),
      clamp((0.5 - this.point.y * 0.5) * STAGE_HEIGHT, 270, STAGE_HEIGHT - 80),
    );
  }

  private moveCamera(state: Readonly<State>, dt: number): void {
    this.zoom += (zoomFor(state) - this.zoom) * damp(3, dt);
    this.shake = Math.max(0, this.shake - dt * 1.6);
    const s = this.ctx.reducedMotion ? 0 : this.shake;
    const t = this.time.value;
    this.camera.position.copy(FROM).multiplyScalar(this.zoom).add(this.look);
    this.camera.position.x += Math.sin(t * 73) * s;
    this.camera.position.y += Math.cos(t * 81) * s;
    this.camera.lookAt(this.look);
  }
}

/** Nearer for a small group. Hide and seek uses the whole island. */
const zoomFor = (state: Readonly<State>): number =>
  state.mode === "hide" && !state.finalists ? 1 : 0.2 + 0.8 * startSize(state.players.length);

const painted0 = () => new MeshLambertMaterial({ side: DoubleSide });

/** A streak behind a slipper that flies along +x. */
function tailShape(): BufferGeometry {
  const s = new Shape();
  s.moveTo(0.2, 0.32);
  s.lineTo(-2.3, 0);
  s.lineTo(0.2, -0.32);
  return new ShapeGeometry(s).rotateX(-Math.PI / 2);
}

function free(root: { traverse(f: (o: unknown) => void): void }): void {
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    (o.geometry as BufferGeometry).dispose();
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
  });
}
