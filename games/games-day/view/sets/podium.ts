import { type GameEvent, seatLook } from "@gamerr/kit";
import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshBasicMaterial, PlaneGeometry, TorusGeometry } from "three";
import { orderChase } from "../../sim/chase.ts";
import { find, type State } from "../../sim/index.ts";
import { merge, move, part, TIN, turnX } from "../model.ts";
import { burstPrint, numbers } from "../print.ts";
import { TALL } from "../toy.ts";
import { bench, enamel, sheet, shelf, stands } from "../world.ts";
import { type Crew, type EventSet, mark, type Shot } from "./set.ts";

const STEPS = [
  { x: 0, high: 2.6 },
  { x: -3.3, high: 1.7 },
  { x: 3.3, high: 1.1 },
];

/** Three steps, one medal, and the rest of the field clapping beside them. */
export class PodiumSet implements EventSet {
  readonly group = new Group();
  readonly reach = 18;
  private readonly crew: Crew;
  private readonly medal: Mesh;
  private rain = 0;

  constructor(crew: Crew) {
    this.crew = crew;
    const floor = sheet(burstPrint("#7a3a28", "#a8432f"), 34, 14);
    const back = stands(80, crew.text);
    back.position.z = -8.5;
    const metal = enamel();
    const blocks = new Mesh(
      merge(
        STEPS.flatMap(({ x, high }) => [
          part(new BoxGeometry(3.2, high, 2.8), TIN.cream, move(x, high / 2, 0)),
          part(new BoxGeometry(3.3, 0.2, 2.9), TIN.brass, move(x, high, 0)),
        ]),
      ),
      metal,
    );
    blocks.castShadow = blocks.receiveShadow = true;
    const map = numbers(["1", "2", "3"]);
    const digits = STEPS.map(({ x, high }, i) => {
      const plane = new PlaneGeometry(2.2, 1.32).translate(x, high / 2 - 0.05, 1.42);
      const uv = plane.getAttribute("uv");
      for (let k = 0; k < uv.count; k++) uv.setX(k, (i + uv.getX(k)) / 3);
      return plane;
    });
    const signs = new Mesh(merge(digits), new MeshBasicMaterial({ map, color: TIN.brick, transparent: true }));
    this.medal = new Mesh(
      merge([
        part(new CylinderGeometry(0.42, 0.42, 0.1, 32), "#ffc94d", turnX(Math.PI / 2)),
        part(new TorusGeometry(0.42, 0.06, 8, 32), "#fff0c0"),
      ]),
      metal,
    );
    this.group.add(bench(130, 100), floor, back, shelf(100, -17, crew.text), blocks, signs, this.medal);
  }

  update(state: Readonly<State>, dt: number, _: number, time: number): void {
    const c = state.contest;
    if (c.kind !== "chase") return;
    const order = orderChase(c, (seat) => find(state, seat).lot);
    this.crew.celebrate?.(order.slice(0, 3).map((p) => p.seat));
    for (const [i, { seat }] of order.entries()) {
      const toy = this.crew.toys.get(seat);
      if (!toy) continue;
      const step = STEPS[i];
      const rest = i - 3;
      const x = step ? step.x : (rest % 2 === 0 ? -1 : 1) * (6.2 + Math.floor(rest / 2) * 1.75);
      const y = step ? step.high + 0.1 : 0.02;
      toy.root.position.set(x, y, step ? 0 : 1);
      toy.root.rotation.y = step ? 0 : -Math.sign(x) * 0.5;
      toy.charge(1);
      toy.wind(5, dt);
      if (i === 0) toy.cheer(time);
      else toy.idle(time + i);
      if (i === 1 || i === 2) toy.armL.rotation.z = 2.4;
      if (i === 0) this.medal.position.set(x, y + 0.98 + toy.frame.position.y, 0.76);
      mark(toy, x, y + TALL + 0.8 + (i === 0 ? toy.frame.position.y : 0), 0, i === 0 ? 1.25 : 0.9);
    }
    this.medal.rotation.y = Math.sin(time * 2) * 0.4;
    this.rain += dt * 34;
    const winner = order[0]?.seat ?? 0;
    const colors = [seatLook(winner).color, TIN.cream, TIN.brass];
    for (; this.rain > 1; this.rain--)
      this.crew.sparks.add(
        (Math.random() - 0.5) * 22,
        10,
        Math.random() * 5 - 2,
        Math.random() - 0.5,
        -1,
        0,
        colors[Math.floor(Math.random() * 3)] as string,
        0.3,
        2.6,
        2.4,
      );
  }

  react(_: GameEvent): void {}

  frame(_: Readonly<State>, shot: Shot): void {
    shot.look.set(0, 3.1, 0);
    shot.eye.set(0, 4.6, 24);
    shot.fov = 30;
  }
}
