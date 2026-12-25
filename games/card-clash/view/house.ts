import { damp, seatLook } from "@gamerr/kit";
import {
  type BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  SphereGeometry,
} from "three";
import { badge, board, merge, tint } from "./shapes.ts";

export type Mood = "in" | "peek" | "out" | "proud";

/** One player's cuckoo clock, about 1.7 wide and 1.9 high, with their bird in the door. */
export class House {
  readonly group = new Group();
  mood: Mood = "in";
  readonly bird = new Group();
  private readonly wings: Mesh[];
  private readonly beak: Mesh;
  private readonly toCenter: number;
  private out = 0;
  private cry = 0;
  private hurt = 0;
  private time = Math.random() * 9;

  constructor(seat: number, toCenter: number, shadows: boolean) {
    this.toCenter = toCenter;
    const { color, shape, ink } = seatLook(seat);
    const deep = `#${new Color(color).multiplyScalar(0.45).getHexString()}`;
    const paint = new MeshStandardMaterial({ vertexColors: true, roughness: 0.62 });
    const house = new Mesh(houseShape(color, deep, badge(shape, 0.17, 0.05), ink), paint);
    const body = new Mesh(birdShape(color), paint);
    const wing = new SphereGeometry(0.2, 12, 8).scale(0.4, 1, 0.75);
    this.wings = [-1, 1].map((side) => {
      const mesh = new Mesh(tint(wing.clone().translate(0, -0.12, 0), deep), paint);
      mesh.position.set(side * 0.3, 0.08, 0);
      return mesh;
    });
    wing.dispose();
    this.beak = new Mesh(tint(new ConeGeometry(0.075, 0.24, 10).rotateX(Math.PI / 2 + 0.3), "#f0a02c"), paint);
    this.beak.position.set(0, 0.13, 0.4);
    this.bird.add(body, ...this.wings, this.beak);
    this.group.add(house, this.bird);
    for (const mesh of [house, body, ...this.wings]) mesh.castShadow = shadows;
    house.receiveShadow = shadows;
  }

  call(): void {
    this.cry = 1;
  }

  hit(): void {
    this.hurt = 1;
  }

  update(dt: number, still: boolean): void {
    this.time += dt;
    const goal =
      this.cry > 0.35 || this.mood === "out" || this.mood === "proud" ? 1 : this.mood === "peek" ? 0.5 : 0.12;
    this.out += (goal - this.out) * damp(16, dt);
    this.cry = Math.max(0, this.cry - dt * 1.6);
    this.hurt = Math.max(0, this.hurt - dt * 1.7);
    const bounce = still ? 0 : this.mood === "proud" ? Math.abs(Math.sin(this.time * 9)) * 0.16 : 0;
    this.bird.position.set(
      this.toCenter * this.out * 0.12 + (still ? 0 : Math.sin(this.hurt * 34) * this.hurt * 0.14),
      0.06 + bounce - this.hurt * 0.08,
      0.02 + this.out * 0.85,
    );
    this.bird.rotation.set(0.1 - this.cry * 0.35, this.toCenter * (0.25 + this.out * 0.5), this.hurt * 0.5);
    this.bird.scale.setScalar(0.86 + this.out * 0.26);
    this.beak.scale.setScalar(1 + (this.cry > 0 ? Math.abs(Math.sin(this.cry * 9)) * 0.7 : 0));
    const flap = this.mood === "proud" ? 0.5 + Math.sin(this.time * 18) * 0.5 : Math.max(this.cry, this.hurt);
    this.wings.forEach((wing, i) => {
      wing.rotation.z = (i === 0 ? -1 : 1) * (0.15 + flap * 1.5);
    });
  }
}

function houseShape(color: string, deep: string, sign: BufferGeometry, ink: string): BufferGeometry {
  const wood = "#7a4a2c";
  const dark = "#4b2a1a";
  const arch: [number, number][] = [[-0.38, -0.36]];
  for (let i = 0; i <= 12; i++) {
    const a = Math.PI - (i / 12) * Math.PI;
    arch.push([Math.cos(a) * 0.38, 0.1 + Math.sin(a) * 0.38]);
  }
  arch.push([0.38, -0.36]);
  const roof = (side: number) =>
    board(
      [
        [0, 1.06],
        [side * 1.02, 0.28],
        [side * 0.94, 0.12],
        [0, 0.83],
      ].map(([x, y]) => [x as number, y as number] as const),
      0.95,
      0.03,
    );
  const planks = [-0.52, -0.26, 0, 0.26, 0.52].map((x) =>
    tint(
      board(
        [
          [x - 0.125, -0.82],
          [x + 0.125, -0.82],
          [x + 0.125, 0.86 - Math.abs(x) * 0.78],
          [x - 0.125, 0.86 - Math.abs(x) * 0.78],
        ],
        0.42,
        0.012,
      ),
      x === 0 || Math.abs(x) > 0.5 ? wood : "#86532f",
      0,
      0,
      -0.4,
    ),
  );
  // A carved edge below the roof, a frame around the door and a perch.
  const frame = arch.map(([x, y]) => [x * 1.24, y < -0.3 ? y - 0.02 : 0.1 + (y - 0.1) * 1.24] as const);
  return merge([
    ...planks,
    tint(roof(-1), color, 0, 0, -0.42),
    tint(roof(1), color, 0, 0, -0.42),
    tint(board(frame, 0.06, 0.015), color, 0, 0, 0.02),
    tint(board(arch, 0.02, 0.001), "#170d12", 0, 0, 0.09),
    tint(
      board(
        [
          [-0.62, -0.46],
          [0.62, -0.46],
          [0.62, -0.36],
          [-0.62, -0.36],
        ],
        0.34,
        0.015,
      ),
      dark,
      0,
      0,
      0.02,
    ),
    tint(new CylinderGeometry(0.235, 0.235, 0.06, 28).rotateX(Math.PI / 2), "#fff3d8", 0, -0.66, 0.08),
    tint(sign, color === "#f7f1e3" ? "#4a4452" : color, 0, -0.66, 0.1),
    ...[-1, 1].map((side) => tint(new SphereGeometry(0.09, 10, 8), deep, side * 0.98, 0.14, 0.3)),
    tint(new SphereGeometry(0.11, 12, 8), ink === "#1b1a17" ? "#e9b44c" : "#fff3d8", 0, 1.06, 0.3),
  ]);
}

function birdShape(color: string): BufferGeometry {
  const cream = "#fff3d8";
  const eyes = [-1, 1].flatMap((side) => [
    tint(new SphereGeometry(0.085, 12, 8), "#ffffff", side * 0.13, 0.25, 0.27),
    tint(new SphereGeometry(0.047, 10, 8), "#15101a", side * 0.125, 0.255, 0.34),
  ]);
  return merge([
    tint(new SphereGeometry(0.33, 20, 14).scale(1, 1.05, 0.95), color, 0, -0.05, 0),
    tint(new SphereGeometry(0.25, 16, 12).scale(0.95, 1, 0.7), cream, 0, -0.12, 0.17),
    tint(new SphereGeometry(0.27, 18, 12), color, 0, 0.2, 0.08),
    ...eyes,
    ...[-0.09, 0, 0.09].map((x) =>
      tint(new ConeGeometry(0.045, 0.2, 8).rotateZ(-x * 5), color, x * 1.3, 0.5 - Math.abs(x) * 0.5, 0.06),
    ),
  ]);
}
