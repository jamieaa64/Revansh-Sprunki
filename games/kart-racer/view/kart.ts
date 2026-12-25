import { seatLook } from "@gamerr/kit";
import {
  BoxGeometry,
  type BufferAttribute,
  type BufferGeometry,
  CylinderGeometry,
  DataTexture,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshToonMaterial,
  NearestFilter,
  RedFormat,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  TorusGeometry,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { badge, merge, tint } from "./shapes.ts";

export interface KartModel {
  /** Stands on the road. */
  group: Group;
  /** Leans and bounces. */
  body: Group;
  head: Mesh;
  marker: Group;
  shadow: Mesh<BufferGeometry, MeshBasicMaterial>;
  balloon: Mesh;
}

const DARK = "#2a2230";
const CREAM = "#fff3da";

/** Three hard steps of light, as in a print with few colours. */
export function inkSteps(): DataTexture {
  const steps = new DataTexture(new Uint8Array([120, 200, 255]), 3, 1, RedFormat);
  steps.minFilter = steps.magFilter = NearestFilter;
  steps.needsUpdate = true;
  return steps;
}

/** A soapbox racer with fat wheels and a driver in a round helmet. It faces +x. */
export function buildKart(seat: number, steps: DataTexture): KartModel {
  const { color, ink } = seatLook(seat);
  const trim = ink === CREAM || ink === "#fff8ec" ? CREAM : DARK;
  const paint = new MeshToonMaterial({ vertexColors: true, gradientMap: steps });
  const part = (g: BufferGeometry, c: string, x: number, y: number, z: number) => tint(g.translate(x, y, z), c);
  const shell = merge([
    // A long nose, a cockpit and a rounded tail.
    part(new RoundedBoxGeometry(3.1, 0.8, 1.35, 3, 0.36), color, 0.45, 0.85, 0),
    part(new RoundedBoxGeometry(1.7, 1.05, 1.75, 3, 0.4), color, -0.85, 1, 0),
    part(new RoundedBoxGeometry(3.14, 0.2, 0.42, 1, 0.08), trim, 0.47, 1.22, 0),
    part(new RoundedBoxGeometry(0.5, 0.36, 2.5, 2, 0.16), trim, 1.95, 0.55, 0),
    part(new BoxGeometry(3, 0.16, 1.7), DARK, 0, 0.45, 0),
    part(new TorusGeometry(0.34, 0.08, 6, 14).rotateY(Math.PI / 2 - 0.5), DARK, 0.42, 1.52, 0),
    // Shoulders and arms.
    part(new SphereGeometry(0.62, 14, 10).scale(0.8, 0.85, 1.15), CREAM, -0.75, 1.65, 0),
    ...[0.52, -0.52].map((z) => part(new BoxGeometry(1.05, 0.2, 0.22).rotateZ(-0.12), CREAM, -0.15, 1.6, z)),
  ]);
  const wheels = merge(
    [1.35, -1.3].flatMap((x) =>
      [1, -1].flatMap((side) => {
        const r = x > 0 ? 0.52 : 0.64;
        const z = side * (x > 0 ? 1.12 : 1.22);
        return [
          part(new CylinderGeometry(r, r, 0.46, 18).rotateX(Math.PI / 2), DARK, x, r, z),
          part(new CylinderGeometry(r * 0.55, r * 0.55, 0.5, 12).rotateX(Math.PI / 2), trim, x, r, z),
        ];
      }),
    ),
  );
  const helmet = merge([
    part(new SphereGeometry(0.72, 20, 14), color, 0, 0, 0),
    part(new SphereGeometry(0.74, 20, 5, 0, Math.PI * 2, 1.25, 0.5), DARK, 0.03, 0, 0),
    part(new TorusGeometry(0.73, 0.09, 6, 24).rotateX(0), trim, 0, 0, 0),
  ]);
  const group = new Group();
  const body = new Group();
  const head = new Mesh(helmet, paint);
  head.position.set(-0.75, 2.55, 0);
  body.add(new Mesh(shell, paint), head);
  group.add(new Mesh(wheels, paint), body);

  // One hard shadow without a shadow map: the outline of kart and driver, laid on the road.
  const outline = new Shape();
  outline.moveTo(-2, -1.35).lineTo(2.3, -1.3).lineTo(2.4, 1.2).lineTo(0.5, 1.4).lineTo(0, 3).lineTo(-1.3, 3.1);
  outline.lineTo(-1.9, 1.4);
  const shadow = new Mesh(
    new ShapeGeometry(outline).rotateX(Math.PI / 2),
    new MeshBasicMaterial({ transparent: true, opacity: 0.42, depthWrite: false, side: 2 }),
  );
  shadow.renderOrder = 2;

  const marker = new Group();
  const back = new Mesh(badge(seat, 1.02), new MeshBasicMaterial({ color: ink, depthTest: false, fog: false }));
  const front = new Mesh(badge(seat, 0.78), new MeshBasicMaterial({ color, depthTest: false, fog: false }));
  back.renderOrder = 20;
  front.renderOrder = 21;
  marker.add(back, front);

  const ropes = [
    [-0.6, -0.6],
    [-0.6, 0.6],
    [0.6, 0],
  ].map(([x, z]) => part(new CylinderGeometry(0.04, 0.04, 2.6), CREAM, x as number, 1.3, z as number));
  const balloon = new Mesh(merge([part(stripes(new SphereGeometry(1.5, 18, 12)), color, 0, 3.7, 0), ...ropes]), paint);
  balloon.geometry.setAttribute("color", balloonStripes(balloon.geometry, trim));
  balloon.visible = false;
  balloon.position.y = 1.2;
  group.add(balloon);
  return { group, body, head, marker, shadow, balloon };
}

const stripes = (g: SphereGeometry) => g.scale(1, 1.12, 1);

/** Every second stripe of the balloon gets the second colour. */
function balloonStripes(geometry: BufferGeometry, trim: string): BufferAttribute {
  const color = geometry.getAttribute("color") as BufferAttribute;
  const position = geometry.getAttribute("position");
  const other = tint(new BoxGeometry(), trim).getAttribute("color");
  for (let i = 0; i < position.count; i += 3) {
    if (position.getY(i) < 2.1 || position.getY(i + 1) < 2.1) continue;
    const x = position.getX(i) + position.getX(i + 1) + position.getX(i + 2);
    const z = position.getZ(i) + position.getZ(i + 1) + position.getZ(i + 2);
    if (Math.floor(((Math.atan2(z, x) + Math.PI) / (Math.PI * 2)) * 9) % 2) continue;
    for (let k = 0; k < 3; k++) color.setXYZ(i + k, other.getX(0), other.getY(0), other.getZ(0));
  }
  return color;
}

export function pilot(model: ReturnType<typeof buildKart>) {
  return { height: 1.82, x: -0.75, y: 1.58, turn: Math.PI / 2, hide: [model.head] };
}
