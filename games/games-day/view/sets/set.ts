import type { GameEvent } from "@gamerr/kit";
import type { Audio } from "@gamerr/kit/audio";
import type { Quality } from "@gamerr/kit/stage";
import type { Group, MeshStandardMaterial, Vector3 } from "three";
import type { State } from "../../sim/index.ts";
import type { Text } from "../../text/en.ts";
import type { Bits } from "../particles.ts";
import type { Toy } from "../toy.ts";

/** What a set may use. The toys stand in the scene, and each set poses them. */
export interface Crew {
  celebrate?(seats: readonly number[]): void;
  toys: Map<number, Toy>;
  metal: MeshStandardMaterial;
  sparks: Bits;
  audio: Audio;
  quality: Quality;
  text: Text;
  /** A big word in the middle of the picture. */
  say(text: string, seconds?: number): void;
  /** A small number at a place in the scene. */
  pop(text: string, at: Vector3, seat: number): void;
  shake(power: number): void;
  name(seat: number): string;
}

export interface Shot {
  eye: Vector3;
  look: Vector3;
  fov: number;
}

/** The place where one event happens. */
export interface EventSet {
  group: Group;
  /** How far the shadows reach around the point the camera looks at. */
  reach: number;
  update(state: Readonly<State>, dt: number, ahead: number, time: number): void;
  react(event: GameEvent, state: Readonly<State>): void;
  /** Writes where the camera wants to be. */
  frame(state: Readonly<State>, shot: Shot): void;
}

/** Marker above a toy, at the size of its event. */
export function mark(toy: Toy, x: number, y: number, z: number, scale = 1): void {
  toy.marker.position.set(x, y, z);
  toy.marker.scale.setScalar(scale);
}
