import { createRng, damp, rand, seatLook, shapePoints, TAU } from "@gamerr/kit";
import {
  type BufferGeometry,
  CatmullRomCurve3,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshMatcapMaterial,
  Quaternion,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  type Texture,
  TorusGeometry,
  TubeGeometry,
  Vector3,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const IVORY = "#fff0d2";
const DARK = "#1d120d";

/** Middle line of the trunk at rest and raised, from the face to the tip. */
const HANGING = [
  [0, 0.86, 0.56],
  [0, 0.66, 0.86],
  [0, 0.36, 0.94],
  [0.04, 0.12, 0.98],
  [0.2, 0.04, 1.06],
];
const RAISED = [
  [0, 0.86, 0.56],
  [0.12, 0.72, 0.98],
  [0.46, 0.74, 1.12],
  [0.74, 1.06, 1.1],
  [0.72, 1.44, 1.06],
];

export type Mood = "calm" | "drawing" | "ready" | "sad";

/** One mammoth in the colour of its seat, with its shape on the forehead and a hairdo of its own. */
export class Mammoth {
  readonly group = new Group();
  mood: Mood = "calm";
  /** Where it looks, -1 to 1. */
  lookX = 0;
  lookY = 0;
  readonly body = new Group();
  readonly costume = new Group();
  private readonly trunk: Mesh;
  private readonly charcoal: Mesh;
  private readonly pupils: Mesh;
  private readonly lids: Mesh;
  private readonly seat: number;
  private raised = 0;
  private hop = 0;
  private shiver = 0;
  private blink = 1;

  constructor(seat: number, matcap: Texture, thin: boolean) {
    this.seat = seat;
    const { color, ink, shape } = seatLook(seat);
    const skin = new MeshMatcapMaterial({ matcap, vertexColors: true });
    this.costume.add(
      new Mesh(mergeGeometries([...fur(seat, color, thin), ...face(color), ...hairdo(seat, color)]), skin),
    );

    this.trunk = new Mesh(trunk(color), skin);
    this.charcoal = new Mesh(tint(new CylinderGeometry(0.05, 0.035, 0.42, 7), "#2b2320"), skin);
    this.charcoal.rotation.z = 0.5;
    this.pupils = new Mesh(
      mergeGeometries(
        [-1, 1].flatMap((side) => [
          tint(ball(0.062, side * 0.23, 1.06, 0.83, 1, 1.15, 0.5), DARK),
          tint(ball(0.02, side * 0.23 + 0.025, 1.09, 0.865), "#ffffff"),
        ]),
      ),
      skin,
    );
    this.lids = new Mesh(
      mergeGeometries([-1, 1].map((side) => tint(ball(0.14, side * 0.23, 1.06, 0.745), shade(color, 0.72)))),
      skin,
    );
    this.costume.add(this.trunk, this.pupils, this.lids);
    this.body.add(this.costume, this.charcoal);

    // Face paint: the shape of the seat, on a disc that always contrasts with the fur.
    const outline = new Shape();
    for (const [i, [x, y]] of shapePoints(shape).entries()) {
      if (i === 0) outline.moveTo(x, y);
      else outline.lineTo(x, y);
    }
    const disc = new SphereGeometry(0.27, 24, 12).scale(1, 1, 0.25).translate(0, 1.46, 0.74);
    const sign = new ShapeGeometry(outline).scale(0.165, 0.165, 1).translate(0, 1.46, 0.815);
    this.costume.add(
      new Mesh(mergeGeometries([tint(disc, ink), tint(sign, color)]), new MeshBasicMaterial({ vertexColors: true })),
    );
    this.group.add(this.body);
  }

  /** A jump, 0 to 1.5 for joy. */
  jump(power: number): void {
    this.hop = Math.max(this.hop, power);
  }

  no(): void {
    this.shiver = 1;
  }

  update(time: number, dt: number, still: boolean): void {
    const t = time + this.seat * 1.9;
    this.hop = Math.max(0, this.hop - dt * 1.5);
    this.shiver = Math.max(0, this.shiver - dt * 2);
    const jump = Math.abs(Math.sin(this.hop * Math.PI * 2)) * Math.min(1, this.hop) * 0.5;
    const breath = still ? 0 : Math.sin(t * 1.9) * 0.012;
    const wide = 1 - breath * 0.6 - jump * 0.12;
    this.body.position.y = jump;
    this.body.scale.set(wide, 1 + breath + jump * 0.2, 1);
    this.body.rotation.z = Math.sin(this.shiver * 24) * this.shiver * 0.09 + (still ? 0 : Math.sin(t * 0.8) * 0.018);
    this.body.rotation.y = this.lookX * 0.22;
    this.body.rotation.x = this.mood === "sad" ? 0.12 : 0;

    const goal = this.hop > 0.3 || this.mood === "drawing" || this.mood === "ready" ? 1 : 0;
    this.raised += (goal - this.raised) * damp(8, dt);
    (this.trunk.morphTargetInfluences as number[])[0] = this.raised;
    const busy = this.mood === "drawing" ? Math.sin(t * 9) * 0.06 : Math.sin(t * 1.3) * 0.05;
    this.trunk.rotation.z = busy * (still ? 0.3 : 1);
    this.charcoal.visible = this.mood === "drawing" && this.raised > 0.5;
    this.charcoal.position.set(0.7 - busy * 1.4, 1.6 + busy * 0.7, 1.06);

    this.pupils.position.x += (this.lookX * 0.05 - this.pupils.position.x) * damp(10, dt);
    this.pupils.position.y += (this.lookY * 0.045 - this.pupils.position.y) * damp(10, dt);
    this.blink -= dt;
    if (this.blink < 0) this.blink = 1.8 + Math.random() * 3.5;
    this.lids.visible = this.blink < 0.12 || jump > 0.32;
  }
}

const shade = (color: string, light: number) => `#${new Color(color).multiplyScalar(light).getHexString()}`;

/** Gives every corner this colour and drops what the merged mesh does not need. */
function tint(shape: BufferGeometry, color: string): BufferGeometry {
  const flat = shape.index ? shape.toNonIndexed() : shape;
  if (flat !== shape) shape.dispose();
  flat.deleteAttribute("uv");
  const { r, g, b } = new Color(color);
  const count = flat.getAttribute("position").count;
  flat.setAttribute("color", new Float32BufferAttribute(Array.from({ length: count }, () => [r, g, b]).flat(), 3));
  return flat;
}

const ball = (radius: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1) =>
  new SphereGeometry(radius, 16, 12).scale(sx, sy, sz).translate(x, y, z);

/** A round body under many hanging locks. Low ones are darker, as if the fire had not reached them. */
function fur(seat: number, color: string, thin: boolean): BufferGeometry[] {
  const rng = createRng(seat + 1);
  const parts = [tint(ball(1, 0, 0.86, 0, 0.78, 0.86, 0.62), shade(color, 0.6))];
  const down = new Vector3(0, -1, 0);
  const turn = new Quaternion();
  const rings = thin ? 5 : 8;
  for (let ring = 0; ring < rings; ring++) {
    const up = 1.34 - (ring / (rings - 1)) * 1.62;
    const count = Math.round((thin ? 10 : 14) * Math.max(0.55, Math.cos(up * 0.85)));
    for (let i = 0; i < count; i++) {
      const a = ((i + (ring % 2) / 2 + (rand(rng) - 0.5) * 0.5) / count) * TAU;
      const out = Math.cos(up);
      const [x, y, z] = [Math.sin(a) * out * 0.78, 0.86 + Math.sin(up) * 0.86, Math.cos(a) * out * 0.62];
      // Nothing hangs over the face.
      if (z > 0.2 && Math.abs(x) < 0.42 && y > 0.5 && y < 1.62) continue;
      const long = 0.46 + rand(rng) * 0.2;
      const lean = new Vector3(Math.sin(a) * 0.34, -1, Math.cos(a) * 0.3).normalize();
      const lock = new ConeGeometry(0.15 + rand(rng) * 0.04, long, 6)
        .applyQuaternion(turn.setFromUnitVectors(new Vector3(0, 1, 0), lean))
        .translate(x + lean.x * long * 0.3, Math.max(0.2, y + down.y * long * 0.3), z + lean.z * long * 0.3);
      parts.push(tint(lock, shade(color, 0.66 + ((y + 0.1) / 1.8) * 0.4 + (rand(rng) - 0.5) * 0.14)));
    }
  }
  return parts;
}

/** Feet, ears, eyes and tusks. */
function face(color: string): BufferGeometry[] {
  const parts: BufferGeometry[] = [tint(ball(0.44, 0, 1.06, 0.4, 1.05, 1.2, 0.78), shade(color, 0.92))];
  for (const side of [-1, 1]) {
    parts.push(
      tint(new CylinderGeometry(0.21, 0.25, 0.3, 14).translate(side * 0.38, 0.05, 0.28), shade(color, 0.5)),
      ...[-0.1, 0.02, 0.14].map((x) => tint(ball(0.052, side * 0.38 + x - 0.02, -0.04, 0.52), IVORY)),
      tint(ball(0.27, side * 0.82, 1.16, 0.12, 0.8, 1.1, 0.32), shade(color, 0.72)),
      tint(ball(0.17, side * 0.83, 1.14, 0.2, 0.8, 1.1, 0.3), "#e39a83"),
      tint(ball(0.13, side * 0.23, 1.06, 0.72), "#fffaf0"),
    );
    const curve = new CatmullRomCurve3(
      [
        [0.24, 0.74, 0.66],
        [0.36, 0.46, 0.9],
        [0.56, 0.34, 1.02],
        [0.68, 0.52, 1.08],
      ].map(([x, y, z]) => new Vector3(side * (x as number), y, z)),
    );
    parts.push(tint(taper(curve, 12, 0.085, 0.025, 8), IVORY));
  }
  return parts;
}

/** A tube that gets thinner towards its end, with a round tip. */
function taper(curve: CatmullRomCurve3, length: number, from: number, to: number, around: number): BufferGeometry {
  const tube = new TubeGeometry(curve, length, 1, around);
  const place = tube.getAttribute("position");
  const point = new Vector3();
  const middle = new Vector3();
  for (let i = 0; i < place.count; i++) {
    const t = Math.floor(i / (around + 1)) / length;
    curve.getPointAt(t, middle);
    const radius = t === 1 ? 0.001 : from + (to - from) * t;
    point.fromBufferAttribute(place, i).sub(middle).multiplyScalar(radius).add(middle);
    place.setXYZ(i, point.x, point.y, point.z);
  }
  return tube;
}

function trunk(color: string): BufferGeometry {
  const build = (line: number[][]) =>
    tint(
      taper(new CatmullRomCurve3(line.map(([x, y, z]) => new Vector3(x, y, z))), 18, 0.2, 0.1, 12),
      shade(color, 0.9),
    );
  const rest = build(HANGING);
  const up = build(RAISED);
  rest.morphAttributes.position = [up.getAttribute("position")];
  rest.morphAttributes.normal = [up.getAttribute("normal")];
  // Dark folds across the trunk. Six corners make one square of the tube, and twelve squares one ring.
  const paint = rest.getAttribute("color");
  const dark = new Color(shade(color, 0.66));
  for (let i = 0; i < paint.count; i++) if (Math.floor(i / 72) % 3 === 2) paint.setXYZ(i, dark.r, dark.g, dark.b);
  return rest;
}

/** Different heads, so that people know their own by its outline too. */
function hairdo(seat: number, color: string): BufferGeometry[] {
  const light = shade(color, 1.05);
  const dark = shade(color, 0.7);
  const spike = (x: number, y: number, z: number, lean: number, long: number, wide = 0.11) =>
    new ConeGeometry(wide, long, 7).rotateZ(-lean).translate(x, y, z);
  switch (seat) {
    case 0: // A crest.
      return [-2, -1, 0, 1, 2].map((i) => tint(spike(i * 0.13, 1.92 - Math.abs(i) * 0.05, 0.1, i * 0.28, 0.5), light));
    case 1: // A bowl cut.
      return [
        tint(
          new SphereGeometry(0.58, 20, 10, 0, TAU, 0, Math.PI * 0.42).scale(1, 0.72, 0.9).translate(0, 1.5, 0.1),
          dark,
        ),
        ...[-3, -2, -1, 0, 1, 2, 3].map((i) =>
          tint(spike(i * 0.15, 1.68, 0.55 - Math.abs(i) * 0.05, Math.PI, 0.18, 0.09), dark),
        ),
      ];
    case 2: // A bun with a bone through it.
      return [
        tint(ball(0.25, 0, 1.9, 0.05), light),
        tint(new CylinderGeometry(0.035, 0.035, 0.8, 8).rotateZ(1.3).translate(0, 1.88, 0.14), IVORY),
        ...[-1, 1].map((s) => tint(ball(0.075, s * 0.4, 1.88 + s * 0.11, 0.14), IVORY)),
      ];
    case 3: // Something grows there.
      return [
        tint(new CylinderGeometry(0.025, 0.035, 0.4, 6).translate(0, 1.86, 0.1), "#5b7a34"),
        ...[-1, 1].map((s) =>
          tint(
            ball(0.2, 0, 0, 0, 1, 0.42, 0.3)
              .rotateZ(s * 0.55)
              .translate(s * 0.18, 2.1, 0.1),
            "#9ccc4a",
          ),
        ),
        ...[-1, 0, 1].map((i) => tint(spike(i * 0.2, 1.76, 0.12, i * 0.5, 0.26), light)),
      ];
    case 4: // A flower over one ear.
      return [
        ...[0, 1, 2, 3, 4].map((i) =>
          tint(
            ball(0.115, 0.46 + Math.cos((i / 5) * TAU) * 0.15, 1.72 + Math.sin((i / 5) * TAU) * 0.15, 0.42, 1, 1, 0.5),
            "#fff6e0",
          ),
        ),
        tint(ball(0.09, 0.46, 1.72, 0.48), "#ffb52e"),
        ...[-2, -1, 0].map((i) => tint(spike(i * 0.17 + 0.05, 1.82, 0.1, i * 0.35, 0.34), light)),
      ];
    case 5: // Swept by the wind.
      return [0, 1, 2, 3, 4].map((i) => tint(spike(i * 0.14 - 0.1, 1.92 - i * 0.08, 0.1, 1.05, 0.56, 0.12), light));
    case 6: // Two bunches.
      return [-1, 1].flatMap((s) => [
        tint(ball(0.19, s * 0.5, 1.82, 0.05), light),
        tint(ball(0.13, s * 0.68, 1.98, 0.05), light),
        tint(new TorusGeometry(0.1, 0.035, 6, 14).rotateY(s * 0.9).translate(s * 0.38, 1.72, 0.1), "#ffc42e"),
      ]);
    default: // A nest.
      return [
        tint(new TorusGeometry(0.3, 0.1, 6, 16).rotateX(Math.PI / 2).translate(0, 1.76, 0.1), "#7a5230"),
        tint(new TorusGeometry(0.33, 0.06, 6, 12).rotateX(1.4).translate(0, 1.84, 0.1), "#94683c"),
        ...[-0.13, 0.1].map((x) => tint(ball(0.13, x, 1.9, 0.1, 0.85, 1.15, 0.85), "#8fd3d8")),
      ];
  }
}
