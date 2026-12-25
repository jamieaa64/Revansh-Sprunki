import { damp, seatLook, shapePoints } from "@gamerr/kit";
import {
  BoxGeometry,
  type BufferGeometry,
  CircleGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector2,
} from "three";
import { merge, tint } from "./shapes.ts";

const WHITE = "#fbf6ea";
const GREY = "#8c9bb0";
const DARK = "#1c2233";
const BEAK = "#ff9a2e";
const RED = "#e2492f";
const PAPER = "#fff1cf";

const ball = (r: number, w = 20, h = 14) => new SphereGeometry(r, w, h);
const half = (r: number) => new SphereGeometry(r, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2);

/** What all gulls share. Freed once, with the view. */
export class Nest {
  /** A wing hangs from the shoulder. It is drawn for the right side, and turned round for the left. */
  readonly wing = merge([
    tint(ball(0.5).scale(0.26, 1, 0.62).translate(0, -0.36, 0), GREY),
    tint(ball(0.3).scale(0.24, 1, 0.6).translate(0.01, -0.68, -0.12), DARK),
  ]);
  readonly jaw = tint(new ConeGeometry(0.1, 0.34, 12).scale(1.1, 1, 0.5).rotateX(Math.PI / 2), "#e07a1c", 0, 0, 0.17);
  readonly pupils = merge([-0.17, 0.17].map((x) => tint(ball(0.07, 12, 8).scale(1, 1.2, 0.5), DARK, x, 0, 0)));
  readonly note = merge([
    tint(new BoxGeometry(0.62, 0.42, 0.03), PAPER),
    ...[0.09, -0.02, -0.13].map((y, i) => tint(new BoxGeometry(i === 2 ? 0.26 : 0.44, 0.03, 0.04), GREY, 0, y, 0)),
  ]);
  readonly paint = new MeshStandardMaterial({ vertexColors: true, roughness: 0.62 });

  dispose(): void {
    for (const thing of [this.wing, this.jaw, this.pupils, this.note, this.paint]) thing.dispose();
  }
}

export type Mood = "calm" | "busy" | "laugh" | "sad" | "proud";

/** One player: a gull with a scarf, a badge and something on its head. Its feet are at the origin. */
export class Gull {
  readonly group = new Group();
  readonly note: Mesh;
  mood: Mood = "calm";
  /** Where it looks, -1 to 1. */
  lookX = 0;
  lookY = 0;
  /** Seconds of jumping left. */
  hop = 0;
  /** 0 on its feet, 1 in the air. */
  air = 0;
  readonly body: Mesh;
  readonly lift = new Group();
  readonly head = new Group();
  private readonly jaw: Mesh;
  private readonly pupils: Mesh;
  private readonly wings: [Mesh, Mesh];
  private readonly own: BufferGeometry[];
  private readonly phase: number;
  private time = 0;
  private spread = 0;

  constructor(seat: number, nest: Nest, shadow: boolean) {
    this.phase = seat * 1.9;
    const { color, ink } = seatLook(seat);
    const trunk = merge([
      tint(ball(0.56, 28, 20).scale(1, 0.98, 1.12), WHITE, 0, 0.78, 0),
      tint(new ConeGeometry(0.34, 0.7, 14).scale(1, 1, 0.45).rotateX(-2.1), GREY, 0, 0.72, -0.72),
      ...[-0.2, 0.2].flatMap((x) => [
        tint(new CylinderGeometry(0.05, 0.05, 0.34, 8), BEAK, x, 0.17, 0.05),
        tint(new CylinderGeometry(0.19, 0.19, 0.05, 3).scale(1, 1, 1.25), BEAK, x, 0.03, 0.16),
      ]),
      tint(new TorusGeometry(0.36, 0.13, 10, 28).rotateX(Math.PI / 2 - 0.12), color, 0, 1.22, 0.06),
      tint(new CircleGeometry(0.29, 28), ink, 0, 0.8, 0.66),
      tint(outline(seat, 0.2), color, 0, 0.8, 0.68),
    ]);
    const skull = merge([
      tint(ball(0.42, 26, 18).scale(1, 0.98, 0.98), WHITE, 0, 0.26, 0),
      tint(new ConeGeometry(0.14, 0.5, 14).scale(1.1, 1, 0.75).rotateX(Math.PI / 2 + 0.12), BEAK, 0, 0.2, 0.56),
      tint(ball(0.055, 10, 8), RED, 0, 0.13, 0.7),
      ...[-0.17, 0.17].map((x) => tint(ball(0.15, 16, 12).scale(1, 1.15, 0.6), "#ffffff", x, 0.37, 0.31)),
      ...hat(seat, color, ink),
    ]);
    this.own = [trunk, skull];
    const body = new Mesh(trunk, nest.paint);
    const face = new Mesh(skull, nest.paint);
    body.castShadow = face.castShadow = shadow;
    this.jaw = new Mesh(nest.jaw, nest.paint);
    this.jaw.position.set(0, 0.12, 0.36);
    this.pupils = new Mesh(nest.pupils, nest.paint);
    this.head.position.set(0, 1.26, 0.08);
    this.head.add(face, this.jaw, this.pupils);
    this.wings = [new Mesh(nest.wing, nest.paint), new Mesh(nest.wing, nest.paint)];
    this.wings.forEach((wing, i) => {
      wing.position.set(i === 0 ? -0.52 : 0.52, 1.08, -0.04);
    });
    this.note = new Mesh(nest.note, nest.paint);
    this.note.position.set(0, 0.26, 0.86);
    this.note.rotation.x = -0.3;
    this.body = body;
    this.lift.add(body, this.head, ...this.wings);
    this.group.add(this.lift, this.note);
  }

  update(dt: number, still: boolean): void {
    this.time += dt;
    const t = this.time + this.phase;
    const live = still ? 0 : 1;
    const laughs = this.mood === "laugh";
    const quick = damp(12, dt);

    const open = laughs ? 0.55 + Math.sin(t * 17) * 0.25 * live : this.mood === "proud" ? 0.12 : 0.02;
    this.jaw.rotation.x += (open - this.jaw.rotation.x) * damp(24, dt);
    this.pupils.scale.y = t % 4.1 < 0.12 ? 0.1 : 1;
    this.pupils.position.x += (this.lookX * 0.05 - this.pupils.position.x) * quick;
    this.pupils.position.y += (0.37 + this.lookY * 0.06 - this.pupils.position.y) * quick;
    this.pupils.position.z = 0.4;

    const nod =
      this.mood === "busy"
        ? 0.42 + Math.sin(t * 7) * 0.05 * live
        : this.mood === "sad"
          ? 0.5
          : laughs
            ? -0.3 + Math.sin(t * 17) * 0.05 * live
            : -this.lookY * 0.12;
    this.head.rotation.x += (nod - this.head.rotation.x) * damp(9, dt);
    this.head.rotation.y += (this.lookX * 0.75 - this.head.rotation.y) * damp(9, dt);
    this.head.rotation.z = Math.sin(t * 0.9) * 0.05 * live;

    const flap = this.air > 0.02 ? 1.5 + Math.sin(this.time * 24) * 0.75 * live : laughs ? 0.35 : 0;
    this.spread += (flap - this.spread) * damp(this.air > 0.02 ? 40 : 10, dt);
    this.wings[0].rotation.z = -0.12 - this.spread;
    this.wings[1].rotation.z = 0.12 + this.spread;

    this.hop = Math.max(0, this.hop - dt);
    this.lift.position.y = Math.abs(Math.sin(this.hop * 8)) * 0.3 * Math.min(1, this.hop * 2) * live;
    // It breathes, a little.
    this.lift.scale.y = 1 + Math.sin(t * 2.1) * 0.012 * live;
  }

  dispose(): void {
    for (const thing of this.own) thing.dispose();
  }
}

/** Eight things that a gull can steal, so that the outlines differ as well as the colours. */
function hat(seat: number, color: string, ink: string): BufferGeometry[] {
  switch (seat) {
    case 0: // a woollen hat
      return [
        tint(half(0.43).scale(1, 1.05, 1), color, 0, 0.42, -0.02),
        tint(new TorusGeometry(0.41, 0.075, 8, 28).rotateX(Math.PI / 2), WHITE, 0, 0.45, -0.02),
        tint(ball(0.14), WHITE, 0, 0.95, -0.02),
      ];
    case 1: // a captain's cap
      return [
        tint(new CylinderGeometry(0.54, 0.4, 0.2, 28), WHITE, 0, 0.72, -0.04),
        tint(new CylinderGeometry(0.41, 0.41, 0.15, 28), color, 0, 0.58, -0.02),
        tint(new CylinderGeometry(0.34, 0.34, 0.04, 28).scale(1, 1, 0.7), DARK, 0, 0.53, 0.26),
        tint(ball(0.06, 10, 8), "#ffc42e", 0, 0.6, 0.41),
      ];
    case 2: // a bucket
      return [
        tint(new CylinderGeometry(0.34, 0.47, 0.52, 28), color, 0, 0.76, -0.02),
        tint(new TorusGeometry(0.47, 0.045, 8, 28).rotateX(Math.PI / 2), ink, 0, 0.51, -0.02),
        tint(new TorusGeometry(0.47, 0.025, 6, 24, Math.PI).rotateX(-0.5), DARK, 0, 0.5, -0.02),
      ];
    case 3: // a traffic cone, as it was found
      return [
        tint(new BoxGeometry(0.8, 0.07, 0.8), color, 0, 0.62, -0.02),
        tint(new ConeGeometry(0.29, 0.8, 24), color, 0, 1.03, -0.02),
        tint(new CylinderGeometry(0.135, 0.195, 0.17, 24), WHITE, 0, 1.03, -0.02),
      ];
    case 4: // sunglasses pushed up, and a flower
      return [
        ...[-0.2, 0.2].map((x) => tint(new CylinderGeometry(0.17, 0.17, 0.06, 20).rotateX(1.1), DARK, x, 0.64, 0.24)),
        tint(new BoxGeometry(0.2, 0.05, 0.05), color, 0, 0.66, 0.27),
        ...Array.from({ length: 6 }, (_, i) => {
          const a = (i / 6) * Math.PI * 2;
          return tint(ball(0.13, 12, 8), color, 0.3 + Math.cos(a) * 0.17, 0.79 + Math.sin(a) * 0.17, 0);
        }),
        tint(ball(0.1, 12, 8), "#ffc42e", 0.3, 0.79, 0.08),
      ];
    case 5: // a life ring
      return [
        ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) =>
          tint(
            new TorusGeometry(0.44, 0.14, 10, 8, Math.PI / 4)
              .rotateZ((i * Math.PI) / 4)
              .rotateX(Math.PI / 2)
              .rotateZ(0.14),
            i % 2 === 0 ? color : WHITE,
            0,
            0.62,
            -0.03,
          ),
        ),
      ];
    case 6: // a boat of folded paper
      return [
        tint(new CylinderGeometry(0.62, 0.36, 0.3, 4, 1).rotateY(Math.PI / 4).scale(1.15, 1, 0.62), color, 0, 0.74, 0),
        tint(new ConeGeometry(0.4, 0.56, 4).scale(1, 1, 0.5), WHITE, 0, 1.06, 0),
      ];
    default: // a fish
      return [
        tint(ball(0.3, 20, 12).scale(1.5, 0.62, 0.7), color, 0.02, 0.8, 0),
        tint(new ConeGeometry(0.24, 0.32, 4).scale(1, 1, 0.4).rotateZ(-Math.PI / 2), GREY, -0.52, 0.82, 0),
        tint(new ConeGeometry(0.13, 0.22, 4).scale(1.3, 1, 0.3), GREY, 0.02, 1.02, 0),
        tint(ball(0.055, 10, 8), DARK, 0.3, 0.85, 0.16),
      ];
  }
}

function outline(seat: number, size: number): BufferGeometry {
  return new ShapeGeometry(
    new Shape(shapePoints(seatLook(seat).shape).map(([x, y]) => new Vector2(x * size, y * size))),
  );
}

/** A small gull in one piece, for the audience. */
export const smallGull = (): BufferGeometry =>
  merge([
    tint(ball(0.3, 12, 8).scale(1, 0.95, 1.1), "#e9e2d6", 0, 0.32, 0),
    tint(ball(0.21, 12, 8), "#fbf6ea", 0, 0.7, 0.06),
    tint(new ConeGeometry(0.08, 0.26, 8).rotateX(Math.PI / 2), BEAK, 0, 0.66, 0.34),
    ...[-0.09, 0.09].map((x) => tint(ball(0.045, 6, 4), DARK, x, 0.76, 0.24)),
    ...[-0.27, 0.27].map((x) => tint(ball(0.24, 8, 6).scale(0.35, 1, 0.8), "#7785a0", x, 0.32, -0.02)),
    tint(new TorusGeometry(0.17, 0.06, 5, 12).rotateX(Math.PI / 2), "#a06fd0", 0, 0.53, 0.02),
  ]);
