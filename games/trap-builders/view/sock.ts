import { clamp, damp, seatLook, shapePoints } from "@gamerr/kit";
import {
  type BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  type IUniform,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Shape,
  ShapeGeometry,
  SRGBColorSpace,
} from "three";
import type { Player } from "../sim/index.ts";
import { RULES } from "../sim/rules.ts";
import { box, dye, outline, sew } from "./felt.ts";

/** Left, bottom, width and height of the drawing on a sock. */
const CLOTH = [-0.75, -0.2, 1.75, 1.95] as const;

/** A sock that stands on its foot and looks right. */
function silhouette(): Shape {
  const s = new Shape();
  s.moveTo(-0.34, 1.5);
  s.lineTo(0.24, 1.5);
  s.lineTo(0.22, 0.72);
  s.quadraticCurveTo(0.22, 0.56, 0.4, 0.53);
  s.quadraticCurveTo(0.78, 0.48, 0.78, 0.22);
  s.quadraticCurveTo(0.76, 0, 0.5, 0);
  s.lineTo(-0.16, 0);
  s.quadraticCurveTo(-0.44, 0, -0.42, 0.3);
  s.quadraticCurveTo(-0.36, 0.5, -0.36, 0.7);
  s.closePath();
  return s;
}

function bodyShape(): BufferGeometry {
  const g = new ExtrudeGeometry(silhouette(), {
    depth: 0.16,
    bevelThickness: 0.17,
    bevelSize: 0.13,
    bevelOffset: -0.13,
    bevelSegments: 4,
    curveSegments: 6,
  });
  g.translate(0, 0, -0.08);
  const p = g.getAttribute("position");
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    uv[i * 2] = (p.getX(i) - CLOTH[0]) / CLOTH[2];
    uv[i * 2 + 1] = (p.getY(i) - CLOTH[1]) / CLOTH[3];
  }
  g.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  return g;
}

/** Every seat has a pattern of its own, so that socks also differ without their colour. */
function pattern(seat: number): CanvasTexture {
  const { color } = seatLook(seat);
  const [w, h] = [224, 250];
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext("2d") as CanvasRenderingContext2D;
  const mark = seat === 7 ? "#5a7fb5" : "#fff6e2";
  const deep = seat === 7 ? "#d9b98a" : "rgba(30,20,45,.34)";
  c.fillStyle = color;
  c.fillRect(0, 0, w, h);
  c.fillStyle = c.strokeStyle = mark;
  c.lineWidth = 9;
  const rows = [60, 100, 140, 180, 220];
  switch (seat % 8) {
    case 0:
      for (const y of rows) c.fillRect(0, y, w, 15);
      break;
    case 1:
      for (let y = 50; y < h; y += 34)
        for (let x = (y / 34) % 2 < 1 ? 8 : 25; x < w; x += 34) {
          c.beginPath();
          c.arc(x, y, 8.5, 0, 7);
          c.fill();
        }
      break;
    case 2:
      for (const y of rows) {
        c.beginPath();
        for (let x = 0; x <= w; x += 16) c.lineTo(x, y + ((x / 16) % 2) * 16);
        c.stroke();
      }
      break;
    case 3:
      for (let y = 40; y < h; y += 52)
        for (let x = 26; x < w; x += 44) {
          c.beginPath();
          c.moveTo(x, y);
          c.lineTo(x + 17, y + 24);
          c.lineTo(x, y + 48);
          c.lineTo(x - 17, y + 24);
          c.fill();
        }
      break;
    case 4:
      for (let y = 56; y < h; y += 40)
        for (let x = (y / 40) % 2 < 1 ? 20 : 42; x < w; x += 44) {
          c.beginPath();
          c.arc(x - 6, y, 7.5, 0, 7);
          c.arc(x + 6, y, 7.5, 0, 7);
          c.moveTo(x - 13, y + 3);
          c.lineTo(x, y + 20);
          c.lineTo(x + 13, y + 3);
          c.fill();
        }
      break;
    case 5:
      for (let x = 8; x < w; x += 30) c.fillRect(x, 0, 12, h);
      break;
    case 6:
      for (let y = 46; y < h; y += 24)
        for (let x = ((y - 46) / 24) % 2 ? 0 : 24; x < w; x += 48) c.fillRect(x, y, 24, 24);
      break;
    default:
      for (const y of [64, 84, 206]) c.fillRect(0, y, w, 9);
  }
  // Cuff, heel and toe.
  const at = (x: number, y: number): [number, number] => [
    ((x - CLOTH[0]) / CLOTH[2]) * w,
    h - ((y - CLOTH[1]) / CLOTH[3]) * h,
  ];
  c.fillStyle = seat === 7 ? "#5a7fb5" : "#fff6e2";
  const [, cuff] = at(0, 1.24);
  c.fillRect(0, 0, w, cuff);
  c.fillStyle = "rgba(60,40,70,.2)";
  for (let x = 0; x < w; x += 10) c.fillRect(x, 0, 4, cuff);
  c.fillStyle = color;
  for (const [x, y, r] of [
    [-0.42, 0.12, 0.34],
    [0.82, 0.2, 0.32],
  ] as const) {
    const [px, py] = at(x, y);
    c.fillStyle = color;
    c.beginPath();
    c.arc(px, py, (r / CLOTH[2]) * w, 0, 7);
    c.fill();
    c.fillStyle = deep;
    c.fill();
  }
  // Knitted loops.
  c.strokeStyle = "rgba(40,25,50,.13)";
  c.lineWidth = 1.5;
  for (let y = 0; y < h; y += 7)
    for (let x = 0; x < w; x += 8) {
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + 4, y + 5);
      c.lineTo(x + 8, y);
      c.stroke();
    }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

const disc = (r: number, d: number, color: string, x: number, y: number, z: number) =>
  dye(new CylinderGeometry(r, r, d, 14).rotateX(Math.PI / 2), color, x, y, z);

const openEyes = () =>
  sew([
    disc(0.155, 0.08, "#ffffff", -0.12, 0, 0),
    disc(0.155, 0.08, "#ffffff", 0.16, 0, 0),
    disc(0.08, 0.05, "#2a2036", -0.07, 0, 0.05),
    disc(0.08, 0.05, "#2a2036", 0.21, 0, 0.05),
  ]);
const crossEyes = () =>
  sew(
    [-0.13, 0.16].flatMap((x) => [
      disc(0.155, 0.06, "#ffffff", x, 0, 0),
      ...[0.78, -0.78].map((a) => dye(box(0.26, 0.06, 0.05, "#2a2036").rotateZ(a), "#2a2036", x, 0, 0.05)),
    ]),
  );

/** What all socks share. */
export class Wool {
  readonly body = bodyShape();
  readonly open = openEyes();
  readonly cross = crossEyes();
  readonly eyes = new MeshLambertMaterial({ vertexColors: true });

  dispose(): void {
    for (const part of [this.body, this.open, this.cross, this.eyes]) part.dispose();
  }
}

export class Sock {
  readonly group = new Group();
  readonly costume = new Group();
  readonly marker = new Group();
  private readonly cloth: MeshLambertMaterial;
  private readonly open: Mesh;
  private readonly cross: Mesh;
  private readonly bend: IUniform<number> = { value: 0 };
  private readonly seed: number;
  private turn = 1;
  private lean = 0;
  private squash = 1;
  private stride = 0;
  private bow = 0;

  constructor(seat: number, wool: Wool, shadows: boolean) {
    this.seed = seat * 1.7;
    this.cloth = new MeshLambertMaterial({ map: pattern(seat) });
    // The leg of a sock has no bone, so it lags behind the foot.
    this.cloth.onBeforeCompile = (shader) => {
      shader.uniforms.bend = this.bend;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nuniform float bend;")
        .replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\ntransformed.x += bend * position.y * position.y;",
        );
    };
    this.cloth.customProgramCacheKey = () => "sock";
    const body = new Mesh(wool.body, this.cloth);
    body.castShadow = body.receiveShadow = shadows;
    this.open = new Mesh(wool.open, wool.eyes);
    this.cross = new Mesh(wool.cross, wool.eyes);
    this.costume.add(body, this.open, this.cross);
    this.group.add(this.costume);
    this.group.rotation.order = "ZXY";

    const { color, ink, shape } = seatLook(seat);
    for (const [scale, paint, z] of [
      [0.42, ink, 0],
      [0.32, color, 0.02],
    ] as const) {
      const mesh = new Mesh(
        new ShapeGeometry(outline(shapePoints(shape).map(([x, y]) => [x * scale, y * scale] as const))),
        new MeshBasicMaterial({ color: paint }),
      );
      mesh.position.z = z;
      this.marker.add(mesh);
    }
  }

  /** `lift` raises the marker, so that those who stand close together can be told apart. */
  update(p: Readonly<Player>, x: number, y: number, dt: number, time: number, lift: number, cheer: boolean): void {
    const b = p.body;
    const limp = p.status === "limp" && !cheer;
    const home = p.status === "home";
    const speed = Math.abs(b.vx);
    this.turn += (b.face - this.turn) * damp(24, dt);
    const side = Math.abs(this.turn) < 0.2 ? 0.2 * Math.sign(this.turn || 1) : this.turn;

    this.stride += speed * dt * 1.75;
    const step = b.ground && speed > 1 ? Math.abs(Math.sin(this.stride)) : 0;
    let hop = step * 0.2;
    if (home || cheer) hop = Math.abs(Math.sin(time * 7 + this.seed)) * (cheer ? 0.55 : 0.14);

    // Forward while running, along the wall while sliding, flat when limp.
    let lean = 0;
    let bow = -clamp(b.vx * b.face * 0.018, -0.14, 0.17);
    if (limp) {
      lean = b.ground ? 1.35 : 1.1 + Math.sin(time * 13 + this.seed) * 0.6;
      bow = Math.sin(time * 5 + this.seed) * 0.1;
    } else if (b.wall !== 0 && !b.ground) {
      lean = 0.16;
      bow = 0.12;
    } else if (!b.ground) {
      lean = -clamp(b.vy * 0.012, -0.2, 0.16);
      bow -= clamp(b.vy * 0.007, -0.12, 0.1);
    } else if (speed > 1) lean = -0.09 + Math.sin(this.stride * 2) * 0.06;
    this.lean += (lean - this.lean) * damp(limp ? 10 : 20, dt);
    this.bow += (bow - this.bow) * damp(12, dt);
    this.bend.value = this.bow;

    let squash = 1 + (b.ground ? 0 : clamp(Math.abs(b.vy) * 0.011, 0, 0.17));
    if (b.ground && speed < 1) squash = 1 + Math.sin(time * 3 + this.seed) * 0.025;
    if (step > 0) squash = 0.93 + step * 0.12;
    this.squash += (squash - this.squash) * damp(24, dt);

    this.group.position.set(x, y + hop + (limp && b.ground ? 0.36 : 0), 0.5);
    this.group.rotation.z = this.lean * side;
    this.group.scale.set(side * (2 - this.squash), this.squash, 1);
    const eyes = 1.02;
    this.open.position.set(this.bow * eyes * eyes, eyes, 0.25);
    this.cross.position.copy(this.open.position);
    this.open.visible = !limp;
    this.cross.visible = limp;
    this.group.visible = this.marker.visible = p.away <= 0 && y > RULES.floorLine - 1;
    this.marker.position.set(x, y + (limp ? 1.35 : 2.1) + hop + lift, 1.2);
    this.marker.scale.setScalar(limp ? 0.75 : 1);
  }

  /** Makes the sock look as if it had just landed. */
  thud(power: number): void {
    this.squash = 1 - 0.32 * power;
  }

  dispose(): void {
    this.cloth.map?.dispose();
    this.cloth.dispose();
    for (const mesh of this.marker.children as Mesh<ShapeGeometry, MeshBasicMaterial>[]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}
