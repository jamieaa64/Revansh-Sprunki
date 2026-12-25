import { seatLook, shapePoints } from "@gamerr/kit";
import {
  type BufferGeometry,
  Color,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshPhongMaterial,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  TorusGeometry,
} from "three";
import { PAINT } from "./paint.ts";
import { merge, tint } from "./shapes.ts";

export interface HippoModel {
  group: Group;
  /** Leans, rolls and squashes. */
  body: Group;
  hide: Mesh;
  ring: Mesh;
  crown: Mesh;
  marker: Group;
  arrow: Group;
  /** Shown while nobody can touch this player. */
  halo: Mesh;
}

const mix = (a: string, b: string, t: number) => `#${new Color(a).lerp(new Color(b), t).getHexString()}`;
const ball = (r: number, sx: number, sy: number, sz: number, w = 18, h = 12) =>
  new SphereGeometry(r, w, h).scale(sx, sy, sz);

/** A round hippo in a swim ring. It faces +x and stands on y = 0. */
export function buildHippo(seat: number): HippoModel {
  const { color, ink } = seatLook(seat);
  const pale = mix(color, PAINT.cream, 0.55);
  const dark = mix(color, "#1a1412", 0.4);
  const both = [1, -1];
  const skin = merge([
    tint(ball(0.82, 1, 0.98, 0.95, 22, 16), color, -0.05, 0.98, 0),
    tint(ball(0.6, 0.7, 0.9, 0.9), pale, 0.27, 0.86, 0),
    // Head: skull, big muzzle, jaw.
    tint(ball(0.52, 1, 0.92, 1.02), color, 0.42, 1.78, 0),
    tint(ball(0.46, 1.06, 0.72, 1.28), pale, 0.88, 1.62, 0),
    ...both.flatMap((z) => [
      tint(ball(0.075, 1, 1, 1, 8, 6), dark, 1.2, 1.86, z * 0.22),
      tint(ball(0.15, 0.9, 1, 1, 12, 8), "#fffaf0", 0.72, 2.08, z * 0.26),
      tint(ball(0.08, 0.8, 1, 1, 8, 6), "#17120f", 0.84, 2.1, z * 0.27),
      tint(ball(0.16, 0.6, 1, 1, 10, 8), color, 0.2, 2.24, z * 0.4),
      tint(ball(0.09, 0.6, 1, 1, 8, 6), dark, 0.28, 2.25, z * 0.4),
      tint(new CylinderGeometry(0.06, 0.05, 0.16, 6), "#fffaf0", 1.24, 1.4, z * 0.2),
      // Arms rest on the ring, feet stick out below.
      tint(ball(0.24, 1.3, 0.8, 0.8, 10, 8), color, 0.4, 1.22, z * 0.72),
      tint(ball(0.27, 1.25, 0.7, 0.9, 10, 8), dark, 0.12, 0.17, z * 0.38),
    ]),
    tint(ball(0.12, 1, 1, 0.7, 8, 6), dark, -0.86, 0.95, 0),
  ]);
  const gloss = new MeshPhongMaterial({ vertexColors: true, shininess: 60, specular: "#4a4a4a" });
  const hide = new Mesh(skin, gloss);
  hide.castShadow = true;
  const ring = new Mesh(
    stripes(color),
    new MeshPhongMaterial({ vertexColors: true, shininess: 90, specular: "#777777" }),
  );
  ring.position.y = 0.78;
  ring.castShadow = true;
  const body = new Group();
  const crown = new Mesh(
    crownShape(),
    new MeshPhongMaterial({ color: "#ffc93c", shininess: 100, specular: "#fff0b0" }),
  );
  crown.position.set(0.3, 2.42, 0);
  crown.scale.setScalar(1.35);
  crown.rotation.z = -0.12;
  crown.castShadow = true;
  body.add(hide, ring, crown);

  const halo = new Mesh(
    new TorusGeometry(1.35, 0.07, 6, 36).rotateX(Math.PI / 2),
    new MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.8 }),
  );
  halo.position.y = 0.12;
  const group = new Group();
  group.add(body, halo);

  const marker = new Group();
  const back = new Mesh(outline(seat, 0.8), new MeshBasicMaterial({ color: ink, depthTest: false, transparent: true }));
  const front = new Mesh(outline(seat, 0.62), new MeshBasicMaterial({ color, depthTest: false, transparent: true }));
  back.renderOrder = 10;
  front.renderOrder = 11;
  marker.add(back, front);
  return { group, body, hide, ring, crown, marker, arrow: arrowShape(color, ink), halo };
}

function stripes(color: string): BufferGeometry {
  const parts = 10;
  const arc = (Math.PI * 2) / parts;
  return merge(
    Array.from({ length: parts }, (_, i) =>
      tint(
        new TorusGeometry(0.78, 0.29, 10, 4, arc).rotateZ(i * arc).rotateX(Math.PI / 2),
        i % 2 === 0 ? PAINT.cream : color,
      ),
    ),
  );
}

function crownShape(): BufferGeometry {
  const points = 5;
  const band = new CylinderGeometry(0.36, 0.31, 0.24, 15).toNonIndexed();
  const spikes = Array.from({ length: points }, (_, i) => {
    const a = (i / points) * Math.PI * 2;
    return new CylinderGeometry(0, 0.13, 0.32, 4)
      .toNonIndexed()
      .translate(Math.cos(a) * 0.33, 0.24, Math.sin(a) * 0.33);
  });
  return merge([band, ...spikes]);
}

/** Points along +x and is one unit long, so that its length can follow the charge. */
function arrowShape(color: string, ink: string): Group {
  const make = (grow: number, paint: string, y: number) => {
    const s = new Shape();
    const w = 0.34 + grow;
    const head = 0.85 + grow * 1.6;
    s.moveTo(1.3 - grow, w);
    s.lineTo(3, w);
    s.lineTo(3 - grow, head);
    s.lineTo(4.2 + grow * 1.6, 0);
    s.lineTo(3 - grow, -head);
    s.lineTo(3, -w);
    s.lineTo(1.3 - grow, -w);
    const mesh = new Mesh(new ShapeGeometry(s), new MeshBasicMaterial({ color: paint }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = y;
    return mesh;
  };
  const group = new Group();
  group.add(make(0.13, ink, 0.05), make(0, color, 0.08));
  group.visible = false;
  return group;
}

function outline(seat: number, size: number): ShapeGeometry {
  const shape = new Shape();
  shapePoints(seatLook(seat).shape).forEach(([x, y], i) => {
    if (i === 0) shape.moveTo(x * size, y * size);
    else shape.lineTo(x * size, y * size);
  });
  return new ShapeGeometry(shape);
}

export function pilot(model: ReturnType<typeof buildHippo>) {
  return { height: 2.04, y: 0.51, turn: Math.PI / 2, hide: [model.hide] };
}
