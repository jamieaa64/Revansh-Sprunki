import { seatLook, shapePoints } from "@gamerr/kit";
import { merge, tint } from "@gamerr/kit/clay";
import {
  type BufferGeometry,
  CapsuleGeometry,
  CircleGeometry,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshPhongMaterial,
  Shape,
  ShapeGeometry,
  SphereGeometry,
} from "three";
import type { CharacterPack, Figure, Motion } from "../dancers.ts";

const INK = "#1d0a29";
const PAPER = "#fff1de";
/** Of arms and legs. Lighter than the floor, or they would vanish. */
const LIMB = "#8d5cae";
const SIZE = 0.72;
const DEPTH = 0.4;
const BEVEL = 0.1;
const FRONT = DEPTH / 2 + BEVEL;
/** Middle of the body above the ground, on its legs and asleep. */
const HIGH = 1.12;
const LOW = 0.78;

function block(seat: number, color: string): BufferGeometry {
  const shape = new Shape();
  shapePoints(seatLook(seat).shape).forEach(([x, y], i) => {
    if (i === 0) shape.moveTo(x * SIZE, y * SIZE);
    else shape.lineTo(x * SIZE, y * SIZE);
  });
  const solid = new ExtrudeGeometry(shape, {
    depth: DEPTH,
    bevelThickness: BEVEL,
    bevelSize: BEVEL,
    bevelOffset: -BEVEL / 2,
    bevelSegments: 3,
  });
  return tint(solid, color, 0, 0, -DEPTH / 2);
}

/** An eye as in the wordmark: round above, flat below, under a slanting lid. */
function eye(radius: number, slope: number, low = 0): ShapeGeometry {
  const shape = new Shape();
  shape.moveTo(radius, low);
  for (let i = 0; i <= 24; i++) {
    const a = (i / 24) * Math.PI;
    const x = Math.cos(a) * radius;
    shape.lineTo(x, Math.min(Math.sin(a) * radius, 0.24 + (radius - 0.31) + x * slope));
  }
  shape.lineTo(-radius, low);
  shape.closePath();
  return new ShapeGeometry(shape);
}

/** Some shapes are widest below their middle. */
const eyeAt = (seat: number): number => {
  const { shape } = seatLook(seat);
  return shape === "triangle" ? -0.32 : shape === "drop" ? -0.28 : -0.08;
};

/** The body of a player who is awake: one eye with a lid, as the letters of the wordmark have. */
function awake(seat: number): BufferGeometry {
  const y = eyeAt(seat);
  const side = seat % 2 === 0 ? 1 : -1;
  const pupil = new CircleGeometry(0.125, 20);
  return merge([
    block(seat, seatLook(seat).color),
    tint(eye(0.36, side * 0.3, -0.05), INK, 0, y, FRONT + 0.012),
    tint(eye(0.31, side * 0.3), "#ffffff", 0, y, FRONT + 0.024),
    tint(pupil, INK, side * 0.09, y + 0.125, FRONT + 0.036),
  ]);
}

/** The body of a free seat: a dark shape with its eye shut. */
function asleep(seat: number): BufferGeometry {
  const lid = new Shape();
  lid.absarc(0, 0, 0.27, Math.PI, Math.PI * 2, false);
  lid.absarc(0, 0, 0.2, Math.PI * 2, Math.PI, true);
  return merge([
    block(seat, "#7a4b9c"),
    tint(new ShapeGeometry(lid, 16), "#c9a6e2", 0, eyeAt(seat) + 0.15, FRONT + 0.012),
  ]);
}

class OriginalFigure implements Figure {
  readonly group = new Group();
  private readonly seat: number;
  private readonly skin = new MeshPhongMaterial({ vertexColors: true, shininess: 50, specular: "#555555" });
  private readonly body = new Group();
  private readonly shape: Mesh;
  private readonly limbs: Mesh[];
  private readonly sleeping: BufferGeometry;
  private dancing: BufferGeometry | null = null;
  constructor(seat: number, limb: BufferGeometry, foot: BufferGeometry, dark: MeshPhongMaterial) {
    this.seat = seat;
    this.sleeping = asleep(seat);
    this.shape = new Mesh(this.sleeping, this.skin);
    // Two arms and two legs. They hang from their joints.
    this.limbs = [limb, limb, foot, foot].map((geometry) => new Mesh(geometry, dark));
    const wide = { circle: 0.66, square: 0.6, star: 0.62, cross: 0.7, hexagon: 0.68 } as Record<string, number>;
    const reach = wide[seatLook(seat).shape] ?? 0.42;
    this.limbs.forEach((mesh, i) => {
      const side = i % 2 === 0 ? -1 : 1;
      if (i < 2) mesh.position.set(side * reach, 0.02, 0);
      else mesh.position.set(side * 0.24, 0.56, 0);
      mesh.visible = false;
    });
    this.body.add(this.shape, this.limbs[0] as Mesh, this.limbs[1] as Mesh);
    this.group.add(this.body, this.limbs[2] as Mesh, this.limbs[3] as Mesh);
    this.group.scale.setScalar(0.9);
  }

  set(here: boolean, away: boolean): void {
    this.skin.color.set(away ? "#777777" : "#ffffff");
    if (here) this.dancing ??= awake(this.seat);
    this.shape.geometry = here ? (this.dancing as BufferGeometry) : this.sleeping;
    for (const limb of this.limbs) limb.visible = here;
  }

  pose({ dt, beat, hit, energy, calm, here, dancing, flying, flat }: Motion): void {
    const { group, body, limbs } = this;
    const [armLeft, armRight, legLeft, legRight] = limbs as [Mesh, Mesh, Mesh, Mesh];
    if (!dancing) {
      // Even asleep they nod along.
      const nod = calm ? 0 : energy;
      const breath = Math.sin(beat * Math.PI * 0.5 + this.seat) * 0.015;
      body.scale.set(1 - breath, 1 + breath - hit * nod * 0.05 - flat * 0.25, 1);
      body.position.set(0, here ? HIGH : LOW, 0);
      body.rotation.set(0, 0, Math.cos(beat * Math.PI) * 0.05 * nod);
      for (const [i, arm] of [armLeft, armRight].entries()) arm.rotation.z = i === 0 ? -0.35 : 0.35;
      legLeft.rotation.x = legRight.rotation.x = 0;
      return;
    }
    const e = energy;
    const move = Math.floor(beat / 8) % 4;
    // In the wave, everybody is a little later than the one before.
    const own = move === 2 ? beat - this.seat * 0.25 : beat;
    const swing = Math.cos(own * Math.PI);
    const up = Math.abs(Math.sin(own * Math.PI));
    const press = Math.exp(-6 * (own - Math.floor(own)));
    let lean = swing * 0.17;
    let side = 0;
    let yaw = 0;
    let left = 0.5 + swing * 0.5;
    let right = 0.5 - swing * 0.5;
    if (move === 1) {
      side = swing * 0.26;
      lean = -swing * 0.1;
      left = right = swing > 0 ? 2.5 : 0.7;
    } else if (move === 2) left = right = 0.4 + up * 2.3;
    else if (move === 3) {
      yaw = swing * 0.5;
      left = 1.4 + swing * 1.1;
      right = 1.4 - swing * 1.1;
    }
    if (flying) left = right = 2.6;
    const lift = flying ? 0 : up * (move === 2 ? 0.42 : 0.2) * e;
    const squash = flying ? -0.08 : press * 0.17 * e + flat * 0.3;
    group.position.x += side * e;
    group.position.y += lift;
    group.rotation.y += yaw * e;
    body.scale.set(1 + squash * 0.6, 1 - squash, 1);
    body.position.set(0, HIGH - squash * 0.5, 0);
    body.rotation.z = lean * e;
    // Quick but not at once, so that a new move does not jump.
    const ease = 1 - Math.exp(-dt * 16);
    armLeft.rotation.z += (-left * (0.4 + 0.6 * e) - armLeft.rotation.z) * ease;
    armRight.rotation.z += (right * (0.4 + 0.6 * e) - armRight.rotation.z) * ease;
    legLeft.rotation.x = flying ? 0.7 : swing * 0.35 * e;
    legRight.rotation.x = flying ? -0.5 : -swing * 0.35 * e;
  }

  dispose(): void {
    this.sleeping.dispose();
    this.dancing?.dispose();
    this.skin.dispose();
  }
}

/** The eight seat shapes share their arms, feet and limb material for one lobby. */
export class OriginalPack implements CharacterPack {
  readonly id = "original";
  private readonly limb = merge([
    tint(new CapsuleGeometry(0.07, 0.36, 4, 10), LIMB, 0, -0.22, 0),
    tint(new SphereGeometry(0.135, 12, 9), PAPER, 0, -0.5, 0),
  ]);
  private readonly foot = merge([
    tint(new CapsuleGeometry(0.08, 0.34, 4, 10), LIMB, 0, -0.24, 0),
    tint(new SphereGeometry(0.16, 12, 8).scale(1, 0.62, 1.45), PAPER, 0, -0.47, 0.08),
  ]);
  private readonly dark = new MeshPhongMaterial({ vertexColors: true, shininess: 30 });

  create(seat: number): Figure {
    return new OriginalFigure(seat, this.limb, this.foot, this.dark);
  }

  dispose(): void {
    this.limb.dispose();
    this.foot.dispose();
    this.dark.dispose();
  }
}
