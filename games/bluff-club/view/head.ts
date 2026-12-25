import { damp, seatLook, shapePoints } from "@gamerr/kit";
import {
  BoxGeometry,
  type BufferGeometry,
  CapsuleGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  SplineCurve,
  TorusGeometry,
  Vector2,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export type Mood = "straight" | "busy" | "sly" | "shock" | "grin" | "sad";

const WOOD = new Color("#e2b47c");
const CREAM = new Color("#f3e7cf");
const DARK = new Color("#1d1114");

/** Brow tilt, brow height, mouth and blush for each mood. */
const FACES: Record<Mood, { tilt: number; brow: number; mouth: keyof typeof MOUTHS }> = {
  straight: { tilt: 0, brow: 0, mouth: "flat" },
  busy: { tilt: -0.12, brow: -0.03, mouth: "small" },
  sly: { tilt: 0.16, brow: 0.05, mouth: "flat" },
  shock: { tilt: 0.3, brow: 0.2, mouth: "round" },
  grin: { tilt: 0.12, brow: 0.14, mouth: "smile" },
  sad: { tilt: 0.42, brow: 0.05, mouth: "frown" },
};

const MOUTHS = {
  flat: () => new CapsuleGeometry(0.035, 0.36, 3, 8).rotateZ(Math.PI / 2),
  small: () => new CapsuleGeometry(0.04, 0.12, 3, 8).rotateZ(Math.PI / 2),
  round: () => new SphereGeometry(0.15, 14, 10).scale(0.85, 1.15, 0.4),
  smile: () => new TorusGeometry(0.27, 0.042, 6, 16, Math.PI * 0.8).rotateZ(Math.PI * 1.1).translate(0, 0.2, 0),
  frown: () => new TorusGeometry(0.24, 0.042, 6, 16, Math.PI * 0.7).rotateZ(Math.PI * 0.15).translate(0, -0.2, 0),
};

/** What all heads share. Freed once, with the view. */
export class Workshop {
  readonly mouths: Record<keyof typeof MOUTHS, BufferGeometry> = {
    flat: MOUTHS.flat(),
    small: MOUTHS.small(),
    round: MOUTHS.round(),
    smile: MOUTHS.smile(),
    frown: MOUTHS.frown(),
  };
  readonly brow = new CapsuleGeometry(0.045, 0.26, 3, 8).rotateZ(Math.PI / 2);
  readonly pupils = merge(
    [-0.29, 0.29].map((x) => tint(new SphereGeometry(0.085, 12, 8).scale(1, 1.15, 0.5), DARK, x, 0, 0)),
  );
  readonly card = new BoxGeometry(0.92, 0.62, 0.03);
  readonly lacquer = new MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.05 });
  readonly ink = new MeshStandardMaterial({ color: DARK, roughness: 0.35 });
  readonly paper = new MeshStandardMaterial({ color: CREAM, roughness: 0.8 });

  dispose(): void {
    for (const g of [...Object.values(this.mouths), this.brow, this.pupils, this.card]) g.dispose();
    for (const m of [this.lacquer, this.ink, this.paper]) m.dispose();
  }
}

/** One player: a turned wooden bust with a painted face and a hat of its own. */
export class Head {
  readonly group = new Group();
  readonly card: Mesh;
  mood: Mood = "straight";
  /** Where the eyes look, -1 to 1. */
  lookX = 0;
  lookY = 0;
  /** Seconds of jumping left. */
  hop = 0;
  readonly tilt = new Group();
  private readonly pupils: Mesh;
  private readonly mouth: Mesh;
  private readonly brows: [Mesh, Mesh];
  private readonly own: { dispose(): void }[] = [];
  private readonly shop: Workshop;
  private readonly phase: number;
  private time = 0;

  constructor(seat: number, shop: Workshop, shadow: boolean) {
    this.shop = shop;
    this.phase = seat * 1.7;
    const { color, ink } = seatLook(seat);
    const paint = new Color(color);
    const bust = merge([
      tint(
        turned([
          [0.9, -0.75],
          [1, -0.68],
          [1.02, -0.55],
          [0.95, -0.3],
          [0.72, 0],
          [0.4, 0.16],
          [0.3, 0.3],
          [0.3, 0.5],
        ]),
        paint,
      ),
      tint(new TorusGeometry(0.36, 0.09, 8, 28).rotateX(Math.PI / 2), CREAM, 0, 0.24, 0),
    ]);
    const skull = merge([
      tint(new SphereGeometry(0.82, 30, 20).scale(0.96, 1.08, 0.92), WOOD, 0, 1.18, 0),
      ...[-1, 1].map((s) => tint(new SphereGeometry(0.17, 12, 8).scale(0.6, 1, 0.8), WOOD, s * 0.8, 1.12, 0)),
      ...[-0.29, 0.29].map((x) =>
        tint(new SphereGeometry(0.19, 16, 12).scale(1, 1.15, 0.5), new Color("#fffaf0"), x, 1.3, 0.66),
      ),
      ...[-0.47, 0.47].map((x) =>
        tint(new SphereGeometry(0.15, 12, 8).scale(1, 0.75, 0.3), new Color("#d9694f"), x, 0.98, 0.6),
      ),
      tint(new SphereGeometry(0.13, 12, 8), new Color("#c98a55"), 0, 1.1, 0.8),
      ...hat(seat, paint, new Color(ink)),
    ]);
    const body = new Mesh(bust, shop.lacquer);
    const face = new Mesh(skull, shop.lacquer);
    body.castShadow = face.castShadow = shadow;
    face.position.y = -0.4;
    this.tilt.position.y = 0.4;

    const badge = new Mesh(
      merge([
        tint(new CircleGeometry(0.31, 28), CREAM),
        tint(outline(seat, 0.21), new Color(seat === 7 ? "#1b1a17" : color), 0, 0, 0.01),
      ]),
      new MeshBasicMaterial({ vertexColors: true }),
    );
    badge.position.set(0, -0.35, 1.02);
    badge.rotation.x = -0.12;
    this.own.push(bust, skull, badge.geometry, badge.material as MeshBasicMaterial);

    this.pupils = new Mesh(shop.pupils, shop.ink);
    this.mouth = new Mesh(shop.mouths.flat, shop.ink);
    this.brows = [new Mesh(shop.brow, shop.ink), new Mesh(shop.brow, shop.ink)];
    this.card = new Mesh(shop.card, shop.paper);
    this.card.rotation.x = -0.35;
    this.tilt.add(face, this.pupils, this.mouth, ...this.brows);
    this.group.add(body, badge, this.tilt, this.card);
  }

  update(dt: number, still: boolean): void {
    this.time += dt;
    const t = this.time + this.phase;
    const face = FACES[this.mood];
    const quick = damp(14, dt);
    this.mouth.geometry = this.shop.mouths[face.mouth];
    this.mouth.position.set(0, 0.36, 0.72);
    this.brows.forEach((brow, i) => {
      const side = i === 0 ? -1 : 1;
      brow.position.set(side * 0.3, brow.position.y + (1.2 + face.brow - brow.position.y) * quick, 0.74);
      brow.rotation.z += (-side * face.tilt - brow.rotation.z) * quick;
    });
    // A blink now and then.
    const blink = t % 3.7 < 0.12 ? 0.1 : 1;
    this.pupils.scale.y = blink;
    this.pupils.position.x += (this.lookX * 0.09 - this.pupils.position.x) * quick;
    this.pupils.position.y += (0.9 + this.lookY * 0.1 - this.pupils.position.y) * quick;
    this.pupils.position.z = 0.755;
    const sway = still ? 0 : 1;
    const nod = this.mood === "busy" ? 0.16 + Math.sin(t * 5) * 0.03 * sway : -this.lookY * 0.08;
    this.tilt.rotation.x += (nod - this.tilt.rotation.x) * damp(8, dt);
    this.tilt.rotation.y += (this.lookX * 0.32 - this.tilt.rotation.y) * damp(8, dt);
    this.tilt.rotation.z = Math.sin(t * 1.1) * 0.03 * sway;
    this.hop = Math.max(0, this.hop - dt);
    this.group.position.y = still ? 0 : Math.abs(Math.sin(this.hop * 7)) * 0.4 * Math.min(1, this.hop);
  }

  dispose(): void {
    for (const thing of this.own) thing.dispose();
  }
}

/** Eight hats, so that the outlines differ as well as the colours. The top of the skull is at about y = 2. */
function hat(seat: number, paint: Color, ink: Color): BufferGeometry[] {
  switch (seat) {
    case 0: // top hat
      return [
        tint(new CylinderGeometry(0.88, 0.88, 0.09, 32), paint, 0, 1.76, 0),
        tint(new CylinderGeometry(0.6, 0.55, 0.85, 32), paint, 0, 2.2, 0),
        tint(new CylinderGeometry(0.575, 0.565, 0.17, 32), ink, 0, 1.9, 0),
      ];
    case 1: // bowler
      return [
        tint(new CylinderGeometry(0.94, 0.94, 0.09, 32), paint, 0, 1.72, 0),
        tint(new SphereGeometry(0.67, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.95, 1), paint, 0, 1.75, 0),
        tint(new CylinderGeometry(0.69, 0.69, 0.13, 32), ink, 0, 1.82, 0),
      ];
    case 2: // party cone
      return [
        tint(new ConeGeometry(0.56, 1.25, 28), paint, 0, 2.3, 0),
        tint(new SphereGeometry(0.16, 14, 10), CREAM, 0, 2.95, 0),
        tint(new TorusGeometry(0.55, 0.07, 8, 28).rotateX(Math.PI / 2), CREAM, 0, 1.72, 0),
      ];
    case 3: // cap with a peak
      return [
        tint(new SphereGeometry(0.84, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.62, 1), paint, 0, 1.6, 0),
        tint(new CylinderGeometry(0.62, 0.62, 0.07, 28).scale(1, 1, 0.8), ink, 0, 1.64, 0.55),
        tint(new SphereGeometry(0.09, 10, 8), CREAM, 0, 2.13, 0),
      ];
    case 4: // bow
      return [
        ...[-1, 1].map((s) =>
          tint(new ConeGeometry(0.36, 0.72, 20).scale(1, 1, 0.5).rotateZ((s * Math.PI) / 2), paint, s * 0.4, 2.1, 0.1),
        ),
        tint(new SphereGeometry(0.17, 14, 10), CREAM, 0, 2.1, 0.12),
        tint(new TorusGeometry(0.8, 0.05, 8, 30, Math.PI), paint, 0, 1.2, 0),
      ];
    case 5: // beret
      return [
        tint(new SphereGeometry(0.92, 28, 14).scale(1, 0.3, 0.95).rotateZ(-0.18), paint, 0.12, 1.92, 0),
        tint(new CylinderGeometry(0.03, 0.05, 0.2, 8), paint, 0.17, 2.24, 0),
      ];
    case 6: // crown
      return [
        tint(new CylinderGeometry(0.66, 0.6, 0.36, 30), paint, 0, 1.9, 0),
        ...Array.from({ length: 6 }, (_, i) => {
          const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
          return [
            tint(new ConeGeometry(0.2, 0.42, 4), paint, Math.sin(a) * 0.56, 2.26, Math.cos(a) * 0.56),
            tint(new SphereGeometry(0.08, 8, 6), CREAM, Math.sin(a) * 0.56, 2.5, Math.cos(a) * 0.56),
          ];
        }).flat(),
      ];
    default: // cook's hat
      return [
        tint(new CylinderGeometry(0.6, 0.6, 0.45, 28), paint, 0, 1.92, 0),
        ...Array.from({ length: 5 }, (_, i) => {
          const a = (i / 5) * Math.PI * 2;
          return tint(new SphereGeometry(0.4, 16, 12), paint, Math.sin(a) * 0.38, 2.32, Math.cos(a) * 0.38);
        }),
        tint(new SphereGeometry(0.42, 16, 12), paint, 0, 2.5, 0),
      ];
  }
}

const turned = (points: [number, number][]) =>
  new LatheGeometry(new SplineCurve(points.map(([x, y]) => new Vector2(x, y))).getPoints(26), 40);

function outline(seat: number, size: number): BufferGeometry {
  return new ShapeGeometry(
    new Shape(shapePoints(seatLook(seat).shape).map(([x, y]) => new Vector2(x * size, y * size))),
  );
}

export function tint(geometry: BufferGeometry, color: Color, x = 0, y = 0, z = 0): BufferGeometry {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  if (flat !== geometry) geometry.dispose();
  flat.translate(x, y, z);
  const { count } = flat.getAttribute("position");
  flat.setAttribute(
    "color",
    new Float32BufferAttribute(Array.from({ length: count }, () => [color.r, color.g, color.b]).flat(), 3),
  );
  return flat;
}

export const merge = (parts: BufferGeometry[]): BufferGeometry => mergeGeometries(parts) as BufferGeometry;
