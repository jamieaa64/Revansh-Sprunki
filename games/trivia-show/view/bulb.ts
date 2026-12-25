import { damp, seatLook, shapePoints } from "@gamerr/kit";
import {
  AdditiveBlending,
  type BufferGeometry,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  type Texture,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { FLOOR } from "./space.ts";

/** Middle of the glass, above the feet of the stand. */
export const HEAD = 3.02;

export interface Eyes {
  /** Direction of the pupils, -1 to 1. */
  x: number;
  y: number;
  /** 0 is shut, 1 is open. */
  open: number;
}

/** One player: a light bulb on a brass stand, with the player's shape as its glowing wire. */
export class Bulb {
  readonly group = new Group();
  readonly color: Color;
  readonly eyes: Eyes = { x: 0, y: 0, open: 1 };
  readonly look: Eyes = { x: 0, y: 0, open: 1 };
  readonly size: number;
  readonly x: number;
  glow = 0;
  wanted = 0.3;
  /** Jumps up when this is set to 1. */
  hop = 0;
  private readonly glass: ShaderMaterial;
  private readonly wire: MeshBasicMaterial;
  private readonly halo: Sprite;
  readonly head = new Group();
  readonly costume = new Group();
  private readonly hot: Color;

  constructor(seat: number, x: number, size: number, soft: Texture) {
    const { color, shape } = seatLook(seat);
    this.color = new Color(color);
    this.hot = this.color.clone().lerp(new Color("#fff2cf"), 0.72);
    this.size = size;
    this.x = x;

    this.glass = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { tint: { value: this.color }, hot: { value: this.hot }, glow: { value: 0 } },
      vertexShader: `
        varying vec3 n; varying vec3 v; varying float high;
        void main() {
          vec4 p = modelViewMatrix * vec4(position, 1.0);
          n = normalize(normalMatrix * normal); v = normalize(-p.xyz); high = position.y;
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: `
        uniform vec3 tint; uniform vec3 hot; uniform float glow;
        varying vec3 n; varying vec3 v; varying float high;
        void main() {
          float face = abs(dot(n, v));
          float rim = pow(1.0 - face, 2.2);
          vec3 cold = tint * (0.2 + 0.16 * high) + rim * (tint * 0.6 + 0.12);
          vec3 lit = mix(tint * 1.05, hot, pow(face, 2.0) * min(1.0, glow * 0.8)) + rim * tint * 0.35;
          vec3 c = mix(cold, lit, clamp(glow, 0.0, 1.0));
          float shine = smoothstep(0.93, 0.985, dot(n, normalize(vec3(-0.45, 0.6, 0.66))));
          float edge = smoothstep(0.90, 0.99, dot(n, normalize(vec3(0.8, 0.1, 0.45)))) * 0.25;
          float alpha = clamp(0.5 + rim * 0.5 + glow * 0.42, 0.0, 0.97);
          gl_FragColor = vec4(c + shine * 0.85 + edge, max(alpha, shine));
          #include <colorspace_fragment>
        }`,
    });
    const glass = new Mesh(new LatheGeometry(outline(), 40), this.glass);
    glass.renderOrder = 2;

    this.wire = new MeshBasicMaterial({ color: this.hot });
    const points = shapePoints(shape).map(([px, py]) => new Vector3(px * 0.27, py * 0.27 + 0.36, 0));
    const curve = new CatmullRomCurve3(points, true, "catmullrom", shape === "circle" || shape === "drop" ? 0.5 : 0.02);
    const wire = new Mesh(new TubeGeometry(curve, 90, 0.034, 6, true), this.wire);
    wire.position.z = 0.1;

    this.halo = new Sprite(
      new SpriteMaterial({ map: soft, color: this.color, blending: AdditiveBlending, depthWrite: false }),
    );
    this.halo.position.z = -0.6;
    this.costume.add(wire, glass);
    this.head.add(this.halo, this.costume);
    this.head.position.y = HEAD;
    const stand = new Mesh(
      standShape(this.color),
      new MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.45 }),
    );
    this.group.add(this.head, stand);
    this.group.position.set(x, FLOOR, 0);
    this.group.scale.setScalar(size);
  }

  /** Middle of the glass in the scene. */
  get y(): number {
    return FLOOR + this.head.position.y * this.size;
  }

  update(dt: number, time: number, still: boolean): void {
    const buzz = still ? 0 : Math.sin(time * 41 + this.x * 9) * 0.02 + Math.sin(time * 3.1 + this.x * 5) * 0.035;
    this.glow += (this.wanted - this.glow) * damp(this.wanted > this.glow ? 14 : 7, dt);
    const glow = Math.max(0, this.glow + buzz * Math.min(1, this.glow * 2));
    (this.glass.uniforms.glow as { value: number }).value = glow;
    this.wire.color
      .copy(this.color)
      .multiplyScalar(0.35)
      .lerp(this.hot, Math.min(1, glow * 1.4));
    this.halo.material.opacity = Math.min(0.85, glow * 0.62);
    this.halo.scale.setScalar(3.1 + glow * 1.5);
    this.hop = Math.max(0, this.hop - dt * 2.6);
    const up = still ? 0 : Math.sin(Math.min(1, 1 - this.hop) * Math.PI) * (this.hop > 0 ? 0.42 : 0);
    const breathe = still ? 0 : Math.sin(time * 1.7 + this.x) * 0.018;
    this.head.position.y = HEAD + up;
    this.head.scale.set(1 - breathe - up * 0.12, 1 + breathe + up * 0.2, 1 - breathe - up * 0.12);
    this.head.rotation.z = still ? 0 : Math.sin(time * 1.1 + this.x * 2) * 0.025;
    const quick = damp(13, dt);
    this.eyes.x += (this.look.x - this.eyes.x) * quick;
    this.eyes.y += (this.look.y - this.eyes.y) * quick;
    this.eyes.open += (this.look.open - this.eyes.open) * damp(20, dt);
  }
}

/** The classic bulb: a round head that narrows to a neck. */
function outline(): Vector2[] {
  const points: Vector2[] = [];
  for (let i = 0; i <= 26; i++) {
    const a = Math.PI / 2 - (i / 26) * Math.PI * 0.74;
    points.push(new Vector2(Math.max(0.001, Math.cos(a) * 0.8), Math.sin(a) * 0.8 + 0.1));
  }
  points.push(new Vector2(0.41, -0.76), new Vector2(0.36, -0.95));
  return points.reverse();
}

/** Screw cap, neck and drum in one mesh. A band and the drum carry the player's colour. */
function standShape(color: Color): BufferGeometry {
  const brass = new Color("#c99a48");
  const dark = new Color("#33261c");
  const paint = color.clone().multiplyScalar(0.82);
  const parts: BufferGeometry[] = [];
  const add = (geometry: BufferGeometry, tone: Color, y: number) => {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    flat.translate(0, y, 0);
    const count = flat.getAttribute("position").count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) tone.toArray(colors, i * 3);
    flat.setAttribute("color", new Float32BufferAttribute(colors, 3));
    parts.push(flat);
  };
  add(new CylinderGeometry(0.39, 0.37, 0.36, 28), brass, HEAD - 1.08);
  for (let i = 0; i < 3; i++)
    add(new TorusGeometry(0.39, 0.035, 8, 28).rotateX(Math.PI / 2), brass, HEAD - 0.96 - i * 0.11);
  add(new CylinderGeometry(0.5, 0.56, 0.13, 28), dark, HEAD - 1.31);
  add(new CylinderGeometry(0.84, 0.9, 0.1, 40), brass, HEAD - 1.42);
  add(new CylinderGeometry(0.88, 0.94, 1.42, 40), paint, HEAD - 2.18);
  add(new CylinderGeometry(1.0, 1.04, 0.12, 40), brass, HEAD - 2.95);
  return mergeGeometries(parts);
}
