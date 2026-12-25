import { seatLook } from "@gamerr/kit";
import {
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector2,
} from "three";
import { BRASS, CREAM, INK } from "./palette.ts";
import { merge, outline, tint } from "./shapes.ts";

export interface Person {
  group: Group;
  /** Turns, leans and squashes. The feet are at y = 0. */
  coat: Mesh;
  body: Group;
  boots: [Mesh, Mesh];
  /** Turns around the hand. The umbrella points along +x. */
  arm: Group;
  closed: Mesh;
  open: Mesh;
  marker: Mesh;
}

const SKIN = ["#f2c39b", "#8d5a3c", "#e0a578", "#f7d3b5", "#6b412c", "#c98a5e", "#f0bd94", "#a66b46"];

/** Someone in a raincoat and boots. Faces the camera, and is turned to the side by the view. */
export function buildPerson(seat: number): Person {
  const { color, ink } = seatLook(seat);
  const skin = SKIN[seat % SKIN.length] as string;
  const dark = `#${new Color(color).multiplyScalar(0.62).getHexString()}`;
  const coat = new LatheGeometry(
    [
      [0, 0.34],
      [0.8, 0.3],
      [0.83, 0.36],
      [0.72, 0.72],
      [0.54, 1.12],
      [0.42, 1.38],
      [0.3, 1.46],
    ].map(([r, y]) => new Vector2(r, y)),
    22,
  );
  const hood = new SphereGeometry(0.6, 22, 14, Math.PI * 0.68, Math.PI * 1.64).scale(1, 1.03, 1.02);
  const material = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide });
  const parts = [
    tint(coat, color),
    tint(new TorusGeometry(0.81, 0.055, 6, 24).rotateX(Math.PI / 2), dark, 0, 0.35, 0),
    tint(hood, color, 0, 1.83, -0.02),
    tint(new TorusGeometry(0.44, 0.075, 7, 22), dark, 0, 1.84, 0.38),
    tint(new ConeGeometry(0.2, 0.42, 10).rotateX(-0.7), color, 0, 2.38, -0.28),
    tint(new SphereGeometry(0.5, 20, 14), skin, 0, 1.83, 0.06),
    tint(new SphereGeometry(0.075, 10, 8).scale(1, 1.35, 0.6), INK, 0.17, 1.9, 0.52),
    tint(new SphereGeometry(0.075, 10, 8).scale(1, 1.35, 0.6), INK, -0.17, 1.9, 0.52),
    tint(new SphereGeometry(0.09, 10, 8).scale(1.15, 0.7, 0.4), "#e8705c", 0.3, 1.73, 0.45),
    tint(new SphereGeometry(0.09, 10, 8).scale(1.15, 0.7, 0.4), "#e8705c", -0.3, 1.73, 0.45),
    tint(new SphereGeometry(0.07, 10, 8), skin, 0, 1.79, 0.58),
    // The shape of the seat, sewn on the coat.
    tint(outline(seat, 0.3).rotateX(-0.42), ink, 0, 0.84, 0.72),
    tint(new CylinderGeometry(0.13, 0.17, 0.6, 10).rotateZ(0.7), color, -0.56, 1.08, 0.1),
    tint(new SphereGeometry(0.15, 10, 8), skin, -0.77, 0.86, 0.12),
  ];
  const coatMesh = new Mesh(merge(parts), material);
  coatMesh.castShadow = true;
  const body = new Group();
  body.add(coatMesh);
  const bootShape = merge([
    tint(new CylinderGeometry(0.19, 0.2, 0.36, 12), INK, 0, 0.2, 0),
    tint(new SphereGeometry(0.22, 12, 8).scale(1, 0.62, 1.4), INK, 0, 0.12, 0.12),
    tint(new CylinderGeometry(0.22, 0.22, 0.07, 12), CREAM, 0, 0.36, 0),
  ]);
  const boots = ([0.3, -0.3] as const).map((x): Mesh => {
    const boot = new Mesh(bootShape, material);
    boot.position.x = x;
    body.add(boot);
    return boot;
  }) as [Mesh, Mesh];

  const closed = new Mesh(
    merge([
      tint(new CylinderGeometry(0.05, 0.05, 2.5, 7).rotateZ(-Math.PI / 2), CREAM, 1.05, 0, 0),
      tint(new ConeGeometry(0.29, 1.75, 9).rotateZ(-Math.PI / 2), color, 1.35, 0, 0),
      tint(new TorusGeometry(0.2, 0.05, 6, 12).rotateX(Math.PI / 2), ink, 0.62, 0, 0).scale(1, 0.9, 0.9),
      tint(new TorusGeometry(0.17, 0.055, 6, 12, Math.PI), BRASS, -0.2, -0.17, 0),
      tint(new SphereGeometry(0.16, 10, 8), skin, 0.05, 0, 0),
    ]),
    material,
  );
  const open = new Mesh(
    merge([
      tint(new CylinderGeometry(0.05, 0.05, 2.6, 7).rotateZ(-Math.PI / 2), CREAM, 1.15, 0, 0),
      canopy(color, ink),
      tint(new SphereGeometry(0.16, 10, 8), skin, 0.05, 0, 0),
    ]),
    material,
  );
  closed.castShadow = open.castShadow = true;
  const arm = new Group();
  arm.position.set(0, 1.05, 0.55);
  arm.add(closed, open);

  const group = new Group();
  group.add(body, arm);
  const marker = new Mesh(
    merge([tint(outline(seat, 0.8), ink), tint(outline(seat, 0.6), color, 0, 0, 0.01)]),
    new MeshBasicMaterial({ vertexColors: true, depthTest: false }),
  );
  marker.renderOrder = 10;
  return { group, coat: coatMesh, body, boots, arm, closed, open, marker };
}

/** Eight panels with a curved hem. The top points along +x. */
function canopy(color: string, ink: string): BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const panels = 8;
  const across = 3;
  const down = 4;
  const radius = 1.62;
  const second = new Color(color).lerp(new Color(ink), 0.72);
  const point = (panel: number, u: number, v: number) => {
    const angle = ((panel + u) / panels) * Math.PI * 2;
    // The hem is cut in, and the cloth sags between the ribs.
    const sag = 1 - 0.13 * v * Math.sin(u * Math.PI);
    const r = radius * Math.sin(v * 1.32) * 1.03 * sag;
    const x = 1.45 + 0.92 * Math.cos(v * 1.45);
    return [x, Math.cos(angle) * r, Math.sin(angle) * r];
  };
  for (let p = 0; p < panels; p++) {
    const tone = p % 2 === 0 ? new Color(color) : second;
    for (let i = 0; i < across; i++)
      for (let j = 0; j < down; j++) {
        const [a, b, c, d] = [
          point(p, i / across, j / down),
          point(p, (i + 1) / across, j / down),
          point(p, (i + 1) / across, (j + 1) / down),
          point(p, i / across, (j + 1) / down),
        ] as [number[], number[], number[], number[]];
        positions.push(...a, ...c, ...b, ...a, ...d, ...c);
        for (let k = 0; k < 6; k++) colors.push(tone.r, tone.g, tone.b);
      }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  return geometry;
}

export function buildCrown(): Mesh {
  const points = Array.from({ length: 5 }, (_, i) => {
    const a = (i / 5) * Math.PI * 2;
    return tint(new ConeGeometry(0.17, 0.42, 6), BRASS, Math.cos(a) * 0.42, 0.42, Math.sin(a) * 0.42);
  });
  return new Mesh(
    merge([tint(new CylinderGeometry(0.5, 0.45, 0.3, 16), BRASS, 0, 0.12, 0), ...points]),
    new MeshLambertMaterial({ vertexColors: true, emissive: BRASS, emissiveIntensity: 0.35 }),
  );
}
