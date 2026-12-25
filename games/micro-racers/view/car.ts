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
  Shape,
  ShapeGeometry,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export interface CarModel {
  group: Group;
  /** Leans in corners. */
  body: Group;
  marker: Group;
  /** Light on the road, for tracks at night. */
  beam: Mesh;
}

/** A small enamel rally car. It faces +x and stands on y = 0. */
export function buildCar(seat: number): CarModel {
  const { color, ink } = seatLook(seat);
  const group = new Group();
  const body = new Group();
  const paint = new Color(color);
  const glass = new Color("#20262e");
  const cream = new Color("#fff3da");
  const parts = [
    tint(new RoundedBoxGeometry(3.7, 0.72, 1.95, 3, 0.26), paint, 0, 0.72, 0),
    tint(new RoundedBoxGeometry(1.75, 0.66, 1.62, 3, 0.24), glass, -0.28, 1.26, 0),
    tint(new RoundedBoxGeometry(1.5, 0.16, 1.66, 2, 0.07), paint, -0.3, 1.62, 0),
    // Fenders over the wheels give the car its stance.
    ...[1.15, -1.15].flatMap((x) =>
      [0.86, -0.86].map((z) => tint(new RoundedBoxGeometry(1.08, 0.5, 0.5, 2, 0.2), paint, x, 0.78, z)),
    ),
    tint(new BoxGeometry(0.22, 0.12, 1.9), paint, -1.72, 1.42, 0),
    ...[0.62, -0.62].flatMap((z) => [
      tint(new BoxGeometry(0.12, 0.42, 0.12), glass, -1.66, 1.2, z),
      tint(new CylinderGeometry(0.2, 0.2, 0.1, 12).rotateZ(Math.PI / 2), cream, 1.85, 0.8, z),
    ]),
  ];
  const shell = new Mesh(
    merge(parts),
    new MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.05 }),
  );
  shell.castShadow = true;
  body.add(shell);
  const badge = new Mesh(outline(seat, 0.62), new MeshBasicMaterial({ color: ink }));
  badge.rotation.set(-Math.PI / 2, 0, -Math.PI / 2);
  badge.position.set(-0.3, 1.71, 0);
  body.add(badge);
  const wheels = [1.15, -1.15].flatMap((x) =>
    [0.92, -0.92].map((z) =>
      tint(new CylinderGeometry(0.42, 0.42, 0.36, 14).rotateX(Math.PI / 2), new Color("#1d1b1d"), x, 0.42, z),
    ),
  );
  const tyres = new Mesh(merge(wheels), new MeshLambertMaterial({ vertexColors: true }));
  group.add(tyres, body);

  const cone = new Shape(
    [
      [1.7, -0.7],
      [9.5, -3],
      [10.5, 0],
      [9.5, 3],
      [1.7, 0.7],
    ].map(([x, y]) => ({ x, y })) as never,
  );
  const beam = new Mesh(
    new ShapeGeometry(cone),
    new MeshBasicMaterial({ color: "#ffe9a8", transparent: true, opacity: 0.16, depthWrite: false }),
  );
  beam.rotation.x = -Math.PI / 2;
  beam.position.y = 0.16;
  group.add(beam);

  const marker = new Group();
  const back = new Mesh(outline(seat, 1.24), new MeshBasicMaterial({ color: ink, depthTest: false }));
  const front = new Mesh(outline(seat, 0.98), new MeshBasicMaterial({ color, depthTest: false }));
  back.renderOrder = 10;
  front.renderOrder = 11;
  marker.add(back, front);
  return { group, body, marker, beam };
}

function outline(seat: number, size: number): ShapeGeometry {
  const shape = new Shape();
  shapePoints(seatLook(seat).shape).forEach(([x, y], i) => {
    if (i === 0) shape.moveTo(x * size, y * size);
    else shape.lineTo(x * size, y * size);
  });
  return new ShapeGeometry(shape);
}

function tint(geometry: BufferGeometry, color: Color, x: number, y: number, z: number): BufferGeometry {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  flat.translate(x, y, z);
  const count = flat.getAttribute("position").count;
  flat.setAttribute(
    "color",
    new Float32BufferAttribute(Array.from({ length: count }, () => [color.r, color.g, color.b]).flat(), 3),
  );
  return flat;
}

function merge(parts: BufferGeometry[]): BufferGeometry {
  return mergeGeometries(parts) as BufferGeometry;
}

export function pilot() {
  return { height: 1.26, x: -0.3, y: 1.72, turn: Math.PI / 2 };
}
