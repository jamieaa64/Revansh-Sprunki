import { damp, seatLook } from "@gamerr/kit";
import {
  BoxGeometry,
  CapsuleGeometry,
  CircleGeometry,
  CylinderGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  type MeshStandardMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector2,
} from "three";
import { badge, merge, move, part, size, TIN, turnX, turnY, turnZ } from "./model.ts";

/** Height of a toy without its marker. */
export const TALL = 2.3;

/**
 * One wind-up athlete. It stands on y = 0 and looks towards +z. The marker with the player's shape
 * is a separate object, so that it can stay upright and in front of everything.
 */
export class Toy {
  readonly seat: number;
  readonly root = new Group();
  /** Leans, squashes and jumps. */
  readonly frame = new Group();
  readonly marker = new Group();
  readonly body: Mesh;
  readonly armL: Mesh;
  readonly armR: Mesh;
  readonly legL: Mesh;
  readonly legR: Mesh;
  private readonly key: Mesh;
  private readonly fill: Mesh;
  private full = 1;
  private stride = 0;

  constructor(seat: number, metal: MeshStandardMaterial) {
    this.seat = seat;
    const { color, ink } = seatLook(seat);
    const body = new Mesh(shell(seat, color), metal);
    this.body = body;
    this.armL = new Mesh(arm(color), metal);
    this.armR = new Mesh(arm(color), metal);
    this.legL = new Mesh(leg(), metal);
    this.legR = new Mesh(leg(), metal);
    this.key = new Mesh(windUp(), metal);
    this.armL.position.set(0.6, 1.24, 0);
    this.armR.position.set(-0.6, 1.24, 0);
    this.legL.position.set(0.24, 0.52, 0);
    this.legR.position.set(-0.24, 0.52, 0);
    this.key.position.set(0, 1.05, -0.56);
    this.frame.add(body, this.armL, this.armR, this.legL, this.legR, this.key);
    this.root.add(this.frame);
    this.root.traverse((o) => {
      o.castShadow = true;
    });
    body.receiveShadow = true;

    const back = new Mesh(badge(seat, 0.62), new MeshBasicMaterial({ color: ink, depthTest: false }));
    this.fill = new Mesh(badge(seat, 0.48), new MeshBasicMaterial({ color, depthTest: false }));
    back.renderOrder = 20;
    this.fill.renderOrder = 21;
    this.marker.add(back, this.fill);
  }

  /** Back to standing still. Every pose starts from here. */
  rest(): void {
    this.frame.position.set(0, 0, 0);
    this.frame.rotation.set(0, 0, 0);
    this.frame.scale.set(1, 1, 1);
    this.armL.rotation.set(0, 0, 0.32);
    this.armR.rotation.set(0, 0, -0.32);
    this.legL.rotation.set(0, 0, 0);
    this.legR.rotation.set(0, 0, 0);
  }

  /** Tiny clockwork sway, and a hop when someone presses a button in the warm-up. */
  idle(time: number, hop = 0): void {
    this.rest();
    const t = time * 3 + this.seat * 1.7;
    this.frame.rotation.z = Math.sin(t) * 0.035;
    this.armL.rotation.x = Math.sin(t) * 0.16;
    this.armR.rotation.x = -Math.sin(t) * 0.16;
    if (hop > 0) this.hop(1 - hop / 0.4);
  }

  /** `t` runs from 0 to 1. */
  hop(t: number, height = 1): void {
    this.frame.position.y = 4 * height * t * (1 - t);
    this.armL.rotation.z = 0.4 + Math.sin(t * Math.PI) * 1.9;
    this.armR.rotation.z = -this.armL.rotation.z;
  }

  /** `phase` grows by one with every step. The foot lands on whole numbers. */
  run(phase: number, effort: number): void {
    this.rest();
    const swing = Math.sin(phase * Math.PI) * (0.35 + effort * 0.75);
    this.legL.rotation.x = swing;
    this.legR.rotation.x = -swing;
    this.armL.rotation.x = -swing * 1.2;
    this.armR.rotation.x = swing * 1.2;
    this.frame.position.y = Math.abs(Math.sin(phase * Math.PI)) * 0.2 * effort;
    this.frame.rotation.x = 0.06 + effort * 0.16;
    this.frame.rotation.z = Math.cos(phase * Math.PI) * 0.07;
  }

  /** Runs in steps that fit a speed in units a second. */
  jog(speed: number, dt: number): void {
    this.stride += speed * dt * 0.62;
    this.run(this.stride, Math.min(1, speed / 9));
  }

  leap(t: number, height: number): void {
    this.rest();
    this.frame.position.y = height;
    this.legL.rotation.x = -1.25;
    this.legR.rotation.x = 0.95;
    this.armL.rotation.set(-1.1, 0, 0.9);
    this.armR.rotation.set(0.7, 0, -0.9);
    this.frame.rotation.x = 0.25 - t * 0.3;
  }

  slide(): void {
    this.rest();
    this.frame.scale.set(1.12, 0.52, 1.12);
    this.frame.rotation.x = -0.25;
    this.legL.rotation.x = -1.3;
    this.legR.rotation.x = -1.1;
    this.armL.rotation.x = this.armR.rotation.x = -0.7;
  }

  trip(time: number): void {
    this.rest();
    this.frame.rotation.x = 0.75;
    this.frame.rotation.z = Math.sin(time * 26) * 0.18;
    this.armL.rotation.set(-2.2, 0, 0.9);
    this.armR.rotation.set(-1.9, 0, -0.9);
    this.legR.rotation.x = 0.7;
  }

  cheer(time: number): void {
    this.rest();
    const t = (time * 1.7 + this.seat * 0.21) % 1;
    this.hop(t, 0.6);
    this.armL.rotation.z = 2.5 + Math.sin(time * 13) * 0.25;
    this.armR.rotation.z = -this.armL.rotation.z;
  }

  /** Turns the key. A busy toy turns it faster. */
  wind(speed: number, dt: number): void {
    this.key.rotation.z += speed * dt;
  }

  /** Fills the marker from 0 to 1. */
  charge(amount: number, dt = 1): void {
    this.full += (amount - this.full) * (amount < this.full ? 1 : damp(40, dt));
    this.fill.scale.setScalar(Math.max(0.001, this.full));
  }
}

function shell(seat: number, color: string) {
  // White on a cream plate would vanish.
  const plate = seatLook(seat).shape === "drop" ? TIN.slate : color;
  // A tin barrel, pressed from one sheet, with rolled edges.
  const outline = [
    [0.02, 0.42],
    [0.4, 0.42],
    [0.55, 0.5],
    [0.62, 0.72],
    [0.6, 1.0],
    [0.5, 1.26],
    [0.34, 1.42],
    [0.02, 1.44],
  ].map(([x, y]) => new Vector2(x, y));
  return merge([
    part(new LatheGeometry(outline, 28), color),
    part(new CylinderGeometry(0.632, 0.632, 0.13, 28, 1, true), TIN.cream, move(0, 0.68, 0)),
    part(new TorusGeometry(0.42, 0.045, 8, 28), TIN.brass, turnX(Math.PI / 2), move(0, 0.44, 0)),
    part(new TorusGeometry(0.35, 0.05, 8, 24), TIN.brass, turnX(Math.PI / 2), move(0, 1.42, 0)),
    // The number plate carries the player's shape.
    part(new CircleGeometry(0.34, 28), TIN.cream, turnX(-0.24), move(0, 1.0, 0.63)),
    part(badge(seat, 0.27), plate, turnX(-0.24), move(0, 1.0, 0.645)),
    // Head, cap and painted face.
    part(new SphereGeometry(0.46, 28, 20), "#f0cfa4", size(1, 0.95, 1), move(0, 1.82, 0)),
    part(
      new SphereGeometry(0.485, 28, 12, 0, Math.PI * 2, 0, Math.PI * 0.46),
      color,
      turnX(-0.2),
      move(0, 1.86, -0.02),
    ),
    part(new TorusGeometry(0.475, 0.035, 8, 28), TIN.cream, turnX(Math.PI / 2 - 0.2), move(0, 1.9, -0.03)),
    part(new SphereGeometry(0.09, 12, 10), TIN.brass, move(0, 2.36, -0.1)),
    ...[-1, 1].flatMap((side) => [
      part(new SphereGeometry(0.066, 12, 10), TIN.dark, size(1, 1.35, 0.5), move(side * 0.16, 1.8, 0.43)),
      part(new CircleGeometry(0.075, 14), "#e0785a", turnY(side * 0.62), move(side * 0.275, 1.67, 0.372)),
      part(new CylinderGeometry(0.06, 0.06, 0.12, 12), TIN.brass, turnZ(Math.PI / 2), move(side * 0.58, 1.24, 0)),
    ]),
    part(new TorusGeometry(0.1, 0.02, 6, 14, Math.PI), TIN.dark, turnZ(Math.PI), move(0, 1.68, 0.445)),
  ]);
}

const arm = (color: string) =>
  merge([
    part(new CapsuleGeometry(0.09, 0.42, 4, 10), color, move(0, -0.26, 0)),
    part(new SphereGeometry(0.14, 14, 10), TIN.cream, move(0, -0.58, 0)),
  ]);

const leg = () =>
  merge([
    part(new CylinderGeometry(0.1, 0.1, 0.36, 12), TIN.slate, move(0, -0.16, 0)),
    part(new SphereGeometry(0.2, 16, 10), TIN.dark, size(0.95, 0.72, 1.5), move(0, -0.38, 0.08)),
    part(new BoxGeometry(0.34, 0.06, 0.56), TIN.cream, move(0, -0.5, 0.08)),
  ]);

const windUp = () =>
  merge([
    part(new CylinderGeometry(0.05, 0.05, 0.36, 10), TIN.brass, turnX(Math.PI / 2), move(0, 0, -0.14)),
    ...[-1, 1].map((side) => part(new TorusGeometry(0.17, 0.055, 8, 18), TIN.brass, move(side * 0.2, 0, -0.36))),
  ]);
