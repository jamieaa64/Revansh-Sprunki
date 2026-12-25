import { damp, type SeatLook, seatLook, shapePoints } from "@gamerr/kit";
import {
  Color,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhongMaterial,
  PlaneGeometry,
  Quaternion as Quat,
  type Quaternion,
  ShapeGeometry,
  SphereGeometry,
  type Texture,
  Vector3,
} from "three";
import type { Player } from "../sim/index.ts";
import { RULES } from "../sim/rules.ts";
import { ballTexture } from "./paint.ts";
import { flat, merge, shapeOf, tint } from "./shapes.ts";

const RADIUS = RULES.ball * 1.06;
const DARK = "#1d1620";

/** One player's ball, the sign above it, and the arrow that shows where "up" goes. */
export class Ball {
  readonly group = new Group();
  readonly rider = new Group();
  private readonly ball: Mesh;
  private readonly sign: Mesh;
  private readonly arrow: Mesh;
  private readonly shadow: Mesh;
  private readonly crown: Mesh;
  private readonly axis = new Vector3();
  private readonly turn = new Quat();
  private readonly last = new Vector3();
  private shown = 0;
  private arrowSize = 0;
  private stitchFrom = new Vector3();

  constructor(seat: number, soft: Texture) {
    const look = seatLook(seat);
    this.ball = new Mesh(
      new SphereGeometry(RADIUS, 22, 15),
      new MeshPhongMaterial({ map: ballTexture(look), shininess: 85, specular: "#8a8a8a" }),
    );
    this.ball.castShadow = true;
    this.ball.rotation.set(0.5, 0, 0);
    this.sign = new Mesh(signShape(look), new MeshBasicMaterial({ vertexColors: true, depthTest: false }));
    this.sign.renderOrder = 10;
    this.arrow = new Mesh(arrowShape(look), new MeshBasicMaterial({ vertexColors: true }));
    this.shadow = new Mesh(
      new PlaneGeometry(2.3, 2.3).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ map: soft, color: "#120c18", transparent: true, opacity: 0.42, depthWrite: false }),
    );
    this.crown = new Mesh(crownShape(), new MeshBasicMaterial({ vertexColors: true, depthTest: false }));
    this.crown.renderOrder = 12;
    this.group.add(this.rider, this.ball, this.sign, this.arrow, this.shadow, this.crown);
  }

  update(
    p: Player,
    view: {
      visible: boolean;
      arrow: boolean;
      crowned: boolean;
      big: number;
      ahead: number;
      dt: number;
      time: number;
      camera: Quaternion;
      cup: { x: number; z: number };
    },
    stitch: (x: number, z: number, angle: number) => void,
  ): void {
    const { dt, ahead } = view;
    // A ball in the cup, a pocket or the tea sinks into the table.
    const down = p.place > 0 || p.under > 0 || p.wet > 0;
    this.shown += ((view.visible && !down ? 1 : 0) - this.shown) * damp(down ? 11 : 16, dt);
    this.group.visible = view.visible && this.shown > 0.03;
    const at = p.place > 0 ? view.cup : p;
    const x = at.x + (down ? 0 : p.vx * ahead);
    const z = at.z + (down ? 0 : p.vz * ahead);
    const jump = Math.hypot(x - this.last.x, z - this.last.z);
    if (jump > 0.001 && jump < 3) {
      this.axis.set((z - this.last.z) / jump, 0, -(x - this.last.x) / jump);
      this.ball.quaternion.premultiply(this.turn.setFromAxisAngle(this.axis, jump / RADIUS));
      const far = Math.hypot(x - this.stitchFrom.x, z - this.stitchFrom.z);
      if (far > 1.05 && p.putts > 0) {
        stitch(
          (x + this.stitchFrom.x) / 2,
          (z + this.stitchFrom.z) / 2,
          Math.atan2(z - this.stitchFrom.z, x - this.stitchFrom.x),
        );
        this.stitchFrom.set(x, 0, z);
      }
    } else if (jump >= 3) this.stitchFrom.set(x, 0, z);
    this.last.set(x, 0, z);
    this.ball.position.set(x, RADIUS - (1 - this.shown) * 1.6, z);
    this.shadow.position.set(x + 0.18, 0.04, z + 0.1);
    this.shadow.scale.setScalar(Math.max(0.01, this.shown));
    this.sign.position.set(x, 2.05 + view.big * 0.2, z);
    this.sign.quaternion.copy(view.camera);
    this.sign.scale.setScalar(Math.max(0.01, this.shown * (0.62 + view.big * 0.1)));
    // Keep the rider facing the TV as the ball rolls and sinks. The seat badge stays legible.
    this.rider.quaternion.copy(view.camera);
    this.rider.position.copy(this.sign.position);
    this.rider.translateY(0.56 * this.shown);
    this.rider.scale.setScalar(this.shown);
    this.crown.visible = view.crowned;
    this.crown.position.set(x, 3.05 + view.big * 0.3 + Math.sin(view.time * 3) * 0.08, z - 0.35);
    this.crown.quaternion.copy(view.camera);
    if (this.rider.children.length) this.crown.translateY(1.8 * this.shown);
    this.crown.scale.setScalar(Math.max(0.01, this.shown * 0.85));
    this.arrowSize += ((view.arrow ? 1 : 0) - this.arrowSize) * damp(view.arrow ? 14 : 30, dt);
    this.arrow.visible = this.arrowSize > 0.05;
    this.arrow.position.set(x, 0.07, z);
    this.arrow.rotation.y = -p.aim;
    this.arrow.scale.set(this.arrowSize * (1 + Math.sin(view.time * 6) * 0.05), 1, 0.5 + this.arrowSize * 0.5);
  }
}

function signShape({ color, ink, shape }: SeatLook) {
  const points = shapePoints(shape);
  return merge([
    tint(new ShapeGeometry(shapeOf(points, 1.3)), ink === "#fff8ec" ? "#fff8ec" : DARK),
    tint(new ShapeGeometry(shapeOf(points, 1)), color),
  ]);
}

function arrowShape({ color }: SeatLook) {
  const arrow = (from: number, to: number, half: number, head: number, neck: number) =>
    flat([
      [from, -half],
      [neck, -half],
      [neck, -head],
      [to, 0],
      [neck, head],
      [neck, half],
      [from, half],
    ]);
  return merge([
    tint(arrow(0.95, 4.35, 0.36, 0.95, 2.95), DARK),
    tint(arrow(1.1, 4.02, 0.2, 0.64, 3.1).translate(0, 0.02, 0), color),
  ]);
}

function crownShape() {
  const points = [
    [-1, -0.6],
    [-1.05, 0.5],
    [-0.45, 0],
    [0, 0.85],
    [0.45, 0],
    [1.05, 0.5],
    [1, -0.6],
  ] as const;
  return merge([
    tint(new ShapeGeometry(shapeOf(points, 1.24)), DARK),
    tint(new ShapeGeometry(shapeOf(points, 0.92)), "#ffd257"),
  ]);
}

const PER_BALL = 46;

/** Every ball sews a line of stitches where it rolls. The oldest stitches come loose first. */
export class Stitches {
  readonly mesh: InstancedMesh;
  private readonly next = Array.from({ length: 8 }, () => 0);
  private readonly matrix = new Matrix4();
  private readonly none = new Matrix4().makeScale(0, 0, 0);
  private readonly turn = new Quat();
  private readonly at = new Vector3();
  private readonly size = new Vector3(1, 1, 1);
  private readonly up = new Vector3(0, 1, 0);

  constructor() {
    const dash = flat([
      [-0.33, -0.09],
      [0.33, -0.09],
      [0.38, 0],
      [0.33, 0.09],
      [-0.33, 0.09],
      [-0.38, 0],
    ]);
    this.mesh = new InstancedMesh(dash, new MeshBasicMaterial(), PER_BALL * 8);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < PER_BALL * 8; i++)
      this.mesh.setColorAt(i, new Color(seatLook(Math.floor(i / PER_BALL)).color).multiplyScalar(0.92));
    this.clear();
  }

  add(seat: number, x: number, z: number, angle: number): void {
    const n = this.next[seat] as number;
    this.next[seat] = (n + 1) % PER_BALL;
    this.turn.setFromAxisAngle(this.up, -angle);
    this.matrix.compose(this.at.set(x, 0.045, z), this.turn, this.size);
    this.mesh.setMatrixAt(seat * PER_BALL + n, this.matrix);
    this.mesh.setMatrixAt(seat * PER_BALL + ((n + 1) % PER_BALL), this.none);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear(): void {
    for (let i = 0; i < PER_BALL * 8; i++) this.mesh.setMatrixAt(i, this.none);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
