import { clamp, damp } from "@gamerr/kit";
import { type BufferGeometry, Group, Mesh, MeshBasicMaterial } from "three";
import type { Goat } from "../sim/index.ts";
import { goatDrawings } from "./drawings.ts";
import { Sheet } from "./sheet.ts";

/** Goats look bigger than they are, so that a near miss is a miss. */
const BIG = 1.22;

const HIPS = [
  [-0.4, 0],
  [0.36, 2.2],
  [-0.3, 3.4],
  [0.44, 5.4],
] as const;

/** One goat made of seven pieces of paper. */
export class GoatFigure {
  readonly group = new Group();
  readonly marker: Mesh;
  readonly tilt = new Group();
  readonly costume = new Group();
  private readonly body: Mesh;
  private readonly head: Mesh;
  private readonly dazed: Mesh;
  private readonly legs: Mesh[];
  private readonly shame: Mesh;
  private readonly material: MeshBasicMaterial;
  private angle = 0;
  private turn = 1;
  private squash = 1;
  private stride = 0;
  private nod = 0;

  constructor(seat: number, order: number, bell: BufferGeometry, props: MeshBasicMaterial) {
    const sheet = new Sheet(goatDrawings(seat), 1024, 256, 124);
    this.material = new MeshBasicMaterial({ map: sheet.texture, transparent: true, depthWrite: false });
    const piece = (name: "body" | "head" | "dazed" | "leg" | "marker", layer: number) => {
      const mesh = new Mesh(sheet.piece(name), this.material);
      mesh.renderOrder = 6 + order * 0.1 + layer * 0.01;
      return mesh;
    };
    this.legs = HIPS.map(([x], i) => {
      const leg = piece("leg", i < 2 ? 0 : 2);
      leg.position.set(x, 0.42 - 0.62, 0);
      return leg;
    });
    this.body = piece("body", 1);
    this.head = piece("head", 4);
    this.dazed = piece("dazed", 4);
    this.head.position.set(0.56, 0.2, 0);
    this.dazed.position.copy(this.head.position);
    this.shame = new Mesh(bell, props);
    this.shame.renderOrder = 6 + order * 0.1 + 0.05;
    this.shame.position.set(0.5, -0.12, 0);
    this.shame.scale.setScalar(1.15);
    this.marker = piece("marker", 9);
    this.marker.renderOrder = 7.5 + order * 0.01;
    this.tilt.add(this.costume);
    this.costume.add(...this.legs.slice(0, 2), this.body, ...this.legs.slice(2), this.shame, this.head, this.dazed);
    this.tilt.position.y = 0.66;
    this.group.add(this.tilt);
    this.group.scale.setScalar(BIG);
  }

  update(g: Readonly<Goat>, x: number, y: number, dt: number, time: number, guilty: boolean, cheer: number): void {
    const dizzy = g.dizzy > 0;
    const air = g.on === null;
    const speed = Math.abs(g.vx);
    const seed = g.seat * 1.7;
    this.turn += (g.face - this.turn) * damp(22, dt);
    const flip = Math.abs(this.turn) < 0.15 ? 0.15 * Math.sign(this.turn || 1) : this.turn;

    let angle = 0;
    let lift = 0;
    if (dizzy) {
      angle = Math.PI * 0.96;
      lift = air ? 0 : -0.2;
    } else if (g.holding && air) angle = 1.15;
    else if (g.holding) angle = -0.16;
    else if (g.hanging) angle = clamp(0.75 + g.vx * g.face * 0.07 + Math.sin(time * 5 + seed) * 0.12, -0.4, 1.7);
    else if (air) angle = clamp(g.vy * 0.035, -0.6, 0.5);
    else angle = -clamp(speed * 0.012, 0, 0.1);
    this.angle += (angle - this.angle) * damp(dizzy ? 12 : 16, dt);

    const stretch = air ? 1 + clamp(Math.abs(g.vy) * 0.008, 0, 0.16) : g.holding ? 0.9 : 1;
    this.squash += (stretch - this.squash) * damp(20, dt);
    const hop = cheer > 0 ? Math.abs(Math.sin(time * 6 + seed)) * 0.7 * cheer : 0;
    this.stride += speed * dt * 2.1;
    const bob = !air && speed > 1 ? Math.abs(Math.sin(this.stride)) * 0.09 : Math.sin(time * 2.6 + seed) * 0.015;

    this.group.position.set(x, y + hop, 0.5);
    this.tilt.position.y = 0.66 + bob + lift - (g.holding ? 0.1 : 0);
    this.tilt.rotation.z = this.angle * (this.turn < 0 ? -1 : 1);
    this.tilt.scale.set(flip * (2 - this.squash), this.squash, 1);

    HIPS.forEach(([, phase], i) => {
      const leg = this.legs[i] as Mesh;
      const front = i % 2 === 1 ? 1 : -1;
      let bend: number;
      if (dizzy) bend = Math.sin(time * 9 + phase + seed) * 0.35;
      else if (g.holding) bend = front * 0.5;
      else if (g.hanging) bend = Math.sin(time * (g.kickWait > 0 ? 26 : 7) + phase) * (g.kickWait > 0 ? 0.9 : 0.35);
      else if (air) bend = g.vy > 0 ? front * 0.75 : front * 0.3 + Math.sin(time * 16 + phase) * 0.25;
      else bend = speed > 0.6 ? Math.sin(this.stride + phase) * clamp(speed / 5, 0.2, 0.85) : 0;
      leg.rotation.z = bend;
    });

    const nod = g.holding
      ? -0.45
      : g.hanging
        ? 0.25
        : air
          ? 0.15
          : Math.sin(this.stride * 2) * 0.06 * Math.min(1, speed);
    this.nod += (nod - this.nod) * damp(14, dt);
    this.head.rotation.z = this.dazed.rotation.z = this.nod + (dizzy ? Math.sin(time * 5) * 0.2 : 0);
    this.head.visible = !dizzy;
    this.dazed.visible = dizzy;
    this.shame.visible = guilty;
    this.shame.rotation.z = Math.sin(time * 9 + seed) * clamp(speed * 0.06, 0.04, 0.4) - this.angle * 0.6;
    this.marker.position.set(x, y + hop + (dizzy ? 2 : 2.5) + (g.hanging ? 0.25 : 0), 0.6);
  }

  dispose(): void {
    this.material.map?.dispose();
    this.material.dispose();
  }
}
