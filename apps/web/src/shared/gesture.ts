import { Group, Mesh, MeshStandardMaterial, SphereGeometry } from "three";

/** The exported characters have a head joint and no arms. A floating cartoon glove
 * pops out for a wave, then tucks away again. All movement is local to this figure. */
export class Gesture {
  readonly group = new Group();
  private readonly glove = new Group();
  private readonly ball = new SphereGeometry(1, 12, 8);
  private readonly fabric = new MeshStandardMaterial({ color: "#fff3df" });
  private readonly head;
  private readonly rest;
  private age = 0;
  private readonly offset: number;

  constructor(model: Group) {
    this.head = model.getObjectByName(`${model.name}-head`);
    this.rest = this.head?.rotation.clone();
    this.offset = [...model.name].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 11;
    this.group.add(model);
    if (this.head) this.group.add(this.glove);
    const part = (x: number, y: number, w: number, h: number, angle: number) => {
      const mesh = new Mesh(this.ball, this.fabric);
      mesh.scale.set(w, h, 0.06);
      mesh.position.set(x, y, 0);
      mesh.rotation.z = angle;
      this.glove.add(mesh);
    };
    part(0, 0.13, 0.135, 0.13, 0);
    part(-0.13, 0.13, 0.054, 0.107, 0.7);
    for (const i of [-1, 0, 1]) part(i * 0.094, 0.244, 0.047, i === 0 ? 0.145 : 0.115, -i * 0.24);
    part(0, 0, 0.096, 0.046, 0);
    this.glove.visible = false;
  }

  pose(dt: number, calm: boolean, celebrate = true) {
    this.age += dt;
    const t = calm ? 0 : this.age;
    const first = celebrate && t < 1.55;
    const phase = first ? t : ((t + this.offset * 0.39) % 8.5) - 5.5;
    const wave = calm ? 0 : Math.max(0, Math.min(1, phase * 4, (1.55 - phase) * 4));
    const jump = !calm && celebrate && t < 0.58 ? 4 * (t / 0.58) * (1 - t / 0.58) : 0;
    const settle = !calm && celebrate ? Math.max(0, 1 - Math.abs(t - 0.62) * 10) : 0;
    const look = calm ? 0 : Math.sin(1.54 * t + this.offset);
    this.group.position.y = jump * 0.34;
    this.group.scale.set(1 + settle * 0.06, 1 - settle * 0.11, 1);
    if (this.head && this.rest) {
      this.head.rotation.set(
        this.rest.x + (calm ? 0 : 0.07 * Math.sin(t * 3.6)) - jump * 0.14,
        this.rest.y + look * 0.29,
        this.rest.z + look * 0.08 + wave * 0.13,
      );
    }
    this.glove.visible = wave > 0;
    this.glove.position.set(0.42 + wave * 0.29, 0.46 + wave * 0.45, 0.39);
    this.glove.scale.setScalar(wave);
    this.glove.rotation.z = -0.22 + Math.sin(phase * 14) * 0.55;
  }

  dispose() {
    this.ball.dispose();
    this.fabric.dispose();
  }
}
