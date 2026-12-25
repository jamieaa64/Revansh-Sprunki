import { seatLook } from "@gamerr/kit";
import {
  type BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Shape,
  SphereGeometry,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export interface BoatModel {
  group: Group;
  /** Leans in turns, and goes under. */
  hull: Group;
  lamp: Mesh<SphereGeometry, MeshBasicMaterial>;
}

/** A small lacquered boat with a lantern on its mast. It faces +x and floats on y = 0. */
export function buildBoat(seat: number): BoatModel {
  const color = new Color(seatLook(seat).color);
  const wood = new Color("#6b3f2a");
  const dark = new Color("#2a1c1c");
  const cream = new Color("#ffe9c4");
  const deck = plank(0.82);
  const parts = [
    tint(
      new ExtrudeGeometry(plank(1), {
        depth: 0.75,
        bevelSize: 0.14,
        bevelThickness: 0.14,
        bevelSegments: 2,
        curveSegments: 8,
      }).rotateX(Math.PI / 2),
      color,
      0,
      0.85,
      0,
    ),
    tint(
      new ExtrudeGeometry(deck, { depth: 0.08, bevelEnabled: false, curveSegments: 8 }).rotateX(Math.PI / 2),
      wood,
      0,
      1.06,
      0,
    ),
    // A cream stripe along the middle shows the direction from above.
    tint(new CylinderGeometry(0.09, 0.09, 1.5, 6).rotateZ(Math.PI / 2), cream, 1.05, 1.1, 0),
    tint(new CylinderGeometry(0.1, 0.12, 1.7, 7), dark, -0.35, 1.8, 0),
    tint(new ConeGeometry(0.78, 0.5, 8), color, -0.35, 3.25, 0),
    tint(new CylinderGeometry(0.5, 0.42, 0.12, 8), dark, -0.35, 2.2, 0),
  ];
  const shell = new Mesh(
    mergeGeometries(parts) as BufferGeometry,
    new MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.38,
      metalness: 0.05,
      emissive: color,
      emissiveIntensity: 0.12,
    }),
  );
  shell.castShadow = true;
  const lamp = new Mesh(new SphereGeometry(0.46, 12, 8), new MeshBasicMaterial({ color: "#fff2cf" }));
  lamp.position.set(-0.35, 2.62, 0);
  const hull = new Group();
  hull.add(shell, lamp);
  const group = new Group();
  group.add(hull);
  return { group, hull, lamp };
}

/** The deck seen from above: a sharp bow and a round stern. */
function plank(size: number): Shape {
  const shape = new Shape();
  shape.moveTo(2.3 * size, 0);
  shape.quadraticCurveTo(0.9 * size, 0.95 * size, -0.9 * size, 0.78 * size);
  shape.quadraticCurveTo(-1.95 * size, 0.6 * size, -1.95 * size, 0);
  shape.quadraticCurveTo(-1.95 * size, -0.6 * size, -0.9 * size, -0.78 * size);
  shape.quadraticCurveTo(0.9 * size, -0.95 * size, 2.3 * size, 0);
  return shape;
}

export function tint(geometry: BufferGeometry, color: Color, x: number, y: number, z: number): BufferGeometry {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  flat.deleteAttribute("uv");
  flat.translate(x, y, z);
  const count = flat.getAttribute("position").count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) colors.set([color.r, color.g, color.b], i * 3);
  flat.setAttribute("color", new Float32BufferAttribute(colors, 3));
  return flat;
}

export function pilot() {
  return { height: 1.54, x: 0.68, y: 0.73, turn: Math.PI / 2 };
}
