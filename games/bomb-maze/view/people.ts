import { angleTo, damp, seatLook } from "@gamerr/kit";
import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  RingGeometry,
  SphereGeometry,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { Player } from "../sim/index.ts";
import { RULES } from "../sim/rules.ts";
import { DIRS, MID_C, MID_R } from "../sim/tables.ts";
import { merge, parcelShape, seatShape, tint } from "./shapes.ts";

/** A walking match. The head has the player's colour, and their shape floats above it. */
export class Person {
  readonly group = new Group();
  readonly marker = new Group();
  readonly figure: Mesh;
  readonly body = new Group();
  private readonly legs: Mesh[];
  private readonly pack: Mesh;
  private readonly shield: Mesh;
  private stride = 0;
  private burnt = 0;

  constructor(seat: number) {
    const { color, ink } = seatLook(seat);
    const wood = "#ecd2a0";
    const paint = new MeshLambertMaterial({ vertexColors: true, emissive: color, emissiveIntensity: 0.22 });
    // Faces +x.
    const figure = new Mesh(
      merge([
        tint(new RoundedBoxGeometry(0.24, 0.52, 0.26, 2, 0.05), wood, 0, 0.46, 0),
        tint(new BoxGeometry(0.28, 0.1, 0.3), color, 0, 0.36, 0),
        tint(new SphereGeometry(0.34, 20, 14).scale(1, 1.12, 1), color, 0, 0.94, 0),
        ...[0.13, -0.13].flatMap((z) => [
          tint(new SphereGeometry(0.105, 12, 8).scale(0.6, 1.2, 1), "#ffffff", 0.29, 0.98, z),
          tint(new SphereGeometry(0.055, 10, 8).scale(0.6, 1.2, 1), "#14110f", 0.345, 0.98, z),
          tint(new BoxGeometry(0.1, 0.3, 0.08), wood, 0.03, 0.48, z * 1.6),
        ]),
      ]),
      paint,
    );
    figure.castShadow = true;
    const leg = merge([
      tint(new BoxGeometry(0.1, 0.24, 0.1), wood, 0, -0.1, 0),
      tint(new RoundedBoxGeometry(0.2, 0.09, 0.13, 1, 0.03), "#2a2220", 0.04, -0.2, 0),
    ]);
    this.legs = [0.09, -0.09].map((z) => {
      const mesh = new Mesh(leg, new MeshLambertMaterial({ vertexColors: true }));
      mesh.position.set(0, 0.25, z);
      return mesh;
    });
    this.pack = new Mesh(parcelShape(0.62), new MeshLambertMaterial({ vertexColors: true }));
    this.pack.position.set(-0.26, 0.4, 0);
    this.figure = figure;
    this.body.add(figure, this.pack);
    this.shield = new Mesh(
      new RingGeometry(0.42, 0.54, 28).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ color: "#fff8ec", transparent: true, depthWrite: false }),
    );
    this.shield.position.y = 0.05;
    this.group.add(this.body, ...this.legs, this.shield);

    const flat = (size: number, paper: string, order: number) => {
      const mesh = new Mesh(seatShape(seat, size), new MeshBasicMaterial({ color: paper, depthTest: false }));
      mesh.renderOrder = order;
      return mesh;
    };
    this.marker.add(flat(0.36, ink, 20), flat(0.27, color, 21));
  }

  /** `aside` moves people apart who share a square, for the eye only. */
  update(p: Readonly<Player>, dt: number, ahead: number, big: number, playing: boolean, aside: number): void {
    this.burnt = p.alive ? 0 : this.burnt + dt;
    this.group.visible = p.alive || (this.burnt > 0 && this.burnt < 0.5);
    this.marker.visible = p.alive;
    if (!this.group.visible) return;
    const moving = playing && p.alive;
    const x = p.x - MID_C + (moving ? p.vx * ahead : 0);
    const z = p.y - MID_R + (moving ? p.vy * ahead : 0);
    const air = p.hop > 0 ? Math.sin((1 - p.hop / RULES.hopSeconds) * Math.PI) * 1.3 : 0;
    this.group.position.set(x + aside * 0.22, air, z);
    const [dx, dy] = DIRS[p.dir] as readonly [number, number];
    this.group.rotation.y += angleTo(this.group.rotation.y, -Math.atan2(dy, dx)) * damp(20, dt);
    const speed = Math.hypot(p.vx, p.vy);
    const run = moving && speed > 0.5 && p.hop === 0;
    this.stride = run ? this.stride + dt * speed * 4.2 : 0;
    this.legs.forEach((leg, i) => {
      leg.rotation.z = run ? Math.sin(this.stride + i * Math.PI) * 0.9 : 0;
    });
    this.body.position.y = run ? Math.abs(Math.sin(this.stride)) * 0.07 : 0;
    this.body.rotation.z += ((run ? -0.2 : 0) - this.body.rotation.z) * damp(18, dt);
    this.body.rotation.x = run ? Math.sin(this.stride) * 0.1 : 0;
    // A knocked out match topples and shrinks.
    this.group.rotation.x = p.alive ? 0 : this.burnt * 3.4;
    this.group.scale.setScalar(p.alive ? 1.18 : Math.max(0.01, 1.2 - this.burnt * 2.2));
    this.pack.visible = p.trick !== null;
    this.shield.visible = p.alive && p.shield > 0;
    if (this.shield.visible) {
      const beat = 0.5 + 0.5 * Math.sin(p.shield * 14);
      this.shield.scale.setScalar(1 + beat * 0.16);
      (this.shield.material as MeshBasicMaterial).opacity = 0.45 + beat * 0.45;
    }
    this.marker.position.set(x + aside * 0.62, 1.62 + air + big * 0.3, z - 0.4);
    this.marker.scale.setScalar(1 + big * 0.8);
  }
}

/** A little gold crown for the leader. */
export function buildCrown(): Mesh {
  const gold = "#ffcf3f";
  const tips = Array.from({ length: 5 }, (_, i) => {
    const a = (i / 5) * Math.PI * 2;
    return tint(new CylinderGeometry(0, 0.1, 0.24, 6), gold, Math.cos(a) * 0.23, 0.18, Math.sin(a) * 0.23);
  });
  const crown = new Mesh(
    merge([tint(new CylinderGeometry(0.29, 0.26, 0.15, 16), gold), ...tips]),
    new MeshLambertMaterial({ vertexColors: true, emissive: "#a86a00", emissiveIntensity: 0.6 }),
  );
  crown.castShadow = true;
  return crown;
}
