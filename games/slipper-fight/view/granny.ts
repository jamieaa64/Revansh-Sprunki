import { seatLook, shapePoints } from "@gamerr/kit";
import {
  type BufferGeometry,
  Color,
  CylinderGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshPhongMaterial,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector2,
} from "three";
import { PAINT } from "./paint.ts";
import { merge, tint } from "./shapes.ts";
import { slipperShape } from "./things.ts";

export interface Granny {
  group: Group;
  /** Leans, waddles and stretches. */
  whole: Mesh;
  body: Group;
  arm: Group;
  held: Mesh;
  tray: Mesh;
  crown: Mesh;
  gold: Mesh;
  halo: Mesh;
  marker: Group;
}

const mix = (a: string, b: string, t: number) => `#${new Color(a).lerp(new Color(b), t).getHexString()}`;
const ball = (r: number, sx = 1, sy = 1, sz = 1, w = 14, h = 10) => new SphereGeometry(r, w, h).scale(sx, sy, sz);

const SKIN = ["#f0c8a2", "#e2b088", "#f3d0b0", "#d9a27a"];
const HAIR = "#ece8e0";

/** A round grandma in a housecoat. She faces +x and stands on y = 0. `team` colours the ring at her feet. */
export function buildGranny(seat: number, team: string | null): Granny {
  const { color, ink } = seatLook(seat);
  const pale = mix(color, PAINT.cream, 0.62);
  const dark = mix(color, "#16100e", 0.42);
  const skin = SKIN[seat % SKIN.length] as string;
  const both = [1, -1];
  const coat = [
    [0.02, 0.16],
    [0.86, 0.16],
    [0.84, 0.36],
    [0.7, 0.85],
    [0.6, 1.2],
    [0.5, 1.5],
    [0.3, 1.66],
    [0.02, 1.7],
  ].map(([x, y]) => new Vector2(x, y));
  const apron = coat.slice(1, 6).map((v) => new Vector2(v.x + 0.035, v.y));
  const parts: BufferGeometry[] = [
    tint(new LatheGeometry(coat, 22), color),
    tint(new LatheGeometry(apron, 10, Math.PI / 2 - 0.75, 1.5), PAINT.cream),
    tint(new CylinderGeometry(0.88, 0.88, 0.09, 22), dark, 0, 0.2, 0),
    // Head: chin, nose, cheeks, and glasses that are too large.
    tint(ball(0.47, 1, 0.96, 1.02, 18, 14), skin, 0.1, 2.02, 0),
    tint(ball(0.12, 1.2, 1, 1), mix(skin, "#d9705c", 0.35), 0.58, 1.98, 0),
    ...both.flatMap((z) => [
      tint(ball(0.11, 0.5, 0.8, 1), mix(skin, "#e06a5a", 0.4), 0.47, 1.87, z * 0.24),
      tint(ball(0.13, 0.5, 1, 1), "#ffffff", 0.48, 2.12, z * 0.19),
      tint(ball(0.06), "#1a1614", 0.55, 2.12, z * 0.18),
      tint(new TorusGeometry(0.17, 0.035, 6, 14).rotateY(Math.PI / 2), "#2a2422", 0.55, 2.12, z * 0.19),
      tint(ball(0.24, 1.35, 0.55, 0.85), pale, 0.22, 0.12, z * 0.34),
      tint(ball(0.13), "#ffffff", 0.33, 0.24, z * 0.34),
    ]),
    // The arm without a slipper rests on her hip.
    tint(ball(0.17, 1.1, 2, 1), color, 0.05, 1.22, 0.62),
    tint(ball(0.13), skin, 0.2, 0.96, 0.68),
    ...hat(seat, color, pale, dark),
  ];
  for (let i = 0; i < 9; i++) {
    const a = Math.PI * 0.42 + (i / 8) * Math.PI * 1.16;
    const y = i % 2 ? 0.5 : 0.92;
    const r = i % 2 ? 0.81 : 0.7;
    parts.push(tint(ball(0.085, 1, 1, 1, 6, 5), pale, Math.cos(a) * r, y, Math.sin(a) * r));
  }
  const paint = new MeshPhongMaterial({ vertexColors: true, shininess: 25, specular: "#2a2a2a" });
  const whole = new Mesh(merge(parts), paint);
  whole.castShadow = true;

  const arm = new Group();
  arm.position.set(0.05, 1.45, -0.5);
  const sleeve = new Mesh(
    merge([tint(ball(0.17, 2, 1, 1), color, 0.25, 0, -0.05), tint(ball(0.14), skin, 0.6, 0, -0.06)]),
    paint,
  );
  sleeve.castShadow = true;
  const shiny = new MeshPhongMaterial({ vertexColors: true, color: mix(color, PAINT.cream, 0.18), shininess: 30 });
  const held = new Mesh(slipperShape(), shiny);
  held.position.set(1.05, 0.05, -0.06);
  held.scale.setScalar(1.3);
  held.castShadow = true;
  arm.add(sleeve, held);

  const metal = new MeshPhongMaterial({ color: PAINT.grey, shininess: 90, specular: "#ffffff" });
  const tray = new Mesh(
    merge([
      new CylinderGeometry(0.72, 0.62, 0.1, 18).toNonIndexed().rotateZ(-Math.PI / 2),
      new TorusGeometry(0.7, 0.07, 6, 20).toNonIndexed().rotateY(Math.PI / 2),
    ]),
    metal,
  );
  tray.position.set(0.98, 1.1, 0.35);
  tray.castShadow = true;

  const brass = new MeshPhongMaterial({ color: PAINT.gold, shininess: 100, specular: "#fff0b0", emissive: "#5a3a00" });
  const crown = new Mesh(crownShape(), brass);
  crown.position.set(0.02, 2.75, 0);
  const goldPaint = new MeshPhongMaterial({
    color: PAINT.gold,
    vertexColors: true,
    shininess: 110,
    specular: "#fff0b0",
    emissive: "#6a4600",
  });
  const gold = new Mesh(slipperShape(), goldPaint);
  gold.position.set(0, 2.95, 0);
  gold.scale.setScalar(1.7);
  const body = new Group();
  body.add(whole, arm, tray, crown, gold);

  const halo = new Mesh(
    new TorusGeometry(1.2, 0.08, 6, 32).rotateX(Math.PI / 2),
    new MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.85 }),
  );
  halo.position.y = 0.1;
  const group = new Group();
  group.scale.setScalar(1.24);
  group.add(body, halo);
  if (team) {
    const ring = new Mesh(new CylinderGeometry(1.25, 1.25, 0.05, 28), new MeshBasicMaterial({ color: team }));
    ring.position.y = 0.04;
    group.add(ring);
  }

  const marker = new Group();
  const back = new Mesh(outline(seat, 0.8), new MeshBasicMaterial({ color: ink, depthTest: false, transparent: true }));
  const front = new Mesh(outline(seat, 0.62), new MeshBasicMaterial({ color, depthTest: false, transparent: true }));
  back.renderOrder = 10;
  front.renderOrder = 11;
  marker.add(back, front);
  return { group, whole, body, arm, held, tray, crown, gold, halo, marker };
}

/** Each seat has its own head, so nobody needs the colour alone. */
function hat(seat: number, color: string, pale: string, dark: string): BufferGeometry[] {
  const hair = tint(ball(0.5, 1, 1, 1.06, 16, 12), HAIR, -0.03, 2.1, 0);
  const bun = (x: number, y: number, z: number, r: number, c = HAIR) => tint(ball(r), c, x, y, z);
  switch (seat % 8) {
    case 0: // Headscarf with a knot.
      return [
        tint(ball(0.55, 1, 0.98, 1.03, 18, 12), color, -0.07, 2.12, 0),
        tint(new TorusGeometry(0.5, 0.07, 6, 20).rotateY(Math.PI / 2 - 0.35), pale, 0.1, 2.14, 0),
        tint(ball(0.2, 1.5, 0.6, 0.8), dark, -0.62, 1.85, 0.12),
        tint(ball(0.2, 1.5, 0.6, 0.8), dark, -0.62, 1.85, -0.14),
      ];
    case 1: // Curlers.
      return [
        hair,
        ...[-0.3, 0, 0.3].flatMap((z) =>
          [-0.32, 0, 0.26].map((x) =>
            tint(new CylinderGeometry(0.13, 0.13, 0.26, 9).rotateX(Math.PI / 2), color, x, 2.56 - x * x * 1.2, z),
          ),
        ),
      ];
    case 2: // Straw hat with a band.
      return [
        hair,
        tint(new CylinderGeometry(0.98, 1.02, 0.07, 22), "#e3c37a", 0, 2.36, 0),
        tint(new CylinderGeometry(0.4, 0.5, 0.36, 18), "#e9cd8b", 0, 2.55, 0),
        tint(new CylinderGeometry(0.52, 0.53, 0.14, 18), color, 0, 2.46, 0),
        tint(ball(0.17, 1, 1, 1, 8, 6), color, 0.3, 2.56, 0.42),
      ];
    case 3: // A proper bun with needles.
      return [
        hair,
        bun(-0.22, 2.72, 0, 0.34),
        tint(new TorusGeometry(0.27, 0.08, 6, 16).rotateX(Math.PI / 2), color, -0.2, 2.53, 0),
        ...[0.7, -0.7].map((turn) =>
          tint(
            new CylinderGeometry(0.035, 0.035, 1.15, 5).rotateX(Math.PI / 2 - 0.3).rotateY(turn),
            color,
            -0.22,
            2.75,
            0,
          ),
        ),
      ];
    case 4: // Swimming cap with flowers.
      return [
        tint(ball(0.55, 1, 0.95, 1.03, 18, 12), color, -0.05, 2.14, 0),
        ...Array.from({ length: 7 }, (_, i) => {
          const a = (i / 7) * Math.PI * 2;
          return tint(ball(0.13, 1, 0.8, 1, 7, 5), "#fff3da", -0.05 + Math.cos(a) * 0.34, 2.55, Math.sin(a) * 0.36);
        }),
        tint(ball(0.13, 1, 0.8, 1, 7, 5), dark, -0.05, 2.68, 0),
      ];
    case 5: // A fresh perm.
      return [
        ...Array.from({ length: 12 }, (_, i) => {
          const a = 0.75 + (i / 11) * (Math.PI * 2 - 1.5);
          return bun(-0.06 + Math.cos(a) * 0.42, 2.2 + (i % 2) * 0.16, Math.sin(a) * 0.46, 0.22);
        }),
        ...Array.from({ length: 5 }, (_, i) =>
          bun(-0.08 + Math.cos(i * 1.26) * 0.22, 2.52, Math.sin(i * 1.26) * 0.24, 0.23),
        ),
        tint(ball(0.2, 0.5, 0.8, 1.3), color, 0.32, 2.56, 0),
      ];
    case 6: // A beret at an angle.
      return [
        hair,
        tint(ball(0.68, 1, 0.34, 1, 18, 10).rotateX(0.22), color, -0.08, 2.5, 0.08),
        tint(ball(0.1), dark, -0.08, 2.76, 0.03),
      ];
    default: // A nightcap with a bobble.
      return [
        hair,
        tint(new CylinderGeometry(0.52, 0.55, 0.18, 18), dark, -0.03, 2.38, 0),
        tint(new CylinderGeometry(0.22, 0.5, 0.42, 16), color, -0.08, 2.65, 0),
        tint(new CylinderGeometry(0.08, 0.24, 0.55, 12).rotateZ(1.05), color, -0.36, 2.88, 0),
        tint(ball(0.17), dark, -0.68, 2.92, 0),
      ];
  }
}

function crownShape(): BufferGeometry {
  const band = new CylinderGeometry(0.36, 0.31, 0.22, 15).toNonIndexed();
  const spikes = Array.from({ length: 5 }, (_, i) => {
    const a = (i / 5) * Math.PI * 2;
    return new CylinderGeometry(0, 0.13, 0.34, 4)
      .toNonIndexed()
      .translate(Math.cos(a) * 0.33, 0.25, Math.sin(a) * 0.33);
  });
  return merge([band, ...spikes]);
}

function outline(seat: number, size: number): ShapeGeometry {
  const shape = new Shape();
  shapePoints(seatLook(seat).shape).forEach(([x, y], i) => {
    if (i === 0) shape.moveTo(x * size, y * size);
    else shape.lineTo(x * size, y * size);
  });
  return new ShapeGeometry(shape);
}
