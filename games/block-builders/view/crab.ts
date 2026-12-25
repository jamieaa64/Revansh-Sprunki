import { seatLook } from "@gamerr/kit";
import {
  type BufferGeometry,
  Color,
  CylinderGeometry,
  Group,
  type Material,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  TorusGeometry,
} from "three";
import { PAINT } from "./paint.ts";
import { box, merge, outline, tint } from "./shapes.ts";

export interface CrabModel {
  group: Group;
  /** Bobs and leans. */
  shell: Mesh;
  body: Group;
  legs: [Mesh, Mesh];
  claws: [Group, Group];
  marker: Group;
}

const mix = (a: string, b: string, t: number) => `#${new Color(a).lerp(new Color(b), t).getHexString()}`;
const ball = (r: number, x: number, y: number, z: number, w = 14, h = 10) => new SphereGeometry(r, w, h).scale(x, y, z);

/** A mason: a wide crab in a folded paper hat. It faces +x and stands on y = 0. */
export function buildCrab(seat: number, paint: Material, shadows: boolean): CrabModel {
  const { color, ink } = seatLook(seat);
  const pale = mix(color, PAINT.cream, 0.6);
  const dark = mix(color, "#1a1412", 0.38);
  const add = (g: BufferGeometry, to: Group) => {
    const m = new Mesh(g, paint);
    m.castShadow = shadows;
    to.add(m);
    return m;
  };
  const both = [1, -1];
  const body = new Group();
  const shell = add(
    merge([
      tint(ball(1, 0.78, 0.52, 1.04, 22, 14), color, 0, 0.78, 0),
      tint(ball(1, 0.72, 0.3, 0.94, 18, 10), pale, 0.05, 0.58, 0),
      tint(new TorusGeometry(0.93, 0.06, 6, 28).rotateX(Math.PI / 2).scale(0.78, 1, 1.05), dark, 0, 0.74, 0),
      ...[
        [-0.3, 0.45, 0.13],
        [-0.42, 0, 0.16],
        [-0.3, -0.45, 0.13],
      ].map(([x, z, r]) => tint(ball(r!, 1, 0.45, 1, 8, 6), pale, x, 1.2, z)),
      ...both.flatMap((z) => [
        tint(new CylinderGeometry(0.07, 0.09, 0.5, 8), color, 0.52, 1.32, z * 0.32),
        tint(ball(0.23, 1, 1.05, 1, 14, 10), "#fffaf0", 0.55, 1.66, z * 0.33),
        tint(ball(0.12, 0.7, 1.1, 1, 10, 8), "#15100e", 0.74, 1.68, z * 0.34),
        tint(ball(0.04, 1, 1, 1, 6, 5), "#ffffff", 0.82, 1.75, z * 0.31),
      ]),
      box(0.05, 0.06, 0.34, dark, 0.79, 0.78, 0),
      // The hat: a paper boat upside down.
      ...hat(),
    ]),
    body,
  );
  const leg = (z: number, i: number) => {
    const x = (i - 1) * 0.42;
    const out = 1.12 + (i === 1 ? 0.14 : 0);
    const upper = tint(new CylinderGeometry(0.09, 0.1, 0.62, 6).rotateX(z * 1.05), color, x, 0.72, z * (out - 0.12));
    const lower = tint(new CylinderGeometry(0.03, 0.09, 0.66, 6).rotateX(z * -0.35), dark, x, 0.32, z * (out + 0.24));
    return [upper, lower];
  };
  const legs: [Mesh, Mesh] = [
    add(merge([...leg(1, 0), ...leg(-1, 1), ...leg(1, 2)]), body),
    add(merge([...leg(-1, 0), ...leg(1, 1), ...leg(-1, 2)]), body),
  ];
  const claws = both.map((z) => {
    const claw = new Group();
    claw.position.set(0.45, 0.78, z * 0.72);
    add(
      merge([
        tint(new CylinderGeometry(0.11, 0.13, 0.62, 7).rotateZ(-1.2), color, 0.28, 0.1, 0),
        tint(ball(0.36, 1.15, 0.72, 0.85, 14, 10), color, 0.74, 0.22, 0),
        tint(ball(0.26, 1.35, 0.5, 0.42, 10, 8), color, 1.1, 0.3, z * 0.16),
        tint(ball(0.2, 1.4, 0.5, 0.42, 10, 8), pale, 1.06, 0.2, z * -0.17),
      ]),
      claw,
    );
    body.add(claw);
    return claw;
  }) as [Group, Group];

  const marker = new Group();
  const badge = new Mesh(
    merge([tint(outline(seat, 0.72), ink), tint(outline(seat, 0.55), color)]),
    new MeshBasicMaterial({ vertexColors: true, depthTest: false, transparent: true }),
  );
  badge.renderOrder = 20;
  marker.add(badge);
  const group = new Group();
  group.add(body);
  return { group, shell, body, legs, claws, marker };
}

function hat(): BufferGeometry[] {
  const top = new CylinderGeometry(0.02, 0.36, 0.42, 4, 1).rotateY(Math.PI / 4).scale(0.62, 1, 1.25);
  const brim = new CylinderGeometry(0.42, 0.36, 0.2, 4, 1).rotateY(Math.PI / 4).scale(0.68, 1, 1.32);
  const line = (y: number, w: number) => box(0.02, 0.025, w, "#8d8a80", 0.23, y, 0);
  return [tint(top, "#f4efe0", 0.02, 1.58, 0), tint(brim, "#fffaf0", 0.02, 1.33, 0), line(1.36, 0.5), line(1.3, 0.4)];
}

/** Someone without a shell and with a suitcase. It faces +x. */
export function guest(seed: number): BufferGeometry {
  const skin = ["#f0a585", "#e99a92", "#f2b48c"][seed % 3] as string;
  const bag = ["#8a5a34", "#3f6b7a", "#8b4a5a"][seed % 3] as string;
  return merge([
    tint(ball(0.42, 1.1, 0.85, 0.9), skin, 0.15, 0.5, 0),
    ...[0, 1, 2, 3].map((i) =>
      tint(
        ball(0.32 - i * 0.06, 1, 1, 1, 10, 8),
        i % 2 ? "#f7cdb4" : skin,
        -0.28 - i * 0.2,
        0.5 + i * i * 0.075,
        i * 0.06,
      ),
    ),
    ...[1, -1].flatMap((z) => [
      tint(new CylinderGeometry(0.035, 0.045, 0.3, 6), skin, 0.38, 0.92, z * 0.16),
      tint(ball(0.13, 1, 1, 1, 9, 7), "#fffaf0", 0.4, 1.12, z * 0.17),
      tint(ball(0.07, 0.8, 1, 1, 7, 6), "#15100e", 0.5, 1.13, z * 0.17),
      tint(new CylinderGeometry(0.05, 0.03, 0.4, 5), skin, 0.1, 0.18, z * 0.32),
      tint(new CylinderGeometry(0.05, 0.03, 0.4, 5), skin, 0.38, 0.18, z * 0.3),
    ]),
    box(0.5, 0.36, 0.2, bag, 0.35, 0.42, 0.56),
    box(0.2, 0.06, 0.06, PAINT.cream, 0.35, 0.64, 0.56),
  ]);
}
