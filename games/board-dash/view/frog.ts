import { angleTo, damp, seatLook } from "@gamerr/kit";
import {
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  SphereGeometry,
  TorusGeometry,
} from "three";
import { merge, seatShape, tint } from "./shapes.ts";

/** Where a frog is in this picture. `spin` turns it over, for a frog that was pushed. */
export interface Pose {
  x: number;
  y: number;
  z: number;
  spin: number;
  /** Direction to look, or null to keep it. */
  face: number | null;
}

/** A glazed garden frog. It faces +x. The player's shape floats above it. */
export class Frog {
  readonly group = new Group();
  readonly marker = new Group();
  readonly body: Mesh;
  private readonly tongue: Mesh;
  private squash = 0;
  private wasUp = false;

  constructor(seat: number) {
    const { color, ink } = seatLook(seat);
    const cream = "#f4ead2";
    const dark = "#15181a";
    const ball = (r: number, w = 12, h = 8) => new SphereGeometry(r, w, h);
    this.body = new Mesh(
      merge([
        tint(ball(0.36, 20, 12).scale(1.1, 0.86, 1), color, 0, 0.33, 0),
        tint(ball(0.29, 14, 10).scale(1, 0.86, 0.95), cream, 0.12, 0.27, 0),
        tint(ball(0.29, 18, 12).scale(1.05, 0.74, 1.12), color, 0.16, 0.56, 0),
        tint(new TorusGeometry(0.235, 0.018, 4, 14, 2.3).rotateZ(-1.15).rotateX(Math.PI / 2), dark, 0.2, 0.52, 0),
        ...[1, -1].flatMap((s) => [
          tint(ball(0.135), color, 0.16, 0.78, s * 0.17),
          tint(ball(0.1), "#ffffff", 0.225, 0.8, s * 0.18),
          tint(ball(0.058, 12, 8), dark, 0.292, 0.81, s * 0.18),
          tint(ball(0.21).scale(1.2, 0.85, 0.62), color, -0.13, 0.2, s * 0.33),
          tint(ball(0.12, 12, 8).scale(1.6, 0.4, 0.9), color, 0.1, 0.05, s * 0.42),
          tint(new CylinderGeometry(0.06, 0.075, 0.3, 10), color, 0.3, 0.17, s * 0.19),
          tint(ball(0.1, 12, 8).scale(1.3, 0.4, 1), color, 0.36, 0.04, s * 0.2),
        ]),
      ]),
      new MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.22,
        emissive: color,
        emissiveIntensity: 0.16,
      }),
    );
    this.body.castShadow = true;
    // One unit long, from the mouth forwards.
    this.tongue = new Mesh(
      merge([
        tint(new CylinderGeometry(0.05, 0.05, 1, 8).rotateZ(Math.PI / 2), "#f08a94", 0.5, 0, 0),
        tint(ball(0.1, 10, 8), "#f08a94", 1, 0, 0),
      ]),
      new MeshBasicMaterial({ vertexColors: true }),
    );
    this.tongue.position.set(0.4, 0.5, 0);
    this.tongue.visible = false;
    this.group.add(this.body, this.tongue);

    const flat = (size: number, paint: string, order: number) => {
      const mesh = new Mesh(seatShape(seat, size), new MeshBasicMaterial({ color: paint, depthTest: false }));
      mesh.renderOrder = order;
      return mesh;
    };
    this.marker.add(flat(0.3, ink, 20), flat(0.22, color, 21));
  }

  /** `reach` is how far the tongue is out, in units. `big` makes the shape larger, 0 to 1. */
  update(pose: Pose, dt: number, time: number, reach: number, big: number): void {
    const up = pose.y > 0.04;
    if (this.wasUp && !up) this.squash = 1;
    this.wasUp = up;
    this.squash = Math.max(0, this.squash - dt * 5);
    this.group.position.set(pose.x, pose.y, pose.z);
    if (pose.face !== null) this.group.rotation.y += angleTo(this.group.rotation.y, pose.face) * damp(16, dt);
    const s = Math.sin(this.squash * Math.PI) * 0.22 - (up ? 0.1 : 0) + Math.sin(time * 2.6 + pose.x) * 0.015;
    this.body.scale.set(1 + s * 0.6, 1 - s, 1 + s * 0.6);
    this.body.rotation.z = pose.spin;
    this.tongue.visible = reach > 0.05;
    this.tongue.scale.set(Math.max(0.05, reach), 1, 1);
    this.marker.position.set(pose.x, pose.y + 1.32 + big * 0.2, pose.z - 0.1);
    this.marker.scale.setScalar(1 + big * 0.7);
  }
}
