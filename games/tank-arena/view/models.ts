import { seatLook, shapePoints } from "@gamerr/kit";
import {
  BoxGeometry,
  type BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshStandardMaterial,
  RingGeometry,
  Shape,
  ShapeGeometry,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export const CREAM = "#fff2d8";
export const INK = "#1c2126";
export const YELLOW = "#f2b01e";

export function tint(geometry: BufferGeometry, color: string | Color, x = 0, y = 0, z = 0): BufferGeometry {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  flat.deleteAttribute("uv");
  flat.translate(x, y, z);
  const c = new Color(color);
  const count = flat.getAttribute("position").count;
  const values = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) c.toArray(values, i * 3);
  flat.setAttribute("color", new Float32BufferAttribute(values, 3));
  return flat;
}

export const merge = (parts: BufferGeometry[]): BufferGeometry => {
  const whole = mergeGeometries(parts) as BufferGeometry;
  for (const part of parts) part.dispose();
  return whole;
};

export interface TankModel {
  group: Group;
  hull: Group;
  gun: Group;
  /** Slides back when the gun fires. */
  barrel: Mesh;
  /** Glows while a special shell is loaded. */
  lamp: Mesh;
  marker: Group;
  cable: Mesh;
  /** On the ground, where the crane will let go. */
  spot: Mesh;
  bubble: Mesh;
}

/** A stout enamel tank. It faces +x and stands on y = 0. */
export function buildTank(seat: number, shadows: boolean): TankModel {
  const { color, ink } = seatLook(seat);
  const paint = new Color(color);
  const light = paint.clone().lerp(new Color(CREAM), 0.1);
  const dark = paint.clone().lerp(new Color(INK), 0.42);
  const enamel = new MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.08 });

  const tracks = [0.98, -0.98].flatMap((z) => [
    tint(new RoundedBoxGeometry(2.8, 0.82, 0.62, 2, 0.3), "#24282c", 0, 0.42, z),
    ...[-0.95, -0.32, 0.32, 0.95].map((x) =>
      tint(new CylinderGeometry(0.25, 0.25, 0.68, 10).rotateX(Math.PI / 2), "#5b6063", x, 0.42, z),
    ),
    ...[-1.05, -0.7, -0.35, 0, 0.35, 0.7, 1.05].map((x) =>
      tint(new BoxGeometry(0.14, 0.9, 0.66), "#33383d", x, 0.42, z),
    ),
    tint(new RoundedBoxGeometry(2.7, 0.16, 0.74, 1, 0.07), light, -0.02, 0.92, z),
  ]);
  const body = [
    ...tracks,
    tint(new RoundedBoxGeometry(2.5, 0.72, 1.5, 2, 0.2), paint, 0, 0.72, 0),
    tint(new BoxGeometry(0.5, 0.2, 1.1), dark, -0.95, 1.12, 0),
    tint(new CylinderGeometry(0.13, 0.13, 0.1, 10).rotateZ(Math.PI / 2), CREAM, 1.26, 0.78, 0.45),
    tint(new CylinderGeometry(0.13, 0.13, 0.1, 10).rotateZ(Math.PI / 2), CREAM, 1.26, 0.78, -0.45),
  ];
  const group = new Group();
  const hull = new Group();
  const bottom = new Mesh(merge(body), enamel);
  hull.add(bottom);

  const gun = new Group();
  gun.position.y = 1.1;
  const top = new Mesh(
    merge([
      tint(new CylinderGeometry(0.72, 0.86, 0.5, 20), paint, 0, 0.25, 0),
      tint(new CylinderGeometry(0.62, 0.72, 0.12, 20), light, 0, 0.55, 0),
      tint(new RoundedBoxGeometry(0.5, 0.42, 0.7, 1, 0.1), dark, 0.62, 0.24, 0),
    ]),
    enamel,
  );
  const barrel = new Mesh(
    merge([
      tint(new CylinderGeometry(0.2, 0.22, 1.35, 12).rotateZ(-Math.PI / 2), "#3a4046", 1.35, 0.26, 0),
      tint(new CylinderGeometry(0.29, 0.29, 0.34, 12).rotateZ(-Math.PI / 2), light, 2, 0.26, 0),
    ]),
    enamel,
  );
  const badge = new Mesh(outline(seat, 0.5), new MeshBasicMaterial({ color: ink }));
  badge.rotation.set(-Math.PI / 2, 0, -Math.PI / 2);
  badge.position.y = 0.62;
  const lamp = new Mesh(new CylinderGeometry(0.2, 0.26, 0.3, 12), new MeshBasicMaterial({ color: YELLOW }));
  lamp.position.set(-0.75, 0.5, 0);
  gun.add(top, barrel, badge, lamp);
  for (const mesh of [bottom, top, barrel]) mesh.castShadow = shadows;
  group.add(hull, gun);

  const marker = new Group();
  const back = new Mesh(outline(seat, 1.12), new MeshBasicMaterial({ color: ink, depthTest: false }));
  const front = new Mesh(outline(seat, 0.86), new MeshBasicMaterial({ color, depthTest: false }));
  back.renderOrder = 20;
  front.renderOrder = 21;
  marker.add(back, front);

  const cable = new Mesh(
    merge([
      tint(new CylinderGeometry(0.07, 0.07, 40, 6), INK, 0, 22.2, 0),
      tint(new BoxGeometry(2, 0.22, 0.5), YELLOW, 0, 2.3, 0),
      tint(new RoundedBoxGeometry(0.8, 0.7, 0.8, 1, 0.12), YELLOW, 0, 2.7, 0),
    ]),
    new MeshLambertMaterial({ vertexColors: true }),
  );
  const spot = new Mesh(
    new RingGeometry(1.25, 1.62, 32).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({ color, transparent: true, depthWrite: false }),
  );
  const bubble = new Mesh(
    new RingGeometry(1.75, 1.95, 32).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false }),
  );
  return { group, hull, gun, barrel, lamp, marker, cable, spot, bubble };
}

/** An ammunition box with a question mark, which nobody can miss. No player has its dark steel. */
export function buildCrate(): Group {
  const group = new Group();
  const box = new Mesh(
    merge([
      tint(new RoundedBoxGeometry(1.7, 1.2, 1.7, 1, 0.12), "#343b42", 0, 0.6, 0),
      ...[-0.62, 0.62].flatMap((z) => [tint(new BoxGeometry(1.78, 1.26, 0.2), CREAM, 0, 0.62, z)]),
    ]),
    new MeshLambertMaterial({ vertexColors: true }),
  );
  box.castShadow = true;
  const mark = new Mesh(questionMark(), new MeshBasicMaterial({ color: CREAM }));
  mark.rotation.x = -Math.PI / 2;
  mark.position.y = 1.27;
  const spot = new Mesh(
    new RingGeometry(1.5, 1.8, 24).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({ color: INK, transparent: true, depthWrite: false }),
  );
  spot.position.y = 0.07;
  const body = new Group();
  body.add(box, mark);
  group.add(body, spot);
  return group;
}

function questionMark(): BufferGeometry {
  const hook = new RingGeometry(0.16, 0.34, 14, 1, -Math.PI / 2, Math.PI * 1.45).translate(0, 0.16, 0);
  const dot = new RingGeometry(0, 0.11, 10).translate(0, -0.44, 0);
  const stem = new RingGeometry(0, 0.12, 4, 1, Math.PI / 4).translate(0, -0.18, 0);
  return merge([hook, stem, dot].map((g) => tint(g, INK)));
}

function outline(seat: number, size: number): ShapeGeometry {
  const shape = new Shape();
  shapePoints(seatLook(seat).shape).forEach(([x, y], i) => {
    if (i === 0) shape.moveTo(x * size, y * size);
    else shape.lineTo(x * size, y * size);
  });
  return new ShapeGeometry(shape);
}

export function pilot() {
  return { height: 0.93, x: -0.26, y: 0.53, turn: Math.PI / 2 };
}
