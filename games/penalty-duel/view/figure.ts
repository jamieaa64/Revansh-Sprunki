import { clamp, lerp, mix, seatLook } from "@gamerr/kit";
import { Color, Group, Vector3 } from "three";
import { body, type Player, stretch } from "../sim/index.ts";
import { INK, PAPER } from "./ink.ts";
import type { Parts } from "./parts.ts";

const JOINTS = ["hip", "neck", "head", "handL", "handR", "footL", "footR"] as const;
type Pose = Record<(typeof JOINTS)[number], Vector3>;

const newPose = (): Pose => Object.fromEntries(JOINTS.map((j) => [j, new Vector3()])) as Pose;
const SKINS = ["#f0c39a", "#c98a5e", "#8a5637", "#e3ab7c", "#6b412b"].map((c) => new Color(c));
const HAIR = ["#2a2320", "#6b3a22", "#d9a441", "#8f8a84"].map((c) => new Color(c));
const smooth = (v: number) => clamp(v, 0, 1) ** 2 * (3 - 2 * clamp(v, 0, 1));

/** One player on the pitch. Poses are a few points in space, and limbs are drawn between them. */
export class Figure {
  readonly shirt: Color;
  readonly seat: number;
  readonly pose = newPose();
  readonly performer = new Group();
  private readonly shorts: Color;
  private readonly skin: Color;
  private readonly hair: Color;
  private readonly style: number;
  private readonly glove = new Color(PAPER);
  private readonly boot = new Color(INK);
  private readonly goal = newPose();
  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private readonly c = new Vector3();

  constructor(seat: number) {
    this.seat = seat;
    this.shirt = new Color(seatLook(seat).color);
    this.shorts = this.shirt.clone().lerp(this.boot, 0.55);
    this.skin = SKINS[Math.floor(mix(seat, 5) * SKINS.length)] as Color;
    this.hair = HAIR[Math.floor(mix(seat, 9) * HAIR.length)] as Color;
    this.style = seat % 4;
  }

  /** A keeper on the line at depth `z`, facing the kicker. `mood` is the time since the ball arrived. */
  keep(p: Readonly<Player>, z: number, time: number, mood: number): void {
    const { pose, goal } = this;
    const { x } = p;
    const bounce = Math.abs(Math.sin(time * 5.2 + this.seat * 1.7)) * 0.07;
    const lean = clamp(p.vx * 0.05, -0.16, 0.16);
    const step = Math.sin(time * 13 + this.seat) * clamp(Math.abs(p.vx) * 0.08, 0, 0.2);
    pose.hip.set(x, 0.82 + bounce, z);
    pose.neck.set(x + lean, 1.36 + bounce, z + 0.12);
    pose.head.set(x + lean * 1.3, 1.66 + bounce, z + 0.16);
    pose.handL.set(x - 0.52 + lean, 1.12 + bounce * 2, z + 0.42);
    pose.handR.set(x + 0.52 + lean, 1.12 + bounce * 2, z + 0.42);
    pose.footL.set(x - 0.27 - step, 0.08 + Math.max(0, step), z);
    pose.footR.set(x + 0.27 - step, 0.08 + Math.max(0, -step), z);
    if (mood >= 0 && !p.dive && p.fate === "saved") {
      const hop = Math.abs(Math.sin(mood * 8)) * 0.3;
      for (const j of JOINTS) pose[j].y += hop;
      pose.handL.set(x - 0.3, 2.12 + hop, z + 0.1);
      pose.handR.set(x + 0.3, 2.12 + hop, z + 0.1);
    } else if (mood >= 0 && !p.dive && p.fate === "beaten") {
      pose.head.y -= 0.12;
      pose.head.z += 0.16;
      pose.handL.set(x - 0.3, 0.72, z + 0.16);
      pose.handR.set(x + 0.3, 0.72, z + 0.16);
    }
    if (!p.dive) return;

    const s = stretch(p.dive);
    const { hipX, hipY, gloveX, gloveY } = body(p);
    const { a: axis, b: side } = this;
    axis.set(gloveX - hipX, gloveY - hipY, 0);
    if (axis.length() < 0.2) axis.set(0, 1, 0);
    axis.normalize();
    side.set(axis.y, -axis.x, 0);
    goal.hip.set(hipX, hipY + 0.12, z + 0.1);
    goal.neck.copy(goal.hip).addScaledVector(axis, 0.56);
    goal.head.copy(goal.neck).addScaledVector(axis, 0.26);
    goal.head.z += 0.12;
    const upright = axis.y > 0.9;
    const spread = upright ? 0.55 : 0.17;
    goal.handL.set(gloveX, gloveY + 0.1, z + 0.25).addScaledVector(side, -spread);
    goal.handR.set(gloveX, gloveY + 0.1, z + 0.25).addScaledVector(side, spread);
    goal.footL.copy(goal.hip).addScaledVector(axis, -0.75).addScaledVector(side, -0.24);
    goal.footR
      .copy(goal.hip)
      .addScaledVector(axis, -0.62)
      .addScaledVector(side, upright ? 0.24 : 0.36);
    // Gravity wins in the end. Then the keeper climbs back up.
    const fall = smooth((p.dive.t - 0.55) / 0.22) * (upright ? 0.2 : 1);
    for (const j of JOINTS) {
      goal[j].y = Math.max(0.1, lerp(goal[j].y, Math.min(goal[j].y, 0.28), fall));
      pose[j].lerp(goal[j], smooth(s * 1.15));
    }
  }

  /**
   * The kicker, seen from behind. `t` is the time to the strike in seconds, below zero before it.
   * `joy` is -1 to 1 once the result is known.
   */
  kick(t: number, spot: number, time: number, joy: number, since: number): void {
    const { pose } = this;
    // Three steps back and to the left, then a run at the ball.
    const run = smooth((t + 1.05) / 1.05);
    // Afterwards out of the way, so that everyone sees the goal.
    const aside = smooth((t - 0.12) / 0.7);
    const x = lerp(-1.75, -0.36, run) - aside * 1.75;
    const z = lerp(spot + 2.4, spot + 0.28, run) - aside * 0.9;
    const running = t > -1.05 && t < -0.04 ? 1 : 0;
    const cycle = t * 17;
    const sway = Math.sin(time * 2.4) * 0.03 * (1 - run);
    const bounce = running * Math.abs(Math.sin(cycle)) * 0.09;
    // The kicking leg swings back, through the ball, and up.
    const swing = clamp((t + 0.16) / 0.3, 0, 1);
    const kicking = t > -0.16 && t < 0.75 ? 1 : 0;
    const arc = lerp(-0.75, 0.95, smooth(swing)) * (1 - smooth((t - 0.3) / 0.4));
    pose.hip.set(x + sway, 0.86 + bounce, z);
    pose.neck.set(x + sway * 2, 1.42 + bounce, z - 0.1 * running - 0.06);
    pose.head.set(x + sway * 2, 1.72 + bounce, z - 0.12 * running - 0.08);
    const pump = running * Math.sin(cycle) * 0.34;
    pose.handL.set(x - 0.42, 0.98 + bounce, z - pump);
    pose.handR.set(x + 0.42, 0.98 + bounce, z + pump);
    const stride = running * Math.sin(cycle) * 0.44;
    pose.footL.set(x - 0.16, 0.08 + Math.max(0, stride) * 0.4, z + stride);
    pose.footR.set(x + 0.16, 0.08 + Math.max(0, -stride) * 0.4, z - stride);
    if (kicking) {
      pose.footL.set(x - 0.14, 0.08, z + 0.05);
      pose.footR.set(x + 0.3, 0.12 + Math.abs(arc) * 0.55, z - arc * 0.85);
      pose.handL.set(x - 0.72, 1.35, z - 0.2);
      pose.handR.set(x + 0.55, 1.05, z + 0.3);
    }
    if (since > 0.35 && joy > 0) {
      const hop = Math.abs(Math.sin(since * 7)) * 0.45 * joy;
      for (const j of JOINTS) pose[j].y += hop;
      pose.handL.set(x - 0.5, 2.05 + hop, z);
      pose.handR.set(x + 0.5, 2.05 + hop, z);
    } else if (since > 0.35 && joy < 0) {
      pose.handL.set(x - 0.2, 1.78, z + 0.08);
      pose.handR.set(x + 0.2, 1.78, z + 0.08);
      pose.head.y -= 0.08;
    }
  }

  draw(parts: Parts, gloves: boolean): void {
    const { pose, a, b, c, shirt, shorts, skin } = this;
    // Shirt and shorts.
    a.lerpVectors(pose.hip, pose.neck, 0.12);
    if (!this.performer.children.length) parts.limb(a, pose.neck, 0.25, shirt, 0.72);
    b.lerpVectors(pose.hip, pose.neck, -0.12);
    parts.limb(b, a, 0.235, shorts, 0.64);
    // Arms leave the body at the shoulders, across the line of the back.
    const away = gloves ? 1 : -1;
    for (const [hand, sign] of [
      [pose.handL, -1],
      [pose.handR, 1],
    ] as const) {
      b.subVectors(pose.neck, pose.hip).normalize();
      a.set(b.y, -b.x, 0)
        .multiplyScalar(sign * 0.24)
        .add(pose.neck)
        .addScaledVector(b, -0.06);
      c.lerpVectors(a, hand, 0.5);
      c.x += sign * 0.07;
      c.y -= 0.05;
      parts.limb(a, c, 0.088, shirt);
      parts.limb(c, hand, 0.07, gloves ? shirt : skin);
      if (gloves) {
        b.subVectors(hand, c);
        parts.box(hand, b, [0.27, 0.32, 0.17], this.glove);
      } else parts.ball(hand, 0.085, skin);
    }
    for (const [foot, sign] of [
      [pose.footL, -1],
      [pose.footR, 1],
    ] as const) {
      a.copy(pose.hip);
      a.x += sign * 0.12;
      c.lerpVectors(a, foot, 0.5);
      c.z += 0.09 * away;
      parts.limb(a, c, 0.115, shorts);
      parts.limb(c, foot, 0.085, skin);
      b.set(0, 0.05, away);
      a.copy(foot);
      a.z += 0.07 * away;
      parts.box(a, b, [0.17, 0.33, 0.15], this.boot);
    }
    if (this.performer.children.length) {
      this.performer.position.copy(pose.hip);
      this.performer.rotation.z = -Math.atan2(pose.head.x - pose.hip.x, pose.head.y - pose.hip.y);
      this.performer.rotation.y = gloves ? 0 : Math.PI;
      return;
    }
    parts.ball(pose.head, 0.2, skin, 1.12);
    // Four haircuts help to tell people apart.
    a.copy(pose.head);
    a.y += 0.08;
    a.z -= 0.05 * away;
    if (this.style === 0) parts.ball(a, 0.205, this.hair, 0.85);
    else if (this.style === 1) {
      parts.ball(a, 0.2, this.hair, 0.8);
      a.y += 0.2;
      parts.ball(a, 0.095, this.hair);
    } else if (this.style === 2) {
      a.y += 0.05;
      parts.ball(a, 0.27, this.hair, 0.8);
    } else {
      a.y += 0.02;
      parts.ball(a, 0.21, shirt, 0.72);
    }
    if (!gloves) return;
    for (const sign of [-1, 1]) {
      a.copy(pose.head);
      a.x += sign * 0.075;
      a.y += 0.01;
      a.z += 0.19;
      parts.ball(a, 0.026, this.boot, 1.5);
    }
  }
}
