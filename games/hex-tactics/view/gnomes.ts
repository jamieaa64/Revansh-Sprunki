import { angleTo, damp, seatLook } from "@gamerr/kit";
import {
  type BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  type MeshStandardMaterial,
  RingGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from "three";
import { KINDS, type Kind } from "../sim/rules.ts";
import { glazed } from "./lawn.ts";
import { merge, tint } from "./shapes.ts";

const SKIN = "#f2b48c";
const BEARD = "#fbf5e8";

/** A gnome that looks along +z, with hat and coat in the colour of its player. */
function person(color: string, y: number, size: number, coat = true): BufferGeometry[] {
  const parts = [
    tint(new SphereGeometry(0.15, 12, 9), SKIN, 0, 0.44, 0),
    tint(new SphereGeometry(0.048, 7, 6), "#e88f6a", 0, 0.45, 0.155),
    tint(new SphereGeometry(0.022, 5, 4), "#1b1a17", -0.06, 0.5, 0.135),
    tint(new SphereGeometry(0.022, 5, 4), "#1b1a17", 0.06, 0.5, 0.135),
    tint(new ConeGeometry(0.14, 0.3, 10).rotateX(Math.PI).scale(1, 1, 0.6), BEARD, 0, 0.27, 0.1),
    tint(new SphereGeometry(0.075, 7, 5).scale(1.5, 0.5, 0.8), BEARD, 0, 0.4, 0.135),
    // A tall hat, bent a little, is what everyone sees from above.
    tint(new CylinderGeometry(0.19, 0.205, 0.07, 14), BEARD, 0, 0.55, -0.01),
    tint(new ConeGeometry(0.19, 0.34, 14), color, 0, 0.73, -0.015),
    tint(new ConeGeometry(0.095, 0.24, 10).rotateX(-0.35), color, 0, 0.93, -0.05),
  ];
  if (coat)
    parts.push(
      tint(new CylinderGeometry(0.12, 0.2, 0.32, 12), color, 0, 0.2, 0),
      tint(new CylinderGeometry(0.185, 0.19, 0.05, 12), "#3a2a20", 0, 0.14, 0),
      tint(new SphereGeometry(0.08, 7, 5).scale(1, 0.6, 1.4), "#3a2a20", -0.09, 0.03, 0.05),
      tint(new SphereGeometry(0.08, 7, 5).scale(1, 0.6, 1.4), "#3a2a20", 0.09, 0.03, 0.05),
    );
  for (const p of parts) p.scale(size, size, size).translate(0, y, 0);
  return parts;
}

function build(kind: Kind, color: string, gearOnly = false): BufferGeometry {
  switch (kind) {
    case "pot":
      return merge([
        ...(gearOnly ? [] : person(color, 0.14, 1, false)),
        tint(new CylinderGeometry(0.31, 0.21, 0.4, 16), "#c8683e", 0, 0.2, 0),
        tint(new CylinderGeometry(0.36, 0.35, 0.12, 16), "#d9794c", 0, 0.41, 0),
        tint(new CylinderGeometry(0.292, 0.262, 0.1, 16), color, 0, 0.24, 0),
        tint(new SphereGeometry(0.085, 8, 6), "#f6ead0", -0.38, 0.4, 0.08),
        tint(new SphereGeometry(0.085, 8, 6), "#f6ead0", 0.38, 0.4, 0.08),
      ]);
    case "slinger":
      return merge([
        ...(gearOnly ? [] : person(color, 0, 1)),
        tint(new CylinderGeometry(0.032, 0.036, 0.36, 7), "#8a5a30", 0.29, 0.36, 0.1),
        tint(new CylinderGeometry(0.026, 0.03, 0.28, 7).rotateZ(-0.5), "#8a5a30", 0.355, 0.64, 0.1),
        tint(new CylinderGeometry(0.026, 0.03, 0.28, 7).rotateZ(0.5), "#8a5a30", 0.225, 0.64, 0.1),
        tint(new CylinderGeometry(0.012, 0.012, 0.28, 5).rotateZ(Math.PI / 2), "#33241c", 0.29, 0.74, 0.1),
        tint(new SphereGeometry(0.06, 8, 6), "#b07a35", 0.29, 0.74, 0.12),
        tint(new SphereGeometry(0.06, 7, 5), SKIN, 0.24, 0.3, 0.09),
      ]);
    case "frog": {
      const skin = "#b7b04a";
      const leg = (side: number) => [
        tint(new SphereGeometry(0.14, 9, 7).scale(0.8, 0.8, 1.3), "#a39c3c", side * 0.25, 0.13, -0.08),
        tint(new SphereGeometry(0.08, 7, 5).scale(1.2, 0.4, 1.8), "#a39c3c", side * 0.27, 0.03, 0.16),
        tint(new SphereGeometry(0.085, 9, 7), skin, side * 0.11, 0.38, 0.22),
        tint(new SphereGeometry(0.062, 8, 6), "#fff8ec", side * 0.115, 0.4, 0.265),
        tint(new SphereGeometry(0.034, 6, 5), "#1b1a17", side * 0.115, 0.405, 0.315),
      ];
      return merge([
        ...(gearOnly ? [] : person(color, 0.27, 0.78)),
        tint(new SphereGeometry(0.25, 14, 10).scale(1, 0.75, 1.25), skin, 0, 0.2, 0.03),
        tint(new SphereGeometry(0.2, 12, 8).scale(1, 0.6, 1.1), "#e9e0a8", 0, 0.14, 0.12),
        ...leg(-1),
        ...leg(1),
      ]);
    }
    case "hose":
      return merge([
        ...(gearOnly ? [] : person(color, 0, 1)),
        tint(new TorusGeometry(0.17, 0.05, 7, 16), "#2c8f86", 0, 0.32, -0.2),
        tint(new TorusGeometry(0.1, 0.045, 7, 14), "#37a79c", 0, 0.32, -0.22),
        tint(new CylinderGeometry(0.045, 0.045, 0.34, 8).rotateX(Math.PI / 2), "#2c8f86", 0.24, 0.27, 0.02),
        tint(new CylinderGeometry(0.1, 0.05, 0.24, 10).rotateX(Math.PI / 2), "#e0ad3a", 0.24, 0.27, 0.27),
        tint(new CylinderGeometry(0.11, 0.11, 0.04, 10).rotateX(Math.PI / 2), "#f0c65a", 0.24, 0.27, 0.39),
        tint(new SphereGeometry(0.06, 7, 5), SKIN, 0.22, 0.32, 0.12),
      ]);
  }
}

/** The models of one player, shared by all of the player's gnomes. */
export class Wardrobe {
  readonly models: Record<Kind, BufferGeometry>;
  readonly gear: Record<Kind, BufferGeometry>;
  constructor(seat: number) {
    const { color } = seatLook(seat);
    this.gear = Object.fromEntries(KINDS.map((k) => [k, build(k, color, true)])) as Record<Kind, BufferGeometry>;
    this.models = Object.fromEntries(KINDS.map((k) => [k, build(k, color)])) as Record<Kind, BufferGeometry>;
  }
  dispose(): void {
    for (const model of Object.values(this.gear)) model.dispose();
    for (const model of Object.values(this.models)) model.dispose();
  }
}

/** One gnome as drawn. The view moves it to where the match says it is. */
export class Figure {
  readonly root = new Group();
  readonly rider = new Group();
  private readonly gear: Wardrobe["gear"];
  readonly body: Mesh<BufferGeometry, MeshStandardMaterial>;
  readonly at = new Vector3();
  private readonly models: Wardrobe["models"];
  private kind: Kind;
  private facing = 0;
  private readonly mood = Math.random() * 6;
  goal = 0;
  /** 1 right after a hit. Fades. */
  flash = 0;
  squash = 0;
  /** Seconds since it was knocked out, or -1. */
  gone = -1;
  sinks = false;
  /** Where it will be knocked out, until the picture shows that. Then -1. */
  doomed = -1;
  /** What the picture has shown so far, which can be behind the match. */
  health = 0;

  constructor(wardrobe: Wardrobe, seat: number, kind: Kind, shadows: boolean) {
    this.models = wardrobe.models;
    this.gear = wardrobe.gear;
    this.kind = kind;
    this.body = new Mesh(this.models[kind], glazed());
    this.body.castShadow = shadows;
    this.body.receiveShadow = false;
    const ring = new Mesh(new RingGeometry(0.3, 0.42, 28).rotateX(-Math.PI / 2), glazed());
    const { color } = seatLook(seat);
    ring.material.vertexColors = false;
    ring.material.color.set(color);
    ring.position.y = 0.015;
    this.body.add(this.rider);
    this.root.add(this.body, ring);
  }

  wear(kind: Kind): void {
    if (this.kind === kind) return;
    this.kind = kind;
  }

  face(x: number, z: number): void {
    if (Math.hypot(x, z) > 0.01) this.goal = Math.atan2(x, z);
  }

  turnNow(): void {
    this.facing = this.goal;
  }

  update(dt: number, clock: number, lift: number, still: boolean): void {
    this.flash = Math.max(0, this.flash - dt * 3.5);
    this.squash *= 1 - damp(9, dt);
    this.facing += angleTo(this.facing, this.goal) * damp(12, dt);
    const breath = still ? 0 : Math.sin(clock * 2.6 + this.mood) * 0.018;
    const tall = 1 + breath - this.squash * 0.35 + Math.min(0.12, lift * 0.12);
    this.root.position.copy(this.at);
    this.body.geometry = (this.rider.children.length ? this.gear : this.models)[this.kind];
    this.rider.position.y = this.kind === "frog" ? 0.28 : this.kind === "pot" ? 0.22 : 0;
    this.body.position.y = lift;
    this.body.rotation.set(0, this.facing, still ? 0 : Math.sin(clock * 1.7 + this.mood) * 0.03);
    this.body.scale.set(1 + (1 - tall) * 0.6, tall, 1 + (1 - tall) * 0.6);
    this.body.material.emissive.setScalar(this.flash * 0.7);
    if (this.gone < 0) return;
    this.gone += dt;
    const t = this.gone;
    if (this.sinks) {
      this.body.position.y = 0.25 * Math.sin(Math.min(1, t * 2.4) * Math.PI) - Math.max(0, t - 0.25) * 1.3;
      this.body.rotation.x = Math.min(1.4, t * 3);
    } else {
      this.body.position.y = 2.4 * t - 3.4 * t * t;
      this.body.rotation.x = -t * 7;
      this.body.scale.multiplyScalar(Math.max(0.01, 1 - Math.max(0, t - 0.45) * 2.5));
    }
  }
}
