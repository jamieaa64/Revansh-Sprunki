import { angleTo, damp, seatLook } from "@gamerr/kit";
import {
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  RingGeometry,
  SphereGeometry,
  TorusGeometry,
} from "three";
import type { Goat, Item, Player } from "../sim/index.ts";
import type { ItemKind } from "../sim/mine.ts";
import type { Badger, Mole, Moth } from "../sim/monsters.ts";
import { RULES } from "../sim/rules.ts";
import { MID_X, MID_Z } from "./cave.ts";
import type { Glow } from "./glow.ts";
import { merge, seatShape, tint } from "./shapes.ts";

const ball = (r: number, detail = 12) => new SphereGeometry(r, detail, Math.max(6, Math.round(detail * 0.7)));
/** Makes the materials. The lobby has its own light. */
type Lamp = Pick<Glow, "lit">;
/** Unlit, so it shows in the dark. */
const shine = (color: string) => new MeshBasicMaterial({ color });

/** Everything faces +x and turns with `face`. */
abstract class Figure {
  readonly group = new Group();
  protected turn = 0;

  protected stand(p: { x: number; y: number; face: number }, vx: number, vy: number, dt: number, ahead: number): void {
    this.group.position.set(p.x - MID_X + vx * ahead, 0, p.y - MID_Z + vy * ahead);
    this.turn += angleTo(this.turn, p.face) * damp(18, dt);
    this.group.rotation.y = -this.turn;
  }
}

const NOTHING = new Matrix4().makeScale(0, 0, 0);

/** One shape at many places, drawn in one call. It follows the empty objects that it is given. */
class Copies {
  readonly mesh: InstancedMesh;
  private readonly places: Object3D[] = [];

  constructor(shape: BufferGeometry, material: Material, most: number) {
    this.mesh = new InstancedMesh(shape, material, most);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
  }

  add(...places: Object3D[]): void {
    this.places.push(...places);
    this.mesh.count = this.places.length;
  }

  update(): void {
    this.places.forEach((place, n) => {
      place.updateWorldMatrix(true, false);
      this.mesh.setMatrixAt(n, place.visible ? place.matrixWorld : NOTHING);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** The boots and candle flames of the whole crew. */
export class CrewParts {
  readonly group = new Group();
  private readonly boots: Copies;
  private readonly flames: Copies;

  constructor(glow: Glow, crew: readonly Rescuer[]) {
    const boot = merge([
      tint(new BoxGeometry(0.13, 0.17, 0.13), "#3a2f3f", 0, 0.02, 0),
      tint(new BoxGeometry(0.23, 0.09, 0.15), "#2a2230", 0.05, -0.06, 0),
    ]);
    this.boots = new Copies(boot, glow.lit(0.3), crew.length * 2);
    this.flames = new Copies(new ConeGeometry(0.055, 0.17, 7), shine("#ffe08a"), crew.length);
    for (const one of crew) {
      this.boots.add(...one.legs);
      this.flames.add(one.flame);
    }
    this.group.add(this.boots.mesh, this.flames.mesh);
  }

  /** After every rescuer has moved. */
  update(): void {
    this.boots.update();
    this.flames.update();
  }
}

/** A small rescuer in a big coat, with a candle on a woolly hat. */
export class Rescuer extends Figure {
  readonly marker = new Group();
  readonly hand = new Group();
  /** Where `CrewParts` draws the boots and the flame. */
  readonly legs: Object3D[];
  readonly flame = new Object3D();
  readonly figure: Mesh;
  readonly body = new Group();
  private readonly ring: Mesh<BufferGeometry, MeshBasicMaterial>;
  private stride = 0;
  private fallen = 0;

  constructor(seat: number, glow: Lamp) {
    super();
    const { color, ink } = seatLook(seat);
    const dark = `#${new Color(color).multiplyScalar(0.55).getHexString()}`;
    const skin = "#f0c39c";
    const figure = new Mesh(
      merge([
        tint(new CapsuleGeometry(0.25, 0.22, 4, 14), color, 0, 0.45, 0),
        tint(new CylinderGeometry(0.265, 0.3, 0.16, 14), dark, 0, 0.28, 0),
        tint(ball(0.235, 16), skin, 0.02, 0.86, 0),
        tint(new SphereGeometry(0.255, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), color, 0, 0.9, 0),
        tint(new TorusGeometry(0.235, 0.06, 6, 18).rotateX(Math.PI / 2), "#fff3dc", 0, 0.92, 0),
        tint(new CylinderGeometry(0.05, 0.055, 0.17, 8), "#fff3dc", 0.05, 1.21, 0),
        tint(ball(0.055, 8), "#e59c7c", 0.26, 0.83, 0),
        ...[0.09, -0.09].map((z) => tint(ball(0.036, 8), "#1d1722", 0.225, 0.89, z)),
        ...[0.27, -0.27].map((z) => tint(new CapsuleGeometry(0.08, 0.14, 3, 8).rotateZ(0.9), dark, 0.12, 0.5, z)),
      ]),
      // A little light of its own, so that nobody is ever lost in the dark.
      glow.lit(0.42),
    );
    this.flame.position.set(0.05, 1.36, 0);
    this.legs = [0.12, -0.12].map((z) => {
      const leg = new Object3D();
      leg.position.set(0, 0.12, z);
      return leg;
    });
    this.hand.position.set(0.34, 0.45, 0);
    this.figure = figure;
    this.body.add(figure, this.flame, this.hand);
    this.ring = new Mesh(
      new RingGeometry(0.36, 0.46, 28, 1, Math.PI / 2, -Math.PI * 2),
      new MeshBasicMaterial({ color: "#ffffff", side: DoubleSide, depthTest: false }),
    );
    this.ring.renderOrder = 22;
    this.group.add(this.body, ...this.legs);

    // Without a depth test the later part covers the earlier one.
    const shape = new Mesh(
      merge([tint(seatShape(seat, 0.3), ink), tint(seatShape(seat, 0.22), color)]),
      new MeshBasicMaterial({ vertexColors: true, depthTest: false }),
    );
    shape.renderOrder = 21;
    this.marker.add(shape, this.ring);
  }

  update(p: Readonly<Player>, dt: number, ahead: number, time: number, big: number): void {
    this.stand(p, p.vx, p.vy, dt, ahead);
    this.fallen += ((p.down > 0 ? 1 : 0) - this.fallen) * damp(14, dt);
    const speed = Math.hypot(p.vx, p.vy);
    const run = speed > 0.3;
    this.stride = run ? this.stride + dt * speed * 3.6 : 0;
    const f = this.fallen;
    this.body.rotation.z = -f * 1.35 - (run && f < 0.1 ? speed * 0.035 : 0);
    this.body.rotation.x = run ? Math.sin(this.stride) * 0.09 : 0;
    this.body.position.y =
      f * 0.2 + (run ? Math.abs(Math.sin(this.stride)) * 0.05 : Math.sin(time * 2 + p.seat) * 0.012);
    this.legs.forEach((leg, i) => {
      leg.rotation.z = Math.sin(this.stride + i * Math.PI) * (run ? 0.85 : 0);
    });
    // Newly up: blinks slowly while nothing can hurt.
    this.group.visible = p.safe <= 0 || Math.sin(p.safe * 16) > -0.55;
    this.flame.visible = this.group.visible;
    for (const leg of this.legs) leg.visible = this.group.visible && f < 0.5;
    const { x, z } = this.group.position;
    this.marker.position.set(x, 1.72 - f * 0.75 + big * 0.35, z - 0.12);
    this.marker.scale.setScalar(1 + big * 0.9 + (p.down > 0 ? 0.25 + 0.12 * Math.sin(time * 7) : 0));
    const share = p.helped / RULES.helpSeconds;
    this.ring.visible = p.down > 0 && share > 0.02;
    this.ring.geometry.setDrawRange(0, Math.ceil(Math.min(1, share) * 28) * 6);
  }
}

export class GoatFigure extends Figure {
  private readonly body = new Group();
  private readonly head = new Group();
  private readonly legs: Mesh[];
  private readonly eyes: Mesh;
  private stride = 0;
  private bleat = 0;

  constructor(glow: Lamp) {
    super();
    const wool = "#fff6ea";
    const curls = Array.from({ length: 14 }, (_, k) => {
      const a = k * 2.4;
      const x = (k / 13 - 0.5) * 0.62;
      return tint(ball(0.17, 8), k % 3 === 0 ? "#efe2d2" : wool, x, 0.58 + Math.cos(a) * 0.12, Math.sin(a) * 0.17);
    });
    this.body.add(new Mesh(merge([...curls, tint(ball(0.09, 8), wool, -0.45, 0.68, 0)]), glow.lit(0.2)));
    this.head.position.set(0.4, 0.86, 0);
    this.head.add(
      new Mesh(
        merge([
          tint(new CapsuleGeometry(0.12, 0.17, 4, 10).rotateZ(1.25), wool, 0.09, 0, 0),
          tint(ball(0.075, 8), "#e8a99a", 0.24, -0.04, 0),
          tint(new ConeGeometry(0.06, 0.2, 6).rotateX(Math.PI), "#e6d5bf", 0.16, -0.19, 0),
          tint(new CylinderGeometry(0.13, 0.13, 0.05, 12).rotateZ(0.5), "#d3373a", -0.09, -0.15, 0),
          tint(ball(0.065, 8), "#ffcf4a", 0, -0.25, 0),
          ...[1, -1].flatMap((s) => [
            tint(new ConeGeometry(0.045, 0.3, 7).rotateZ(0.7).rotateX(s * 0.25), "#8a6a4d", -0.1, 0.2, s * 0.08),
            tint(new ConeGeometry(0.05, 0.2, 6).rotateX(s * 1.75), wool, -0.02, 0.04, s * 0.2),
          ]),
        ]),
        glow.lit(0.2),
      ),
    );
    this.eyes = new Mesh(
      merge([1, -1].map((s) => tint(ball(0.036, 8), "#ffe9a0", 0.14, 0.07, s * 0.095))),
      new MeshBasicMaterial({ vertexColors: true }),
    );
    this.head.add(this.eyes);
    this.body.add(this.head);
    const leg = tint(new CylinderGeometry(0.045, 0.05, 0.36, 6), "#4b3b3a");
    this.legs = [0.24, 0.24, -0.24, -0.24].map((x, i) => {
      const mesh = new Mesh(leg, glow.lit(0.15));
      mesh.position.set(x, 0.2, i % 2 === 0 ? 0.13 : -0.13);
      return mesh;
    });
    this.group.add(this.body, ...this.legs);
    this.group.scale.setScalar(1.12);
  }

  cry(): void {
    this.bleat = 0.7;
  }

  update(g: Readonly<Goat>, dt: number, ahead: number, time: number): void {
    this.stand(g, g.vx, g.vy, dt, ahead);
    const speed = Math.hypot(g.vx, g.vy);
    const run = speed > 0.3;
    this.stride = run ? this.stride + dt * speed * 3.8 : 0;
    this.legs.forEach((leg, i) => {
      leg.rotation.z = run ? Math.sin(this.stride + (i === 0 || i === 3 ? 0 : Math.PI)) * 0.7 : 0;
    });
    this.bleat = Math.max(0, this.bleat - dt);
    this.body.position.y = run ? Math.abs(Math.sin(this.stride)) * 0.07 : 0;
    this.body.position.x = g.scared > 0.6 ? Math.sin(time * 55) * 0.018 : 0;
    this.head.rotation.z = this.bleat > 0 ? 0.5 + Math.sin(time * 40) * 0.06 : Math.sin(time * 1.3) * 0.08;
    const wide = 1 + Math.min(1, g.scared * 0.6);
    this.eyes.scale.setScalar(wide);
    this.eyes.position.set(-0.14 * (wide - 1), -0.07 * (wide - 1), 0);
  }
}

/** The night watchman of the mine: striped face, waistcoat and cap. */
export class BadgerFigure extends Figure {
  private readonly body = new Group();
  private readonly eyes: Mesh<BufferGeometry, MeshBasicMaterial>;
  private readonly alarm: Mesh;
  private stride = 0;

  constructor(glow: Glow) {
    super();
    const fur = "#6a6672";
    this.body.add(
      new Mesh(
        merge([
          tint(ball(0.4, 16).scale(1.05, 1.05, 1), fur, -0.05, 0.5, 0),
          tint(ball(0.41, 16).scale(0.9, 0.62, 1.02), "#8c2f3f", -0.02, 0.44, 0),
          tint(new CapsuleGeometry(0.2, 0.2, 5, 12).rotateZ(1.4), "#f3ece2", 0.32, 0.86, 0),
          ...[1, -1].flatMap((s) => [
            tint(new CapsuleGeometry(0.06, 0.26, 3, 8).rotateZ(1.4), "#26222c", 0.33, 0.93, s * 0.13),
            tint(ball(0.08, 8), "#26222c", 0.08, 1.06, s * 0.19),
            tint(new CapsuleGeometry(0.09, 0.2, 3, 8).rotateZ(0.8), fur, 0.2, 0.46, s * 0.37),
            tint(new BoxGeometry(0.24, 0.14, 0.18), "#26222c", 0.04, 0.07, s * 0.18),
          ]),
          tint(ball(0.075, 8), "#26222c", 0.6, 0.84, 0),
          tint(new CylinderGeometry(0.2, 0.22, 0.12, 14), "#26304f", 0.12, 1.15, 0),
          tint(new BoxGeometry(0.2, 0.03, 0.3), "#1a2138", 0.32, 1.1, 0),
          tint(ball(0.045, 6), "#ffcf4a", 0.33, 1.17, 0),
          tint(new ConeGeometry(0.11, 0.4, 8).rotateZ(1.9), "#d9d3d6", -0.5, 0.4, 0),
        ]),
        glow.lit(0.3),
      ),
    );
    this.eyes = new Mesh(
      merge([1, -1].map((s) => tint(ball(0.055, 8), "#ffffff", 0.45, 0.95, s * 0.12))),
      shine("#ffb02e"),
    );
    this.body.add(this.eyes);
    this.alarm = new Mesh(
      merge([tint(new BoxGeometry(0.13, 0.42, 0.13), "#ff4b33", 0, 0.38, 0), tint(ball(0.09, 8), "#ff4b33")]),
      new MeshBasicMaterial({ vertexColors: true, depthTest: false }),
    );
    this.alarm.renderOrder = 22;
    this.alarm.position.y = 1.5;
    this.group.add(this.body, this.alarm);
  }

  update(b: Readonly<Badger>, dt: number, ahead: number, time: number): void {
    this.stand(b, b.vx, b.vy, dt, ahead);
    const speed = Math.hypot(b.vx, b.vy);
    this.stride += dt * speed * 3.2;
    this.body.position.y = Math.abs(Math.sin(this.stride)) * 0.08;
    this.body.rotation.x = Math.sin(this.stride) * 0.1;
    this.body.rotation.z = b.mode === "rest" ? Math.sin(time * 12) * 0.08 : b.mode === "chase" ? -0.18 : 0;
    const angry = b.mode === "chase";
    this.eyes.material.color.set(angry ? "#ff3b24" : b.mode === "rest" ? "#7d6a3c" : "#ffb02e");
    this.alarm.visible = angry || b.notice > 0;
    this.alarm.scale.setScalar(angry ? 1 : 0.4 + b.notice);
  }
}

/** Seen only as moving earth, until it comes up. */
export class MoleFigure {
  readonly group = new Group();
  private readonly mound: Mesh;
  private readonly body: Mesh;

  constructor(glow: Glow) {
    this.mound = new Mesh(
      merge(
        Array.from({ length: 11 }, (_, k) => {
          const a = k * 2.4;
          const r = 0.13 * Math.sqrt(k);
          return tint(ball(0.2 - k * 0.008, 6), k % 2 ? "#a4808c" : "#876674", Math.cos(a) * r, 0.02, Math.sin(a) * r);
        }),
      ),
      glow.lit(0.24),
    );
    this.body = new Mesh(
      merge([
        tint(new CapsuleGeometry(0.4, 0.5, 5, 16), "#4a3c56", 0, 0.45, 0),
        tint(new ConeGeometry(0.2, 0.36, 12).rotateX(Math.PI / 2), "#6b5878", 0, 0.92, 0.42),
        ...Array.from({ length: 7 }, (_, k) => {
          const a = (k / 7) * Math.PI * 2;
          return tint(ball(0.07, 7), "#ff8fa6", Math.cos(a) * 0.12, 0.92 + Math.sin(a) * 0.12, 0.62);
        }),
        ...[1, -1].flatMap((s) => [
          tint(ball(0.17, 10).scale(1, 0.5, 1.2), "#ffb7a6", s * 0.5, 0.5, 0.25),
          ...[-0.1, 0, 0.1].map((x) =>
            tint(new ConeGeometry(0.035, 0.18, 5).rotateX(1.7), "#fff3dc", s * 0.5 + x, 0.5, 0.48),
          ),
        ]),
      ]),
      glow.lit(0.3),
    );
    this.group.add(this.mound, this.body);
  }

  update(m: Readonly<Mole>, ahead: number, time: number): void {
    const shake = m.mode === "warn" ? 0.06 : m.bait !== -1 ? 0.025 : 0;
    this.group.position.set(
      m.x - MID_X + m.vx * ahead + Math.sin(time * 61) * shake,
      0,
      m.y - MID_Z + m.vy * ahead + Math.cos(time * 53) * shake,
    );
    const up = m.mode === "up" ? Math.min(1, m.time * 7) * Math.min(1, (RULES.mole.rests - m.time) * 3) : 0;
    this.body.visible = up > 0;
    this.body.position.y = -1.3 + up * 1.35;
    this.body.rotation.y = Math.sin(m.time * 5) * 0.5;
    this.mound.scale.setScalar(m.mode === "warn" ? 1.35 + m.time * 0.9 : m.bait !== -1 ? 1.2 : 0.85);
  }
}

export class MothFigure {
  readonly group = new Group();
  private readonly wings: Mesh[];

  constructor(glow: Glow) {
    const body = new Mesh(
      merge([
        tint(new CapsuleGeometry(0.075, 0.24, 4, 8).rotateX(Math.PI / 2), "#f3e6d2", 0, 0, 0),
        ...[1, -1].map((s) =>
          tint(
            new CylinderGeometry(0.012, 0.012, 0.22, 4).rotateX(-1).rotateZ(s * 0.5),
            "#d8c3a4",
            s * 0.07,
            0.07,
            -0.24,
          ),
        ),
      ]),
      glow.lit(0.5),
    );
    const wing = merge([
      tint(new CylinderGeometry(0.3, 0.3, 0.015, 14).scale(1, 1, 0.78), "#d9c6e8", 0.28, 0, -0.06),
      tint(new CylinderGeometry(0.2, 0.2, 0.015, 12), "#c2abd8", 0.22, 0, 0.2),
      tint(new CylinderGeometry(0.09, 0.09, 0.02, 12), "#5b3f78", 0.34, 0.004, -0.06),
    ]);
    this.wings = [1, -1].map((s) => {
      const mesh = new Mesh(wing, glow.lit(0.4));
      mesh.scale.x = s;
      (mesh.material as { side?: number }).side = DoubleSide;
      return mesh;
    });
    this.group.add(body, ...this.wings);
    this.group.scale.setScalar(1.25);
  }

  update(m: Readonly<Moth>, ahead: number, time: number): void {
    const sits = m.mode === "sit";
    this.group.position.set(
      m.x - MID_X + m.vx * ahead,
      sits ? 0.95 : 1.5 + Math.sin(time * 5) * 0.12,
      m.y - MID_Z + m.vy * ahead,
    );
    if (Math.hypot(m.vx, m.vy) > 0.2) this.group.rotation.y = Math.atan2(-m.vx, -m.vy);
    const flap = Math.sin(time * (sits ? 3 : 22)) * (sits ? 0.25 : 0.9);
    (this.wings[0] as Mesh).rotation.z = flap;
    (this.wings[1] as Mesh).rotation.z = -flap;
  }
}

/** Lamp, bell, rope or ear trumpet, on the floor or in a hand. */
export class Thing {
  readonly group = new Group();
  private readonly lamp: MeshBasicMaterial | null = null;
  private readonly halo: Mesh<BufferGeometry, MeshBasicMaterial>;

  constructor(kind: ItemKind, glow: Glow) {
    this.group.add(new Mesh(shapeOf(kind), glow.lit(0.4)));
    if (kind === "lamp") {
      this.lamp = shine("#ffe7a3");
      const glass = new Mesh(new CylinderGeometry(0.1, 0.1, 0.17, 10), this.lamp);
      glass.position.y = 0.17;
      this.group.add(glass);
    }
    this.halo = new Mesh(
      new RingGeometry(0.34, 0.4, 28).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ color: "#fff0c8", transparent: true, opacity: 0.6, depthWrite: false }),
    );
    this.halo.position.y = 0.03;
    this.group.add(this.halo);
    this.group.scale.setScalar(1.45);
  }

  update(item: Readonly<Item>, hand: Group | undefined, scene: Group, time: number): void {
    const parent = hand ?? scene;
    if (this.group.parent !== parent) parent.add(this.group);
    this.halo.visible = !hand && !item.fly;
    this.halo.material.opacity = 0.4 + 0.25 * Math.sin(time * 4);
    if (hand) {
      this.group.position.set(0, -0.1, 0);
      this.group.rotation.set(0, 0, item.rings > 0 ? Math.sin(time * 40) * 0.3 : 0);
    } else {
      const t = item.fly ? item.fly.left / RULES.bell.fly : 0;
      this.group.position.set(item.x - MID_X, item.fly ? Math.sin(t * Math.PI) * 1.2 + 0.2 : 0.03, item.y - MID_Z);
      this.group.rotation.set(0, -item.face, item.fly ? time * 14 : item.rings > 0 ? Math.sin(time * 45) * 0.4 : 0);
    }
    this.lamp?.color.set(item.on && item.covered === 0 ? "#ffefb8" : "#4d4250");
  }
}

function shapeOf(kind: ItemKind): BufferGeometry {
  const brass = "#e0ad45";
  switch (kind) {
    case "lamp":
      return merge([
        tint(new CylinderGeometry(0.13, 0.15, 0.07, 10), "#c4472f", 0, 0.04, 0),
        tint(new CylinderGeometry(0.06, 0.14, 0.09, 10), "#c4472f", 0, 0.3, 0),
        tint(new TorusGeometry(0.09, 0.018, 5, 14), brass, 0, 0.38, 0),
        ...[0, 1, 2].map((k) =>
          tint(
            new CylinderGeometry(0.012, 0.012, 0.2, 4),
            brass,
            Math.cos(k * 2.1) * 0.12,
            0.17,
            Math.sin(k * 2.1) * 0.12,
          ),
        ),
      ]);
    case "bell":
      return merge([
        tint(new CylinderGeometry(0.09, 0.2, 0.24, 14), brass, 0, 0.17, 0),
        tint(new CylinderGeometry(0.2, 0.22, 0.04, 14), "#b98327", 0, 0.05, 0),
        tint(ball(0.055, 8), "#8c5b1c", 0, 0.03, 0),
        tint(new TorusGeometry(0.06, 0.022, 5, 12), "#b98327", 0, 0.33, 0),
      ]);
    case "rope":
      return merge([
        ...[0, 1, 2].map((k) =>
          tint(
            new TorusGeometry(0.17 - k * 0.012, 0.042, 6, 18).rotateX(Math.PI / 2),
            k % 2 ? "#cfa871" : "#e3c28d",
            0,
            0.05 + k * 0.065,
            0,
          ),
        ),
        tint(new TorusGeometry(0.07, 0.02, 5, 12, 4.4), "#aab2c4", 0.16, 0.26, 0),
      ]);
    case "horn":
      return merge([
        tint(new CylinderGeometry(0.035, 0.19, 0.3, 14, 1, true).rotateZ(1.2), brass, 0.12, 0.2, 0),
        tint(
          new CylinderGeometry(0.035, 0.19, 0.29, 14, 1, true).rotateZ(1.2).scale(0.98, 0.98, -0.98),
          "#7c4f16",
          0.12,
          0.2,
          0,
        ),
        tint(new CylinderGeometry(0.03, 0.035, 0.2, 8).rotateZ(1.75), brass, -0.1, 0.16, 0),
        tint(ball(0.05, 8), "#3a2a20", -0.2, 0.15, 0),
      ]);
    default:
      return new BufferGeometry();
  }
}
