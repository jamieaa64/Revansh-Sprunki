import { damp, seatLook, shapePoints } from "@gamerr/kit";
import {
  BoxGeometry,
  type BufferGeometry,
  CapsuleGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshMatcapMaterial,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  type Texture,
  TorusGeometry,
  Vector2,
} from "three";
import { bake } from "./bake.ts";
import { at, DISTANCE } from "./gallery.ts";

const DEPTH = 5;
const HAIR = ["#2b1c18", "#d9a75c", "#4a2a1c", "#1d1b22", "#8e3b1f", "#c9c2bd", "#5b3a26", "#2a2320"];
const SKIN = ["#e8b48e", "#8a5638", "#f0c7a4", "#b97a50", "#f0c7a4", "#6f432c", "#d79c74", "#b97a50"];

export type Mood = "watching" | "drawing" | "done";

/** One visitor of the gallery, seen from behind, in the colour and with the shape of their seat. */
export class Critic {
  readonly group = new Group();
  private readonly head = new Group();
  private readonly body = new Group();
  private readonly visitor = new Group();
  private readonly marker = new Group();
  private quiet = false;
  private readonly pencil = new Group();
  private readonly restX: number;
  private readonly restY: number;
  private readonly seat: number;
  private hop = 0;
  private shake = 0;
  private raised = 0;

  constructor(seat: number, px: number, clay: Texture) {
    this.seat = seat;
    const { color, ink, shape } = seatLook(seat);
    const paint = (c: string) => new MeshMatcapMaterial({ matcap: clay, color: c });
    const add = (to: Group, geometry: BufferGeometry, c: string, x = 0, y = 0, z = 0) => {
      const mesh = new Mesh(geometry, paint(c));
      mesh.position.set(x, y, z);
      to.add(mesh);
      return mesh;
    };
    const profile = [
      [0, 0.02],
      [0.2, 0.02],
      [0.46, -0.06],
      [0.66, -0.24],
      [0.74, -0.55],
      [0.72, -1.7],
    ].map(([x, y]) => new Vector2(x, y));
    add(this.body, new LatheGeometry(profile.reverse(), 26), color).scale.z = 0.62;
    add(this.body, new CylinderGeometry(0.15, 0.18, 0.3, 14), SKIN[seat] as string, 0, 0.08);
    bake(this.body, clay);
    this.group.add(this.body);
    const outline = new Shape();
    shapePoints(shape).forEach(([x, y], i) => {
      if (i === 0) outline.moveTo(x, y);
      else outline.lineTo(x, y);
    });
    const badge = new Mesh(new ShapeGeometry(outline), new MeshBasicMaterial({ color: ink }));
    badge.scale.setScalar(0.25);
    badge.position.set(0, -0.45, 0.48);
    this.group.add(badge);
    const medallion = new Mesh(new CylinderGeometry(0.29, 0.29, 0.05, 32), paint(color));
    medallion.rotation.x = Math.PI / 2;
    medallion.position.set(0, -0.45, 0.42);
    this.marker.add(medallion);
    this.marker.visible = false;
    this.group.add(this.marker, this.visitor);

    this.head.position.y = 0.44;
    add(this.head, new SphereGeometry(0.34, 24, 18), HAIR[seat] as string).scale.set(1, 1.08, 1);
    for (const side of [-1, 1])
      add(this.head, new SphereGeometry(0.08, 10, 8), SKIN[seat] as string, side * 0.345, -0.04);
    this.dress(add, HAIR[seat] as string);
    bake(this.head, clay);
    this.group.add(this.head);

    add(this.pencil, new CylinderGeometry(0.085, 0.085, 0.85, 6), "#ffc64a");
    add(this.pencil, new ConeGeometry(0.085, 0.2, 6), "#f3dcb8", 0, 0.52);
    add(this.pencil, new ConeGeometry(0.035, 0.08, 6), "#2a2320", 0, 0.585);
    add(this.pencil, new CylinderGeometry(0.09, 0.09, 0.14, 10), "#ef8fa0", 0, -0.46);
    add(this.pencil, new SphereGeometry(0.14, 12, 10), SKIN[seat] as string, 0, -0.28, 0.04);
    bake(this.pencil, clay);
    this.group.add(this.pencil);

    const s = (DISTANCE - DEPTH) / DISTANCE;
    const [x, y, z] = at(px, 872, DEPTH);
    this.restX = x;
    this.restY = y;
    this.group.position.set(x, y, z);
    // Straight backs towards the camera, so the shape sits in the middle.
    this.group.rotation.y = -Math.atan2(x, DISTANCE - DEPTH);
    this.group.scale.setScalar(s);
  }

  /** Different heads, so that people recognise their own by its outline too. */
  private dress(
    add: (to: Group, g: BufferGeometry, c: string, x?: number, y?: number, z?: number) => Mesh,
    hair: string,
  ) {
    const h = this.head;
    switch (this.seat) {
      case 0:
        add(h, new CylinderGeometry(0.5, 0.5, 0.05, 24), "#2b2529", 0, 0.24);
        add(h, new CylinderGeometry(0.33, 0.3, 0.46, 24), "#2b2529", 0, 0.48);
        add(h, new CylinderGeometry(0.315, 0.31, 0.1, 24), "#c23b2c", 0, 0.32);
        return;
      case 1:
        add(h, new SphereGeometry(0.44, 20, 12), "#24345e", 0.07, 0.25).scale.set(1, 0.38, 0.95);
        add(h, new CylinderGeometry(0.025, 0.025, 0.12, 8), "#24345e", 0.07, 0.44);
        return;
      case 2:
        add(h, new SphereGeometry(0.2, 16, 12), hair, 0, 0.42);
        add(h, new TorusGeometry(0.12, 0.04, 8, 16), "#ffc42e", 0, 0.29).rotation.x = Math.PI / 2;
        return;
      case 3:
        add(h, new SphereGeometry(0.4, 20, 12), "#4d5a45", 0, 0.2).scale.set(1.02, 0.52, 1.02);
        add(h, new SphereGeometry(0.05, 8, 6), "#39442f", 0, 0.41);
        return;
      case 4:
        for (let i = 0; i < 9; i++) {
          const a = (i / 9) * Math.PI * 2;
          add(h, new SphereGeometry(0.19, 12, 10), hair, Math.cos(a) * 0.3, 0.08 + Math.sin(a) * 0.32, 0.06);
        }
        return;
      case 5:
        add(h, new SphereGeometry(0.37, 20, 14), "#1f7f95", 0, 0.1).scale.y = 0.98;
        add(h, new TorusGeometry(0.33, 0.075, 8, 24), "#e9f4ef", 0, 0.06).rotation.x = Math.PI / 2;
        add(h, new SphereGeometry(0.13, 12, 10), "#e9f4ef", 0, 0.54);
        return;
      case 6:
        for (const side of [-1, 1]) {
          add(h, new SphereGeometry(0.15, 12, 10), "#8b4fe0", side * 0.38, -0.02);
        }
        add(h, new TorusGeometry(0.4, 0.05, 8, 24, Math.PI), "#e6dcf6", 0, 0.02);
        return;
      default:
        add(h, new CapsuleGeometry(0.13, 0.5, 6, 12), hair, 0, -0.3, 0.3);
        add(h, new TorusGeometry(0.1, 0.045, 8, 14), "#e8472f", 0, 0.02, 0.36);
    }
  }

  /** Keep the seat badge and pencil in front, even as the guest turns around. */
  wear(model: Group, quiet: boolean) {
    this.quiet = quiet;
    this.body.visible = this.head.visible = false;
    this.marker.visible = true;
    this.visitor.position.y = -0.93;
    this.visitor.rotation.y = Math.PI;
    this.visitor.add(model);
  }

  cheer(): void {
    this.hop = 1;
  }

  no(): void {
    this.shake = 1;
  }

  update(mood: Mood, time: number, dt: number): void {
    const t = time + this.seat * 1.7;
    this.hop = Math.max(0, this.hop - dt * 1.5);
    this.shake = Math.max(0, this.shake - dt * 2.2);
    const jump = Math.abs(Math.sin(this.hop * Math.PI * 2)) * this.hop * 0.55;
    this.group.position.x = this.restX;
    this.group.position.y = this.restY + jump + Math.sin(t * 1.6) * 0.012;
    this.head.rotation.z = Math.sin(t * 0.7) * 0.07 + (mood === "done" ? 0.1 : 0);
    this.head.rotation.y = Math.sin(t * 0.43) * 0.5 + Math.sin(this.shake * 22) * this.shake * 0.7;
    if (this.visitor.children.length && !this.quiet) {
      // Turn toward the players on a cheer, then look back at the pictures.
      const turn = Math.sin(this.hop * Math.PI);
      this.visitor.rotation.y = Math.PI + this.head.rotation.y * 0.63 + turn * Math.PI;
      this.visitor.rotation.z = this.head.rotation.z * 0.6;
      this.visitor.rotation.x = 0.055 + Math.sin(t * 2) * 0.022;
    }
    // Every artist moves the pencil in the same way, whether they draw or not. It must not give a page away.
    this.raised += ((mood === "drawing" ? 1 : 0) - this.raised) * damp(7, dt);
    this.pencil.visible = this.raised > 0.02;
    this.pencil.position.set(0.72, -0.9 + this.raised * 0.92 + Math.sin(t * 7) * 0.03, 0.3);
    this.pencil.rotation.z = -0.2 + Math.sin(t * 7) * 0.13;
  }
}

/** The upholstered bench that everyone sits on. */
export function buildBench(clay: Texture): Mesh {
  const mesh = new Mesh(new BoxGeometry(18, 1.6, 1), new MeshMatcapMaterial({ matcap: clay, color: "#35141c" }));
  const [x, y, z] = at(960, 1040, DEPTH + 0.6);
  mesh.position.set(x, y - 0.35, z);
  return mesh;
}
