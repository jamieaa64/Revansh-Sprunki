import { AnimationMixer, type Group } from "three";
import { BEAT, CYCLE } from "./band.ts";

/** Read the transport instead of accumulating frame time, including at the A/B seam. */
export function performer(model: Group) {
  const clip = model.animations[0];
  const mixer = new AnimationMixer(model);
  if (clip) mixer.clipAction(clip).play();
  return (seconds: number) => {
    const t = seconds % CYCLE;
    if (clip) mixer.setTime(t);
    const beat = t / BEAT;
    const pulse = Math.exp(-4 * (beat % 1));
    const side = Math.sin((beat * Math.PI) / 2);
    const drums = ["oren", "clukr", "raddy", "fun-bot", "brud", "vineria"].includes(model.name);
    model.rotation.set((drums ? 0.17 : 0.045) * pulse, 0.14 * side, (drums ? 0.05 : 0.105) * side);
  };
}
