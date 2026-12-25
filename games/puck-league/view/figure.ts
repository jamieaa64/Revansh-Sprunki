import { seatLook } from "@gamerr/kit";
import {
  BoxGeometry,
  type BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector2,
} from "three";
import type { Team } from "../sim/index.ts";
import { BRASS, EBONY, IVORY } from "./paint.ts";
import { merge, outline, tint } from "./shapes.ts";

export interface FigureModel {
  group: Group;
  figure: Mesh;
  /** Leans and wobbles. */
  body: Group;
  marker: Group | null;
}

const STEEL = "#8d9298";

/** A turned wooden figure in gloss lacquer. It faces +x and stands on y = 0. */
export function buildFigure(seat: number | null, team: Team): FigureModel {
  const paint = seat === null ? STEEL : seatLook(seat).color;
  const foot = team === 0 ? EBONY : IVORY;
  const parts = [
    tint(new CylinderGeometry(1.02, 1.1, 0.36, 36), foot, 0, 0.18, 0),
    tint(new TorusGeometry(1.0, 0.07, 8, 36).rotateX(Math.PI / 2), BRASS, 0, 0.37, 0),
  ];
  const figure = [
    tint(
      new LatheGeometry(
        [
          [0.94, 0.36],
          [0.92, 0.6],
          [0.74, 1.05],
          [0.56, 1.5],
          [0.62, 1.62],
          [0.5, 1.7],
          [0, 1.72],
        ].map(([r, y]) => new Vector2(r, y)),
        32,
      ),
      paint,
    ),
    tint(new SphereGeometry(0.82, 28, 20), paint, 0, 2.2, 0),
    ...(team === 0 ? owl(paint) : rooster(paint)),
    ...(seat === null ? key() : []),
  ];
  const mesh = new Mesh(
    merge(figure),
    new MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.02 }),
  );
  mesh.castShadow = true;
  const body = new Group();
  body.add(mesh, new Mesh(merge(parts), mesh.material));
  const group = new Group();
  group.add(body);
  return { group, body, figure: mesh, marker: seat === null ? null : buildMarker(seat) };
}

function owl(paint: string): BufferGeometry[] {
  return [0.42, -0.42]
    .flatMap((z) => {
      const turn = -z * 0.9;
      return [
        tint(
          new CylinderGeometry(0.4, 0.4, 0.14, 24)
            .rotateZ(-Math.PI / 2)
            .rotateZ(0.35)
            .rotateY(turn),
          IVORY,
          0.66,
          2.42,
          z * 0.92,
        ),
        tint(
          new CylinderGeometry(0.2, 0.2, 0.2, 18)
            .rotateZ(-Math.PI / 2)
            .rotateZ(0.35)
            .rotateY(turn),
          EBONY,
          0.72,
          2.43,
          z * 0.86,
        ),
        tint(new ConeGeometry(0.27, 0.78, 10).rotateX(z * 0.9), paint, 0.05, 3.05, z * 1.25),
      ];
    })
    .concat(tint(new ConeGeometry(0.15, 0.4, 8).rotateZ(-Math.PI * 0.72), BRASS, 0.88, 2.1, 0));
}

function rooster(paint: string): BufferGeometry[] {
  return [
    ...[
      [0.42, 2.98, 0.24],
      [0.08, 3.12, 0.3],
      [-0.3, 3.0, 0.26],
    ].map(([x, y, r]) => tint(new SphereGeometry(r, 14, 10).scale(1, 1.15, 0.55), IVORY, x, y, 0)),
    tint(new ConeGeometry(0.26, 0.72, 10).rotateZ(-Math.PI / 2), BRASS, 1.05, 2.2, 0),
    ...[0.42, -0.42].map((z) => tint(new SphereGeometry(0.13, 12, 8), EBONY, 0.66, 2.42, z)),
    ...[-0.5, 0, 0.5].map((a) =>
      tint(
        new SphereGeometry(0.3, 12, 10).scale(1.9, 0.75, 0.6).rotateZ(-0.85).rotateY(a),
        a === 0 ? IVORY : paint,
        -1.0,
        1.5 - Math.abs(a) * 0.3,
        a * 0.9,
      ),
    ),
  ];
}

/** Clockwork stand-ins have a key in the back. */
function key(): BufferGeometry[] {
  return [
    tint(new CylinderGeometry(0.09, 0.09, 0.6, 8).rotateZ(Math.PI / 2), BRASS, -0.95, 1.4, 0),
    tint(new TorusGeometry(0.28, 0.09, 8, 16).rotateY(Math.PI / 2), BRASS, -1.25, 1.4, 0.3),
    tint(new TorusGeometry(0.28, 0.09, 8, 16).rotateY(Math.PI / 2), BRASS, -1.25, 1.4, -0.3),
    tint(new BoxGeometry(0.1, 0.12, 0.3), BRASS, -1.25, 1.4, 0),
  ];
}

function buildMarker(seat: number): Group {
  const { color, ink } = seatLook(seat);
  const marker = new Group();
  const back = new Mesh(outline(seat, 0.98), new MeshBasicMaterial({ color: ink, depthTest: false }));
  const front = new Mesh(outline(seat, 0.76), new MeshBasicMaterial({ color, depthTest: false }));
  back.renderOrder = 10;
  front.renderOrder = 11;
  marker.add(back, front);
  return marker;
}
